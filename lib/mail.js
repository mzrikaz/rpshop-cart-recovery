// Reminder email: template (CartFlows placeholder names, so imported templates work) -> subject, HTML, text.
// Body HTML is kses-sanitised at send time; every value put in is escaped. URL placeholders are swapped for inert
// https stand-ins before kses (so href="{{cart.checkout_url}}" survives) and replaced after.
const { json } = require('./util.js');

// Stand-ins use the reserved .invalid domain: never fetched, only swapped back below.
const URL_MARK = { '{{cart.checkout_url}}': 'https://rpscr-checkout.invalid/', '{{site.url}}': 'https://rpscr-site.invalid/' };

// Placeholder URLs -> stand-ins before kses, and back after (kses drops href values it can't parse as a URL).
const protectUrls = (html) => Object.entries(URL_MARK).reduce((s, [ph, mark]) => s.split(ph).join(mark), String(html));
const restoreUrls = (html) => Object.entries(URL_MARK).reduce((s, [ph, mark]) => s.split(mark).join(ph), String(html));
// kses with the URL placeholders kept: every kses of template HTML (import, admin save, send) goes through this.
const ksesKeep = async (rp, html) => restoreUrls(await rp.kses(protectUrls(norm(html))));

function money(cents, currency) {
  const n = (Math.max(0, Number(cents) || 0) / 100).toFixed(2);
  return (currency ? currency + ' ' : '') + n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// v: {first, last, items, currency, checkout, unsub, coupon, site, siteUrl}
function values(rp, v) {
  const e = rp.esc;
  const names = v.items.map((it) => it.name).filter(Boolean).join(', ');
  const rows = v.items.map((it) => '<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">' + e(it.name) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center">' + e(String(it.qty)) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">' + e(money(it.unit_cents * it.qty, v.currency)) + '</td></tr>').join('');
  const table = '<table role="presentation" style="width:100%;border-collapse:collapse"><tr><th style="padding:6px 8px;text-align:left">' + e('Product') + '</th><th style="padding:6px 8px">' + e('Qty') + '</th><th style="padding:6px 8px;text-align:right">' + e('Price') + '</th></tr>' + rows + '</table>';
  const full = (v.first + ' ' + v.last).trim();
  // [html, text] per placeholder.
  return {
    '{{customer.firstname}}': [e(v.first || 'there'), v.first || 'there'],
    '{{customer.lastname}}': [e(v.last), v.last],
    '{{customer.fullname}}': [e(full || 'there'), full || 'there'],
    '{{cart.product.names}}': [e(names), names],
    '{{cart.product.table}}': [table, v.items.map((it) => it.name + ' x ' + it.qty + ': ' + money(it.unit_cents * it.qty, v.currency)).join('\n')],
    '{{cart.coupon_code}}': [e(v.coupon), v.coupon],
    '{{cart.unsubscribe}}': ['<a href="' + e(v.unsub) + '">' + e('Unsubscribe') + '</a>', 'Unsubscribe: ' + v.unsub],
    '{{site.title}}': [e(v.site), v.site],
    '{{site.url}}': [e(v.siteUrl), v.siteUrl],
    // Store contact: the site title (the shop's own reply-to option belongs to rp-shop); never an admin address.
    '{{admin.firstname}}': [e(v.site), v.site],
    '{{admin.company}}': [e(v.site), v.site],
    '{{admin.email}}': ['', ''],
  };
}

const norm = (s) => String(s).replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, '{{$1}}');
// One pass (a value that itself looks like a placeholder is never expanded); unknown placeholders
// ({{cart.abandoned_date}} and the like) are removed rather than shown raw. part: 0 html, 1 text.
const fill = (s, vals, part) => s.replace(/\{\{[A-Za-z0-9_.]+\}\}/g, (m) => (Object.prototype.hasOwnProperty.call(vals, m) ? vals[m][part] : ''));

function htmlToText(html) {
  return String(html)
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, txt) => txt.replace(/<[^>]*>/g, '').trim() + ' (' + href + ')')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// tpl: {subject, body}; cart: row; v: see values().
async function build(rp, tpl, cart, v) {
  const e = rp.esc;
  const vals = values(rp, { ...v, items: Array.isArray(json(cart.items, [])) ? json(cart.items, []) : [] });
  let body = norm(tpl.body || '');
  const hasLink = body.includes('{{cart.checkout_url}}');
  // Plain text bodies: paragraphs from blank lines.
  if (!/<(p|br|div|table|h[1-6]|ul|ol)\b/i.test(body)) body = body.split(/\n{2,}/).map((p) => '<p>' + p.replace(/\n/g, '<br>') + '</p>').join('');
  body = await ksesKeep(rp, body);
  // One fill pass.
  body = fill(body, { ...vals, '{{cart.checkout_url}}': [e(v.checkout), v.checkout] }, 0);
  const button = hasLink ? '' : '<p style="margin:24px 0"><a href="' + e(v.checkout) + '" style="display:inline-block;padding:12px 20px;background:#222;color:#fff;text-decoration:none;border-radius:4px">' + e('Complete your order') + '</a></p>';
  const footer = '<p style="margin-top:32px;font-size:12px;color:#666">' + e('You get this email because you started an order at ' + v.site + '.') + ' <a href="' + e(v.unsub) + '" style="color:#666">' + e('Unsubscribe from these reminders') + '</a></p>';
  const html = '<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;color:#222;line-height:1.5"><div style="max-width:600px;margin:0 auto;background:#fff;padding:24px;border-radius:4px">' + body + button + footer + '</div></body></html>';
  const subject = fill(norm(tpl.subject || ''), { ...vals, '{{cart.checkout_url}}': ['', ''], '{{cart.product.table}}': ['', ''], '{{cart.unsubscribe}}': ['', ''] }, 1).replace(/[\r\n]+/g, ' ').trim().slice(0, 200) || 'Your order at ' + v.site;
  return { subject, html, text: htmlToText(html) };
}

module.exports = { build, htmlToText, money, protectUrls, restoreUrls, ksesKeep };
