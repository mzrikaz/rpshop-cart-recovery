// Queue job rpshop_cart_recovery_send [cartId, templateId]: re-reads the cart and template, prepares the coupon,
// claims the send with a compare-and-set (status, emails_sent and next_template unchanged since read, expect 1,
// plus the sent_log row, in one transaction), then mails. Lost claim: the coupon is deleted, nothing sent.
// Mail refused: the claim is undone and the job throws (the queue retries).
const { T, withTable, settings } = require('./store.js');
const { NO_PAGES, EMAIL_RE, sqlDate, toMs, rowsOf, ok, errText, firedBy } = require('./util.js');
const templates = require('./templates.js');
const coupon = require('./coupon.js');
const mail = require('./mail.js');
const links = require('./links.js');

async function prepare(rp, cartId, tplId) {
  const conf = await settings(rp);
  if (!conf.enabled) return null;
  const cart = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { id: Number(cartId) }, { limit: 1 })), 'cart')[0];
  if (!cart || cart.status !== 'abandoned' || cart.unsub === true || cart.unsub === 1 || cart.unsub === '1' || !EMAIL_RE.test(String(cart.email))) return null;
  const all = await templates.list(rp);
  const tpl = all.find((t) => t.id === Number(tplId));
  // Still the next reminder for this cart (templates may have changed since the job was queued).
  if (!tpl || templates.next(all, Number(cart.next_template) || 0) !== tpl) return null;
  // Never before its time, whoever queued the job (tick.due checks it too).
  if (Date.now() < (toMs(cart.abandoned_at) || toMs(cart.updated)) + tpl.delay_minutes * 60000) return null;
  const emailHash = String(cart.email_hash || '') || (await rp.hash('sha256', String(cart.email)));
  if (rowsOf(await withTable(rp, T.unsubscribes, () => rp.db.select(T.unsubscribes, { email_hash: emailHash }, { limit: 1 })), 'unsubscribe check').length) return null;
  return { cart, tpl, all, emailHash };
}

// A coupon that can't be made never blocks the reminder: logged, sent without one.
async function makeCoupon(rp, tpl, cart) {
  try {
    return await coupon.create(rp, tpl.coupon, cart);
  } catch (e) {
    await rp.log('cart #' + Number(cart.id) + ': reminder coupon not created, sending without it: ' + errText(e), 'error');
    return null;
  }
}

async function run(rp, cartId, tplId) {
  // Jobs are queued by tick, which may itself run in rp-shop's context (see tick.js); others are refused + logged.
  const by = firedBy(rp);
  if (by && by !== 'rpshop-cart-recovery' && by !== 'rp-shop') {
    await rp.log('reminder job refused (fired by ' + by.slice(0, 60) + ')', 'warning');
    return;
  }
  const p = await prepare(rp, cartId, tplId);
  if (!p) return;
  const { cart, tpl, all, emailHash } = p;
  const now = Date.now();
  const id = Number(cart.id);
  const token = await links.restoreToken(rp, cart);
  const tokenHash = await rp.hash('sha256', token);
  const made = await makeCoupon(rp, tpl, cart);
  const nextT = templates.next(all, tpl.position + 1);
  const sent = Number(cart.emails_sent) || 0;
  const from = Number(cart.next_template) || 0;
  const set = {
    emails_sent: sent + 1, next_template: tpl.position + 1, last_email_at: sqlDate(now), token_hash: tokenHash,
    gen_coupon: made ? made.code : String(cart.gen_coupon || ''),
    due_at: sqlDate(nextT ? (toMs(cart.abandoned_at) || now) + nextT.delay_minutes * 60000 : now + 7 * 86400000),
  };
  const claim = await rp.db.transaction([
    { op: 'db_update', table: T.carts, where: { id, status: 'abandoned', emails_sent: sent, next_template: from }, set, expect: 1, affects_pages: false },
    { op: 'db_insert', table: T.sent, row: { cart_id: id, template_id: tpl.id, sent_at: sqlDate(now), coupon_code: made ? made.code : '', coupon_id: made ? made.id : 0, coupon_expires: made ? made.expires : 0 }, affects_pages: false },
  ]);
  if (claim && claim.error) {
    if (made) await coupon.remove(rp, made.id);
    return;
  }
  const site = links.site(rp);
  try {
    const msg = await mail.build(rp, tpl, cart, {
      first: String(cart.first_name || ''), last: String(cart.last_name || ''), currency: String(cart.currency || ''),
      checkout: links.checkoutUrl(rp, String(cart.page || ''), token), unsub: await links.unsubUrl(rp, emailHash),
      coupon: made ? made.code : '', site: site.name, siteUrl: site.url,
    });
    await rp.sendMail(String(cart.email), msg.subject, msg.text, undefined, { html: msg.html });
  } catch (e) {
    // Undo the claim (every field it set) so the retry can send; the coupon goes too (a new one is made on retry).
    const sentRow = ((claim && claim.results) || [])[1] || {};
    // Dates written back in the table's own format (the read may come back as ISO text).
    const back = (v) => (toMs(v) ? sqlDate(toMs(v)) : null);
    const undo = { emails_sent: sent, next_template: from, last_email_at: back(cart.last_email_at), token_hash: String(cart.token_hash || ''), gen_coupon: String(cart.gen_coupon || ''), due_at: back(cart.due_at) };
    try {
      ok(await rp.db.update(T.carts, { id, emails_sent: sent + 1, next_template: tpl.position + 1 }, undo, NO_PAGES), 'undo claim');
      if (sentRow.id) ok(await rp.db.delete(T.sent, { id: Number(sentRow.id) }, NO_PAGES), 'undo log');
    } catch (u) {
      await rp.log('cart #' + id + ': claim not undone, this reminder is skipped: ' + errText(u), 'error');
    }
    if (made) await coupon.remove(rp, made.id);
    throw new Error('reminder for cart #' + id + ' not sent: ' + errText(e));
  }
}

module.exports = {
  register: (rp) => rp.addAction('rpshop_cart_recovery_send', async (cartId, tplId) => {
    try {
      await run(rp, cartId, tplId);
    } catch (e) {
      await rp.log(errText(e), 'warning');
      throw e;
    }
  }, 10, 2),
  run,
};
