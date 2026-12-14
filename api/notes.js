/*
 * POST /api/notes — turns a speech transcript (English / Hindi / Hinglish) or a document's text into
 * complete study notes with Google Gemini: clean text in the chosen language, sections with bold key words,
 * a clickable topic tree (main topic → sub-types, each with an easy meaning and key words), mind map data,
 * flowcharts for processes, key terms, related topics and quick revision points.
 *
 * Needs GEMINI_API_KEY (set by the owner in Vercel). Daily limits per visitor and overall keep usage inside
 * the free tier; the admin (ADMIN_EMAIL + ADMIN_PASSWORD headers) is not limited. Identical requests are cached.
 */
const crypto = require('crypto');
const { pipeline, dayKey, cors, readBody, send, storeConfig } = require('./_lib/store');
const { isAdmin } = require('./_lib/auth');

const MODELS = [...new Set([process.env.GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))];
const MAX_CHARS = 40000;            // ~10k tokens of source text per request
const PER_VISITOR = Number(process.env.AI_DAILY_PER_VISITOR) || 5;
const DAILY_TOTAL = Number(process.env.AI_DAILY_TOTAL) || 150;
const CACHE_SECONDS = 7 * 24 * 3600;
const ID_RE = /^[a-z0-9]{8,32}$/;

const SYSTEM = `You are an expert, friendly teacher for Indian students. You turn lecture recordings and study material into complete, well-organised study notes that are easy to understand.
Rules:
- Write every text field ONLY in the requested output language. For Hindi use Devanagari script; you may add the English technical term in brackets after a Hindi term, e.g. प्रकाश संश्लेषण (Photosynthesis).
- Use simple words and short sentences, like explaining to a 15-year-old, without losing accuracy.
- Mark key words inside sentences with **double asterisks** (bold). Do not use any other markdown.
- Cover every topic in the material, then add the closely related topics a student should also know, clearly marked as related.
- Never invent facts. If the input is a speech transcript, it may contain recognition mistakes, filler words and mixed Hindi-English (Hinglish, Devanagari or Roman script): understand the intended meaning and correct it.
- Return ONLY valid JSON that matches the requested shape. No text before or after the JSON.`;

function buildPrompt({ text, source, target, title }) {
  const lang = target === 'hi' ? 'Hindi (Devanagari script)' : 'English';
  const isSpeech = source === 'speech';
  return `Output language: ${lang}
Source: ${isSpeech ? 'a speech recording transcript (may be English, Hindi or Hinglish)' : `a ${source === 'docx' ? 'Word' : source === 'pdf' ? 'PDF' : 'text'} document`}${title ? `, titled "${title}"` : ''}.

Create the notes as JSON with exactly this shape:
{
  "title": "short title of the main topic",
  "clean_text": ${isSpeech ? '"the full transcript rewritten as clean, complete, well-punctuated paragraphs fully in the output language (fix recognition errors, remove filler words, keep all content)"' : '""'},
  "summary": "an easy overview in 3-5 sentences",
  "sections": [
    { "heading": "topic heading", "points": ["clear point with **key words** in bold", "..."], "keywords": ["key word", "..."], "related": false }
  ],
  "topic_tree": {
    "label": "main topic", "meaning": "one or two easy sentences", "keywords": ["..."],
    "children": [
      { "label": "sub-topic or type", "meaning": "easy meaning", "keywords": ["..."],
        "children": [ { "label": "sub-type", "meaning": "easy meaning", "keywords": ["..."], "children": [] } ] }
    ]
  },
  "flowcharts": [ { "title": "name of a process or sequence", "steps": [ { "label": "short step name", "detail": "one easy sentence" } ] } ],
  "key_terms": [ { "term": "term", "meaning": "easy meaning" } ],
  "related_topics": [ { "topic": "related topic", "why": "why it matters here, one sentence" } ],
  "quick_revision": ["one-line fact to remember", "..."]
}
Guidance:
- sections: 4-12 sections covering ALL topics in the material, in a logical teaching order; 3-8 points each. Add 1-4 extra sections for closely related topics with "related": true.
- topic_tree: the main topic, then its main parts or types (3-7), then their sub-types (0-6 each), up to 3 levels deep. Every node needs an easy "meaning" and 2-5 "keywords".
- flowcharts: only for real processes, cycles or step-by-step methods in the material (0-3 flowcharts, 3-8 steps each). Use [] if none.
- key_terms: 6-20 important terms. related_topics: 3-8. quick_revision: 5-12 lines.

Material:
"""
${text}
"""`;
}

