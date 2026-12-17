// Shared helpers: input cleaning, dates (UTC 'YYYY-MM-DD HH:MM:SS'), db result checks.

// Same rule as rp-shop util.EMAIL_RE: ASCII only (accented look-alikes match other addresses under
// accent-insensitive collation).
const EMAIL_RE = /^(?=.{6,254}$)[A-Za-z0-9._%+'-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const SESSION_RE = /^[A-Za-z0-9_-]{16,64}$/;
// Restore tokens made here: HMAC-SHA256 hex (stable per cart, so every reminder's link keeps working).
const TOKEN_RE = /^[a-f0-9]{64}$/;
const HASH_RE = /^[a-f0-9]{64}$/;
// Same rule as rp-shop's capture: names only, nothing that looks like a web address (they go into emails).
const NAME_RE = /^[\p{L}][\p{L}\p{M}' .-]{0,59}$/u;
const NO_PAGES = { affectsPages: false };

function field(v, max = 200) {
  return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
const name = (v) => {
  const s = typeof v === 'string' ? field(v, 60) : '';
  return NAME_RE.test(s) && !/\.[A-Za-z]{2,}|\bwww\b/i.test(s) ? s : '';
};
const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? field(v, max) : '');
const int = (v, min, max, dflt) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : dflt;
};

const pad = (n) => String(n).padStart(2, '0');
const sqlDate = (ms) => {
  const d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
};
// Datetime columns come back as 'YYYY-MM-DD HH:MM:SS' or ISO text depending on the database: read as UTC.
function toMs(v) {
  if (!v) return 0;
  if (v instanceof Date) return v.getTime();
  const s = String(v).trim().replace(' ', 'T');
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');
  return isFinite(ms) ? ms : 0;
}

function ok(r, what) {
  if (r && r.error) throw new Error(what + ': ' + (typeof r.error === 'string' ? r.error : JSON.stringify(r.error)).slice(0, 300));
  return r;
}
const rowsOf = (r, what = 'select') => (ok(r, what) && r.rows) || [];
// Mail and database errors may quote an address: masked before anything is logged.
const errText = (e) => String((e && e.message) || e).replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, '[email]').slice(0, 300);
const firedBy = (rp) => String(((rp.context() || {}).fired_by) || '');

// A json column may come back as text.
function json(v, dflt) {
  if (v && typeof v === 'object') return v;
  try { const x = JSON.parse(String(v || '')); return x && typeof x === 'object' ? x : dflt; } catch (e) { return dflt; }
}

// Uppercase letters and digits without 0/1 look-alikes (A-Z, 2-9), from the secure source.
function code(len = 8) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
  let out = '';
  // 34 symbols: bytes >= 238 are skipped so every symbol is equally likely. Bounded: 4 rounds of 32 bytes.
  for (let round = 0; round < 4 && out.length < len; round++) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 238 && out.length < len) out += A[b % 34];
    }
  }
  if (out.length < len) throw new Error('random source failed');
  return out;
}

module.exports = { EMAIL_RE, SESSION_RE, TOKEN_RE, HASH_RE, NO_PAGES, field, name, str, int, sqlDate, toMs, ok, rowsOf, errText, firedBy, json, code };
