// 词根浏览 / 词根页 / 单词页 / 查词 / 生词本
import { api } from '../api.js?v=fb6fd0b9';
import { loadRoots, getWord, getWords, loadIndex, lemmatize } from '../data.js?v=fb6fd0b9';
import * as store from '../store.js?v=fb6fd0b9';
import { esc, $, $$, toast, cardHTML, loadExplain, LIST_LABEL, dueLabel } from '../ui.js?v=fb6fd0b9';

const TYPE_LABEL = { p: '前缀', r: '词根', s: '后缀' };
const plain = (zh) => (zh || '').replace(/^[a-z]+\.\s*/, '');

// ───────── 词根列表 ─────────
export async function roots(view, _, params) {
  const R = await loadRoots();
  let type = params.get('t') || 'r';
  let q = '';
  view.innerHTML = `
    <div class="search"><input type="search" id="rq" placeholder="搜词根、含义或例词：spect、看、inspect" autocomplete="off" autocapitalize="off"></div>
    <div class="row" style="margin:14px 0 12px;justify-content:space-between">
      <div class="chips" id="rt">${['r', 'p', 's'].map((t) => `<button data-t="${t}">${TYPE_LABEL[t]}</button>`).join('')}</div>
      <span class="muted" style="font-size:13px">按词库里同根词的数量排序</span></div>
    <div class="rgrid" id="rg"></div>`;
  const paint = () => {
    $$('#rt button', view).forEach((b) => b.classList.toggle('on', b.dataset.t === type));
    const items = Object.entries(R)
      .filter(([, r]) => (q ? true : r.type === type))
      .filter(([, r]) => !q || r.forms.some((f) => f.includes(q)) || r.zh.includes(q) || r.en.includes(q) || r.words.some((w) => w === q))
      .sort((a, b) => b[1].n - a[1].n);
    $('#rg', view).innerHTML = items.length
      ? items
          .map(([k, r]) => `<a class="rcard t-${r.type}" href="#/r/${encodeURIComponent(k)}">
            <div class="f">${esc(r.forms.slice(0, 3).join(' / '))}<small>${TYPE_LABEL[r.type]} · ${r.n} 词</small></div>
            <div class="m">${esc(r.zh)} <span class="muted en">${esc(r.en)}</span></div>
            <div class="x">${esc(r.words.slice(0, 5).join(' · '))}</div></a>`)
          .join('')
      : '<div class="empty">没找到</div>';
  };
  $('#rt', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (b) {
      type = b.dataset.t;
      history.replaceState(null, '', `#/roots?t=${type}`);
      paint();
    }
  });
  $('#rq', view).addEventListener('input', (e) => {
    q = e.target.value.trim().toLowerCase();
    paint();
  });
  paint();
}

// ───────── 单个词根 ─────────
export async function rootPage(view, key) {
  const R = await loadRoots();
  const r = R[key];
  if (!r) {
    view.innerHTML = '<div class="empty">没有这个词根。<a class="link" href="#/roots">看全部词根</a></div>';
    return;
  }
  const D = await getWords(r.words);
  const learned = r.words.filter((w) => store.isLearned(w)).length;
  view.innerHTML = `
    <div><a class="link" href="#/roots?t=${r.type}">← ${TYPE_LABEL[r.type]}</a></div>
    <div class="rhead" style="margin-top:10px">
      <div class="f t-${r.type}">${esc(r.forms.join(' / '))}</div>
      <div class="m">${esc(r.zh)} <span class="muted en">${esc(r.en)}</span></div>
      <div class="muted" style="font-size:13px;margin-top:4px">${TYPE_LABEL[r.type]} · 词库里 ${r.n} 个词${r.n > r.words.length ? `（显示最常用的 ${r.words.length} 个）` : ''} · 已学 ${learned}</div>
    </div>
    <div class="actions"><button class="btn" id="qall">把没学过的加入学习</button><a class="btn ghost" href="#/gen?mode=story&words=${encodeURIComponent(r.words.filter((w) => !store.isLearned(w)).slice(0, 6).join(','))}">用它们编故事</a></div>
    <section class="sec"><div class="fam">${r.words
      .filter((w) => D[w])
      .map((w) => {
        const d = D[w];
        const segs = d.seg ? d.seg.filter((s) => s[1] !== 'link').map((s) => (s[2] === key ? `[${s[0]}]` : s[0])).join(' + ') : '';
        return `<a class="wrow" href="#/w/${encodeURIComponent(w)}"><span class="w">${esc(w)}</span><span class="z">${esc(plain(d.zh[0]))}</span>
          <span class="r">${store.isLearned(w) ? '✓' : ''}</span>${segs ? `<span class="seg-mini">${esc(segs)}</span>` : ''}</a>`;
      })
      .join('')}</div></section>`;
  $('#qall', view).addEventListener('click', () => {
    const n = store.enqueue(r.words);
    toast(n ? `已排进学习 ${n} 个，点「今日 → 学新词」开始` : '这一族都学过了');
  });
}

