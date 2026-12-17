// AI tool rpshop_cart_recovery_status (read): counts only, no customer data.
const { T, STATUSES, withTable, settings } = require('./store.js');
const { ok } = require('./util.js');
const templates = require('./templates.js');

async function status(rp) {
  const conf = await settings(rp);
  const counts = {};
  // Fixed list of 5 statuses (bounded).
  for (const s of STATUSES) counts[s] = Number(ok(await withTable(rp, T.carts, () => rp.db.count(T.carts, { status: s })), 'count').value) || 0;
  const unsubscribed = Number(ok(await withTable(rp, T.unsubscribes, () => rp.db.count(T.unsubscribes, {})), 'count').value) || 0;
  const all = await templates.list(rp);
  return { enabled: conf.enabled, cutoff_minutes: conf.cutoff, carts: counts, unsubscribed_addresses: unsubscribed, templates: all.length, templates_enabled: all.filter((t) => t.enabled).length };
}

module.exports = {
  register: (rp) => rp.registerAiTool('rpshop_cart_recovery_status', { description: 'RP Shop cart recovery: on/off, cutoff, cart counts per status, unsubscribed count, templates. Counts only.', risk: 'read', inputSchema: { type: 'object', properties: {} } }, () => status(rp)),
  status,
};
