// Static data loaders (all under docs/data/, built by build/build.py). Everything is cached in memory.
const cache = new Map();

// data/version.json changes whenever the data does; every other file is fetched with ?v=<it>
const version = fetch('data/version.json', { cache: 'no-cache' })
  .then((r) => r.json())
  .then((x) => x.v)
  .catch(() => String(Date.now()));

async function getJSON(path) {
  if (!cache.has(path)) {
    const p = version.then((v) => fetch(`${path}?v=${v}`)).then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.json();
    });
    p.catch(() => cache.delete(path)); // allow retry after a network error
    cache.set(path, p);
  }
  return cache.get(path);
}

export const shardKey = (w) => {
  const k = w.replace(/[^a-z]/g, '').slice(0, 2);
  return k.length === 2 ? k : k + '_';
};

export const loadListMeta = () => getJSON('data/lists.json');
/** [[word, shortZh, rank], ...] ordered by frequency */
export const loadList = (id) => getJSON(`data/lists/${id}.json`);
export const loadRoots = () => getJSON('data/roots.json');
export const loadForms = () => getJSON('data/forms.json');

export async function getWord(w) {
  if (!w) return null;
  w = w.toLowerCase();
  const shard = await getJSON(`data/words/${shardKey(w)}.json`).catch(() => ({}));
  return shard[w] || null;
}

export async function getWords(ws) {
  const out = {};
  await Promise.all(
    [...new Set(ws.map(shardKey))].map((k) => getJSON(`data/words/${k}.json`).catch(() => ({})))
  );
  for (const w of ws) out[w] = await getWord(w);
  return out;
}

// word -> {zh, i} where i is the frequency order across the whole universe
let zhIndex = null;
export async function loadIndex() {
  if (!zhIndex) {
    const rows = await getJSON('data/zh.json');
    zhIndex = new Map(rows.map(([w, zh], i) => [w, { zh, i }]));
    zhIndex.rows = rows;
  }
  return zhIndex;
}

/** Map a surface token to a known headword (inflection table + simple rules). */
export async function lemmatize(token) {
  const [idx, forms] = await Promise.all([loadIndex(), loadForms()]);
  const t = token.toLowerCase().replace(/^'+|'+$/g, '').replace(/'s$/, '');
  if (idx.has(t)) return t;
  if (forms[t]) return forms[t];
  const tries = [];
  if (t.endsWith('ies')) tries.push(t.slice(0, -3) + 'y');
  if (t.endsWith('es')) tries.push(t.slice(0, -2));
  if (t.endsWith('s')) tries.push(t.slice(0, -1));
  if (t.endsWith('ied')) tries.push(t.slice(0, -3) + 'y');
  if (t.endsWith('ed')) tries.push(t.slice(0, -2), t.slice(0, -1), t.slice(0, -3));
  if (t.endsWith('ing')) tries.push(t.slice(0, -3), t.slice(0, -3) + 'e', t.slice(0, -4));
  if (t.endsWith('ly')) tries.push(t.slice(0, -2), t.slice(0, -3) + 'y');
  for (const c of tries) if (c.length > 2 && idx.has(c)) return c;
  return null;
}
