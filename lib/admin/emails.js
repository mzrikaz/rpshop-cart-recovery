// Emails tab: template list, edit form (?tpl=<id>), save and "Send test to me". POST checked by the caller (cap) and
// the core (nonce). Body HTML kses-sanitised on save and again at send.
const { T } = require('../store.js');
const { ok, errText } = require('../util.js');
const templates = require('../templates.js');
const mail = require('../mail.js');
const links = require('../links.js');
const ui = require('./ui.js');

const UNITS = [['1', 'minutes'], ['60', 'hours'], ['1440', 'days']];
const HELP = '{{customer.firstname}}, {{customer.lastname}}, {{customer.fullname}}, {{cart.product.names}}, {{cart.product.table}}, {{cart.checkout_url}}, {{cart.coupon_code}}, {{cart.unsubscribe}}, {{site.title}}, {{site.url}}. Without {{cart.checkout_url}} a "Complete your order" button is added. An unsubscribe link is always added at the bottom.';

function splitDelay(min) {
  if (min > 0 && min % 1440 === 0) return [min / 1440, '1440'];
  if (min > 0 && min % 60 === 0) return [min / 60, '60'];
  return [min, '1'];
}

function list(rp, all) {
  const e = rp.esc;
  if (!all.length) return '<div class="rp-empty"><h2>' + e('No reminder emails') + '</h2><p>' + e('No reminders are set up, so none are sent. The default reminders are added when the plugin is first activated.') + '</p></div>';
  const rows = all.map((t) => {
    const [n, u] = splitDelay(t.delay_minutes);
    const delay = n + ' ' + (UNITS.find((x) => x[0] === u) || UNITS[0])[1];
    const coupon = t.coupon.enabled ? (t.coupon.type === 'percent' ? t.coupon.amount + '%' : String(t.coupon.amount)) + ', ' + t.coupon.expiry_days + ' days' + (t.coupon.free_shipping ? ', free shipping' : '') : 'None';
    return '<tr><td class="column-primary" data-colname="' + e('Name') + '"><strong><a class="row-title" href="' + e(ui.url(rp, 'tab=emails&tpl=' + t.id)) + '">' + e(t.name || 'Reminder') + '</a></strong><div class="row-actions"><span class="edit"><a href="' + e(ui.url(rp, 'tab=emails&tpl=' + t.id)) + '">' + e('Edit') + '</a></span></div></td>' +
      '<td data-colname="' + e('Subject') + '">' + e(t.subject) + '</td><td data-colname="' + e('Sent after') + '">' + e(delay) + '</td><td data-colname="' + e('Status') + '"><span class="rp-pill ' + (t.enabled ? 'rp-pill-success' : '') + '">' + e(t.enabled ? 'On' : 'Off') + '</span></td><td data-colname="' + e('Coupon') + '">' + e(coupon) + '</td></tr>';
  }).join('');
  return '<p>' + e('Reminders go out in this order, each the set time after the checkout was abandoned.') + '</p><table class="wp-list-table widefat striped"><thead><tr><th scope="col" class="column-primary">' + e('Name') + '</th><th scope="col">' + e('Subject') + '</th><th scope="col">' + e('Sent after') + '</th><th scope="col">' + e('Status') + '</th><th scope="col">' + e('Coupon') + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
}

function form(rp, t, over) {
  const e = rp.esc;
  const v = over ? { ...t, ...over } : t;
  const [n, u] = splitDelay(v.delay_minutes);
  const c = v.coupon;
  return '<p><a href="' + e(ui.url(rp, 'tab=emails')) + '">' + e('Back to all emails') + '</a></p><form method="post"><input type="hidden" name="tpl" value="' + e(String(t.id)) + '">' + ui.table([
    ui.text(rp, 'rpscr-name', 'name', 'Name', v.name, { maxlength: 200 }),
    ui.check(rp, 'rpscr-enabled', 'enabled', 'Status', v.enabled, 'Send this reminder'),
    ui.text(rp, 'rpscr-subject', 'subject', 'Subject', v.subject, { maxlength: 300, help: 'Placeholders work here too, for example {{customer.firstname}}.' }),
    ui.row(rp, 'rpscr-body', 'Message', '<textarea class="large-text code" rows="14" id="rpscr-body" name="body" maxlength="50000" aria-describedby="rpscr-body-desc">' + e(v.body) + '</textarea>', 'HTML allowed (no scripts or styles). Placeholders: ' + HELP),
    ui.row(rp, 'rpscr-delay', 'Send after', '<input type="number" class="small-text" id="rpscr-delay" name="delay" min="0" max="999" step="1" aria-describedby="rpscr-delay-desc" value="' + e(String(n)) + '"> <label class="screen-reader-text" for="rpscr-unit">' + e('Unit') + '</label>' + ui.select(rp, 'rpscr-unit', 'unit', u, UNITS), 'Counted from the moment the checkout was abandoned.'),
    ui.check(rp, 'rpscr-coupon', 'coupon_enabled', 'Coupon', c.enabled, 'Add a one-use coupon for this shopper', 'Each email gets its own code, only for the shopper\'s email address, used once.'),
    ui.row(rp, 'rpscr-ctype', 'Discount type', ui.select(rp, 'rpscr-ctype', 'coupon_type', c.type, [['percent', 'Percentage discount'], ['fixed_cart', 'Fixed cart discount']])),
    ui.text(rp, 'rpscr-camount', 'coupon_amount', 'Amount', c.amount, { type: 'number', small: true, min: 0, step: '0.01' }),
    ui.text(rp, 'rpscr-cexpiry', 'coupon_expiry', 'Expires after (days)', c.expiry_days, { type: 'number', small: true, min: 1, max: 30 }),
    ui.check(rp, 'rpscr-cship', 'coupon_free_shipping', 'Free shipping', c.free_shipping, 'The coupon also gives free shipping', 'Works when your free shipping method accepts coupons.'),
  ]) + '<p class="submit"><button type="submit" name="action" value="save" class="button button-primary">' + e('Save changes') + '</button> <button type="submit" name="action" value="test" class="button">' + e('Send test to me') + '</button></p></form>';
}

