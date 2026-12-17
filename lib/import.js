// One-time import on activation (option rpshop_cart_recovery_imported): CartFlows' Cart Abandonment Recovery email
// templates (old tables, read only) or, without them, three default reminders. Imported text is data: HTML goes
// through kses, nothing is run. The summary (names, delays, switches, coupon settings, placeholders, meta keys; no
// customer data) is kept in the option and shown on the Settings tab.
const { T, OPT, withTable } = require('./store.js');
const { rowsOf, ok, errText } = require('./util.js');
const { MAX } = require('./templates.js');
const { ksesKeep } = require('./mail.js');

const OLD = 'cartflows_ca_email_templates';
const OLD_META = 'cartflows_ca_email_templates_meta';
const UNIT = { MINUTE: 1, HOUR: 60, DAY: 1440 };
const on = (v) => v === 'on' || v === 'yes' || v === '1' || v === 1 || v === true;

const DEFAULTS = [
  { name: 'First reminder', delay: 60, subject: 'You left something in your order', body: '<p>Hi {{customer.firstname}},</p><p>You started an order for {{cart.product.names}} but did not finish it. Your details are saved, so it only takes a moment.</p><p><a href="{{cart.checkout_url}}">Complete your order</a></p><p>Thank you,<br>{{site.title}}</p>' },
  { name: 'Second reminder', delay: 1440, subject: 'Your order is still waiting', body: '<p>Hi {{customer.firstname}},</p><p>Your order for {{cart.product.names}} is still waiting for you. If something went wrong at checkout, just reply to this email and we will help.</p><p><a href="{{cart.checkout_url}}">Complete your order</a></p><p>{{site.title}}</p>' },
  { name: 'Last reminder', delay: 4320, subject: 'A last reminder about your order', body: '<p>Hi {{customer.firstname}},</p><p>This is our last reminder about your order for {{cart.product.names}}. We will not email you about it again.</p><p><a href="{{cart.checkout_url}}">Complete your order</a></p><p>{{site.title}}</p>' },
];

const placeholders = (text) => [...new Set((String(text).match(/\{\{\s*[A-Za-z0-9_.]+\s*\}\}/g) || []).map((m) => m.replace(/\s+/g, '')))].slice(0, 30);

// CartFlows' per-template coupon meta -> our coupon settings. Expiry: number + hours|days (0 = none -> 30 days max).
function couponFrom(m) {
  const n = Number(m.coupon_expiry_date) || 0;
  const days = n <= 0 ? 30 : String(m.coupon_expiry_type || '').toLowerCase().startsWith('hour') ? Math.ceil(n / 24) : n;
  const amount = Number(m.coupon_amount);
  return {
    enabled: on(m.override_global_coupon) && isFinite(amount) && amount > 0,
    type: m.discount_type === 'fixed_cart' ? 'fixed_cart' : 'percent',
    amount: isFinite(amount) && amount > 0 ? amount : 0,
    expiry_days: Math.max(1, Math.min(30, days)),
    free_shipping: on(m.free_shipping_coupon),
  };
}

async function fromCartflows(rp) {
  const r = await rp.db.select(OLD, {}, { orderBy: 'id', order: 'asc', limit: MAX });
  if (r && r.error) return null;
  const rows = r.rows || [];
  if (!rows.length) return null;
  const ids = rows.map((x) => Number(x.id));
  const metaRows = rowsOf(await rp.db.select(OLD_META, { email_template_id: { in: ids } }, { limit: 1000 }), 'old template meta');
  const meta = {};
  const keys = new Set();
  for (const m of metaRows) {
    keys.add(String(m.meta_key));
    (meta[m.email_template_id] = meta[m.email_template_id] || {})[String(m.meta_key)] = String(m.meta_value);
  }
  const out = [];
  for (const [i, x] of rows.entries()) {
    out.push({
      name: String(x.template_name || 'Reminder').slice(0, 200),
      subject: String(x.email_subject || '').replace(/[\r\n]+/g, ' ').slice(0, 300),
      // URL placeholders kept through kses (href="{{cart.checkout_url}}").
      body: await ksesKeep(rp, String(x.email_body || '').slice(0, 50000)),
      delay_minutes: Math.max(0, (Number(x.frequency) || 0) * (UNIT[String(x.frequency_unit || '').toUpperCase()] || 60)),
      enabled: on(x.is_activated),
      coupon: couponFrom(meta[x.id] || {}),
      position: i + 1,
    });
  }
  return { source: 'cartflows', templates: out, meta_keys: [...keys].slice(0, 50) };
}

async function run(rp) {
  if (await rp.getOption(OPT.imported)) return;
  try {
    const have = await withTable(rp, T.templates, () => rp.db.count(T.templates, {}));
    let got = Number(ok(have, 'count templates').value) > 0 ? { source: 'existing', templates: [], meta_keys: [] } : await fromCartflows(rp);
    if (!got) {
      got = { source: 'defaults', meta_keys: [], templates: DEFAULTS.map((d, i) => ({ name: d.name, subject: d.subject, body: d.body, delay_minutes: d.delay, enabled: true, coupon: { enabled: false, type: 'percent', amount: 0, expiry_days: 7, free_shipping: false }, position: i + 1 })) };
    }
    if (got.templates.length) ok(await rp.db.transaction(got.templates.map((row) => ({ op: 'db_insert', table: T.templates, row }))), 'insert templates');
    await rp.updateOption(OPT.imported, {
      at: new Date().toISOString(),
      source: got.source,
      meta_keys: got.meta_keys,
      templates: got.templates.map((t) => ({ name: t.name, delay_minutes: t.delay_minutes, enabled: t.enabled, coupon: t.coupon, placeholders: placeholders(t.subject + ' ' + t.body) })),
    });
  } catch (e) {
    // Not marked done: the next activation tries again.
    await rp.log('template import failed: ' + errText(e), 'error');
  }
}

module.exports = { run, placeholders };
