// Calls to the Cloudflare Worker (vocab-api.moyunxiang.com). Override with ?api=<base> (saved) for local dev.
const qs = new URLSearchParams(location.search);
if (qs.has('api')) localStorage.setItem('vocab.api', qs.get('api'));
const BASE = localStorage.getItem('vocab.api') || 'https://vocab-api.moyunxiang.com/vocab/api';

async function call(path, opts = {}) {
  let r;
  try {
    r = await fetch(BASE + path, {
      ...opts,
      headers: opts.body ? { 'content-type': 'application/json' } : undefined,
    });
  } catch {
    throw new Error('连不上 AI 服务，检查一下网络');
  }
  let data = null;
  try {
    data = await r.json();
  } catch {}
  if (!r.ok) throw new Error((data && data.error) || `AI 服务出错（HTTP ${r.status}）`);
  return data;
}

export const api = {
  explain: (w) => call(`/explain?w=${encodeURIComponent(w)}`),
  lookup: (q) => call(`/lookup?q=${encodeURIComponent(q)}`),
  generate: (body) => call('/generate', { method: 'POST', body: JSON.stringify(body) }),
  upgrade: (body) => call('/upgrade', { method: 'POST', body: JSON.stringify(body) }),
  story: (body) => call('/story', { method: 'POST', body: JSON.stringify(body) }),
};
