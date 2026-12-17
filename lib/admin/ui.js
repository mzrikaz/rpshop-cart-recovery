// Admin markup helpers (admin design system classes only; every value escaped).
const PAGE = 'rpshop-cart-recovery';
const CAP = 'manage_woocommerce';

const url = (rp, q = '') => rp.adminUrl('page?page=' + PAGE + (q ? '&' + q : ''));
const notice = (rp, f) => (f ? '<div class="notice notice-' + (f.type === 'error' ? 'error' : f.type === 'warning' ? 'warning' : 'success') + '"><p>' + rp.esc(f.text) + '</p></div>' : '');
const PILL = { active: '', abandoned: 'rp-pill-warning', recovered: 'rp-pill-success', completed: 'rp-pill-info', lost: 'rp-pill-error' };
const LABEL = { active: 'Active', abandoned: 'Abandoned', recovered: 'Recovered', completed: 'Paid (no reminder)', lost: 'Lost' };
const pill = (rp, status) => '<span class="rp-pill ' + (PILL[status] || '') + '">' + rp.esc(LABEL[status] || status) + '</span>';

function row(rp, id, label, control, help) {
  return '<tr><th scope="row"><label for="' + rp.esc(id) + '">' + rp.esc(label) + '</label></th><td>' + control + (help ? '<p class="description" id="' + rp.esc(id) + '-desc">' + rp.esc(help) + '</p>' : '') + '</td></tr>';
}
const desc = (rp, id, help) => (help ? ' aria-describedby="' + rp.esc(id) + '-desc"' : '');
const text = (rp, id, name, label, value, o = {}) => row(rp, id, label, '<input type="' + (o.type || 'text') + '" class="' + (o.small ? 'small-text' : 'regular-text') + '" id="' + rp.esc(id) + '" name="' + rp.esc(name) + '" value="' + rp.esc(String(value === undefined || value === null ? '' : value)) + '"' + (o.min !== undefined ? ' min="' + Number(o.min) + '"' : '') + (o.max !== undefined ? ' max="' + Number(o.max) + '"' : '') + (o.step ? ' step="' + rp.esc(String(o.step)) + '"' : '') + (o.maxlength ? ' maxlength="' + Number(o.maxlength) + '"' : '') + desc(rp, id, o.help) + '>', o.help);
const check = (rp, id, name, label, on, textLabel, help) => '<tr><th scope="row">' + rp.esc(label) + '</th><td><fieldset><legend class="screen-reader-text">' + rp.esc(label) + '</legend><label for="' + rp.esc(id) + '"><input type="checkbox" id="' + rp.esc(id) + '" name="' + rp.esc(name) + '" value="1"' + (on ? ' checked' : '') + desc(rp, id, help) + '> ' + rp.esc(textLabel) + '</label>' + (help ? '<p class="description" id="' + rp.esc(id) + '-desc">' + rp.esc(help) + '</p>' : '') + '</fieldset></td></tr>';
const select = (rp, id, name, value, options) => '<select id="' + rp.esc(id) + '" name="' + rp.esc(name) + '">' + options.map(([v, l]) => '<option value="' + rp.esc(v) + '"' + (String(v) === String(value) ? ' selected' : '') + '>' + rp.esc(l) + '</option>').join('') + '</select>';
const table = (rows) => '<table class="form-table" role="presentation"><tbody>' + rows.join('') + '</tbody></table>';
const one = (post, name, max = 200) => String(post[name] === undefined || post[name] === null || Array.isArray(post[name]) ? '' : post[name]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const on = (post, name) => post[name] === '1' || post[name] === 'on';

function money(cents, currency) {
  const n = (Math.max(0, Number(cents) || 0) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (currency ? currency + ' ' : '') + n;
}

module.exports = { PAGE, CAP, url, notice, pill, LABEL, row, text, check, select, table, one, on, money };