// ───────── 单词页 ─────────
export async function wordPage(view, w) {
  w = w.toLowerCase();
  let d = await getWord(w);
  if (!d) {
    const lem = await lemmatize(w);
    if (lem && lem !== w) {
      location.replace(`#/w/${encodeURIComponent(lem)}`);
      return;
    }
    view.innerHTML = `<div class="empty">词库（四六级 / 雅思 / 托福 / GRE / 学术）里没有 <b class="en">${esc(w)}</b>。<br>
      <a class="link" href="#/search?q=${encodeURIComponent(w)}">去查词</a></div>`;
    return;
  }
  // sidebar: families of the word's roots (Vocabulary.com "word family" / Oxford "nearby words")
  const R = await loadRoots();
  const segKeys = (t) => (d.seg || []).filter((s) => s[1] === t).map((s) => s[2]).filter((k) => R[k]);
  const famKeys = segKeys('r').length ? segKeys('r') : segKeys('p').slice(0, 1); // roots first; prefix families are noisy
  const famWords = [...new Set(famKeys.flatMap((k) => R[k].words.filter((x) => x !== w).slice(0, 8)))];
  const FD = await getWords(famWords);
  const side = () => `<aside class="side">
      ${famKeys
        .map((k) => {
          const r = R[k];
          const ws = r.words.filter((x) => x !== w && FD[x]).slice(0, 8);
          return ws.length
            ? `<div class="sbox"><h3>同根词 · ${esc(r.forms[0])}（${esc(r.zh)}）</h3><div class="in">${ws
                .map((x) => `<a href="#/w/${encodeURIComponent(x)}"><b>${esc(x)}</b><span class="z">${esc(plain(FD[x].zh[0]).slice(0, 14))}</span></a>`)
                .join('')}<a href="#/r/${encodeURIComponent(k)}" style="font-size:13px;margin-top:4px">全部 ${r.n} 个 →</a></div></div>`
            : '';
        })
        .join('')}
      <div class="sbox"><h3>所在词表</h3><div class="in">${d.lists.map((l) => `<span>${LIST_LABEL[l] || l}</span>`).join('')}</div></div>
    </aside>`;
  const render = () => {
    const c = store.card(w);
    view.innerHTML = `<div class="wpage"><div><div class="card">${cardHTML(d)}</div>
      <div class="wbar">
        <button class="btn" id="bk">${store.inBook(w) ? '★ 在生词本里' : '☆ 加入生词本'}</button>
        ${c ? '' : '<button class="btn ghost" id="lq">加入学习</button>'}
        <button class="btn ghost" id="ms">${c?.m ? '取消「已掌握」' : '标为已掌握'}</button>
        ${c ? '<button class="btn ghost" id="rs">重置进度</button>' : ''}
        <a class="btn ghost" href="#/gen?words=${encodeURIComponent(w)}">用它造一段话</a>
      </div></div>${side()}</div>`;
    $('#bk', view).addEventListener('click', () => {
      store.toggleBook(w);
      render();
    });
    $('#lq', view)?.addEventListener('click', () => {
      store.enqueue([w]);
      toast('下次「学新词」会先学它');
    });
    $('#ms', view).addEventListener('click', () => {
      store.markMastered(w, !c?.m);
      render();
    });
    $('#rs', view)?.addEventListener('click', () => {
      store.resetWord(w);
      render();
    });
    loadExplain(view, w);
  };
  render();
}

