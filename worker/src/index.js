// Cloudflare Worker for moyunxiang.com/vocab — the AI half of the vocabulary site.
//
// Served at https://vocab-api.moyunxiang.com (custom domain in wrangler.toml); the static site at
// moyunxiang.com/vocab/ is GitHub Pages and calls these with CORS. The /vocab/api prefix is optional:
//   GET  /vocab/api/health
//   GET  /vocab/api/explain?w=<word>      roots / etymology / memory hook / scene examples
//                                         (cached in KV forever, one generation per word)
//   POST /vocab/api/generate  {zh, level, style, length, words?}   Chinese idea -> English passage
//   POST /vocab/api/upgrade   {zh}                                  plain vs. advanced translation
//   POST /vocab/api/story     {words:[...], zh}                     story that uses the given words
//   GET  /vocab/api/lookup?q=<中文>                                 Chinese -> English candidates
//
// Model: Workers AI. MODELS is a comma-separated fallback chain; the first model that
// returns valid JSON wins. Abuse control: per-IP rate limits, input length caps, word
// allow-list for the KV cache. Nothing the user types is logged or stored.

import WORDS from './words.json';

const WORD_SET = new Set(WORDS);
const MAX_ZH = 300;

const LEVELS = {
  cet4: 'CET-4 (Chinese college English band 4, ~B1)',
  cet6: 'CET-6 (Chinese college English band 6, ~B2)',
  ielts: 'IELTS band 7 (~C1)',
  toefl: 'TOEFL 100+ (~C1)',
  gre: 'GRE verbal (advanced, C2 vocabulary)',
  awl: 'academic writing (Academic Word List vocabulary, C1)',
};
const STYLES = {
  daily: 'a natural everyday piece (conversation-friendly, like a short blog post)',
  academic: 'an academic paragraph (formal, cohesive, hedged claims)',
  ielts: 'an IELTS Task 2 body paragraph (topic sentence, explanation, example)',
  email: 'a polite email (greeting, body, closing)',
  story: 'a short vivid story',
};
const LENGTHS = { short: 80, medium: 150, long: 250 };

// ───────────────────────── helpers ─────────────────────────
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

const err = (status, message, code) => json({ error: message, code }, status);

function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  // drop control chars, collapse whitespace
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? null : s;
}

async function readJson(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 8000) throw new HttpError(413, '请求太大');
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, '请求格式不对（需要 JSON）');
  }
}

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function limit(binding, request) {
  if (!binding) return;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const { success } = await binding.limit({ key: ip });
  if (!success) throw new HttpError(429, '请求太频繁了，歇一分钟再试', 'rate_limited');
}

// Pull the generated text out of whichever response shape the model uses.
function extractText(res) {
  if (res == null) return '';
  if (typeof res === 'string') return res;
  if (typeof res.response === 'string') return res.response;
  if (res.response && typeof res.response === 'object') return JSON.stringify(res.response);
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (typeof res.output_text === 'string') return res.output_text;
  if (Array.isArray(res.output)) {
    const parts = [];
    for (const item of res.output) {
      if (item.type === 'message' && Array.isArray(item.content)) {
        for (const p of item.content) if (typeof p.text === 'string') parts.push(p.text);
      }
    }
    if (parts.length) return parts.join('');
  }
  return '';
}

function parseJsonLoose(text) {
  if (!text) return null;
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  const body = t.slice(a, b + 1);
  try {
    return JSON.parse(body);
  } catch {}
  try {
    return JSON.parse(escapeControlInStrings(body));
  } catch {
    return null;
  }
}

// Models often put raw newlines / tabs inside JSON strings (e.g. multi-paragraph stories).
function escapeControlInStrings(s) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      else if (ch === '\n') { out += '\\n'; continue; }
      else if (ch === '\r') continue;
      else if (ch === '\t') { out += '\\t'; continue; }
    } else if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

