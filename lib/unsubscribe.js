// /rpshop-cart-recovery/unsubscribe?e=<email hash>&t=<HMAC>: GET shows a confirm button only (mail scanners follow
// links; nothing changes on GET), POST (own nonce + same-site check + signature again) stores the email hash so the
// address is never captured again and stops its carts. 20 requests / 10 min / IP. Standalone page, noindex.
const { T, withTable } = require('./store.js');
const { NO_PAGES, HASH_RE, sqlDate, rowsOf, errText } = require('./util.js');
const links = require('./links.js');

const NONCE = 'rpscr-unsubscribe';
const html = (status, body) => ({ status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }, body });

// withBack false: the inner HTML already holds the Back link (in the actions row).
const backLink = (rp) => { const site = links.site(rp); return '<a class="rpscr-home" href="' + rp.esc(site.url) + '">' + rp.esc('Back to ' + (site.name || 'the shop')) + '</a>'; };

function page(rp, title, inner, withBack = true) {
  const e = rp.esc;
  const site = links.site(rp);
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>' + e(title) + ' | ' + e(site.name) + '</title>' +
    '<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:#f5f5f5;color:#222;line-height:1.5}main{max-width:32rem;margin:10vh auto;padding:1.5rem;background:#fff;border-radius:4px}h1{font-size:1.4rem;margin:0 0 1rem}' +
    '.rpscr-actions{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;margin:1.5rem 0 0}' +
    '.rpscr-button,a.rpscr-home{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:44px;margin:0;padding:.6rem 1.2rem;border:2px solid #222;border-radius:4px;background:#222;color:#fff;font:inherit;line-height:1.2;cursor:pointer;text-decoration:none}a.rpscr-home{background:#fff;color:#222}' +
    '.rpscr-button:hover{background:#4a4a4a;border-color:#4a4a4a}a.rpscr-home:hover{background:#eee}.rpscr-button:focus-visible,a:focus-visible{outline:3px solid #2563eb;outline-offset:2px}.rpscr-button:active,a.rpscr-home:active{transform:translateY(1px)}.rpscr-button:disabled{opacity:.5;cursor:not-allowed}</style></head>' +
    '<body><main><h1>' + e(title) + '</h1>' + inner + (withBack ? '<p class="rpscr-actions">' + backLink(rp) + '</p>' : '') + '</main></body></html>';
}

// The email hash when the signature matches; else null.
async function check(rp, e, t) {
  const emailHash = String(e || '');
  const sig = String(t || '');
  if (!HASH_RE.test(emailHash) || !HASH_RE.test(sig)) return null;
  const want = await links.unsubSig(rp, emailHash);
  return want && (await rp.safeEqual(want, sig)) ? emailHash : null;
}

function foreign(rp, req) {
  const h = req.headers || {};
  const site = String(links.site(rp).origin || '').toLowerCase();
  const origin = String(h.origin || h.Origin || '').toLowerCase();
  const fetchSite = String(h['sec-fetch-site'] || h['Sec-Fetch-Site'] || '').toLowerCase();
  return fetchSite ? fetchSite === 'cross-site' : site !== '' && origin !== '' && origin !== 'null' && origin !== site;
}

async function handle(rp, req) {
  const e = rp.esc;
  const bad = () => html(400, page(rp, 'Link not valid', '<p>' + e('This unsubscribe link is not valid. Please use the link from the email exactly as it is. If you keep getting reminders, reply to one of them and we will remove you.') + '</p>'));
  try {
    const ip = String((rp.request() || {}).ip || 'unknown');
    const rl = await rp.rateLimit('rpscr-unsub:' + ip, 20, 600);
    if (rl && rl.allowed === false) return html(429, page(rp, 'Please wait', '<p>' + e('Too many attempts. Please try again in a few minutes.') + '</p>'));
    const q = req.params || {};
    const post = req.post || {};
    const isPost = String(req.method || '').toUpperCase() === 'POST';
    const t = isPost ? post.t : q.t;
    const emailHash = await check(rp, isPost ? post.e : q.e, t);
    if (!emailHash) return bad();
    const action = links.site(rp).url + links.UNSUB_PATH;
    if (!isPost) {
      const nonce = await rp.createNonce(NONCE);
      return html(200, page(rp, 'Stop order reminders?', '<p>' + e('We will stop emailing you reminders about unfinished orders.') + '</p>' +
        '<form method="post" action="' + e(action) + '"><input type="hidden" name="e" value="' + e(emailHash) + '"><input type="hidden" name="t" value="' + e(String(t)) + '"><input type="hidden" name="_wpnonce" value="' + e(nonce) + '">' +
        '<p class="rpscr-actions"><button type="submit" class="rpscr-button">' + e('Unsubscribe') + '</button>' + backLink(rp) + '</p></form>', false));
    }
    if (foreign(rp, req) || !(await rp.verifyNonce(post._wpnonce, NONCE))) return html(403, page(rp, 'Please try again', '<p>' + e('Your session expired. Please open the link from the email again.') + '</p>'));
    const exists = rowsOf(await withTable(rp, T.unsubscribes, () => rp.db.select(T.unsubscribes, { email_hash: emailHash }, { limit: 1 })), 'unsubscribe check');
    if (!exists.length) await rp.db.insert(T.unsubscribes, { email_hash: emailHash, created: sqlDate(Date.now()) }, NO_PAGES);
    await withTable(rp, T.carts, () => rp.db.update(T.carts, { email_hash: emailHash }, { unsub: true }, NO_PAGES));
    return html(200, page(rp, 'You are unsubscribed', '<p>' + e('You will not get any more reminders about unfinished orders.') + '</p>'));
  } catch (err) {
    await rp.log('unsubscribe failed: ' + errText(err), 'error');
    return html(500, page(rp, 'Something went wrong', '<p>' + e('Please try again later.') + '</p>'));
  }
}

module.exports = { register: (rp) => rp.registerPage('/' + links.UNSUB_PATH, (req) => handle(rp, req), ['GET', 'POST']), check };
