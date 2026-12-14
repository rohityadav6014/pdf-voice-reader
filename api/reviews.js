/*
 * /api/reviews — visitors' star ratings and comments, shown on the home page.
 *   GET    ?limit=12&offset=0      → { average, count, reviews: [...] } (newest first)
 *   POST   { vid, name, stars, text, hp }  → posts a review (one per visitor per day, no links)
 *   DELETE ?id=…  (admin headers)  → removes a review
 * Stored in Upstash Redis: a list of review JSON plus running totals for the average.
 */
const crypto = require('crypto');
const { pipeline, dayKey, cors, readBody, send, storeConfig } = require('./_lib/store');
const { isAdmin } = require('./_lib/auth');

const LIST = 'reviews:list';
const STATS = 'reviews:stats';
const MAX_KEEP = 500;
const DAILY_TOTAL = 200;
const ID_RE = /^[a-z0-9]{8,32}$/;

const clean = (s, max) => String(s == null ? '' : s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, max);

const publicReview = r => ({ id: r.id, name: r.name, stars: r.stars, text: r.text, date: r.date });

function pairs(flat) {
  const out = {};
  if (Array.isArray(flat)) for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = Number(flat[i + 1]) || 0;
  return out;
}

async function list(req, res) {
  if (!storeConfig()) return send(res, 200, { average: 0, count: 0, reviews: [] });
  const url = new URL(req.url, 'http://x');
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 12, 1), 50);
  const offset = Math.max(parseInt(url.searchParams.get('offset'), 10) || 0, 0);
  let r;
  try {
    r = await pipeline([['LRANGE', LIST, offset, offset + limit - 1], ['HGETALL', STATS], ['LLEN', LIST]]);
  } catch {
    return send(res, 503, { error: 'storage unavailable' });
  }
  const stats = pairs(r[1]);
  const count = Math.max(stats.count || 0, 0);
  const reviews = (r[0] || []).map(s => { try { return publicReview(JSON.parse(s)); } catch { return null; } }).filter(Boolean);
  return send(res, 200, {
    average: count ? Math.round((stats.sum / count) * 10) / 10 : 0,
    count,
    reviews,
    hasMore: offset + reviews.length < (Number(r[2]) || 0),
  });
}

async function create(req, res) {
  if (!storeConfig()) return send(res, 503, { error: 'unavailable', message: 'Reviews are not available right now.' });
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'bad body' }); }
  // Bots fill the hidden field; pretend it worked so they don't adapt.
  if (body.hp) return send(res, 201, { ok: true });
  const vid = String(body.vid || '');
  const stars = Number(body.stars);
  const text = clean(body.text, 500);
  const name = clean(body.name, 40).replace(/\n/g, ' ') || 'Sunotes user';
  if (!ID_RE.test(vid)) return send(res, 400, { error: 'bad visitor id', message: 'Please reload the page and try again.' });
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return send(res, 400, { error: 'stars', message: 'Please choose 1 to 5 stars.' });
  if (text.length < 3) return send(res, 400, { error: 'text', message: 'Please write a short comment.' });
  if (/https?:\/\/|www\.|\.(com|in|net|org|xyz|ru)\b/i.test(text + ' ' + name)) {
    return send(res, 400, { error: 'links', message: 'Please don\'t include links in your review.' });
  }

  const day = dayKey();
  const vKey = `reviews:${day}:v:${vid}`;
  const tKey = `reviews:${day}:total`;
  try {
    const [mine, total] = await pipeline([['GET', vKey], ['GET', tKey]]);
    if (Number(mine) >= 1) return send(res, 429, { error: 'limit', message: 'Thanks! You\'ve already posted a review today.' });
    if (Number(total) >= DAILY_TOTAL) return send(res, 429, { error: 'limit', message: 'We\'ve had lots of reviews today. Please try again tomorrow.' });
    const review = { id: crypto.randomBytes(6).toString('hex'), name, stars, text, date: Date.now() };
    await pipeline([
      ['LPUSH', LIST, JSON.stringify(review)],
      ['LTRIM', LIST, 0, MAX_KEEP - 1],
      ['HINCRBY', STATS, 'count', 1],
      ['HINCRBY', STATS, 'sum', stars],
      ['INCR', vKey], ['EXPIRE', vKey, 2 * 86400],
      ['INCR', tKey], ['EXPIRE', tKey, 2 * 86400],
    ]);
    return send(res, 201, { ok: true, review: publicReview(review) });
  } catch {
    return send(res, 503, { error: 'storage unavailable', message: 'Could not save your review. Please try again.' });
  }
}

async function remove(req, res) {
  if (!isAdmin(req)) return send(res, 401, { error: 'wrong login' });
  if (!storeConfig()) return send(res, 503, { error: 'storage unavailable' });
  const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
  if (!/^[a-f0-9]{12}$/.test(id)) return send(res, 400, { error: 'bad id' });
  try {
    const [all] = await pipeline([['LRANGE', LIST, 0, -1]]);
    const raw = (all || []).find(s => { try { return JSON.parse(s).id === id; } catch { return false; } });
    if (!raw) return send(res, 404, { error: 'not found' });
    const stars = JSON.parse(raw).stars;
    await pipeline([['LREM', LIST, 1, raw], ['HINCRBY', STATS, 'count', -1], ['HINCRBY', STATS, 'sum', -stars]]);
    return send(res, 200, { ok: true });
  } catch {
    return send(res, 503, { error: 'storage unavailable' });
  }
}

module.exports = async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') return send(res, 204);
  if (req.method === 'GET') return list(req, res);
  if (req.method === 'POST') return create(req, res);
  if (req.method === 'DELETE') return remove(req, res);
  return send(res, 405, { error: 'method not allowed' });
};
