// One-use reminder coupons in the own table `coupons` (no shop_coupon posts, no REST). rp-shop asks for codes it
// doesn't have through filter rpshop_coupon_lookup and reports a paid use through action rpshop_coupon_used.
// Codes: 10 chars A-Z2-9, stored uppercase, so an uppercase exact match is the case-insensitive match.
const { T, withTable } = require('./store.js');
const { EMAIL_RE, NO_PAGES, code, sqlDate, toMs, rowsOf, ok, errText, firedBy } = require('./util.js');

const SLUG = 'rpshop-cart-recovery';
const CODE_RE = /^[A-Z2-9]{10}$/;
const LEN = 10;
const TRIES = 3;
const isOn = (v) => v === true || v === 1 || v === '1';

// c: template coupon settings; cart: carts row. -> {id, code, expires (unix s)} or null (no coupon in this template).
async function create(rp, c, cart) {
  if (!c || !c.enabled || !(c.amount > 0)) return null;
  const now = Date.now();
  const expiresMs = now + c.expiry_days * 86400000;
  const pct = c.type !== 'fixed_cart';
  const base = {
    cart_id: Number(cart.id), email_hash: String(cart.email_hash || ''), type: pct ? 'percent' : 'fixed_cart',
    amount_cents: pct ? 0 : Math.round(c.amount * 100), percent: pct ? Math.min(100, Math.round(c.amount * 100) / 100) : 0,
    free_shipping: !!c.free_shipping, expires: sqlDate(expiresMs), used: false, order_id: 0, created: sqlDate(now),
  };
  // The table API has no unique index: insert, then make sure the code is the only one; on a clash drop ours and
  // retry with a new code (34^10 codes: a clash is practically never seen). Bounded: 3 tries.
  for (let i = 0; i < TRIES; i++) {
    const theCode = code(LEN);
    const ins = ok(await withTable(rp, T.coupons, () => rp.db.insert(T.coupons, { ...base, code: theCode }, NO_PAGES)), 'coupon insert');
    const id = Number(ins && ins.id);
    if (!(id > 0)) throw new Error('coupon insert returned no id');
    const same = Number(ok(await rp.db.count(T.coupons, { code: theCode }), 'coupon count').value) || 0;
    if (same === 1) return { id, code: theCode, expires: Math.floor(expiresMs / 1000) };
    ok(await rp.db.delete(T.coupons, { id }, NO_PAGES), 'coupon clash undo');
  }
  throw new Error('no free coupon code after ' + TRIES + ' tries');
}

// Unused coupon removed (send failed or the claim was lost). true when gone.
async function remove(rp, id) {
  if (!(Number(id) > 0)) return true;
  try {
    ok(await rp.db.delete(T.coupons, { id: Number(id), used: false }, NO_PAGES), 'coupon delete');
    return true;
  } catch (e) {
    await rp.log('coupon #' + Number(id) + ' not deleted: ' + errText(e), 'warning');
    return false;
  }
}

const decimal = (cents) => (Math.max(0, Number(cents) || 0) / 100).toFixed(2);

// filter rpshop_coupon_lookup (null, code): rp-shop only, and only for codes it has no shop_coupon post for.
// Calls: one coupon select, one cart select (the allowed email). Visitor-typed code: shape-checked first.
async function lookup(rp, value, typed) {
  if (value || firedBy(rp) !== 'rp-shop') return value;
  const want = String(typed || '').trim().toUpperCase();
  if (!CODE_RE.test(want)) return value;
  try {
    const row = rowsOf(await withTable(rp, T.coupons, () => rp.db.select(T.coupons, { code: want }, { limit: 1 })), 'coupon lookup')[0];
    if (!row || String(row.code) !== want) return value;
    const cart = rowsOf(await rp.db.select(T.carts, { id: Number(row.cart_id) }, { limit: 1 }), 'coupon cart')[0];
    const email = cart ? String(cart.email || '').toLowerCase() : '';
    // No cart (deleted) or no valid address: the coupon can't be bound to anyone, so it doesn't exist.
    if (!EMAIL_RE.test(email)) return value;
    const pct = String(row.type) === 'percent';
    const amount = pct ? (Math.round((Number(row.percent) || 0) * 100) / 100).toFixed(2) : decimal(row.amount_cents);
    if (!(Number(amount) > 0)) return value;
    return {
      code: want,
      discount_type: pct ? 'percent' : 'fixed_cart',
      amount,
      expires: Math.floor(toMs(row.expires) / 1000) || 1,
      usage_limit: 1,
      usage_count: isOn(row.used) ? 1 : 0,
      email_restrictions: [email],
      individual_use: true,
      free_shipping: isOn(row.free_shipping),
      source: SLUG,
    };
  } catch (e) {
    await rp.log('coupon lookup failed: ' + errText(e), 'warning');
    return value;
  }
}

// action rpshop_coupon_used ({code, order_id, source}): rp-shop after a paid order. Compare-and-set: only an unused
// coupon is marked (a repeat or a race changes nothing).
async function used(rp, info) {
  if (firedBy(rp) !== 'rp-shop' || !info || typeof info !== 'object' || info.source !== SLUG) return;
  const want = String(info.code || '').trim().toUpperCase();
  const orderId = Number(info.order_id);
  if (!CODE_RE.test(want) || !(Number.isInteger(orderId) && orderId > 0)) return;
  try {
    ok(await withTable(rp, T.coupons, () => rp.db.update(T.coupons, { code: want, used: false }, { used: true, order_id: orderId }, NO_PAGES)), 'coupon used');
  } catch (e) {
    await rp.log('order #' + orderId + ': coupon use not recorded: ' + errText(e), 'warning');
  }
}

// Scheduler cleanup: expired unused coupons, then every coupon older than 30 days. Bounded: 200 rows each per run.
async function cleanup(rp, now) {
  const LIMIT = 200;
  const ids = async (where, what) => rowsOf(await withTable(rp, T.coupons, () => rp.db.select(T.coupons, where, { orderBy: 'id', order: 'asc', limit: LIMIT })), what).map((r) => Number(r.id));
  const expired = await ids({ used: false, expires: { '<': sqlDate(now) } }, 'expired coupons');
  if (expired.length) ok(await rp.db.delete(T.coupons, { id: { in: expired }, used: false }, NO_PAGES), 'delete expired coupons');
  const old = await ids({ created: { '<': sqlDate(now - 30 * 86400000) } }, 'old coupons');
  if (old.length) ok(await rp.db.delete(T.coupons, { id: { in: old } }, NO_PAGES), 'delete old coupons');
  return expired.length + old.length;
}

module.exports = {
  register: (rp) => {
    rp.addFilter('rpshop_coupon_lookup', (v, c) => lookup(rp, v, c), 10, 2);
    rp.addAction('rpshop_coupon_used', (info) => used(rp, info), 10, 1);
  },
  create, remove, cleanup, lookup, used, CODE_RE,
};