// Run the prompt through the model chain until one returns JSON that passes `check`.
async function askModel(env, system, user, check, maxTokens = 1400) {
  const models = (env.MODELS || '@cf/meta/llama-3.3-70b-instruct-fp8-fast')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let lastErr = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const input = {
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: maxTokens,
          temperature: attempt === 0 ? 0.6 : 0.3,
        };
        if (/gpt-oss/.test(model)) input.reasoning = { effort: 'low' }; // short tasks; cuts latency
        const res = await env.AI.run(model, input);
        const text = extractText(res);
        const data = parseJsonLoose(text);
        const ok = data && check(data);
        if (ok) return { data: ok, model };
        // diagnostics only: model, sizes and response shape; never the user's input
        console.log(`reject ${model} try${attempt}: finish=${res?.choices?.[0]?.finish_reason} text=${text.length} json=${!!data} keys=${Object.keys(res || {}).join('|')} tail=${JSON.stringify(text.slice(-60))}`);
        lastErr = new Error('bad_json');
      } catch (e) {
        lastErr = e;
        const msg = String(e && e.message);
        console.log(`error ${model}: ${msg.slice(0, 160)}`);
        // daily free allocation exhausted -> no point trying other models
        if (/4006|neurons|quota|allocation/i.test(msg)) {
          throw new HttpError(503, '今天的免费 AI 额度用完了，明天再来；不依赖 AI 的功能照常可用', 'quota');
        }
        break; // model error (not found / overloaded): try the next model
      }
    }
  }
  console.log('model chain failed:', lastErr && String(lastErr.message).slice(0, 200));
  throw new HttpError(502, 'AI 这次没给出能用的结果，请再试一次', 'model_failed');
}

// ───────────────────────── validators ─────────────────────────
const str = (x, max = 4000) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);

// models like U+2011 (non-breaking hyphen) and curly quotes; the page tokenises plain ASCII
const normPunct = (t) => t.replace(/[\u2010-\u2015]/g, (c) => (c === '\u2014' || c === '\u2015' ? '\u2014' : '-')).replace(/[\u2018\u2019]/g, "'");

function checkPassage(d) {
  const en = normPunct(str(d.en, 3000));
  if (en.split(/\s+/).length < 20) return null;
  return {
    title: str(d.title, 120),
    en,
    zh: str(d.zh, 3000),
    keywords: arr(d.keywords, 16)
      .map((k) => ({ word: normPunct(str(k.word, 40)).toLowerCase(), zh: str(k.zh, 60), note: str(k.note, 120) }))
      .filter((k) => k.word),
    phrases: arr(d.phrases, 10)
      .map((p) => ({ en: normPunct(str(p.en, 80)), zh: str(p.zh, 80) }))
      .filter((p) => p.en),
  };
}

function checkUpgrade(d) {
  const basic = str(d.basic, 1500);
  const advanced = str(d.advanced, 1500);
  if (!basic || !advanced) return null;
  return {
    basic,
    advanced,
    swaps: arr(d.swaps, 10)
      .map((s) => ({ from: str(s.from, 60), to: str(s.to, 60), why: str(s.why, 160) }))
      .filter((s) => s.from && s.to),
  };
}

function checkExplain(d) {
  const scenes = d.scenes && typeof d.scenes === 'object' ? d.scenes : {};
  const pick = (k) =>
    arr(scenes[k], 3)
      .map((e) => ({ en: str(e.en, 300), zh: str(e.zh, 200) }))
      .filter((e) => e.en);
  const out = {
    etymology: str(d.etymology, 400),
    parts: arr(d.parts, 6)
      .map((p) => ({ part: str(p.part, 20), meaning: str(p.meaning, 60) }))
      .filter((p) => p.part),
    hook: str(d.hook, 300),
    scenes: { daily: pick('daily'), academic: pick('academic'), exam: pick('exam') },
    collocations: arr(d.collocations, 8).map((c) => str(c, 60)).filter(Boolean),
    synonyms: arr(d.synonyms, 6)
      .map((s) => ({ word: str(s.word, 30), diff: str(s.diff, 120) }))
      .filter((s) => s.word),
    antonyms: arr(d.antonyms, 6).map((a) => str(a, 30)).filter(Boolean),
  };
  if (!out.hook && !out.scenes.daily.length) return null;
  return out;
}

