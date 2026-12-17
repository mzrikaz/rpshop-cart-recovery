// rpshop_checkout_captured (rp-shop's quote route): one row per open checkout. Visitor-typed data: re-checked here.
// rp-shop limits new sessions to 20 an hour per IP. Calls: settings (2 options), hash, unsubscribe check, open cart by
// session, [latest cart by email], one write.
const { T, OPEN, withTable, settings } = require('./store.js');
const { EMAIL_RE, SESSION_RE, NO_PAGES, name, str, int, sqlDate, toMs, rowsOf, ok, errText, firedBy } = require('./util.js');

const MAX_ITEMS = 20;
const WEEK = 7 * 86400000;
const DAY = 86400000;
const PAID = ['completed', 'recovered'];
const isOn = (v) => v === true || v === 1 || v === '1';

function clean(p) {
  if (!p || typeof p !== 'object') return null;
  const session = str(p.session, 64);
  const email = str(p.email, 190).toLowerCase();
  if (!SESSION_RE.test(session) || !EMAIL_RE.test(email)) return null;
  const items = [];
  for (const it of Array.isArray(p.items) ? p.items.slice(0, MAX_ITEMS) : []) {
    if (!it || typeof it !== 'object') continue;
    const id = int(it.product_id, 1, 1e12, 0);
    const qty = int(it.qty, 1, 99, 0);
    if (!id || !qty) continue;
    items.push({ product_id: id, name: str(it.name, 200), qty, unit_cents: int(it.unit_cents, 0, 1e12, 0) });
  }
  if (!items.length) return null;
  const path = str(p.url, 200);
  return {
    session, email, items,
    first_name: name(p.first_name), last_name: name(p.last_name),
    country: /^[A-Z]{2}$/.test(String(p.country || '')) ? String(p.country) : '',
    total_cents: int(p.total_cents, 0, 1e12, 0),
    currency: /^[A-Z]{3}$/.test(String(p.currency || '')) ? String(p.currency) : '',
    coupon_code: /^[A-Za-z0-9_-]{1,40}$/.test(String(p.coupon_code || '')) ? String(p.coupon_code) : '',
    // Same-origin path from rp-shop (no query); checked again when the link is built (links.checkoutUrl).
    page: /^\/(?!\/)[A-Za-z0-9\/._~%!$&'()*+,;=:@-]{0,200}$/.test(path) ? path : '',
  };
}

async function onCaptured(rp, payload) {
  if (firedBy(rp) !== 'rp-shop') return;
  try {
    const c = clean(payload);
    if (!c) return;
    const conf = await settings(rp);
    if (!conf.enabled) return;
    const emailHash = await rp.hash('sha256', c.email);
    const unsub = rowsOf(await withTable(rp, T.unsubscribes, () => rp.db.select(T.unsubscribes, { email_hash: emailHash }, { limit: 1 })), 'unsubscribe check');
    if (unsub.length) return;
    const now = Date.now();
    const fields = { email: c.email, email_hash: emailHash, first_name: c.first_name, last_name: c.last_name, country: c.country, items: c.items, total_cents: c.total_cents, currency: c.currency, coupon_code: c.coupon_code, page: c.page, status: 'active', updated: sqlDate(now), session: c.session };
    // Another tab's cart for this address keeps its session: a tab that typed someone else's address must never own
    // (and later re-address) that person's cart.
    const { session: _s, ...shared } = fields;
    // This tab's open cart (a closed one for the same tab is left alone: a second purchase starts a new cart).
    const mine = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { session: c.session, status: { in: OPEN } }, { limit: 1 })), 'cart by session')[0];
    // The address's latest cart: one open series per address (a new tab, or someone typing the same address again,
    // continues it); a lost or unsubscribed one blocks new carts for a week (no re-targeting).
    const latest = !mine || String(mine.email) !== c.email ? rowsOf(await rp.db.select(T.carts, { email: c.email }, { orderBy: 'updated', order: 'desc', limit: 1 }), 'cart by email')[0] : null;
    const latestOpen = latest && OPEN.includes(String(latest.status)) && !isOn(latest.unsub) ? latest : null;
    if (latest && !latestOpen && (String(latest.status) === 'lost' || isOn(latest.unsub)) && now - toMs(latest.updated) < WEEK) {
      // This tab's cart moves to an address that may not get reminders: stop it.
      if (mine) ok(await rp.db.update(T.carts, { id: Number(mine.id), status: { in: OPEN } }, { unsub: true, updated: sqlDate(now) }, NO_PAGES), 'cart stop');
      return;
    }
    if (mine && isOn(mine.unsub)) return;
    if (mine && latestOpen && Number(latestOpen.id) !== Number(mine.id)) {
      // Email changed to an address with its own open cart: that cart continues; this tab's row goes (typo or switch):
      // deleted when no reminder went out, else closed as lost (kept for the sent log).
      // affects_pages false: cart rows never show on public pages, so the page cache stays.
      const close = (Number(mine.emails_sent) || 0) > 0
        ? { op: 'db_update', table: T.carts, where: { id: Number(mine.id), status: { in: OPEN } }, set: { status: 'lost', updated: sqlDate(now) }, affects_pages: false }
        : { op: 'db_delete', table: T.carts, where: { id: Number(mine.id) }, affects_pages: false };
      ok(await rp.db.transaction([
        { op: 'db_update', table: T.carts, where: { id: Number(latestOpen.id), status: { in: OPEN } }, set: shared, affects_pages: false },
        close,
      ]), 'cart merge');
      return;
    }
    if (mine && String(mine.email) !== c.email && (Number(mine.emails_sent) || 0) > 0) {
      // Reminders already went to the old address: close that series, start a new cart for the new address.
      ok(await rp.db.update(T.carts, { id: Number(mine.id), status: { in: OPEN } }, { status: 'lost', updated: sqlDate(now) }, NO_PAGES), 'cart close');
    } else if (mine) {
      ok(await rp.db.update(T.carts, { id: Number(mine.id), status: { in: OPEN } }, fields, NO_PAGES), 'cart update');
      return;
    } else if (latestOpen) {
      ok(await rp.db.update(T.carts, { id: Number(latestOpen.id), status: { in: OPEN } }, shared, NO_PAGES), 'cart update');
      return;
    }
    // Just paid (the thank-you page, a second look at checkout): no new cart, so no reminder after paying.
    if (latest && PAID.includes(String(latest.status)) && (Number(latest.order_id) || 0) > 0 && now - (toMs(latest.paid_at) || toMs(latest.updated)) < DAY) return;
    ok(await rp.db.insert(T.carts, {
      ...fields, token_hash: '', unsub: false, emails_sent: 0, next_template: 0, created: sqlDate(now), order_id: 0, order_cents: 0, gen_coupon: '',
    }, NO_PAGES), 'cart insert');
    // Wake the scheduler shortly after the cutoff.
    await require('./tick.js').wake(rp, (conf.cutoff + 1) * 60);
  } catch (e) {
    await rp.log('capture failed: ' + errText(e), 'warning');
  }
}

module.exports = { register: (rp) => rp.addAction('rpshop_checkout_captured', (p) => onCaptured(rp, p), 10, 1), clean };
