// Learn new words, review due words, quiz.
import { loadList, getWord, getWords } from '../data.js?v=8d60578a';
import * as store from '../store.js?v=8d60578a';
import { esc, $, cardHTML, speak, toast, shortZh, loadExplain, stopSpeak } from '../ui.js?v=8d60578a';

const LABEL = { 0: '不认识', 3: '模糊', 5: '认识' };

async function newWords() {
  const st = store.settings();
  const list = await loadList(st.list);
  const left = Math.max(0, st.daily - store.todayLog().n);
  const n = left || 10;
  const out = store.S().queue.filter((w) => !store.isLearned(w)).slice(0, n);
  let rows = list;
  if (st.order === 'random') {
    // stable shuffle per list so the order doesn't change between sessions
    const h = (w) => [...(w + st.list)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
    rows = [...list].sort((a, b) => h(a[0]) - h(b[0]));
  } else if (st.order === 'hard') rows = [...list].reverse();
  for (const [w] of rows) {
    if (out.length >= n) break;
    if (!store.isLearned(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

export async function learn(view) {
  return session(view, await newWords(), 'learn');
}
export async function review(view) {
  return session(view, store.dueWords().slice(0, 100), 'review');
}

function session(view, words, mode) {
  if (!words.length) {
    view.innerHTML = `<div class="learn"><div class="done-box">
      <h2>${mode === 'review' ? '没有要复习的词' : '这个词表学完了'}</h2>
      <p class="muted">${mode === 'review' ? '今天的复习都清完了。' : '换一个词表，或者去词根页挑一族词。'}</p>
      <div class="actions" style="justify-content:center"><a class="btn" href="#/">回首页</a>${mode === 'review' ? '<a class="btn ghost" href="#/learn">学新词</a>' : ''}</div></div></div>`;
    return;
  }
  const queue = [...words];
  const seen = new Set();
  const total = words.length;
  let done = 0;
  let cur = null;
  let revealed = false;

  async function next() {
    stopSpeak();
    if (!queue.length) return finish();
    cur = queue[0];
    revealed = false;
    const d = await getWord(cur);
    if (!d) {
      queue.shift();
      return next();
    }
    view.innerHTML = `<div class="learn">
      <div class="progress"><span>${mode === 'review' ? '复习' : '新词'}</span><div class="bar"><i style="width:${(done / total) * 100}%"></i></div><span>${done} / ${total}</span></div>
      <div class="card" id="lc">
        <div class="front">
          <div class="w">${esc(d.w)}</div>
          ${d.ph ? `<div class="ph">/${esc(d.ph)}/</div>` : ''}
          <div class="hint"><span class="say"><button data-say="${esc(d.w)}">再听一遍 ▸</button></span></div>
        </div>
      </div>
      <button class="reveal" id="rv">想一想，然后看释义 <kbd>空格</kbd></button>
      <div class="sub-actions"><button id="easy">太简单，标为已掌握</button><a class="link" href="#/">退出</a></div>
    </div>`;
    speak(d.w);
    $('#rv', view).addEventListener('click', () => reveal(d));
    $('#easy', view).addEventListener('click', () => {
      store.markMastered(cur);
      toast(`${cur} 已标为掌握`);
      queue.shift();
      done++;
      next();
    });
  }

  function reveal(d) {
    if (revealed) return;
    revealed = true;
    $('#lc', view).innerHTML = cardHTML(d);
    $('#rv', view).outerHTML = `<div class="grade" id="gr">
      <button class="g0" data-q="0">不认识<small><kbd>1</kbd> 稍后再来</small></button>
      <button class="g3" data-q="3">模糊<small><kbd>2</kbd></small></button>
      <button class="g5" data-q="5">认识<small><kbd>3</kbd></small></button></div>`;
    view.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => answer(+b.dataset.q)));
    // AI explain auto-loads only if the word is likely cached or the learner asks; keep quota for the generator
  }

  function answer(q) {
    if (!revealed) return;
    const again = store.grade(cur, q);
    seen.add(cur);
    queue.shift();
    if (again) {
      queue.splice(Math.min(queue.length, 4), 0, cur);
      toast(`${cur}：${LABEL[q]}，稍后再来`);
    } else done++;
    next();
  }

  function finish() {
    const ws = [...seen];
    sessionStorage.setItem('vocab.practice', JSON.stringify(ws));
    view.innerHTML = `<div class="learn"><div class="done-box">
      <h2>完成 ${total} 个词</h2>
      <p class="muted">${mode === 'review' ? '复习结果已更新到下次复习日期。' : '已经排进复习计划，明天会再见到它们。'}</p>
      <div class="actions" style="justify-content:center">
        <a class="btn" href="#/practice">小测一下</a>
        <a class="btn ghost" href="#/gen?words=${encodeURIComponent(ws.slice(0, 6).join(','))}&mode=story">用这些词编个故事</a>
        <a class="btn ghost" href="#/">回首页</a></div></div></div>`;
  }

  const onKey = (e) => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (!revealed && cur) {
        e.preventDefault();
        getWord(cur).then(reveal);
      }
    } else if (revealed && (e.key === '1' || e.key === '2' || e.key === '3')) {
      answer({ 1: 0, 2: 3, 3: 5 }[e.key]);
    }
  };
  addEventListener('keydown', onKey);
  next();
  return () => {
    removeEventListener('keydown', onKey);
    stopSpeak();
  };
}

// ───────────────────────── quiz ─────────────────────────
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const plainZh = (d) => (d.zh[0] || '').replace(/^[a-z]+\.\s*/, '').split(/[；;]/).slice(0, 2).join('；');

export async function practice(view) {
  let ws = [];
  try {
    ws = JSON.parse(sessionStorage.getItem('vocab.practice') || '[]');
  } catch {}
  if (ws.length < 4) {
    const t = store.today();
    const cards = Object.entries(store.S().cards).filter(([, c]) => !c.m);
    ws = cards.filter(([, c]) => c.last === t).map(([w]) => w);
    if (ws.length < 4) ws = cards.sort((a, b) => b[1].last - a[1].last).slice(0, 20).map(([w]) => w);
  }
  if (ws.length < 4) {
    view.innerHTML = `<div class="learn"><div class="done-box"><h2>先学几个词</h2><p class="muted">测验至少需要 4 个学过的词。</p>
      <div class="actions" style="justify-content:center"><a class="btn" href="#/learn">学新词</a></div></div></div>`;
    return;
  }
  ws = shuffle([...ws]).slice(0, 12);
  const list = await loadList(store.settings().list);
  const D = await getWords(ws);
  const pool = shuffle(list.slice(0, 3000).filter((r) => !ws.includes(r[0]))).slice(0, 60);
  const PD = await getWords(pool.map((r) => r[0]));
  const types = ['en2zh', 'zh2en', 'spell', 'listen'];
  const qs = ws.filter((w) => D[w]).map((w, i) => ({ w, type: types[i % types.length] }));
  let i = 0;
  let right = 0;
  const wrong = [];

  const onKey = (e) => {
    if (e.key === 'Enter' && view.querySelector('#nx')) view.querySelector('#nx').click();
  };
  addEventListener('keydown', onKey);

  function ask() {
    if (i >= qs.length) return end();
    const { w, type } = qs[i];
    const d = D[w];
    const head = `<div class="progress"><span>测验</span><div class="bar"><i style="width:${(i / qs.length) * 100}%"></i></div><span>${i + 1} / ${qs.length}</span></div>`;
    if (type === 'en2zh' || type === 'zh2en') {
      const others = shuffle(pool.filter((r) => PD[r[0]] && r[0] !== w)).slice(0, 3).map((r) => PD[r[0]]);
      const opts = shuffle([d, ...others]);
      view.innerHTML = `<div class="learn quiz">${head}<div class="card">
        <div class="q">${type === 'en2zh' ? `<div class="w">${esc(w)}</div><div class="muted">选出中文意思</div>` : `<div class="zhq">${esc(plainZh(d))}</div><div class="muted">选出对应的英文</div>`}</div>
        <div class="opts">${opts
          .map((o) => `<button data-o="${esc(o.w)}">${type === 'en2zh' ? esc(plainZh(o)) : `<span class="en">${esc(o.w)}</span>`}</button>`)
          .join('')}</div><div class="fb" id="fb"></div></div></div>`;
      if (type === 'en2zh') speak(w);
      view.querySelectorAll('[data-o]').forEach((b) =>
        b.addEventListener('click', () => {
          const ok = b.dataset.o === w;
          view.querySelectorAll('[data-o]').forEach((x) => {
            x.disabled = true;
            if (x.dataset.o === w) x.classList.add('ok');
          });
          if (!ok) b.classList.add('bad');
          result(ok, d);
        })
      );
    } else {
      view.innerHTML = `<div class="learn quiz">${head}<div class="card">
        <div class="q">${type === 'spell'
          ? `<div class="zhq">${esc(plainZh(d))}</div><div class="muted">${d.ph ? `/${esc(d.ph)}/ · ` : ''}拼写这个词（${w.length} 个字母，首字母 ${esc(w[0])}）</div>`
          : `<div class="say" style="justify-content:center"><button data-say="${esc(w)}" style="font-size:16px;padding:8px 18px">▸ 播放</button></div><div class="muted" style="margin-top:8px">听写</div>`}</div>
        <form class="spell" id="sf"><input type="text" id="sp" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn">确定</button></form>
        <div class="fb" id="fb"></div></div></div>`;
      if (type === 'listen') speak(w);
      const inp = $('#sp', view);
      inp.focus();
      $('#sf', view).addEventListener('submit', (e) => {
        e.preventDefault();
        if (inp.disabled) return;
        inp.disabled = true;
        result(inp.value.trim().toLowerCase() === w, d);
      });
    }
  }

  function result(ok, d) {
    if (ok) right++;
    else {
      wrong.push(d.w);
      store.lapse(d.w);
    }
    const fb = $('#fb', view);
    fb.className = 'fb ' + (ok ? 'ok' : 'bad');
    fb.innerHTML = `${ok ? '✓ 对了' : `✗ 正确答案：<b class="en">${esc(d.w)}</b>，已放回今天的复习`}　${esc(shortZh(d)).slice(0, 40)}
      <div style="margin-top:10px"><button class="btn small" id="nx">下一题 <kbd style="color:inherit;border-color:currentColor">Enter</kbd></button></div>`;
    speak(d.w);
    $('#nx', view).addEventListener('click', () => {
      i++;
      ask();
    });
  }

  function end() {
    view.innerHTML = `<div class="learn"><div class="done-box"><h2>${right} / ${qs.length}</h2>
      <p class="muted">${wrong.length ? `错的词已放回今天的复习：${wrong.map(esc).join('、')}` : '全对！'}</p>
      <div class="actions" style="justify-content:center">${wrong.length ? '<a class="btn" href="#/review">去复习</a>' : ''}<a class="btn ghost" href="#/">回首页</a></div></div></div>`;
    sessionStorage.removeItem('vocab.practice');
  }

  ask();
  return () => removeEventListener('keydown', onKey);
}

export { loadExplain };
