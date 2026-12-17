// rpshop_order_paid (from rp-shop): stop reminders. The cart with the order's _rps_session, else open carts of the
// same billing email from the last 30 days (max 5). Recovered = a reminder was sent before payment; else completed.
const { T, OPEN, withTable } = require('./store.js');
const { EMAIL_RE, SESSION_RE, sqlDate, rowsOf, ok, errText, firedBy } = require('./util.js');

async function onPaid(rp, orderId) {
  if (firedBy(rp) !== 'rp-shop') return;
  const id = Number(orderId);
  if (!(id > 0)) return;
  try {
    // One meta read for the order (the SDK loads all its meta at once).
    const session = String((await rp.getPostMeta(id, '_rps_session')) || '');
    const email = String((await rp.getPostMeta(id, '_billing_email')) || '').toLowerCase();
    const cents = Math.round((Number(await rp.getPostMeta(id, '_order_total')) || 0) * 100);
    let rows = [];
    if (SESSION_RE.test(session)) rows = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { session, status: { in: OPEN } }, { limit: 1 })), 'cart by session');
    if (!rows.length && EMAIL_RE.test(email)) {
      rows = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { email, status: { in: OPEN }, created: { '>=': sqlDate(Date.now() - 30 * 86400000) } }, { orderBy: 'updated', order: 'desc', limit: 5 })), 'carts by email');
    }
    if (!rows.length) return;
    const now = sqlDate(Date.now());
    // updated + paid_at: capture.js skips a new cart for 24 h after payment; stats count recoveries by paid_at.
    const ops = rows.map((c) => ({
      op: 'db_update', table: T.carts, where: { id: Number(c.id), status: { in: OPEN } },
      set: { status: (Number(c.emails_sent) || 0) > 0 ? 'recovered' : 'completed', order_id: id, order_cents: cents, updated: now, paid_at: now },
      affects_pages: false,
    }));
    ok(await rp.db.transaction(ops), 'mark carts paid');
  } catch (e) {
    await rp.log('order #' + id + ': carts not updated: ' + errText(e), 'warning');
  }
}

module.exports = { register: (rp) => rp.addAction('rpshop_order_paid', (orderId) => onPaid(rp, orderId), 10, 1) };
