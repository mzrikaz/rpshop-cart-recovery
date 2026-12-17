// Shop › Cart recovery (submenu of rp-shop's menu rp-shop-orders, cap manage_woocommerce, re-checked on POST; the
// core adds and checks the form nonce). Tabs: carts | emails | settings; header stats for the last 30 days.
const { T, OPT, withTable, settings } = require('../store.js');
const { ok, rowsOf, sqlDate, errText } = require('../util.js');
const ui = require('./ui.js');

const TABS = { carts: 'Carts', emails: 'Emails', settings: 'Settings' };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

async function stats(rp) {
  const since = sqlDate(Date.now() - 30 * 86400000);
  const cnt = async (where) => Number(ok(await withTable(rp, T.carts, () => rp.db.count(T.carts, where)), 'count').value) || 0;
  const rec = rowsOf(await withTable(rp, T.carts, () => rp.db.select(T.carts, { status: 'recovered', paid_at: { '>=': since } }, { limit: 1000 })), 'recovered');
  const byCur = {};
  for (const r of rec) byCur[String(r.currency || '')] = (byCur[String(r.currency || '')] || 0) + (Number(r.order_cents) || 0);
  const revenue = Object.entries(byCur).map(([c, v]) => ui.money(v, c)).join(', ') || ui.money(0, '');
  return { recovered: rec.length, revenue, abandoned: await cnt({ abandoned_at: { '>=': since } }) };
}

function header(rp, s) {
  const e = rp.esc;
  const box = (label, value) => '<div class="postbox" style="flex:1 1 12rem;margin:0"><div class="inside"><p class="description">' + e(label) + '</p><p style="font-size:var(--rp-text-xl);margin:0">' + e(String(value)) + '</p></div></div>';
  return '<div style="display:flex;flex-wrap:wrap;gap:var(--rp-space-4);margin:var(--rp-space-4) 0">' + box('Recovered orders (30 days)', s.recovered) + box('Recovered revenue (30 days)', s.revenue) + box('Abandoned checkouts (30 days)', s.abandoned) + '</div>';
}

function settingsTab(rp, conf, imported) {
  const e = rp.esc;
  let info = '';
  if (imported && typeof imported === 'object') {
    const src = imported.source === 'cartflows' ? 'Imported from CartFlows Cart Abandonment Recovery' : imported.source === 'defaults' ? 'Started with the default reminders (no CartFlows templates found)' : 'Templates were already set up';
    info = '<h2>' + e('Set-up') + '</h2><p>' + e(src + (imported.at ? ' on ' + String(imported.at).slice(0, 10) : '') + '.') + '</p>';
  }
  return '<form method="post"><input type="hidden" name="tab" value="settings">' + ui.table([
    ui.check(rp, 'rpscr-on', 'enabled', 'Cart recovery', conf.enabled, 'Save unfinished checkouts and send reminders', 'When off, nothing new is saved and no reminders go out. Shoppers see a short note under the email field while it is on.'),
    ui.text(rp, 'rpscr-cutoff', 'cutoff', 'Abandoned after (minutes)', conf.cutoff, { type: 'number', small: true, min: 5, max: 240, help: 'A checkout counts as abandoned when nothing changed for this long (5 to 240 minutes).' }),
  ]) + '<p class="submit"><button type="submit" class="button button-primary">' + e('Save changes') + '</button></p></form>' + info;
}

async function saveSettings(rp, post) {
  const cutoff = Number(ui.one(post, 'cutoff', 5));
  if (!Number.isInteger(cutoff) || cutoff < 5 || cutoff > 240) return { type: 'error', text: 'Enter a whole number of minutes from 5 to 240. Nothing was saved.' };
  await rp.updateOption(OPT.enabled, ui.on(post, 'enabled') ? '1' : '0');
  await rp.updateOption(OPT.cutoff, String(cutoff));
  return { type: 'success', text: 'Settings saved.' };
}

async function screen(rp, req) {
  const e = rp.esc;
  const get = (req && req.get) || {};
  const tab = own(TABS, String(get.tab || '')) ? String(get.tab) : 'carts';
  let flash = null;
  let over = null;
  if (req && req.method === 'POST') {
    try {
      if (!(await rp.currentUserCan(ui.CAP))) flash = { type: 'error', text: 'You are not allowed to change cart recovery.' };
      else if (tab === 'settings') flash = await saveSettings(rp, req.post || {});
      else if (tab === 'emails') ({ flash, over } = await require('./emails.js').save(rp, req.post || {}));
      else flash = { type: 'error', text: 'Nothing to save here.' };
    } catch (err) {
      await rp.log('cart recovery admin: ' + errText(err), 'error');
      flash = { type: 'error', text: 'Something went wrong while saving. See Tools › Logs.' };
    }
  }
  let body;
  try {
    const head = header(rp, await stats(rp));
    let inner;
    if (tab === 'settings') inner = settingsTab(rp, await settings(rp), await rp.getOption(OPT.imported));
    else if (tab === 'emails') inner = await require('./emails.js').render(rp, get, over);
    else inner = await require('./carts.js').render(rp, get);
    body = head + inner;
  } catch (err) {
    await rp.log('cart recovery admin: ' + errText(err), 'error');
    body = '<div class="notice notice-error"><p>' + e('This screen could not be loaded. See Tools › Logs.') + '</p></div>';
  }
  const nav = '<nav class="nav-tab-wrapper" aria-label="' + e('Cart recovery') + '">' + Object.entries(TABS).map(([k, l]) => '<a class="nav-tab' + (k === tab ? ' nav-tab-active' : '') + '" href="' + e(ui.url(rp, 'tab=' + k)) + '"' + (k === tab ? ' aria-current="page"' : '') + '>' + e(l) + '</a>').join('') + '</nav>';
  return '<div class="wrap"><h1>' + e('Cart recovery') + '</h1>' + nav + ui.notice(rp, flash) + body + '</div>';
}

module.exports = {
  register: (rp) => rp.addSubmenuPage('rp-shop-orders', ui.PAGE, 'Cart recovery', async (req) => {
    // Opening the screen re-creates the hourly scheduler event if it went missing.
    await require('../tick.js').ensureHourly(rp);
    return screen(rp, req);
  }, { capability: ui.CAP }),
};
