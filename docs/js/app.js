// Hash router.
import { $, $$, esc } from './ui.js?v=8d60578a';
import { attachSuggest } from './suggest.js?v=8d60578a';
import * as store from './store.js?v=8d60578a';
import { home } from './views/home.js?v=8d60578a';
import { learn, review, practice } from './views/learn.js?v=8d60578a';
import { gen } from './views/gen.js?v=8d60578a';
import { roots, rootPage, wordPage, search, book } from './views/browse.js?v=8d60578a';

const routes = [
  [/^\/?$/, home, 'home'],
  [/^\/learn$/, learn, 'home'],
  [/^\/review$/, review, 'home'],
  [/^\/practice$/, practice, 'home'],
  [/^\/gen$/, gen, 'gen'],
  [/^\/roots$/, roots, 'roots'],
  [/^\/r\/(.+)$/, rootPage, 'roots'],
  [/^\/w\/(.+)$/, wordPage, 'search'],
  [/^\/search$/, search, 'search'],
  [/^\/book$/, book, 'book'],
];

let cleanup = null;

async function render() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  const params = new URLSearchParams(query);
  const view = $('#view');
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  for (const [re, fn, nav] of routes) {
    const m = path.match(re);
    if (!m) continue;
    $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.nav === nav));
    view.innerHTML = '<div class="empty"><span class="spin"></span></div>';
    try {
      cleanup = await fn(view, decodeURIComponent(m[1] || ''), params);
    } catch (e) {
      console.error(e);
      view.innerHTML = `<div class="empty err">出错了：${esc(e.message)}<br><a class="link" href="#/">回首页</a></div>`;
    }
    if (!params.has('keep')) window.scrollTo(0, 0);
    return;
  }
  view.innerHTML = '<div class="empty">没有这个页面。<a class="link" href="#/">回首页</a></div>';
}

// one-click colour schemes, applied in place (no reload, scroll position kept)
function paintTheme() {
  const t = store.settings().theme || 'vc';
  document.documentElement.dataset.theme = t;
  $$('#themes button').forEach((b) => b.classList.toggle('on', b.dataset.theme === t));
}
$('#themes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme]');
  if (!b) return;
  store.setSetting('theme', b.dataset.theme);
  paintTheme();
});
paintTheme();

$('#gsearch').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#gq').value.trim();
  if (!q) return;
  location.hash = /^[a-zA-Z][a-zA-Z' -]*$/.test(q) && !q.includes(' ') ? `#/w/${encodeURIComponent(q.toLowerCase())}` : `#/search?q=${encodeURIComponent(q)}`;
  $('#gq').blur();
});

attachSuggest($('#gsearch'), $('#gq'));

addEventListener('hashchange', render);
render();
