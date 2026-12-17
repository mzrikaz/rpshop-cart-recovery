// Reminder email templates (own table). Coupon settings: {enabled, type percent|fixed_cart, amount, expiry_days 1..30,
// free_shipping}. At most MAX templates (bounded lists everywhere).
const { T, withTable } = require('./store.js');
const { rowsOf, json, int } = require('./util.js');

const MAX = 10;
const COUPON_TYPES = ['percent', 'fixed_cart'];

function coupon(v) {
  const c = json(v, {});
  const amount = Number(c.amount);
  return {
    enabled: c.enabled === true,
    type: COUPON_TYPES.includes(c.type) ? c.type : 'percent',
    amount: isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0,
    expiry_days: int(c.expiry_days, 1, 30, 7),
    free_shipping: c.free_shipping === true,
  };
}

function shape(r) {
  return {
    id: Number(r.id),
    name: String(r.name || ''),
    subject: String(r.subject || ''),
    body: String(r.body || ''),
    delay_minutes: Math.max(0, Number(r.delay_minutes) || 0),
    enabled: r.enabled === true || r.enabled === 1 || r.enabled === '1',
    coupon: coupon(r.coupon),
    position: Number(r.position) || 0,
  };
}

// All templates by position (ties by id), one query.
async function list(rp) {
  const rows = rowsOf(await withTable(rp, T.templates, () => rp.db.select(T.templates, {}, { orderBy: 'position', order: 'asc', limit: MAX * 2 })), 'templates');
  return rows.map(shape).sort((a, b) => a.position - b.position || a.id - b.id).slice(0, MAX);
}

// Next template to send: the first enabled one at or after position `from`.
const next = (all, from) => all.find((t) => t.enabled && t.position >= from) || null;

module.exports = { list, next, shape, coupon, MAX, COUPON_TYPES };
