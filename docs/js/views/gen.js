// 生成：中文 -> 英文短文（主）；翻译升级；用我的词编故事。
import { api } from '../api.js?v=8d60578a';
import { loadIndex, lemmatize, loadList, loadListMeta } from '../data.js?v=8d60578a';
import * as store from '../store.js?v=8d60578a';
import { esc, $, $$, toast, showPop, tts, stopSpeak, LIST_LABEL } from '../ui.js?v=8d60578a';

const STYLES = [
  ['daily', '日常'],
  ['academic', '学术'],
  ['ielts', '雅思作文'],
  ['email', '邮件'],
  ['story', '故事'],
];
const LENGTHS = [
  ['short', '短 ~80词'],
  ['medium', '中 ~150词'],
  ['long', '长 ~250词'],
];
const EXAMPLES = [
  '我想跟导师说明，因为实验结果和预期不一致，论文需要推迟一周提交。',
  '城市里越来越多年轻人选择独居，这对社会有什么影响？',
  '描述一次让我印象深刻的旅行：在海边看日出，突然觉得压力都消失了。',
  '远程办公提高了灵活性，但也模糊了工作和生活的界限。',
];

export async function gen(view, _, params) {
  const st = store.settings();
  let mode = params.get('mode') || 'write';
  const presetWords = (params.get('words') || '').split(',').filter(Boolean);
  const meta = await loadListMeta();
  const level = st.level || st.list;

  view.innerHTML = `
    <div class="chips modes" id="modes">
      <button data-m="write">写一段</button>
      <button data-m="upgrade">翻译升级</button>
      <button data-m="story">用我的词编故事</button>
    </div>
    <div class="gen">
      <form class="form" id="f">
        <div class="field"><span class="k" id="zhk">想表达什么（中文，最多 300 字）</span>
          <textarea id="zh" maxlength="300" placeholder=""></textarea>
          <div class="row" id="exs" style="gap:6px"></div>
        </div>
        <div class="field" data-for="write story"><span class="k">难度 / 词表</span>
          <div class="chips" id="lv">${meta.map((m) => `<button type="button" data-v="${m.id}">${LIST_LABEL[m.id]}</button>`).join('')}</div></div>
        <div class="field" data-for="write"><span class="k">文体</span>
          <div class="chips" id="sty">${STYLES.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div></div>
        <div class="field" data-for="write"><span class="k">长度</span>
          <div class="chips" id="len">${LENGTHS.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div></div>
        <div class="field" data-for="write"><span class="k">必须用到的词（可选，逗号分隔，最多 8 个）</span>
          <input type="text" id="must" placeholder="例如 mitigate, inevitable" autocomplete="off" autocapitalize="off"></div>
        <div class="field" data-for="story"><span class="k">从待复习 / 最近学过的词里挑 2–8 个</span>
          <div class="pick" id="pick"></div></div>
        <button class="btn" id="go" style="width:100%">生成</button>
        <div class="field" style="margin-top:18px" id="histBox"><span class="k">最近生成</span><div class="hist" id="hist"></div></div>
      </form>
      <div class="out" id="out"><div class="empty">左边写下中文，点「生成」。<br><span style="font-size:13px">生成的英文里，本词表的生词会被标出来：红线 = 没学过，绿线 = 学过；点词看释义和词根。</span></div></div>
    </div>`;

  const zhEl = $('#zh', view);
  const out = $('#out', view);
  const sel = { lv: level, sty: st.style, len: st.length };
  const picked = new Set(presetWords);

  function chipGroup(id, key, saveKey) {
    const g = $('#' + id, view);
    const paint = () => $$('button', g).forEach((b) => b.classList.toggle('on', b.dataset.v === sel[key]));
    g.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      sel[key] = b.dataset.v;
      if (saveKey) store.setSetting(saveKey, b.dataset.v);
      paint();
    });
    paint();
  }
  chipGroup('lv', 'lv', 'level');
  chipGroup('sty', 'sty', 'style');
  chipGroup('len', 'len', 'length');

  async function paintPick() {
    const due = store.dueWords();
    const recent = Object.entries(store.S().cards)
      .filter(([, c]) => !c.m)
      .sort((a, b) => b[1].last - a[1].last)
      .map(([w]) => w);
    const cand = [...new Set([...presetWords, ...due, ...recent])].slice(0, 60);
    $('#pick', view).innerHTML = cand.length
      ? cand.map((w) => `<button type="button" data-w="${esc(w)}" class="${picked.has(w) ? 'on' : ''}">${esc(w)}</button>`).join('')
      : '<span class="muted" style="font-size:13px">还没有学过的词，先去「今日」学几个，或者在「写一段」里的「必须用到的词」手动输入。</span>';
  }
  $('#pick', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    const w = b.dataset.w;
    if (picked.has(w)) picked.delete(w);
    else if (picked.size < 8) picked.add(w);
    else toast('最多 8 个');
    b.classList.toggle('on', picked.has(w));
  });

  function setMode(m) {
    mode = m;
    $$('#modes button', view).forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $$('[data-for]', view).forEach((el) => (el.hidden = !el.dataset.for.split(' ').includes(m)));
    $('#zhk', view).textContent =
      m === 'upgrade' ? '一句中文（最多 300 字）' : m === 'story' ? '故事主题（中文，可空）' : '想表达什么（中文，最多 300 字）';
    zhEl.placeholder =
      m === 'upgrade' ? '例：这个问题的根源在于缺乏有效的沟通。' : m === 'story' ? '例：期末考试周的图书馆' : '例：' + EXAMPLES[0];
    zhEl.style.minHeight = m === 'story' ? '56px' : '';
    $('#go', view).textContent = m === 'upgrade' ? '升级' : m === 'story' ? '编故事' : '生成';
    $('#exs', view).innerHTML =
      m === 'write' ? EXAMPLES.map((x, i) => `<button type="button" class="tag" data-ex="${i}">例 ${i + 1}</button>`).join('') : '';
    if (m === 'story') paintPick();
    paintHist();
  }
  $('#modes', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (b) setMode(b.dataset.m);
  });
  $('#exs', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (b) zhEl.value = EXAMPLES[+b.dataset.ex];
  });

  function paintHist() {
    const h = store.S().hist.filter((x) => x.mode === mode);
    $('#histBox', view).hidden = !h.length;
    $('#hist', view).innerHTML = h.map((x, i) => `<button type="button" data-h="${i}">${esc(x.title || x.zh)}</button>`).join('');
    $$('#hist [data-h]', view).forEach((b) =>
      b.addEventListener('click', () => {
        const x = h[+b.dataset.h];
        zhEl.value = x.zh || '';
        if (x.res) show(x.mode, x.res);
      })
    );
  }

  let busy = false;
  $('#f', view).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const zh = zhEl.value.trim();
    if (mode !== 'story' && !zh) return toast('先写点中文');
    if (mode === 'story' && picked.size < 2) return toast('至少挑 2 个词');
    busy = true;
    const go = $('#go', view);
    go.disabled = true;
    out.innerHTML = `<div class="empty"><span class="spin"></span> 正在生成…（通常 5–20 秒）</div>`;
    try {
      let res;
      if (mode === 'upgrade') res = await api.upgrade({ zh });
      else if (mode === 'story') res = await api.story({ zh, words: [...picked] });
      else {
        const words = $('#must', view).value.split(/[,，\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 8);
        res = await api.generate({ zh, level: sel.lv, style: sel.sty, length: sel.len, words });
      }
      store.pushHist({ t: Date.now(), mode, zh, title: res.title || zh.slice(0, 30), res });
      await show(mode, res);
      paintHist();
    } catch (err) {
      out.innerHTML = `<div class="empty err">${esc(err.message)}</div>`;
    } finally {
      busy = false;
      go.disabled = false;
    }
  });

  async function show(m, res) {
    stopSpeak();
    if (m === 'upgrade') return showUpgrade(res);
    const idx = await loadIndex();
    const list = new Set((await loadList(sel.lv)).map((r) => r[0]));
    const kw = new Set((res.keywords || []).map((k) => k.word));
    // tokenise, map to headwords, decide what to highlight
    const paras = res.en.split(/\n+/).filter(Boolean);
    const found = new Map();
    const htmlParas = [];
    for (const p of paras) {
      const parts = p.split(/([A-Za-z][A-Za-z'-]*)/);
      const outParts = [];
      for (let i = 0; i < parts.length; i++) {
        const t = parts[i];
        if (i % 2 === 0) {
          outParts.push(esc(t));
          continue;
        }
        const lemma = await lemmatize(t);
        const info = lemma && idx.get(lemma);
        const isKw = lemma && kw.has(lemma);
        const inList = lemma && list.has(lemma) && info && info.i >= 3000; // skip the ~3000 most common words
        if (lemma && (isKw || inList)) {
          found.set(lemma, { isKw });
          const known = store.isLearned(lemma);
          outParts.push(`<span class="hl ${isKw ? 'kw' : ''} ${known ? 'known' : ''}" data-pop="${esc(lemma)}">${esc(t)}</span>`);
        } else outParts.push(esc(t));
      }
      htmlParas.push(`<p>${outParts.join('')}</p>`);
    }
    const newOnes = [...found.keys()].filter((w) => !store.isLearned(w));
    out.innerHTML = `
      <div class="passage">
        <div class="row" style="justify-content:space-between;align-items:baseline"><h3>${esc(res.title || 'Untitled')}</h3>
          <span class="say"><button id="read">朗读全文 ▸</button><button id="stop">停</button></span></div>
        <div class="text">${htmlParas.join('')}</div>
        <div class="legend"><span><i></i>没学过</span><span><i class="k"></i>学过</span><span>底色 = AI 标出的重点词</span><span>${found.size} 个词表词</span></div>
        <details class="zhbox"><summary class="muted" style="cursor:pointer">中文对照</summary><div style="margin-top:8px">${esc(res.zh || '')}</div></details>
      </div>
      <div class="row" style="margin-top:14px">
        <button class="btn small" id="addAll" ${newOnes.length ? '' : 'disabled'}>生词全部加入学习（${newOnes.length}）</button>
        <button class="btn ghost small" id="bookAll" ${found.size ? '' : 'disabled'}>全部加入生词本</button>
        <button class="btn ghost small" id="copy">复制英文</button>
      </div>
      ${res.keywords?.length ? `<section class="sec"><div class="sec-h"><h2>重点词</h2><span class="muted">点词看词根和反义词</span></div>
        <div class="kwlist">${res.keywords
          .map((k) => `<div class="kwrow"><b class="hl ${store.isLearned(k.word) ? 'known' : ''}" data-pop="${esc(k.word)}">${esc(k.word)}</b><span class="z">${esc(k.zh)}</span><span class="tag">${idx.has(k.word) ? '词库内' : '超纲'}</span>${k.note ? `<span class="n">${esc(k.note)}</span>` : ''}</div>`)
          .join('')}</div></section>` : ''}
      ${res.phrases?.length ? `<section class="sec"><div class="sec-h"><h2>可以直接用的表达</h2></div>
        <div class="kwlist">${res.phrases.map((p) => `<div class="kwrow"><b>${esc(p.en)}</b><span class="z">${esc(p.zh)}</span><span></span></div>`).join('')}</div></section>` : ''}
      <div class="muted" style="font-size:11.5px;margin-top:14px">AI 生成（${esc(res.model || '')}），可能有误。</div>`;
    $('#read', out).addEventListener('click', () => tts(res.en));
    $('#stop', out).addEventListener('click', stopSpeak);
    $('#addAll', out).addEventListener('click', () => toast(`已排进学习：${store.enqueue(newOnes)} 个`));
    $('#bookAll', out).addEventListener('click', () => toast(`已加入生词本：${store.addToBook([...found.keys()])} 个`));
    $('#copy', out).addEventListener('click', () => navigator.clipboard?.writeText(res.en).then(() => toast('已复制')));
    $$('[data-pop]', out).forEach((el) =>
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        showPop(el.dataset.pop, el);
      })
    );
  }

  function showUpgrade(res) {
    out.innerHTML = `<div class="upg">
        <div class="v"><div class="k">基础写法</div><div class="e">${esc(res.basic)}</div></div>
        <div class="v adv"><div class="row" style="justify-content:space-between"><div class="k">升级写法</div><span class="say"><button data-say-tts>朗读 ▸</button></span></div><div class="e">${esc(res.advanced)}</div></div>
      </div>
      ${res.swaps?.length ? `<section class="sec"><div class="sec-h"><h2>换在哪里</h2></div>${res.swaps
        .map((s) => `<div class="swap"><span class="f">${esc(s.from)}</span><span class="muted">→</span><span class="t">${esc(s.to)}</span><span class="y">${esc(s.why)}</span></div>`)
        .join('')}</section>` : ''}
      <div class="muted" style="font-size:11.5px;margin-top:14px">AI 生成（${esc(res.model || '')}），可能有误。</div>`;
    $('[data-say-tts]', out).addEventListener('click', () => tts(res.advanced));
  }

  setMode(mode);
  if (presetWords.length && mode === 'write') $('#must', view).value = presetWords.join(', ');
  return () => stopSpeak();
}
