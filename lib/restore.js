// rpshop_checkout_restore: the token from a reminder's link -> what the checkout prefills. Only open carts not
// older than 30 days; rp-shop re-checks every field and rate-limits lookups.
const { T, OPEN, withTable } = require('./store.js');
const { TOKEN_RE, rowsOf, toMs, json, errText, firedBy } = require('./util.js');

const MAX_AGE = 30 * 86400000;

async function onRestore(rp, value, token) {
  if (firedBy(rp) !== 'rp-shop' || value) return value;
  if (!TOKEN_RE.test(String(token || ''))) return value;
  try {
    const h = await rp.hash('sha256', String(token));
    const row = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { token_hash: h }, { limit: 1 })), 'restore lookup')[0];
    if (!row || !OPEN.includes(String(row.status)) || Date.now() - toMs(row.created) > MAX_AGE) return value;
    const items = (Array.isArray(json(row.items, [])) ? json(row.items, []) : []).slice(0, 20).map((it) => ({ product_id: Number(it.product_id), qty: Number(it.qty) }));
    return {
      items,
      email: String(row.email || ''),
      first_name: String(row.first_name || ''),
      last_name: String(row.last_name || ''),
      country: String(row.country || ''),
      coupon_code: String(row.gen_coupon || row.coupon_code || ''),
    };
  } catch (e) {
    await rp.log('restore failed: ' + errText(e), 'warning');
    return value;
  }
}

module.exports = { register: (rp) => rp.addFilter('rpshop_checkout_restore', (v, token) => onRestore(rp, v, token), 10, 2) };
