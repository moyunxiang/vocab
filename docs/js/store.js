// Learning state in localStorage + SM-2 scheduling (day granularity).
const KEY = 'vocab.v1';

const DEFAULTS = {
  settings: { list: 'ielts', daily: 20, accent: 'us', order: 'freq', level: '', style: 'daily', length: 'medium' },
  cards: {}, // word -> {ef, ivl, reps, lapses, due, first, last, m (mastered)}
  book: {}, // word -> added timestamp
  queue: [], // words to learn next (from roots page / generated texts), before the list order
  log: {}, // 'YYYY-MM-DD' -> {n: new learned, r: reviews}
  hist: [], // recent generations [{t, mode, zh, title}]
};

let state = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && typeof s === 'object') {
      return { ...structuredClone(DEFAULTS), ...s, settings: { ...DEFAULTS.settings, ...(s.settings || {}) } };
    }
  } catch {}
  return structuredClone(DEFAULTS);
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('save failed', e);
  }
}

export const S = () => state;
export const settings = () => state.settings;
export function setSetting(k, v) {
  state.settings[k] = v;
  save();
}

// ── days ──
export function today() {
  const d = new Date();
  return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
}
export function dayStr(n = today()) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}
function logToday() {
  const k = dayStr();
  return (state.log[k] ||= { n: 0, r: 0 });
}
export const todayLog = () => state.log[dayStr()] || { n: 0, r: 0 };

export function streak() {
  let n = 0;
  let d = today();
  if (!state.log[dayStr(d)]) d -= 1; // today not started yet doesn't break the streak
  while (state.log[dayStr(d)]) {
    n++;
    d--;
  }
  return n;
}

// ── cards ──
export const card = (w) => state.cards[w];
export const isLearned = (w) => !!state.cards[w];

export function dueWords() {
  const t = today();
  return Object.entries(state.cards)
    .filter(([, c]) => !c.m && c.due <= t)
    .sort((a, b) => a[1].due - b[1].due || a[1].ef - b[1].ef)
    .map(([w]) => w);
}

export function learnedCount(words) {
  let n = 0;
  for (const w of words) if (state.cards[w]) n++;
  return n;
}

/**
 * q: 0 = 不认识, 3 = 模糊, 5 = 认识.  Returns true if the word should come back in this session.
 * First sight of a word counts as "new learned" for today.
 */
export function grade(w, q) {
  const t = today();
  let c = state.cards[w];
  const isNew = !c;
  if (!c) c = state.cards[w] = { ef: 2.5, ivl: 0, reps: 0, lapses: 0, due: t, first: t };
  if (isNew) logToday().n++;
  else logToday().r++;
  c.last = t;
  c.ef = Math.max(1.3, Math.min(3.0, c.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))));
  let again = false;
  if (q < 3) {
    if (!isNew) c.lapses++;
    c.reps = 0;
    c.ivl = 0;
    c.due = t; // stays due today until answered correctly
    again = true;
  } else if (q === 3) {
    c.ivl = c.reps === 0 ? 1 : Math.max(1, Math.round(c.ivl * 1.2));
    c.reps++;
    c.due = t + c.ivl;
  } else {
    c.ivl = c.reps === 0 ? 1 : c.reps === 1 ? 3 : Math.round(Math.max(c.ivl, 1) * c.ef);
    c.reps++;
    c.due = t + c.ivl;
  }
  state.queue = state.queue.filter((x) => x !== w);
  save();
  return again;
}

export function markMastered(w, on = true) {
  const t = today();
  let c = state.cards[w];
  if (!c) {
    c = state.cards[w] = { ef: 2.8, ivl: 0, reps: 0, lapses: 0, due: t, first: t };
    logToday().n++;
  }
  c.m = on ? 1 : 0;
  if (on) c.due = t + 3650;
  else c.due = t;
  c.last = t;
  state.queue = state.queue.filter((x) => x !== w);
  save();
}

/** a wrong quiz answer puts the word back into today's review */
export function lapse(w) {
  const c = state.cards[w];
  if (!c) return;
  c.due = today();
  c.reps = 0;
  c.ef = Math.max(1.3, c.ef - 0.15);
  save();
}

export function resetWord(w) {
  delete state.cards[w];
  save();
}

// ── queue / book ──
export function enqueue(words) {
  const set = new Set(state.queue);
  let n = 0;
  for (const w of words) if (!state.cards[w] && !set.has(w)) (state.queue.push(w), set.add(w), n++);
  save();
  return n;
}
export const inBook = (w) => !!state.book[w];
export function toggleBook(w, on = !state.book[w]) {
  if (on) state.book[w] = Date.now();
  else delete state.book[w];
  save();
  return on;
}
export function addToBook(words) {
  let n = 0;
  for (const w of words) if (!state.book[w]) (state.book[w] = Date.now(), n++);
  save();
  return n;
}

export function pushHist(item) {
  state.hist = [item, ...state.hist.filter((h) => h.zh !== item.zh || h.mode !== item.mode)].slice(0, 12);
  save();
}

// ── backup ──
export function exportJSON() {
  return JSON.stringify({ app: 'moyunxiang.com/vocab', v: 1, at: new Date().toISOString(), state }, null, 1);
}
export function importJSON(text) {
  const obj = JSON.parse(text);
  const s = obj.state || obj;
  if (!s || typeof s.cards !== 'object') throw new Error('不是 Vocab 的备份文件');
  state = { ...structuredClone(DEFAULTS), ...s, settings: { ...DEFAULTS.settings, ...(s.settings || {}) } };
  save();
}