function checkLookup(d) {
  const words = arr(d.words, 8)
    .map((w) => ({ word: str(w.word, 40).toLowerCase(), zh: str(w.zh, 60), note: str(w.note, 80) }))
    .filter((w) => /^[a-z][a-z' -]*$/.test(w.word));
  return words.length ? { words } : null;
}

// ───────────────────────── prompts ─────────────────────────
const SYS_BASE =
  'You are an expert English vocabulary coach for Chinese university students. ' +
  'Always answer with ONE valid JSON object and nothing else (no markdown fences, no commentary). ' +
  'Chinese text must be Simplified Chinese.';

function generatePrompt({ zh, level, style, length, words }) {
  const target = LENGTHS[length] || 150;
  const must = words.length
    ? `\nYou MUST naturally use every one of these words (any inflected form is fine): ${words.join(', ')}.`
    : '';
  return (
    `The learner describes, in Chinese, what they want to say:\n"""${zh}"""\n\n` +
    `Write ${STYLES[style] || STYLES.daily} in English that expresses this idea, about ${target} words, ` +
    `pitched at ${LEVELS[level] || LEVELS.ielts} level: use 6-10 genuinely useful vocabulary items of that level, ` +
    `but keep it idiomatic and natural, never a word list in disguise. ` +
    `Do not invent statistics, studies, quotes or named sources; if an example helps, make it clearly hypothetical or everyday.${must}\n\n` +
    'Return JSON with exactly these keys:\n' +
    '{"title": short English title,\n' +
    ' "en": the English text (plain text, paragraphs separated by \\n),\n' +
    ' "zh": a faithful Simplified Chinese translation of "en",\n' +
    ' "keywords": [{"word": the target vocabulary item exactly as its dictionary headword (lowercase), "zh": its meaning in this context, "note": one short usage tip in Chinese}],\n' +
    ' "phrases": [{"en": a useful collocation or phrase from the text, "zh": Chinese}]}'
  );
}

function upgradePrompt({ zh }) {
  return (
    `Translate this Chinese into English twice:\n"""${zh}"""\n\n` +
    '1) "basic": a correct but plain translation a CET-4 student would write.\n' +
    '2) "advanced": a natural, precise, higher-level version an IELTS 8 / GRE writer would write (do not make it pompous).\n' +
    'Then list the most instructive upgrades.\n' +
    'Return JSON: {"basic": "...", "advanced": "...", "swaps": [{"from": plain word/phrase, "to": better word/phrase, "why": reason in Chinese, under 40 characters}]}'
  );
}

function storyPrompt({ zh, words }) {
  return (
    `Write a short, memorable English story (120-180 words) on this theme (given in Chinese): """${zh || '校园生活'}""".\n` +
    `It MUST use every one of these words, each in a context that makes its meaning obvious: ${words.join(', ')}.\n` +
    'Return JSON: {"title": "...", "en": "...", "zh": Simplified Chinese translation, ' +
    '"keywords": [{"word": each required word (lowercase headword), "zh": meaning in context, "note": why the context helps remember it, in Chinese}], "phrases": []}'
  );
}

function explainPrompt(w) {
  return (
    `Explain the English word "${w}" for a Chinese learner who wants to truly remember it.\n` +
    'Return JSON with these keys:\n' +
    '{"etymology": origin and how the parts build the meaning, in Chinese, 1-2 sentences,\n' +
    ' "parts": [{"part": prefix/root/suffix as it appears in the word, "meaning": Chinese meaning}] (empty if the word has no meaningful parts),\n' +
    ' "hook": a vivid memory hook in Chinese (image, story, or word-part association; avoid crude homophones),\n' +
    ' "scenes": {"daily": [2 examples], "academic": [2 examples], "exam": [2 examples usable in IELTS/TOEFL writing or speaking]} where each example is {"en": natural sentence using the word, "zh": Chinese translation},\n' +
    ' "collocations": [3-6 common collocations],\n' +
    ' "synonyms": [{"word": near-synonym, "diff": how it differs from the target word, in Chinese}],\n' +
    ' "antonyms": [antonyms]}\n' +
    'Be accurate: if you are unsure about the etymology, say so briefly instead of inventing one.'
  );
}

function lookupPrompt(q) {
  return (
    `A Chinese learner wants the English word(s) for: """${q}""".\n` +
    'Give up to 6 candidates, most common first, covering different shades of meaning or register.\n' +
    'Return JSON: {"words": [{"word": English word or short phrase, "zh": Chinese meaning, "note": when to use it, in Chinese, under 30 characters}]}'
  );
}

// ───────────────────────── handlers ─────────────────────────
function parseWords(list) {
  return arr(list, 8)
    .map((w) => (typeof w === 'string' ? w.trim().toLowerCase() : ''))
    .filter((w) => /^[a-z][a-z-]{0,30}$/.test(w));
}

async function handleGenerate(request, env) {
  await limit(env.RL_GEN, request);
  const body = await readJson(request);
  const zh = cleanText(body.zh, MAX_ZH);
  if (zh === null) throw new HttpError(400, `内容太长了，最多 ${MAX_ZH} 字`);
  if (!zh) throw new HttpError(400, '先写点中文内容');
  const args = {
    zh,
    level: LEVELS[body.level] ? body.level : 'ielts',
    style: STYLES[body.style] ? body.style : 'daily',
    length: LENGTHS[body.length] ? body.length : 'medium',
    words: parseWords(body.words),
  };
  const { data, model } = await askModel(env, SYS_BASE, generatePrompt(args), checkPassage, 2600);
  return json({ ...data, model });
}

async function handleUpgrade(request, env) {
  await limit(env.RL_GEN, request);
  const body = await readJson(request);
  const zh = cleanText(body.zh, MAX_ZH);
  if (zh === null) throw new HttpError(400, `内容太长了，最多 ${MAX_ZH} 字`);
  if (!zh) throw new HttpError(400, '先写一句中文');
  const { data, model } = await askModel(env, SYS_BASE, upgradePrompt({ zh }), checkUpgrade, 1200);
  return json({ ...data, model });
}

async function handleStory(request, env) {
  await limit(env.RL_GEN, request);
  const body = await readJson(request);
  const words = parseWords(body.words);
  if (words.length < 2) throw new HttpError(400, '至少选 2 个词');
  const zh = cleanText(body.zh || '', 100);
  if (zh === null) throw new HttpError(400, '主题太长了，最多 100 字');
  const { data, model } = await askModel(env, SYS_BASE, storyPrompt({ zh, words }), checkPassage, 2600);
  return json({ ...data, model });
}

async function handleExplain(url, request, env) {
  const w = (url.searchParams.get('w') || '').trim().toLowerCase();
  if (!WORD_SET.has(w)) throw new HttpError(404, '词库里没有这个词', 'unknown_word');
  const key = `explain:v1:${w}`;
  if (env.CACHE) {
    const hit = await env.CACHE.get(key, 'json');
    if (hit) return json({ ...hit, cached: true }, 200, { 'cache-control': 'public, max-age=86400' });
  }
  await limit(env.RL_EXPLAIN, request);
  const { data, model } = await askModel(env, SYS_BASE, explainPrompt(w), checkExplain, 2400);
  const out = { word: w, ...data, model, at: new Date().toISOString().slice(0, 10) };
  if (env.CACHE) await env.CACHE.put(key, JSON.stringify(out));
  return json({ ...out, cached: false });
}

async function handleLookup(url, request, env) {
  const q = cleanText(url.searchParams.get('q') || '', 40);
  if (!q) throw new HttpError(400, '查询内容为空或太长（最多 40 字）');
  await limit(env.RL_EXPLAIN, request);
  const { data, model } = await askModel(env, SYS_BASE, lookupPrompt(q), checkLookup, 700);
  return json({ ...data, model });
}

// The site (moyunxiang.com/vocab/) calls this API on vocab-api.moyunxiang.com; localhost is for dev.
const DEV_ORIGIN = /^(https:\/\/(www\.)?moyunxiang\.com|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const dev = DEV_ORIGIN.test(origin);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: dev ? 204 : 403,
        headers: dev
          ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }
          : {},
      });
    }
    const res = await route(request, env);
    if (dev) res.headers.set('access-control-allow-origin', origin);
    return res;
  },
};

async function route(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/vocab\/api/, '').replace(/\/+$/, '') || '/';
    try {
      if (request.method === 'GET' && path === '/health') {
        return json({ ok: true, words: WORD_SET.size, models: env.MODELS });
      }
      if (request.method === 'GET' && path === '/explain') return await handleExplain(url, request, env);
      if (request.method === 'GET' && path === '/lookup') return await handleLookup(url, request, env);
      if (request.method === 'POST' && path === '/generate') return await handleGenerate(request, env);
      if (request.method === 'POST' && path === '/upgrade') return await handleUpgrade(request, env);
      if (request.method === 'POST' && path === '/story') return await handleStory(request, env);
      return err(404, 'not found');
    } catch (e) {
      if (e instanceof HttpError) return err(e.status, e.message, e.code);
      console.log('unhandled:', String(e && e.stack).slice(0, 300));
      return err(500, '服务器出错了，请稍后再试');
    }
}
