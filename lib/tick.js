// Scheduler (event rpshop_cart_recovery_tick: hourly from the core, plus queued wake-ups: every 5 minutes while
// checkouts are active, else at the next abandoned cart's due time). Bounded: at most 50 carts per step. Sending is
// a queue job per cart + template (lib/send.js).
const { T, withTable, settings } = require('./store.js');
const { NO_PAGES, sqlDate, toMs, rowsOf, ok, errText, firedBy } = require('./util.js');
const templates = require('./templates.js');
const coupon = require('./coupon.js');

const BATCH = 50;
const DAY = 86400000;
const HOUR = 3600000;
const PAID = ['wc-processing', 'wc-completed', 'wc-phauthorized'];
const WAKE = 300;

// Paid orders for these carts (two queries for the whole batch: by _rps_session, by billing email), paid at most
// 24 h before the cart started (_date_paid: unix seconds, written by rp-shop and WooCommerce): someone who paid and
// came back to checkout gets no reminder.
async function paidOrders(rp, carts) {
  if (!carts.length) return new Map();
  const META = ['_rps_session', '_billing_email', '_order_total', '_date_paid'];
  const find = async (key, values) => (values.length ? (await rp.queryPosts({ post_type: 'shop_order', post_status: PAID, posts_per_page: 100, orderby: 'date', order: 'DESC', meta_query: [{ key, value: values, compare: 'IN' }] }, { metaKeys: META, content: false })).posts || [] : []);
  const posts = (await find('_rps_session', [...new Set(carts.map((c) => String(c.session)).filter(Boolean))])).concat(await find('_billing_email', [...new Set(carts.map((c) => String(c.email)))]));
  const out = new Map();
  for (const c of carts) {
    const since = toMs(c.created) - DAY;
    const hit = posts.find((p) => {
      const m = p.meta || p;
      const paidAt = (Number(m._date_paid) || 0) * 1000;
      return (String(m._rps_session || '') === String(c.session) || String(m._billing_email || '').toLowerCase() === String(c.email)) && paidAt >= since;
    });
    if (hit) out.set(Number(c.id), hit);
  }
  return out;
}

async function paidSafe(rp, rows) {
  try {
    return await paidOrders(rp, rows);
  } catch (e) {
    await rp.log('paid order check failed: ' + errText(e), 'warning');
    return new Map();
  }
}

// A paid cart: recovered when a reminder went out before, else completed. updated + paid_at as in paid.js.
function paidSet(c, o, now) {
  const paidMs = (Number((o.meta || o)._date_paid) || 0) * 1000;
  const at = sqlDate(paidMs > 0 && paidMs <= now ? paidMs : now);
  return { status: (Number(c.emails_sent) || 0) > 0 ? 'recovered' : 'completed', order_id: Number(o.id), order_cents: Math.round((Number((o.meta || o)._order_total) || 0) * 100), updated: at, paid_at: at };
}

// 1. Open checkouts past the cutoff -> abandoned (or completed when an order was paid meanwhile).
async function abandon(rp, now, conf, all) {
  const cutoff = sqlDate(now - conf.cutoff * 60000);
  const rows = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { status: 'active', updated: { '<': cutoff } }, { orderBy: 'updated', order: 'asc', limit: BATCH })), 'active carts');
  if (!rows.length) return 0;
  const paid = await paidSafe(rp, rows);
  const ops = rows.map((c) => {
    const where = { id: Number(c.id), status: 'active', updated: { '<': cutoff } };
    const o = paid.get(Number(c.id));
    // affects_pages false on every op here: cart rows never show on public pages (the page cache stays).
    if (o) return { op: 'db_update', table: T.carts, where, set: paidSet(c, o, now), affects_pages: false };
    // A cart abandoned again continues its series where it stopped.
    const t = templates.next(all, Number(c.next_template) || 0);
    const due = now + (t ? t.delay_minutes * 60000 : 7 * DAY);
    return { op: 'db_update', table: T.carts, where, set: { status: 'abandoned', abandoned_at: sqlDate(now), due_at: sqlDate(due) }, affects_pages: false };
  });
  ok(await rp.db.transaction(ops), 'abandon carts');
  return rows.length;
}