/* ---------- Gemini ---------- */
// Request options, tried in order: JSON mode with light "thinking" (faster), then without the extras
// for models that reject a field.
const CONFIGS = [
  { maxOutputTokens: 12288, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
  { maxOutputTokens: 12288, responseMimeType: 'application/json' },
  { maxOutputTokens: 12288 },
];

async function callGemini(model, prompt, config, timeoutMs) {
  const body = {
    system_instruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: config,
  };
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`Gemini ${res.status}`);
    err.status = res.status;
    err.detail = (await res.text().catch(() => '')).slice(0, 400);
    throw err;
  }
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map(p => p.text || '').join('');
  if (!text) {
    const err = new Error('empty response');
    err.status = 502;
    err.detail = JSON.stringify(data?.promptFeedback || data?.candidates?.[0]?.finishReason || '').slice(0, 200);
    throw err;
  }
  return text;
}

/** Try each model in turn within the time budget: quota, missing model or server errors move on to the next. */
const BUDGET_MS = 270000; // stay inside the function's 300 s limit
async function generate(prompt) {
  const started = Date.now();
  let last;
  for (const model of MODELS) {
    for (let c = 0; c < CONFIGS.length; c++) {
      const left = BUDGET_MS - (Date.now() - started);
      if (left < 15000) throw last || Object.assign(new Error('out of time'), { status: 504 });
      try {
        return { text: await callGemini(model, prompt, CONFIGS[c], Math.min(left - 5000, 180000)), model };
      } catch (err) {
        last = err;
        console.error('gemini', model, 'config', c, err.status || err.name, String(err.detail || err.message).slice(0, 300));
        // The model rejected a request field (e.g. thinkingConfig): retry it with simpler options.
        if (err.status === 400 && /Unknown name|Invalid JSON payload|thinking|responseMimeType|not supported/i.test(err.detail || '')) continue;
        break;
      }
    }
    if (last && last.name === 'TimeoutError') break; // a slow model: don't start another
    if (last && [400, 401, 403].includes(last.status) && !/not found|not supported|model/i.test(last.detail || '')) break; // bad key/request
  }
  throw last || new Error('no model available');
}

function parseJson(text) {
  let t = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

/* ---------- Clean up the model's output so the page can rely on its shape ---------- */
const str = (v, max = 2000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

function cleanNode(n, depth) {
  if (!n || typeof n !== 'object') return null;
  return {
    label: str(n.label, 140) || '—',
    meaning: str(n.meaning, 600),
    keywords: arr(n.keywords, 6).map(k => str(k, 60)).filter(Boolean),
    children: depth >= 3 ? [] : arr(n.children, 8).map(c => cleanNode(c, depth + 1)).filter(Boolean),
  };
}

function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    title: str(r.title, 160) || 'Smart notes',
    clean_text: str(r.clean_text, 60000),
    summary: str(r.summary, 2000),
    sections: arr(r.sections, 16).map(s => ({
      heading: str(s && s.heading, 160),
      points: arr(s && s.points, 12).map(p => str(p, 600)).filter(Boolean),
      keywords: arr(s && s.keywords, 8).map(k => str(k, 60)).filter(Boolean),
      related: Boolean(s && s.related),
    })).filter(s => s.heading || s.points.length),
    topic_tree: cleanNode(r.topic_tree, 0) || { label: str(r.title, 140) || '—', meaning: '', keywords: [], children: [] },
    flowcharts: arr(r.flowcharts, 4).map(f => ({
      title: str(f && f.title, 140),
      steps: arr(f && f.steps, 10).map(s => ({ label: str(s && s.label, 120), detail: str(s && s.detail, 400) })).filter(s => s.label),
    })).filter(f => f.steps.length >= 2),
    key_terms: arr(r.key_terms, 24).map(k => ({ term: str(k && k.term, 80), meaning: str(k && k.meaning, 400) })).filter(k => k.term),
    related_topics: arr(r.related_topics, 10).map(k => ({ topic: str(k && k.topic, 120), why: str(k && k.why, 400) })).filter(k => k.topic),
    quick_revision: arr(r.quick_revision, 15).map(q => str(q, 300)).filter(Boolean),
  };
}