// ───────── 查词 ─────────
export async function search(view, _, params) {
  const idx = await loadIndex();
  view.innerHTML = `
    <form class="search" id="sf"><input type="search" id="q" placeholder="英文或中文：abandon / 放弃" autocomplete="off" autocapitalize="off" autofocus>
      <button class="btn">查</button></form>
    <div id="res" style="margin-top:12px"></div>`;
  const inp = $('#q', view);
  const res = $('#res', view);
  inp.value = params.get('q') || '';

  async function run() {
    const q = inp.value.trim();
    history.replaceState(null, '', `#/search${q ? '?q=' + encodeURIComponent(q) : ''}`);
    if (!q) {
      res.innerHTML = `<div class="empty">词库共 ${idx.size} 个词：四六级、雅思、托福、GRE、学术词表（AWL）的并集。<br>中文查词在本地释义里找，找不到可以让 AI 帮忙。</div>`;
      return;
    }
    const isZh = /[一-鿿]/.test(q);
    let rows;
    if (isZh) {
      // senses near the start of the gloss first, then by frequency
      rows = idx.rows
        .map((r, i) => [r, i, r[1].indexOf(q)])
        .filter(([, , p]) => p >= 0)
        .sort((a, b) => (a[2] > 14) - (b[2] > 14) || a[1] - b[1])
        .slice(0, 60)
        .map(([r]) => r);
    } else {
      const ql = q.toLowerCase();
      const exact = idx.has(ql) ? [[ql, idx.get(ql).zh]] : [];
      const lem = await lemmatize(ql);
      if (lem && lem !== ql) exact.push([lem, idx.get(lem)?.zh || '']);
      rows = [...exact, ...idx.rows.filter(([w]) => w.startsWith(ql) && w !== ql && w !== lem)].slice(0, 60);
    }
    res.innerHTML =
      (rows.length
        ? rows
            .map(([w, zh]) => `<a class="wrow" href="#/w/${encodeURIComponent(w)}"><span class="w">${esc(w)}</span><span class="z">${esc(zh)}</span><span class="r">${store.isLearned(w) ? '✓' : ''}</span></a>`)
            .join('')
        : '<div class="empty">本地词库里没有匹配的词</div>') +
      (isZh ? `<div style="margin-top:14px"><button class="btn ghost small" id="ai">让 AI 找更贴切的英文词</button><div id="aio" style="margin-top:8px"></div></div>` : '');
    $('#ai', res)?.addEventListener('click', async (e) => {
      const b = e.target;
      b.disabled = true;
      const o = $('#aio', res);
      o.innerHTML = '<span class="spin"></span>';
      try {
        const r = await api.lookup(q);
        o.innerHTML = r.words
          .map((x) => {
            const inLib = idx.has(x.word);
            return `<${inLib ? `a href="#/w/${encodeURIComponent(x.word)}"` : 'div'} class="wrow"><span class="w">${esc(x.word)}</span><span class="z">${esc(x.zh)}　<span class="muted">${esc(x.note)}</span></span><span class="r">${inLib ? '词库内' : ''}</span></${inLib ? 'a' : 'div'}>`;
          })
          .join('');
      } catch (err) {
        o.innerHTML = `<span class="err">${esc(err.message)}</span>`;
        b.disabled = false;
      }
    });
  }
  let t;
  inp.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(run, 180);
  });
  $('#sf', view).addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  run();
}

