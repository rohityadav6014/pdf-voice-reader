/* Admin check shared by the API: ADMIN_EMAIL (optional) + ADMIN_PASSWORD, set by the owner in Vercel. */
const crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

/** True when the request carries the correct admin email + password headers. */
function isAdmin(req) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return false;
  const given = req.headers['x-admin-key'];
  if (!given || !sameSecret(given, password)) return false;
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const givenEmail = String(req.headers['x-admin-email'] || '').trim().toLowerCase();
  return !adminEmail || sameSecret(givenEmail, adminEmail);
}

module.exports = { isAdmin, sameSecret, sha };
