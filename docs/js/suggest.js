// Search-as-you-type dropdown for the top-bar search box.
// English: exact / inflected form first, then prefix matches by frequency.
// Chinese: words whose gloss contains the text, earliest sense first.
import { loadIndex, lemmatize } from './data.js?v=8d60578a';
import { esc } from './ui.js?v=8d60578a';
import * as store from './store.js?v=8d60578a';

const MAX = 8;

export function attachSuggest(form, input) {
  const box = document.createElement('div');
  box.className = 'suggest';
  box.hidden = true;
  box.setAttribute('role', 'listbox');
  form.appendChild(box);
  let items = [];
  let active = -1;
  let seq = 0;

  async function compute(q) {
    const idx = await loadIndex();
    const out = [];
    const seen = new Set();
    const push = (w) => {
      if (w && !seen.has(w) && idx.has(w)) {
        seen.add(w);
        out.push([w, idx.get(w).zh]);
      }
    };
    if (/[一-鿿]/.test(q)) {
      idx.rows
        .map((r, i) => [r[0], i, r[1].indexOf(q)])
        .filter((x) => x[2] >= 0)
        .sort((a, b) => (a[2] > 14) - (b[2] > 14) || a[1] - b[1])
        .slice(0, MAX)
        .forEach((x) => push(x[0]));
    } else {
      const ql = q.toLowerCase();
      push(ql);
      push(await lemmatize(ql));
      for (const [w] of idx.rows) {
        if (out.length >= MAX) break;
        if (w.startsWith(ql)) push(w);
      }
    }
    return out.slice(0, MAX);
  }

  function paint(q) {
    if (!items.length) {
      box.innerHTML = `<div class="sg-empty">词库里没有以「${esc(q)}」开头的词 · 回车搜索全文</div>`;
    } else {
      box.innerHTML = items
        .map(
          ([w, zh], i) => `<a class="sg ${i === active ? 'on' : ''}" role="option" href="#/w/${encodeURIComponent(w)}" data-i="${i}">
            <b>${hlPrefix(w, q)}</b><span>${esc(zh.replace(/^[a-z]+\.\s*/, '').slice(0, 40))}</span>${store.isLearned(w) ? '<i>✓</i>' : ''}</a>`
        )
        .join('');
    }
    box.hidden = false;
  }
  const hlPrefix = (w, q) =>
    !/[一-鿿]/.test(q) && w.startsWith(q.toLowerCase()) ? `<u>${esc(w.slice(0, q.length))}</u>${esc(w.slice(q.length))}` : esc(w);

  const close = () => {
    box.hidden = true;
    active = -1;
  };

  input.addEventListener('input', async () => {
    const q = input.value.trim();
    const my = ++seq;
    if (!q) return close();
    const res = await compute(q);
    if (my !== seq) return; // a newer keystroke won
    items = res;
    active = items.length ? 0 : -1;
    paint(q);
  });
  input.addEventListener('focus', () => input.value.trim() && input.dispatchEvent(new Event('input')));
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      paint(input.value.trim());
    } else if (e.key === 'Escape') {
      close();
    } else if (e.key === 'Enter' && active >= 0 && items[active]) {
      e.preventDefault();
      location.hash = `#/w/${encodeURIComponent(items[active][0])}`;
      input.value = '';
      close();
      input.blur();
    }
  });
  box.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus so the click lands
  box.addEventListener('click', (e) => {
    if (e.target.closest('.sg')) {
      input.value = '';
      close();
      input.blur();
    }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  addEventListener('hashchange', close);
  // "/" focuses search, like many dictionary sites
  addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input,textarea,select')) {
      e.preventDefault();
      input.focus();
    }
  });
}