// ───────── 生词本 / 进度 / 备份 ─────────
export async function book(view) {
  const S = store.S();
  let tab = 'book';
  const download = (name, text, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  async function paint() {
    const words =
      tab === 'book'
        ? Object.entries(S.book).sort((a, b) => b[1] - a[1]).map(([w]) => w)
        : Object.entries(S.cards)
            .filter(([, c]) => (tab === 'mastered' ? c.m : !c.m))
            .sort((a, b) => a[1].due - b[1].due)
            .map(([w]) => w);
    const D = await getWords(words.slice(0, 500));
    view.innerHTML = `
      <div class="tbl-tools">
        <div class="chips" id="tabs">
          <button data-t="book">生词本 <small>${Object.keys(S.book).length}</small></button>
          <button data-t="learning">学习中 <small>${Object.values(S.cards).filter((c) => !c.m).length}</small></button>
          <button data-t="mastered">已掌握 <small>${Object.values(S.cards).filter((c) => c.m).length}</small></button>
        </div>
        <span class="spacer"></span>
        <button class="btn ghost small" id="csv" ${words.length ? '' : 'disabled'}>导出 CSV（Anki）</button>
        <button class="btn ghost small" id="exp">备份进度</button>
        <label class="btn ghost small">恢复备份<input type="file" id="imp" accept="application/json,.json" hidden></label>
      </div>
      ${tab === 'book' && words.length ? '<div class="row" style="margin-bottom:8px"><button class="btn small" id="learnAll">没学过的全部加入学习</button></div>' : ''}
      <div>${words.length
        ? words
            .filter((w) => D[w])
            .map((w) => {
              const c = store.card(w);
              const right = tab === 'book' ? `<button class="tag" data-rm="${esc(w)}">移除</button>` : c ? `<span class="r">${c.m ? '已掌握' : '复习 ' + dueLabel(c.due)}</span>` : '';
              return `<div class="wrow"><a class="w" href="#/w/${encodeURIComponent(w)}">${esc(w)}</a><span class="z">${esc(plain(D[w].zh[0]))}</span>${right}</div>`;
            })
            .join('')
        : `<div class="empty">${tab === 'book' ? '生词本是空的。单词页点「加入生词本」，或者在生成的短文里点词加入。' : '还没有。'}</div>`}</div>
      <p class="muted" style="font-size:12.5px;margin-top:18px">进度只存在这个浏览器（localStorage）。清除浏览器数据会丢失；换设备前先「备份进度」，在新设备上「恢复备份」。</p>`;
    $$('#tabs button', view).forEach((b) => {
      b.classList.toggle('on', b.dataset.t === tab);
      b.addEventListener('click', () => {
        tab = b.dataset.t;
        paint();
      });
    });
    $$('[data-rm]', view).forEach((b) =>
      b.addEventListener('click', () => {
        store.toggleBook(b.dataset.rm, false);
        paint();
      })
    );
    $('#learnAll', view)?.addEventListener('click', () => toast(`已排进学习 ${store.enqueue(words)} 个`));
    $('#csv', view).addEventListener('click', () => {
      const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
      const lines = words
        .filter((w) => D[w])
        .map((w) => {
          const d = D[w];
          const seg = d.seg ? d.seg.filter((s) => s[1] !== 'link').map((s) => `${s[0]}(${s[3] || s[2]})`).join(' + ') : '';
          return [w, d.ph ? `/${d.ph}/` : '', d.zh.join('<br>'), seg, (d.ant || []).join(', '), (d.wnex || [])[0] || ''].map(q).join(',');
        });
      download(`vocab-${tab}-${store.dayStr()}.csv`, '﻿' + lines.join('\n'), 'text/csv');
    });
    $('#exp', view).addEventListener('click', () => download(`vocab-backup-${store.dayStr()}.json`, store.exportJSON(), 'application/json'));
    $('#imp', view).addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        store.importJSON(await f.text());
        toast('已恢复');
        location.reload();
      } catch (err) {
        toast('恢复失败：' + err.message);
      }
    });
  }
  paint();
}

export { LIST_LABEL };
