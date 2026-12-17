// Addresses in reminder emails, both HMAC-SHA256 with the plugin's key (option, made on activation):
// - restore: <checkout page>?rps_restore=<HMAC('restore:<cart id>:<created>')>, stable per cart (every reminder's link
//   works); only its sha256 is stored (token_hash).
// - unsubscribe: <site>/rpshop-cart-recovery/unsubscribe?e=<email hash>&t=<HMAC('unsub:<email hash>')>, needs no cart
//   row (works after the 30-day cart delete).
const { signKey } = require('./store.js');

const UNSUB_PATH = 'rpshop-cart-recovery/unsubscribe';

function site(rp) {
  const s = (rp.context() || {}).site || {};
  const url = String(s.url || s.home || '/').replace(/\/?$/, '/');
  return { url, origin: (url.match(/^https?:\/\/[^/]+/i) || [''])[0], name: String(s.name || '') };
}

// page: same-origin path from rp-shop (no query). Only '/', /checkout/... or a one-segment page path are used as link
// targets (keeps reminder links off arbitrary site paths such as redirects); else /checkout/.
function checkoutUrl(rp, page, token) {
  const ok = page === '/' || /^\/checkout(?:\/|$)/.test(page) || /^\/[a-z0-9-]{1,100}\/?$/.test(page);
  return site(rp).origin + (ok ? page : '/checkout/') + '?rps_restore=' + encodeURIComponent(token);
}

async function sign(rp, data, make) {
  const key = await signKey(rp, make);
  return key ? rp.hmac('sha256', key, data) : '';
}

const restoreToken = (rp, cart) => sign(rp, 'restore:' + Number(cart.id) + ':' + String(cart.created || ''), true);
const unsubSig = (rp, emailHash, make = false) => sign(rp, 'unsub:' + emailHash, make);

async function unsubUrl(rp, emailHash) {
  const sig = await unsubSig(rp, emailHash, true);
  return site(rp).url + UNSUB_PATH + '?e=' + emailHash + '&t=' + sig;
}

module.exports = { site, checkoutUrl, restoreToken, unsubSig, unsubUrl, UNSUB_PATH };
