// Shared UI helpers: escaping, toast, pronunciation, word-card rendering, popover.
import { api } from './api.js';
import { getWord, loadIndex } from './data.js';
import * as store from './store.js';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const LIST_LABEL = { cet4: '四级', cet6: '六级', ielts: '雅思', toefl: '托福', gre: 'GRE', awl: '学术' };

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2200);
}

// ── pronunciation: dictionary audio for single words, speech synthesis for sentences ──
let audio;
export function speak(text, accent = store.settings().accent) {
  if (!text) return;
  const single = /^[a-zA-Z][a-zA-Z' -]{0,40}$/.test(text.trim()) && text.trim().split(/\s+/).length <= 3;
  if (single) {
    try {
      audio?.pause();
      audio = new Audio(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.trim())}&type=${accent === 'uk' ? 1 : 2}`);
      audio.play().catch(() => tts(text, accent));
      return;
    } catch {}
  }
  tts(text, accent);
}
export function tts(text, accent = store.settings().accent) {
  if (!('speechSynthesis' in window)) return toast('这个浏览器不支持朗读');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = accent === 'uk' ? 'en-GB' : 'en-US';
  const v = speechSynthesis.getVoices().find((v) => v.lang === u.lang && /natural|enhanced|premium|samantha|daniel/i.test(v.name))
    || speechSynthesis.getVoices().find((v) => v.lang === u.lang);
  if (v) u.voice = v;
  u.rate = 0.95;
  speechSynthesis.speak(u);
}
export const stopSpeak = () => {
  audio?.pause();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
};

export function sayButtons(w) {
  return `<span class="say"><button data-say="${esc(w)}" data-acc="uk">英 ▸</button><button data-say="${esc(w)}" data-acc="us">美 ▸</button></span>`;
}

// global delegation for [data-say]
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-say]');
  if (b) {
    e.preventDefault();
    speak(b.dataset.say, b.dataset.acc);
  }
});

// ── word parts ──
export function segHTML(seg, { link = true } = {}) {
  if (!seg) return '';
  const parts = seg.map((s) => {
    const [frag, type, key, zh] = s;
    if (type === 'link') return `<span class="p t-link" title="连接字母"><b>${esc(frag)}</b><small>&nbsp;</small></span>`;
    if (type === 'w') {
      const inner = `<b>${esc(frag)}</b><small>${esc(key)}</small>`;
      return link ? `<a class="t-w" href="#/w/${encodeURIComponent(key)}" title="基础词 ${esc(key)}">${inner}</a>` : `<span class="p t-w">${inner}</span>`;
    }
    const inner = `<b>${esc(frag)}</b><small>${esc(zh || '')}</small>`;
    return link ? `<a class="t-${type}" href="#/r/${encodeURIComponent(key)}">${inner}</a>` : `<span class="p t-${type}">${inner}</span>`;
  });
  return `<div class="seg">${parts.join('<span class="plus">+</span>')}</div>`;
}

export function shortZh(d) {
  if (!d?.zh?.length) return '';
  return d.zh.slice(0, 2).join('　');
}

const EX_LABEL = { p: '过去式', d: '过去分词', i: '现在分词', 3: '三单', r: '比较级', t: '最高级', s: '复数' };

function highlight(sentence, w) {
  const stem = w.length > 4 ? w.slice(0, w.length - (w.endsWith('e') ? 1 : 2)) : w;
  const re = new RegExp(`\\b(${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z]*)`, 'i');
  return esc(sentence).replace(re, '<mark>$1</mark>');
}

/** Full word card (static data). AI section is filled by loadExplain(). */
export function cardHTML(d, { compact = false } = {}) {
  const c = store.card(d.w);
  const badges = d.lists.map((l) => `<span class="tag">${LIST_LABEL[l] || l}</span>`).join('');
  const status = c ? (c.m ? '<span class="tag done">已掌握</span>' : `<span class="tag done">已学 · 下次 ${dueLabel(c.due)}</span>`) : '';
  const ex = d.ex
    ? Object.entries(d.ex)
        .map(([k, v]) => `<span>${EX_LABEL[k] || k} <b>${esc(v)}</b></span>`)
        .join('')
    : '';
  const seg = d.seg
    ? `<div class="blk"><div class="k">词根拆解 <span class="note">规则拆分，仅供参考；点词素看同根词</span></div>${segHTML(d.seg)}</div>`
    : '';
  const ant = d.ant?.length
    ? `<div class="blk"><div class="k">反义词</div><div class="wl ant">${d.ant.map((a) => `<a href="#/w/${encodeURIComponent(a)}">${esc(a)}</a>`).join('')}</div></div>`
    : '';
  const syn = d.syn?.length
    ? `<div class="blk"><div class="k">近义词</div><div class="wl">${d.syn.map((a) => `<a href="#/w/${encodeURIComponent(a)}">${esc(a)}</a>`).join('')}</div></div>`
    : '';
  const wnex = d.wnex?.length
    ? `<div class="blk"><div class="k">例句（WordNet）</div><ul class="exl">${d.wnex.map((e) => `<li><div class="e">${highlight(e, d.w)}</div></li>`).join('')}</ul></div>`
    : '';
  return `
    <div class="whead"><div class="w">${esc(d.w)}</div>${d.ph ? `<div class="ph">/${esc(d.ph)}/</div>` : ''}${sayButtons(d.w)}</div>
    <div class="badges">${badges}${status}</div>
    <ul class="zh">${d.zh.map((z) => `<li>${esc(z)}</li>`).join('')}</ul>
    ${!compact && d.en?.length ? `<div class="enDef en">${esc(d.en[0])}</div>` : ''}
    ${ex ? `<div class="blk"><div class="k">词形变化</div><div class="forms">${ex}</div></div>` : ''}
    ${seg}${ant}${syn}${wnex}
    <div class="blk ai" data-ai="${esc(d.w)}">
      <div class="k">AI 深度解析 <span class="note">词源 · 记忆钩子 · 三类场景例句 · 近义辨析</span></div>
      <div class="ai-body"><button class="btn ghost small" data-explain="${esc(d.w)}">生成解析</button></div>
    </div>`;
}

export function dueLabel(due) {
  const diff = due - store.today();
  if (diff <= 0) return '今天';
  if (diff === 1) return '明天';
  if (diff > 3000) return '—';
  return `${diff} 天后`;
}

function explainHTML(x) {
  const scene = (k, label) =>
    x.scenes?.[k]?.length
      ? `<div><h4>${label}</h4><ul class="exl">${x.scenes[k]
          .map((e) => `<li><div class="e">${highlight(e.en, x.word)}</div><div class="c">${esc(e.zh)}</div></li>`)
          .join('')}</ul></div>`
      : '';
  const parts = x.parts?.length
    ? `<div class="seg" style="margin-top:8px">${x.parts
        .map((p) => `<span class="p t-r"><b>${esc(p.part)}</b><small>${esc(p.meaning)}</small></span>`)
        .join('<span class="plus">+</span>')}</div>`
    : '';
  return `
    ${x.etymology ? `<div style="font-size:14.5px">${esc(x.etymology)}</div>${parts}` : parts}
    ${x.hook ? `<div class="hook" style="margin-top:10px"><b>记忆钩子</b>　${esc(x.hook)}</div>` : ''}
    <div class="scenes" style="margin-top:14px">${scene('daily', '日常')}${scene('academic', '学术写作')}${scene('exam', '考试作文 / 口语')}</div>
    ${x.collocations?.length ? `<div style="margin-top:12px"><div class="k muted" style="font-size:12px;margin-bottom:4px">常见搭配</div><div class="wl">${x.collocations.map((c) => `<span>${esc(c)}</span>`).join('')}</div></div>` : ''}
    ${x.synonyms?.length ? `<div style="margin-top:12px"><div class="muted" style="font-size:12px;margin-bottom:4px">近义辨析</div><div class="syn">${x.synonyms.map((s) => `<div><b>${esc(s.word)}</b>${esc(s.diff)}</div>`).join('')}</div></div>` : ''}
    ${x.antonyms?.length ? `<div style="margin-top:12px"><div class="muted" style="font-size:12px;margin-bottom:4px">反义（AI）</div><div class="wl ant">${x.antonyms.map((a) => `<a href="#/w/${encodeURIComponent(a)}">${esc(a)}</a>`).join('')}</div></div>` : ''}
    <div class="muted" style="font-size:11.5px;margin-top:10px">AI 生成，可能有误${x.cached ? ' · 缓存' : ''}</div>`;
}

const explainMemo = new Map();
export async function loadExplain(root, w) {
  const box = root.querySelector(`[data-ai="${CSS.escape(w)}"] .ai-body`);
  if (!box) return;
  box.innerHTML = `<div class="ai-state"><span class="spin"></span>正在生成解析…（首次约 5–15 秒，之后有缓存）</div>`;
  try {
    if (!explainMemo.has(w)) explainMemo.set(w, api.explain(w));
    const x = await explainMemo.get(w);
    box.innerHTML = explainHTML(x);
  } catch (e) {
    explainMemo.delete(w);
    box.innerHTML = `<div class="ai-state err">${esc(e.message)}</div><button class="btn ghost small" data-explain="${esc(w)}" style="margin-top:6px">重试</button>`;
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-explain]');
  if (b) loadExplain(b.closest('.card, .view, .pop') || document, b.dataset.explain);
});

// ── popover mini card (generated passages, lists) ──
export async function showPop(word, anchor) {
  const pop = $('#pop');
  const d = await getWord(word);
  let html;
  if (d) {
    html = `<div class="row" style="margin:0;justify-content:space-between"><div class="w">${esc(d.w)}</div>${sayButtons(d.w)}</div>
      ${d.ph ? `<div class="ph">/${esc(d.ph)}/</div>` : ''}
      <div class="z">${esc(shortZh(d))}</div>
      ${d.seg ? segHTML(d.seg, { link: false }) : ''}
      ${d.ant?.length ? `<div style="font-size:13px;margin-top:6px"><span class="muted">反义</span> ${d.ant.slice(0, 3).map(esc).join(', ')}</div>` : ''}
      <div class="row">
        <button class="btn small" data-pop-book="${esc(d.w)}">${store.inBook(d.w) ? '已在生词本' : '+ 生词本'}</button>
        <button class="btn ghost small" data-pop-learn="${esc(d.w)}">${store.isLearned(d.w) ? '已学过' : '加入学习'}</button>
        <a class="btn ghost small" href="#/w/${encodeURIComponent(d.w)}">详情 →</a>
      </div>`;
  } else {
    const idx = await loadIndex();
    html = `<div class="w">${esc(word)}</div><div class="z muted">${esc(idx.get(word)?.zh || '词库里没有这个词')}</div>`;
  }
  pop.innerHTML = html;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  let left = Math.min(Math.max(12, r.left + r.width / 2 - pw / 2), innerWidth - pw - 12);
  let top = r.bottom + 8;
  if (top + ph > innerHeight - 12) top = Math.max(12, r.top - ph - 8);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}
export const hidePop = () => ($('#pop').hidden = true);

document.addEventListener('click', (e) => {
  const pop = $('#pop');
  const b = e.target.closest('[data-pop-book]');
  if (b) {
    const on = store.toggleBook(b.dataset.popBook, true);
    b.textContent = on ? '已在生词本' : '+ 生词本';
    toast('已加入生词本');
    return;
  }
  const l = e.target.closest('[data-pop-learn]');
  if (l) {
    const n = store.enqueue([l.dataset.popLearn]);
    l.textContent = n ? '已排进学习' : '已学过';
    if (n) toast('下次「开始学习」会先学它');
    return;
  }
  if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('[data-pop]')) hidePop();
});
addEventListener('hashchange', hidePop);
addEventListener('keydown', (e) => e.key === 'Escape' && hidePop());
