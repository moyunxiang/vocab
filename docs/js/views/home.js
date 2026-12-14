import { loadListMeta, loadList, getWords } from '../data.js';
import * as store from '../store.js';
import { esc, $, $$, toast } from '../ui.js';

export async function home(view) {
  const meta = await loadListMeta();
  const st = store.settings();
  if (!meta.find((m) => m.id === st.list)) store.setSetting('list', 'ielts');
  const lists = await Promise.all(meta.map((m) => loadList(m.id)));
  const cur = meta.findIndex((m) => m.id === store.settings().list);
  const curWords = lists[cur].map((r) => r[0]);
  const learned = store.learnedCount(curWords);
  const tl = store.todayLog();
  const due = store.dueWords().length;
  const goal = st.daily;
  const leftNew = Math.max(0, goal - tl.n);
  const recent = Object.entries(store.S().cards)
    .sort((a, b) => b[1].last - a[1].last || 0)
    .slice(0, 24)
    .map(([w]) => w);
  const recentD = await getWords(recent);

  view.innerHTML = `
    <div class="lists">
      ${meta
        .map((m, i) => {
          const n = store.learnedCount(lists[i].map((r) => r[0]));
          return `<button class="lcard ${i === cur ? 'on' : ''}" data-list="${m.id}">
            <div class="n">${esc(m.label)}</div>
            <div class="c">${n} / ${m.n} 词</div>
            <div class="bar"><i style="width:${((n / m.n) * 100).toFixed(1)}%"></i></div>
          </button>`;
        })
        .join('')}
    </div>
    <div class="stats">
      <div class="stat"><div class="k">今日新词</div><div class="v">${tl.n}<small>/ ${goal}</small></div></div>
      <div class="stat"><div class="k">待复习</div><div class="v">${due}<small>词</small></div></div>
      <div class="stat"><div class="k">连续学习</div><div class="v">${store.streak()}<small>天</small></div></div>
      <div class="stat"><div class="k">${esc(meta[cur].label)}</div><div class="v">${((learned / meta[cur].n) * 100).toFixed(1)}<small>%</small></div></div>
    </div>
    <div class="actions">
      <a class="btn" href="#/learn">${leftNew ? `学新词 · ${leftNew}` : '今日新词已完成 · 再学一组'}</a>
      <a class="btn ${due ? '' : 'ghost'}" href="#/review">复习 · ${due}</a>
      <a class="btn ghost" href="#/practice">小测验</a>
      <span class="spacer"></span>
      <label class="row muted" style="font-size:13px;gap:6px">每天
        <select id="goal" class="btn ghost small" style="padding:4px 8px">${[10, 15, 20, 30, 40, 50, 80]
          .map((n) => `<option ${n === goal ? 'selected' : ''}>${n}</option>`)
          .join('')}</select> 个新词</label>
      <label class="row muted" style="font-size:13px;gap:6px">顺序
        <select id="ord" class="btn ghost small" style="padding:4px 8px">${[['freq', '常用优先'], ['hard', '难词优先'], ['random', '打乱']]
          .map(([v, l]) => `<option value="${v}" ${st.order === v ? 'selected' : ''}>${l}</option>`)
          .join('')}</select></label>
      <label class="row muted" style="font-size:13px;gap:6px">发音
        <select id="acc" class="btn ghost small" style="padding:4px 8px">
          <option value="us" ${st.accent === 'us' ? 'selected' : ''}>美音</option>
          <option value="uk" ${st.accent === 'uk' ? 'selected' : ''}>英音</option></select></label>
    </div>

    <div class="teaser">
      <a class="tcard" style="--c:var(--red)" href="#/gen">
        <div class="eyebrow">Generate</div><h3>输入中文，生成英文短文</h3>
        <p>写下想表达的意思，按词表难度生成一段地道英文；生词高亮，点一下就能看词根、加入复习。</p>
        <span class="go">去试试 →</span></a>
      <a class="tcard" style="--c:var(--amber)" href="#/roots">
        <div class="eyebrow">Roots</div><h3>按词根成串记</h3>
        <p>spect = 看：inspect、prospect、spectator…… 一个词根带出一族词，可整族加入学习。</p>
        <span class="go">浏览词根 →</span></a>
      <a class="tcard" style="--c:var(--green)" href="#/gen?mode=upgrade">
        <div class="eyebrow">Upgrade</div><h3>翻译升级</h3>
        <p>一句中文，给出「四级写法」和「高分写法」对照，逐个说明换词的理由。</p>
        <span class="go">升级一句 →</span></a>
    </div>

    ${recent.length
      ? `<section class="sec"><div class="sec-h"><h2>最近学过</h2><span class="muted">点词看详情</span></div>
        <div class="recent">${recent
          .filter((w) => recentD[w])
          .map((w) => `<a class="wchip" href="#/w/${encodeURIComponent(w)}"><b>${esc(w)}</b><span>${esc((recentD[w].zh[0] || '').replace(/^[a-z]+\.\s*/, ''))}</span></a>`)
          .join('')}</div></section>`
      : `<section class="sec"><div class="sec-h"><h2>怎么用</h2></div>
        <ol style="margin:0;padding-left:20px;color:var(--ink-2);line-height:1.9">
          <li>上面选一个词表，点「学新词」。每个词先想意思，再看释义、词根拆解、反义词和例句，自评「认识 / 模糊 / 不认识」。</li>
          <li>系统按遗忘曲线（SM-2）安排复习，每天回来先清「待复习」。</li>
          <li>「生成」里输入中文，得到含本词表生词的英文短文，在语境里再见一遍这些词。</li>
          <li>进度只存在这个浏览器；换设备前在「生词本」页导出备份。</li>
        </ol></section>`}
  `;

  $$('[data-list]', view).forEach((b) =>
    b.addEventListener('click', () => {
      store.setSetting('list', b.dataset.list);
      home(view);
    })
  );
  $('#goal', view).addEventListener('change', (e) => {
    store.setSetting('daily', +e.target.value);
    home(view);
  });
  $('#ord', view).addEventListener('change', (e) => store.setSetting('order', e.target.value));
  $('#acc', view).addEventListener('change', (e) => {
    store.setSetting('accent', e.target.value);
    toast(e.target.value === 'uk' ? '默认英音' : '默认美音');
  });
}