// 2. Abandoned carts that are due: paid ones closed (one paid check per batch), else queue the next reminder, or
// mark lost when none is left (7 days after the last).
async function due(rp, now, all) {
  const rows = rowsOf(await rp.db.select(T.carts, { status: 'abandoned', unsub: false, due_at: { '<=': sqlDate(now) } }, { orderBy: 'due_at', order: 'asc', limit: BATCH }), 'due carts');
  if (!rows.length) return 0;
  const paid = await paidSafe(rp, rows);
  const ops = [];
  for (const c of rows) {
    const id = Number(c.id);
    const o = paid.get(id);
    if (o) {
      ops.push({ op: 'db_update', table: T.carts, where: { id, status: 'abandoned' }, set: paidSet(c, o, now), affects_pages: false });
      continue;
    }
    const from = Number(c.next_template) || 0;
    const t = templates.next(all, from);
    const base = toMs(c.abandoned_at) || toMs(c.updated);
    if (!t) {
      const last = toMs(c.last_email_at) || base;
      // updated: capture.js blocks new carts for the address for a week after it went lost.
      if (now >= last + 7 * DAY) ops.push({ op: 'db_update', table: T.carts, where: { id, status: 'abandoned' }, set: { status: 'lost', updated: sqlDate(now) }, affects_pages: false });
      else ops.push({ op: 'db_update', table: T.carts, where: { id, status: 'abandoned' }, set: { due_at: sqlDate(last + 7 * DAY) }, affects_pages: false });
      continue;
    }
    const at = base + t.delay_minutes * 60000;
    if (now < at) {
      ops.push({ op: 'db_update', table: T.carts, where: { id, status: 'abandoned' }, set: { due_at: sqlDate(at) }, affects_pages: false });
      continue;
    }
    // Bounded by BATCH; unique per cart + template, and the job claims the send (no double email). A refused push
    // (e.g. the same job already waiting) never stops the rest of the batch.
    try {
      await rp.queue.push('rpshop_cart_recovery_send', [id, t.id], { attempts: 5, backoff: [60, 300, 1800, 7200], unique: 'rpscr-send-' + id + '-' + t.id });
    } catch (e) {
      await rp.log('cart #' + id + ': reminder job not queued: ' + errText(e), 'warning');
    }
    // Checked again in an hour if the job hasn't moved the cart on.
    ops.push({ op: 'db_update', table: T.carts, where: { id, status: 'abandoned' }, set: { due_at: sqlDate(now + HOUR) }, affects_pages: false });
  }
  if (ops.length) ok(await rp.db.transaction(ops), 'due carts');
  return rows.length;
}

// 3. Cleanup: reminder coupons (coupon.cleanup: expired unused + older than 30 days, max 200 each a run), carts
// older than 30 days, log rows older than 31 days.
async function cleanup(rp, now) {
  await coupon.cleanup(rp, now);
  ok(await rp.db.delete(T.carts, { created: { '<': sqlDate(now - 30 * DAY) } }, NO_PAGES), 'delete old carts');
  ok(await withTable(rp, T.sent, () => rp.db.delete(T.sent, { sent_at: { '<': sqlDate(now - 31 * DAY) } }, NO_PAGES)), 'delete old log');
}

// 4. Next wake-up: every 5 minutes while checkouts are active (they turn abandoned at the cutoff); else at the
// earliest abandoned cart's due time when that is within the hour; else the hourly event.
async function plan(rp, now) {
  const active = Number(ok(await rp.db.count(T.carts, { status: 'active', unsub: false }), 'active carts').value) || 0;
  if (active) {
    await rp.log('scheduler: ' + active + ' checkout(s) open, next check in 5 minutes', 'info');
    return wake(rp, WAKE);
  }
  const next = rowsOf(await rp.db.select(T.carts, { status: 'abandoned', unsub: false }, { orderBy: 'due_at', order: 'asc', limit: 1 }), 'next due')[0];
  const at = next ? toMs(next.due_at) : 0;
  if (at && at - now < HOUR) return wake(rp, Math.max(60, Math.ceil((at - now) / 1000) + 5));
  return undefined;
}

async function tick(rp) {
  const by = firedBy(rp);
  // Wake-ups are queued from capture, which runs inside rp-shop's quote action: the job may carry rp-shop.
  // Any other caller is refused (and logged); a run is idempotent anyway.
  if (by && by !== 'rpshop-cart-recovery' && by !== 'rp-shop') {
    await rp.log('scheduler run refused (fired by ' + by.slice(0, 60) + ')', 'warning');
    return;
  }
  const now = Date.now();
  try {
    const conf = await settings(rp);
    try {
      await cleanup(rp, now);
    } catch (e) {
      // A failed cleanup never stops reminders.
      await rp.log('cleanup failed: ' + errText(e), 'warning');
    }
    if (!conf.enabled) return;
    const all = await templates.list(rp);
    const a = await abandon(rp, now, conf, all);
    const d = await due(rp, now, all);
    await plan(rp, now);
    if (a || d) await rp.log('scheduler: ' + a + ' cart(s) marked abandoned, ' + d + ' due cart(s) handled', 'info');
  } catch (e) {
    await rp.log('scheduler run failed: ' + errText(e), 'error');
  } finally {
    // Always: cleanup (30-day deletion) depends on the hourly event, even while reminders are off.
    await ensureHourly(rp);
  }
}

// One queued wake-up per 5-minute slot (the key names the slot, so a running tick can queue the next one).
async function wake(rp, delaySec) {
  try {
    await rp.queue.push('rpshop_cart_recovery_tick', [], { delay: delaySec, attempts: 1, unique: 'rpscr-tick-' + Math.floor((Date.now() + delaySec * 1000) / 300000) });
  } catch (e) {
    // A wake-up already waiting for that slot is fine; anything else is logged (the hourly event still runs).
    if (!/unique|duplicate|exists/i.test(errText(e))) await rp.log('wake-up not queued: ' + errText(e), 'warning');
  }
}

// The hourly event is the fallback when a wake-up is lost: re-created when missing (runs in a worker or admin screen).
async function ensureHourly(rp) {
  try {
    if (await rp.nextScheduled('rpshop_cart_recovery_tick')) return;
    const done = await rp.scheduleEvent(Date.now() / 1000 + 3600, 'hourly', 'rpshop_cart_recovery_tick');
    if (!done) await rp.log('hourly scheduler event could not be created', 'warning');
  } catch (e) {
    await rp.log('hourly scheduler check failed: ' + errText(e), 'warning');
  }
}

module.exports = { tick, paidOrders, wake, ensureHourly };
