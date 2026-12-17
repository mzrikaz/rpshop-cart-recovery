// Own tables and settings. Tables are created on activation and again when a call finds one missing (an update
// may not run activation), as rp-shop's order notes. Names have no rp_ prefix (core-reserved); the core keeps
// plugin tables apart per plugin.
const { ok, errText } = require('./util.js');

const T = { carts: 'carts', templates: 'templates', unsubscribes: 'unsubscribes', sent: 'sent_log', coupons: 'coupons' };

// Statuses: active (checkout open), abandoned (past the cutoff), recovered (paid after a reminder),
// completed (paid, no reminder sent: not counted as recovered), lost (all reminders sent + 7 days).
const STATUSES = ['active', 'abandoned', 'recovered', 'completed', 'lost'];
const OPEN = ['active', 'abandoned'];

const SCHEMA = {
  [T.carts]: [{
    session: 'string', email: 'string', email_hash: 'string', first_name: 'string', last_name: 'string', country: 'string', items: 'json',
    total_cents: 'int', currency: 'string', coupon_code: 'string', page: 'string', status: 'string', token_hash: 'string',
    unsub: 'bool', emails_sent: 'int', last_email_at: 'datetime', next_template: 'int', created: 'datetime', updated: 'datetime',
    order_id: 'int', order_cents: 'int', abandoned_at: 'datetime', due_at: 'datetime', gen_coupon: 'string', paid_at: 'datetime',
  }, ['session', 'email', 'email_hash', 'status', 'token_hash', 'updated', 'created', 'due_at', 'abandoned_at', 'paid_at']],
  [T.templates]: [{ name: 'string', subject: 'string', body: 'text', delay_minutes: 'int', enabled: 'bool', coupon: 'json', position: 'int' }, ['position']],
  [T.unsubscribes]: [{ email_hash: 'string', created: 'datetime' }, ['email_hash']],
  // coupon_id: id in `coupons` (0 = none).
  [T.sent]: [{ cart_id: 'int', template_id: 'int', sent_at: 'datetime', coupon_code: 'string', coupon_id: 'int', coupon_expires: 'int' }, ['cart_id', 'sent_at', 'coupon_id']],
  // Reminder coupons. code: no unique index in the table API; coupon.create checks after insert. percent: for type
  // percent (2 decimals), amount_cents: for fixed_cart.
  [T.coupons]: [{
    code: 'string', cart_id: 'int', email_hash: 'string', type: 'string', amount_cents: 'int', percent: 'float', free_shipping: 'bool',
    expires: 'datetime', used: 'bool', order_id: 'int', created: 'datetime',
  }, ['code', 'cart_id', 'expires', 'used', 'created']],
};

async function ensure(rp, name) {
  const [cols, idx] = SCHEMA[name];
  ok(await rp.db.createTable(name, cols, idx), 'create table ' + name);
}
async function ensureAll(rp) {
  for (const name of Object.keys(SCHEMA)) await ensure(rp, name);
}

// Run op; on an error result, create the table and try once more.
async function withTable(rp, name, op) {
  const r = await op();
  if (!(r && r.error)) return r;
  await rp.log('table ' + name + ': ' + errText({ message: JSON.stringify(r.error) }).slice(0, 200) + ' (creating it and retrying)', 'warning');
  await ensure(rp, name);
  return op();
}

const OPT = { enabled: 'rpshop_cart_recovery_enabled', cutoff: 'rpshop_cart_recovery_cutoff', imported: 'rpshop_cart_recovery_imported', sign: 'rpshop_cart_recovery_sign' };

// enabled: on unless saved as off. cutoff: minutes without changes before a checkout counts as abandoned (5..240).
async function settings(rp) {
  const [en, cut] = [await rp.getOption(OPT.enabled), await rp.getOption(OPT.cutoff)];
  const n = Number(cut);
  return { enabled: !(en === '0' || en === 0 || en === false || en === 'no'), cutoff: Number.isInteger(n) && n >= 5 && n <= 240 ? n : 15 };
}

// HMAC key for unsubscribe links, made once (never shown). make: only from activation or background jobs, never on
// a visitor's request (an option write empties the page cache); missing there = '' (links refused).
async function signKey(rp, make = false) {
  let k = await rp.getOption(OPT.sign);
  if (typeof k !== 'string' || k.length < 40) {
    if (!make) return '';
    k = rp.randomToken(32);
    await rp.updateOption(OPT.sign, k);
  }
  return k;
}

module.exports = { T, STATUSES, OPEN, ensureAll, withTable, settings, signKey, OPT };