/* ---------- Handler ---------- */
module.exports = async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') return send(res, 204);
  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
  if (!process.env.GEMINI_API_KEY) return send(res, 503, { error: 'setup', message: 'Smart notes are not switched on yet (the site owner needs to add a Gemini API key).' });

  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'bad body' }); }
  const vid = String(body.vid || '');
  const source = ['speech', 'pdf', 'docx', 'text'].includes(body.source) ? body.source : 'text';
  const target = body.target === 'hi' ? 'hi' : 'en';
  const title = str(body.title, 120);
  let text = str(body.text, 200000).replace(/\s+\n/g, '\n').trim();
  if (!ID_RE.test(vid)) return send(res, 400, { error: 'bad visitor id' });
  if (text.length < 40) return send(res, 400, { error: 'too short', message: 'There is not enough text to make notes. Record or add a bit more.' });
  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS);

  const hasStore = Boolean(storeConfig());
  const cacheKey = 'ainotes:' + crypto.createHash('sha256').update(`${source}|${target}|${text}`).digest('hex').slice(0, 32);
  if (hasStore) {
    const [cached] = await pipeline([['GET', cacheKey]]).catch(() => [null]);
    if (cached) {
      try { return send(res, 200, { notes: JSON.parse(cached), cached: true, truncated }); } catch { /* fall through */ }
    }
  }

  const admin = isAdmin(req);
  const day = dayKey();
  const vKey = `ai:${day}:v:${vid}`;
  const tKey = `ai:${day}:total`;
  if (hasStore && !admin) {
    const [used, total] = await pipeline([['GET', vKey], ['GET', tKey]]).catch(() => [0, 0]);
    if (Number(used) >= PER_VISITOR) {
      return send(res, 429, { error: 'limit', message: `You've used today's ${PER_VISITOR} smart notes. Please try again tomorrow.` });
    }
    if (Number(total) >= DAILY_TOTAL) {
      return send(res, 429, { error: 'limit', message: 'Smart notes have reached today\'s limit for the whole site. Please try again tomorrow.' });
    }
  }

  let result;
  try {
    result = await generate(buildPrompt({ text, source, target, title }));
  } catch (err) {
    const quota = err.status === 429;
    console.error('notes failed', err.status || err.name, String(err.detail || err.message).slice(0, 300));
    return send(res, quota ? 429 : 502, {
      error: quota ? 'busy' : 'ai failed',
      message: quota ? 'The AI is busy right now (free limit reached). Please try again in a few minutes.'
        : 'The AI could not make notes this time. Please try again.',
    });
  }

  let notes;
  try {
    notes = normalize(parseJson(result.text));
    if (source !== 'speech') notes.clean_text = ''; // only recordings get a cleaned-up transcript
  } catch {
    return send(res, 502, { error: 'bad ai output', message: 'The AI returned notes in a broken format. Please try again.' });
  }

  if (hasStore) {
    const cmds = [];
    if (!admin) cmds.push(['INCR', vKey], ['EXPIRE', vKey, 2 * 86400], ['INCR', tKey], ['EXPIRE', tKey, 2 * 86400]);
    const json = JSON.stringify(notes);
    if (json.length < 400000) cmds.push(['SET', cacheKey, json, 'EX', CACHE_SECONDS]);
    await pipeline(cmds).catch(() => {});
  }
  return send(res, 200, { notes, cached: false, truncated, model: result.model });
};