// Posted values -> {values} or {error}.
function read(post) {
  const delay = Number(ui.one(post, 'delay', 5));
  const unit = Number(ui.one(post, 'unit', 5));
  const amount = Number(ui.one(post, 'coupon_amount', 12));
  const expiry = Number(ui.one(post, 'coupon_expiry', 3));
  const type = ui.one(post, 'coupon_type', 20);
  const v = {
    name: ui.one(post, 'name', 200), subject: ui.one(post, 'subject', 300).replace(/[\r\n]+/g, ' '), body: String(post.body === undefined || Array.isArray(post.body) ? '' : post.body).slice(0, 50000),
    enabled: ui.on(post, 'enabled'),
    coupon: { enabled: ui.on(post, 'coupon_enabled'), type: templates.COUPON_TYPES.includes(type) ? type : 'percent', amount: isFinite(amount) ? Math.round(amount * 100) / 100 : 0, expiry_days: Number.isInteger(expiry) ? expiry : 0, free_shipping: ui.on(post, 'coupon_free_shipping') },
  };
  if (!Number.isInteger(delay) || delay < 0 || delay > 999 || ![1, 60, 1440].includes(unit)) return { error: 'Enter a whole number from 0 to 999 for "Send after".', values: v };
  v.delay_minutes = delay * unit;
  if (!v.name) return { error: 'Give the email a name.', values: v };
  if (!v.subject) return { error: 'Write a subject.', values: v };
  if (!v.body.trim()) return { error: 'Write a message.', values: v };
  if (v.coupon.enabled && (!(v.coupon.amount > 0) || (v.coupon.type === 'percent' && v.coupon.amount > 100))) return { error: 'Enter a coupon amount above 0 (at most 100 for a percentage).', values: v };
  if (v.coupon.expiry_days < 1 || v.coupon.expiry_days > 30) return { error: 'The coupon must expire after 1 to 30 days.', values: v };
  return { values: v };
}

async function testSend(rp, t) {
  const me = Number(((rp.context() || {}).user || {}).id) || 0;
  const rl = await rp.rateLimit('rpscr-test:' + me, 10, 3600);
  if (rl && rl.allowed === false) return { type: 'error', text: 'Too many test emails. Try again in an hour.' };
  const profile = await rp.api('GET', '/wp/v2/users/me?context=edit');
  const to = String((profile && profile.email) || '');
  if (!to) return { type: 'error', text: 'Your email address could not be read, so no test was sent.' };
  const site = links.site(rp);
  const sample = { items: [{ product_id: 0, name: 'Sample product', qty: 1, unit_cents: 1000 }], page: '/checkout/' };
  const msg = await mail.build(rp, t, sample, { first: String((profile && profile.first_name) || 'Test'), last: String((profile && profile.last_name) || ''), currency: '', checkout: site.origin + '/checkout/', unsub: site.url, coupon: t.coupon.enabled ? 'SAMPLE24' : '', site: site.name, siteUrl: site.url });
  await rp.sendMail(to, '[Test] ' + msg.subject, msg.text, undefined, { html: msg.html });
  return { type: 'success', text: 'Test email sent to your address.' };
}

// -> {flash, over}
async function save(rp, post) {
  const id = Number(ui.one(post, 'tpl', 12)) || 0;
  const all = await templates.list(rp);
  const t = all.find((x) => x.id === id);
  if (!t) return { flash: { type: 'error', text: 'That email no longer exists.' } };
  const r = read(post);
  if (r.error) return { flash: { type: 'error', text: r.error + ' Nothing was saved.' }, over: r.values };
  const v = r.values;
  // URL placeholders kept through kses (href="{{cart.checkout_url}}").
  v.body = await mail.ksesKeep(rp, v.body);
  if (ui.one(post, 'action', 10) === 'test') {
    try {
      return { flash: await testSend(rp, { ...t, ...v }), over: v };
    } catch (e) {
      await rp.log('test email failed: ' + errText(e), 'warning');
      return { flash: { type: 'error', text: 'The test email could not be sent. See Tools › Logs.' }, over: v };
    }
  }
  ok(await rp.db.update(T.templates, { id }, { name: v.name, subject: v.subject, body: v.body, delay_minutes: v.delay_minutes, enabled: v.enabled, coupon: v.coupon }), 'save template');
  return { flash: { type: 'success', text: 'Email saved.' } };
}

async function render(rp, get, over) {
  const all = await templates.list(rp);
  const id = Number(get.tpl) || 0;
  const t = id ? all.find((x) => x.id === id) : null;
  if (id && !t) return '<div class="notice notice-error"><p>' + rp.esc('That email no longer exists.') + '</p></div>' + list(rp, all);
  return t ? form(rp, t, over) : list(rp, all);
}

module.exports = { render, save, read };
