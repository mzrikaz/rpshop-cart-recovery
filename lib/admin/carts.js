// Carts tab: 20 per page, filter by status. Read-only, no export.
const { T, STATUSES, withTable } = require('../store.js');
const { rowsOf, ok, json, toMs } = require('../util.js');
const ui = require('./ui.js');

const PER = 20;

function when(v) {
  const ms = toMs(v);
  return ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';
}

async function render(rp, get) {
  const e = rp.esc;
  const status = STATUSES.includes(String(get.status || '')) ? String(get.status) : '';
  const paged = Math.max(1, Math.min(10000, parseInt(get.paged, 10) || 1));
  const where = status ? { status } : {};
  const total = Number(ok(await withTable(rp, T.carts, () => rp.db.count(T.carts, where)), 'count carts').value) || 0;
  const rows = rowsOf(await rp.db.select(T.carts, where, { orderBy: 'updated', order: 'desc', limit: PER, offset: (paged - 1) * PER }), 'carts');
  const views = '<ul class="subsubsub">' + [['', 'All']].concat(STATUSES.map((s) => [s, ui.LABEL[s]])).map(([s, l], i) =>
    '<li><a href="' + e(ui.url(rp, 'tab=carts' + (s ? '&status=' + s : ''))) + '"' + (s === status ? ' class="current" aria-current="page"' : '') + '>' + e(l) + '</a>' + (i < STATUSES.length ? ' | ' : '') + '</li>').join('') + '</ul>';
  if (!rows.length) {
    return views + '<div class="rp-empty" style="clear:both"><h2>' + e('No carts here yet') + '</h2><p>' + e('Checkouts appear here once a shopper types an email address and picks a product.') + '</p></div>';
  }
  const body = rows.map((c) => {
    const items = json(c.items, []);
    const products = (Array.isArray(items) ? items : []).slice(0, 5).map((it) => String(it.name || '') + ' x ' + Number(it.qty || 0)).join(', ');
    const name = (String(c.first_name || '') + ' ' + String(c.last_name || '')).trim();
    return '<tr><td class="column-primary" data-colname="' + e('Email') + '"><strong>' + e(String(c.email || '')) + '</strong>' + (c.unsub === true || c.unsub === 1 || c.unsub === '1' ? ' <span class="rp-pill">' + e('Unsubscribed') + '</span>' : '') + '</td>' +
      '<td data-colname="' + e('Name') + '">' + e(name) + '</td><td data-colname="' + e('Products') + '">' + e(products) + '</td>' +
      '<td data-colname="' + e('Total') + '">' + e(ui.money(c.total_cents, String(c.currency || ''))) + '</td><td data-colname="' + e('Status') + '">' + ui.pill(rp, String(c.status)) + (Number(c.order_id) ? ' ' + e('Order #' + Number(c.order_id)) : '') + '</td>' +
      '<td data-colname="' + e('Emails sent') + '">' + e(String(Number(c.emails_sent) || 0)) + '</td><td data-colname="' + e('Updated') + '">' + e(when(c.updated)) + '</td></tr>';
  }).join('');
  const pages = Math.max(1, Math.ceil(total / PER));
  const link = (p, l) => '<a class="button" href="' + e(ui.url(rp, 'tab=carts' + (status ? '&status=' + status : '') + '&paged=' + p)) + '">' + e(l) + '</a>';
  const nav = pages > 1 ? '<div class="tablenav bottom"><div class="tablenav-pages"><span class="displaying-num">' + e(total + ' carts') + '</span> ' + (paged > 1 ? link(paged - 1, 'Previous page') + ' ' : '') + '<span>' + e('Page ' + paged + ' of ' + pages) + '</span>' + (paged < pages ? ' ' + link(paged + 1, 'Next page') : '') + '</div></div>' : '';
  return views + '<table class="wp-list-table widefat striped" style="clear:both"><thead><tr><th scope="col" class="column-primary">' + e('Email') + '</th><th scope="col">' + e('Name') + '</th><th scope="col">' + e('Products') + '</th><th scope="col">' + e('Total') + '</th><th scope="col">' + e('Status') + '</th><th scope="col">' + e('Emails sent') + '</th><th scope="col">' + e('Updated') + '</th></tr></thead><tbody>' + body + '</tbody></table>' + nav;
}

module.exports = { render };
