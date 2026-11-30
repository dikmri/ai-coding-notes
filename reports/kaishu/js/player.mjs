// 回収率レースの画面。分布とオッズは Worker（worker.mjs）で作り、レースはこの画面で 1 回ずつ引いて進める。
// 記録: 手元のサーバーで開いたときは logs/app.log に kaishu.<イベント> の行を足す（log.mjs）。
import { GAMBLES, LENGTHS, STAKE, describeHit } from './gambles.mjs';
import { makeRng, stepSampler, oddsFromWins, settleBet, tailThreshold, classifyHit, makeLimiter } from './core.mjs';
import { log, watchErrors, logFile } from './log.mjs';
import { fitCanvas, drawNet, drawRate, yenShort, headAt } from './chart.mjs';
import { createFx } from './fx.mjs';
import * as sound from './audio.mjs';

watchErrors();
const root = document.getElementById('race');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const TRIALS = Math.max(1000, Math.min(100000, +params.get('trials') || 20000));
const DURATION = { s: 20, m: 30, l: 40 };      // ×1 のときに 1 レースにかける秒数
const BIG_TAIL = 1 / 1500;                       // 1 回あたりこの割合でしか出ない大きさ以上を「大きな当たり」として知らせる
const STAKES = [100, 300, 1000];
const START_POINTS = 1000;
const STORE = 'kaishu.points.v1';
const SOUND_STORE = 'kaishu.sound.v1';
// 音と光の 1 秒あたりの上限（速さを上げても鳴りっぱなしにならないように）
const LIMIT = { small: makeLimiter(8), big: makeLimiter(3), mega: makeLimiter(1), fxSmall: makeLimiter(14) };
const PITCH = [1, 1.06, 1.12, 0.94, 1.19, 0.89, 1.26, 1.33];  // キンの高さ（ギャンブルごと）
const COLORS = Object.fromEntries(GAMBLES.map((g) => [g.id, getComputedStyle(root).getPropertyValue(`--c-${g.id}`).trim()]));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

const el = {
  start: $('kr-start'), skip: $('kr-skip'), seed: $('kr-seed'), fit: $('kr-fit'), fs: $('kr-fs'),
  net: $('kr-net'), rate: $('kr-rate'), fx: $('kr-fx'), netFig: root.querySelector('.kr-fig-net'), sound: $('kr-sound'), tip: $('kr-tip'), body: $('kr-board').tBodies[0],
  pt: $('kr-pt'), betline: $('kr-betline'), result: $('kr-result'), hist: $('kr-hist'), reset: $('kr-reset'), oddsnote: $('kr-oddsnote'),
  share: $('kr-share'), hint: $('kr-hint'), invest: $('kr-invest'), progress: $('kr-progress'), steps: $('kr-steps'), leader: $('kr-leader'), changes: $('kr-changes'), ticker: $('kr-ticker'),
  lenBtns: [...root.querySelectorAll('[data-len]')], speedBtns: [...root.querySelectorAll('[data-speed]')], stakeBtns: [...root.querySelectorAll('[data-stake]')],
};

const fmtYen = (v) => `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(Math.round(v)).toLocaleString('ja-JP')} 円`;
const fmtPct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const fmtPt = (v) => Math.round(v).toLocaleString('ja-JP');
const fmtOdds = (o) => (o >= 1000 ? o.toFixed(0) : o.toFixed(1));

/* ---------------- 状態 ---------------- */
const st = {
  models: null,                 // 分布（Worker から）
  odds: {},                     // 長さ → { wins, trials, odds, probs, ms }
  len: LENGTHS.find((l) => l.id === params.get('len')) || LENGTHS[1],
  phase: 'loading',             // loading → ready → running ⇄ paused → done
  speed: 1, carry: 0, last: 0, raf: 0, visible: true,
  seed: 0, rng: null, samplers: null, hist: null, n: 0, best: null, leader: -1, changes: 0,
  dp: 0, sim: 0, simRank: null, pendingFx: [], spawn: [], megaAt: 0,   // dp: 表示の位置（端数あり）、sim: 計算済みの回
  pick: null, stake: 300, placed: null,
  points: START_POINTS, record: [],
  view: { xMax: 1, yMin: -1, yMax: 1, rTop: 1.5 },
  hover: null, flashAt: new Float64Array(GAMBLES.length), lo: 0, hi: 0,
};
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
  if (saved && Number.isFinite(saved.points)) { st.points = saved.points; st.record = Array.isArray(saved.record) ? saved.record.slice(0, 20) : []; }
} catch { /* 保存できない環境では毎回 1,000 pt から */ }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ points: st.points, record: st.record.slice(0, 20) })); } catch { /* 無視 */ } };

/* ---------------- 順位表を作る ---------------- */
const rows = GAMBLES.map((g, i) => {
  const tr = document.createElement('tr');
  tr.style.setProperty('--c', COLORS[g.id]);
  tr.innerHTML = `<td><input type="radio" name="kr-pick" value="${i}" id="kr-pick-${g.id}" aria-label="${g.name}（${g.sub}）が 1 位になると予想する"></td>
    <td class="kr-rank">—</td>
    <th scope="row" class="kr-c-name"><label for="kr-pick-${g.id}"><i></i><span></span><small></small></label></th>
    <td class="kr-c-base"></td><td class="kr-c-prob">—</td><td class="kr-odds">—</td>
    <td class="kr-net">0 円</td><td><span class="kr-rate-cell"><span class="kr-rate-v">—</span><span class="kr-meter" aria-hidden="true"><i class="kr-fill"></i><i class="kr-100"></i><i class="kr-mark"></i></span></span></td>
    <td class="kr-c-best">—</td>`;
  tr.querySelector('label span').textContent = g.short;
  tr.querySelector('label small').textContent = g.sub;
  tr.querySelector('.kr-c-base').textContent = fmtPct(g.rate);
  tr.querySelector('.kr-mark').style.insetInlineStart = `calc(${(g.rate / 1.5) * 100}% - 1px)`;
  el.body.append(tr);
  return {
    tr, radio: tr.querySelector('input'), rank: tr.querySelector('.kr-rank'), prob: tr.querySelector('.kr-c-prob'), odds: tr.querySelector('.kr-odds'),
    net: tr.querySelector('.kr-net'), rate: tr.querySelector('.kr-rate-v'), fill: tr.querySelector('.kr-fill'), best: tr.querySelector('.kr-c-best'),
  };
});

// 順位表の行は並びを変えず、transform で順位の位置へ動かす（CSS の transition で追いかけるので、デッドヒートでは上下し続ける）。
// 置き場所は行の並びどおりの offsetTop（transform は offsetTop に影響しない）。大きさが変わったら測り直す
let slots = null;
new ResizeObserver(() => { slots = null; }).observe(el.body);
function placeRows(rank) {
  if (!slots || slots.some((v, i) => i > 0 && v <= slots[i - 1])) slots = rows.map((r) => r.tr.offsetTop);
  rows.forEach((r, g) => {
    const y = rank ? slots[rank[g] - 1] - slots[g] : 0;
    if (r.y === y) return;
    r.y = y;
    r.tr.style.transform = y ? `translateY(${y}px)` : '';
    r.tr.style.zIndex = rank ? String(20 - rank[g]) : '';
  });
}

// 十字線の読み取り（行は 8 つ作っておき、値だけ書き換える）
const tipHead = document.createElement('div');
tipHead.className = 'kr-tip-head';
el.tip.append(tipHead);
const tipRows = GAMBLES.map((g) => {
  const d = document.createElement('div');
  d.className = 'kr-tip-row';
  d.style.setProperty('--c', COLORS[g.id]);
  d.innerHTML = '<i></i><b></b><span></span><em></em>';
  d.querySelector('span').textContent = g.short;
  el.tip.append(d);
  return d;
});

// 首位にいた割合の行
const shareRows = GAMBLES.map((g) => {
  const d = document.createElement('div');
  d.className = 'kr-share-row';
  d.style.setProperty('--c', COLORS[g.id]);
  d.innerHTML = '<span></span><span class="kr-share-bar"><i></i></span><b>—</b>';
  d.firstChild.textContent = g.short;
  el.share.append(d);
  return { fill: d.querySelector('i'), v: d.querySelector('b') };
});

// 当たりのキラキラを描く層
// 位置は「ギャンブル g の kf 回目の点」で渡し、毎コマ最新の軸で画面の位置に直す（軸が伸びても線から離れない）
const fxLayer = createFx(el.fx, { reduceMotion: () => reduceMotion.matches, pos: (g, kf) => (st.map ? st.map.at(g, Math.min(kf, st.sim)) : [0, 0]) });

/* ---------------- Worker ---------------- */
let worker = null;
const pending = [];
function requestOdds(L) {
  if (st.odds[L.id] || pending.includes(L.id)) return;
  pending.push(L.id);
  worker.postMessage({ type: 'odds', lengthId: L.id, steps: L.steps, trials: TRIALS, seed: 1000 + L.steps });
}
function onWorker(e) {
  const d = e.data;
  if (d.type === 'models') {
    st.models = GAMBLES.map((g, i) => ({ ...g, ...d.models[i] }));
    for (const m of st.models) m.big = tailThreshold(m.pmf, m.unitsPerStep, BIG_TAIL);
    draw();
    log('models.ready', { ms: Math.round(d.ms), units: st.models.map((m) => +m.unitsPerStep.toFixed(2)), sd: st.models.map((m) => Math.round(m.stepSd)), big: st.models.map((m) => Math.round(m.big)) });
    requestOdds(st.len);
    for (const L of LENGTHS) requestOdds(L);
  } else if (d.type === 'odds') {
    pending.splice(pending.indexOf(d.lengthId), 1);
    const odds = oddsFromWins(d.wins, d.trials);
    const probs = d.wins.map((w) => w / d.trials);
    st.odds[d.lengthId] = { wins: d.wins, trials: d.trials, odds, probs, ms: d.ms };
    log('odds.ready', { len: d.lengthId, trials: d.trials, ms: Math.round(d.ms), odds });
    if (d.lengthId === st.len.id) { showOdds(); if (st.phase === 'loading') setPhase('ready'); }
  } else if (d.type === 'error') {
    log('worker.error', { of: d.of, msg: d.msg }, 'error worker');
    el.oddsnote.textContent = 'オッズの計算に失敗しました。ページを読み直してください。';
  }
}
try {
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.addEventListener('message', onWorker);
  worker.addEventListener('error', (e) => log('worker.error', { msg: e.message }, 'error worker'));
  worker.postMessage({ type: 'models' });
} catch (err) {
  log('worker.error', { msg: String(err) }, 'error worker');
}

/* ---------------- 表示 ---------------- */
function showOdds() {
  const O = st.odds[st.len.id];
  rows.forEach((r, g) => {
    r.prob.textContent = O ? fmtPct(O.probs[g], O.probs[g] < 0.1 ? 2 : 1) : '…';
    r.odds.textContent = O ? fmtOdds(O.odds[g]) : '…';
  });
  el.oddsnote.textContent = O
    ? `勝つ確率とオッズ: 仮のレースを ${O.trials.toLocaleString('ja-JP')} 回回して、1 位になった割合から（${(O.ms / 1000).toFixed(1)} 秒）。控除なし、0.1 倍単位で切り捨て。`
    : `勝つ確率とオッズ: 仮のレースを ${TRIALS.toLocaleString('ja-JP')} 回回して計算しています…`;
  updateBetLine();
}

function updateBetLine() {
  const O = st.odds[st.len.id];
  el.pt.textContent = fmtPt(st.points);
  root.dataset.points = String(st.points);
  el.stakeBtns.forEach((b) => {
    const v = +b.dataset.stake;
    b.setAttribute('aria-pressed', String(v === st.stake));
    b.disabled = v > st.points || st.phase === 'running' || st.phase === 'paused';
  });
  el.reset.hidden = st.points >= STAKES[0] || st.phase === 'running' || st.phase === 'paused';
  const P = st.placed;
  if (P) {
    el.betline.innerHTML = `予想: <b></b> に <b>${fmtPt(P.stake)} pt</b>（オッズ <b>${fmtOdds(P.odds)}</b> 倍）`;
    el.betline.querySelector('b').textContent = GAMBLES[P.pick].name;
  } else if (st.pick != null && O) {
    el.betline.innerHTML = `スタートで <b></b> に <b>${fmtPt(Math.min(st.stake, st.points))} pt</b> を賭けます（オッズ <b>${fmtOdds(O.odds[st.pick])}</b> 倍）`;
    el.betline.querySelector('b').textContent = GAMBLES[st.pick].name;
    if (st.points < STAKES[0]) el.betline.textContent = 'ポイントが足りません。下のボタンで 1,000 pt に戻せます。';
  } else {
    el.betline.textContent = '表の左の丸で 1 位を予想すると、スタートでポイントを賭けます（選ばなければ見るだけ）。';
  }
  rows.forEach((r, g) => r.tr.classList.toggle('is-pick', (P ? P.pick : st.pick) === g));
}

function renderRecord() {
  el.hist.replaceChildren(...st.record.slice(0, 5).map((r) => {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span><b></b><span></span>';
    const [a, b, c, d] = li.children;
    a.textContent = r.hit ? '○' : '×';
    b.textContent = `${r.len}・${r.name}`;
    c.textContent = `${r.net >= 0 ? '+' : '−'}${fmtPt(Math.abs(r.net))} pt`;
    d.textContent = `1 位 ${r.winner}`;
    return li;
  }));
}

function setPhase(p) {
  st.phase = p;
  root.dataset.phase = p;
  const busy = p === 'running' || p === 'paused';
  el.start.disabled = p === 'loading' || !st.odds[st.len.id];
  el.start.textContent = { loading: '計算中…', ready: 'スタート', running: '一時停止', paused: '再開', done: 'もう一度' }[p];
  el.skip.disabled = !busy;
  el.lenBtns.forEach((b) => { b.disabled = busy; });
  rows.forEach((r) => { r.radio.disabled = busy; });
  updateBetLine();
}

/* ---------------- レース ---------------- */
function resetView() {
  const K = st.len.steps;
  st.view = { xMax: K * 0.02, yMin: -STAKE * K * 0.02 * 0.6, yMax: STAKE * K * 0.02 * 0.3, rTop: 1.5 };
}

function newRace() {
  const K = st.len.steps;
  st.seed = +params.get('seed') || (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0) || 1;
  st.rng = makeRng(st.seed);
  st.samplers = st.models.map((m) => stepSampler(m));
  st.hist = st.models.map(() => new Float64Array(K + 1));
  st.best = new Float64Array(st.models.length);
  st.leadCount = new Float64Array(st.models.length);
  st.n = 0; st.leader = -1; st.changes = 0; st.carry = 0; st.lo = 0; st.hi = 0;
  st.dp = 0; st.sim = 0; st.pendingFx = []; st.spawn = [];
  st.simRank = st.models.map((_, g) => g + 1);
  st.stepX = new Float64Array(st.models.length); st.stepMax = new Float64Array(st.models.length);
  fxLayer.clear();
  st.flashAt.fill(0);
  el.ticker.replaceChildren();
  rows.forEach((r) => r.tr.classList.remove('is-win', 'is-lead'));
  el.result.textContent = ''; el.result.classList.remove('is-hit');
  el.seed.textContent = `種 ${st.seed}`;
  resetView();
}

function start() {
  if (!st.models || !st.odds[st.len.id]) return;
  sound.unlock();
  newRace();
  st.placed = null;
  if (st.pick != null && st.points >= STAKES[0]) {
    const stake = Math.min(st.stake, st.points);
    st.placed = { pick: st.pick, stake, odds: st.odds[st.len.id].odds[st.pick] };
    st.points -= stake;
    save();
  }
  log('race.start', { seed: st.seed, len: st.len.id, steps: st.len.steps, bet: st.placed && { pick: GAMBLES[st.placed.pick].id, stake: st.placed.stake, odds: st.placed.odds }, points: st.points });
  setPhase('running');
  loop();
}

// レースは 1 回先まで計算しておき（simulate）、表示の位置 dp が回をまたいだら確定させる（commit）。
// 線の先端は、確定した回 n から次の回 n+1 へ dp の端数の分だけ進めて描く。当たりの段階は計算したときに決め、
// 先端が次の回へ伸び始めたときに光と音を出す（fireFx）。
function ranksAt(k) {
  const G = st.models.length;
  const order = [...Array(G).keys()].sort((a, b) => st.hist[b][k] - st.hist[a][k]);
  const r = new Array(G);
  order.forEach((g, i) => { r[g] = i + 1; });
  return r;
}

function simulate(to) {
  const G = st.models.length;
  for (let k = st.sim; k < to; k++) {
    for (let g = 0; g < G; g++) {
      const x = st.samplers[g].sample(st.rng);
      st.hist[g][k + 1] = st.hist[g][k] + x;
      st.stepX[g] = x - (st.models[g].fixed || 0);
      st.stepMax[g] = st.samplers[g].lastMax;
    }
    const before = st.simRank, after = ranksAt(k + 1);
    for (let g = 0; g < G; g++) {
      const level = classifyHit({ x: st.stepX[g], unitMax: st.stepMax[g], stake: STAKE, big: st.models[g].big, rankBefore: before[g], rankAfter: after[g] });
      if (level) st.pendingFx.push({ k: k + 1, g, level, yen: st.stepMax[g], x: st.stepX[g], from: before[g] });
    }
    st.simRank = after;
  }
  st.sim = Math.max(st.sim, to);
}

function commit(to) {
  const G = st.models.length;
  for (let k = st.n; k < to; k++) {
    for (let g = 0; g < G; g++) {
      const paid = st.hist[g][k + 1];
      const net = paid - (k + 1) * STAKE;
      if (net < st.lo) st.lo = net;
      if (net > st.hi) st.hi = net;
      const x = paid - st.hist[g][k];
      if (x > st.best[g]) st.best[g] = x;
    }
    // 首位（同じ額を入れているので、払い戻しの合計が一番多いもの）。交代と首位にいた回数は 1 回ずつ数える
    let lead = 0;
    for (let g = 1; g < G; g++) if (st.hist[g][k + 1] > st.hist[lead][k + 1]) lead = g;
    if (lead !== st.leader) { if (st.leader >= 0) st.changes++; st.leader = lead; }
    st.leadCount[lead]++;
  }
  st.n = Math.max(st.n, to);
}

// 回 upTo までの当たりを出す。quiet（最後まで）のときは知らせの欄と記録だけで、光と音は出さない
function fireFx(upTo, quiet) {
  if (!st.pendingFx.length || st.pendingFx[0].k > upTo) return;
  const now = performance.now();
  const keep = [];
  for (const e of st.pendingFx) {
    if (e.k > upTo) { keep.push(e); continue; }
    if (e.level !== 'small') bigHit(e.g, e.yen, e.k, e.level);
    if (quiet) continue;
    const m = st.models[e.g];
    if (e.level === 'mega' && now - st.megaAt > 1500 && LIMIT.mega(now)) {
      st.megaAt = now;
      sound.mega();
      st.spawn.push({ ...e, label: '首位！', sub: `${m.short} +${yenShort(e.x)}円` });
      megaGlow();
      log('fx.mega', { g: m.id, yen: Math.round(e.yen), from: e.from, step: e.k });
    } else if (e.level !== 'small' && LIMIT.big(now)) {
      sound.kyuin(e.level === 'mega' ? 1.12 : 1);
      st.spawn.push({ ...e, level: 'big', label: `+${yenShort(e.x)}円`, sub: describeHit(m.id, e.yen) });
    } else if (e.level === 'small' && LIMIT.fxSmall(now)) {
      if (LIMIT.small(now)) sound.kin(PITCH[e.g]);
      st.spawn.push({ ...e, label: '' });
    }
  }
  st.pendingFx = keep;
}

// 一気に首位へ: グラフの枠を光らせる（1.5 秒に 1 回まで）
function megaGlow() {
  if (reduceMotion.matches) return;
  el.netFig.classList.remove('is-mega'); void el.netFig.offsetWidth; el.netFig.classList.add('is-mega');
}

function bigHit(g, yen, k, level = 'big') {
  const m = st.models[g];
  const what = describeHit(m.id, yen);
  log('hit.big', { g: m.id, yen: Math.round(yen), what, step: k, level });
  const li = document.createElement('li');
  li.style.setProperty('--c', COLORS[m.id]);
  li.innerHTML = '<i></i><span></span> <b></b> <span></span>';
  li.children[1].textContent = `${yenShort(k * STAKE)}円の時点 ${m.short}`;
  li.children[2].textContent = `${yenShort(yen)}円`;
  li.children[3].textContent = what;
  el.ticker.prepend(li);
  while (el.ticker.children.length > 3) el.ticker.lastChild.remove();
  // 行を光らせるのは 1 行あたり 1 秒に 1 回まで（点滅を避ける）
  const now = performance.now();
  if (!reduceMotion.matches && now - st.flashAt[g] > 1000) {
    st.flashAt[g] = now;
    const tr = rows[g].tr;
    tr.classList.remove('is-flash'); void tr.offsetWidth; tr.classList.add('is-flash');
  }
}

function finish() {
  cancelAnimationFrame(st.raf);
  const K = st.len.steps, G = st.models.length;
  const finals = st.hist.map((h) => h[K]);
  const max = Math.max(...finals);
  const winners = finals.map((v, g) => (v === max ? g : -1)).filter((g) => g >= 0);
  winners.forEach((g) => rows[g].tr.classList.add('is-win'));
  let res = null;
  if (st.placed) {
    res = settleBet(st.placed, winners.length === 1 ? winners[0] : winners);
    st.points += res.payout;
    st.record.unshift({ len: st.len.short, name: GAMBLES[st.placed.pick].name, hit: res.hit, net: res.net, winner: GAMBLES[winners[0]].name });
    save();
    renderRecord();
    el.result.classList.toggle('is-hit', res.hit);
    el.result.textContent = res.hit
      ? `的中: ${GAMBLES[winners[0]].name} が 1 位。${fmtPt(res.payout)} pt 戻って ${res.net >= 0 ? '+' : '−'}${fmtPt(Math.abs(res.net))} pt`
      : `外れ: 1 位は ${GAMBLES[winners[0]].name}。−${fmtPt(st.placed.stake)} pt`;
  } else {
    el.result.textContent = `1 位は ${winners.map((g) => GAMBLES[g].name).join('・')}（回収率 ${fmtPct(max / (K * STAKE))}）`;
  }
  sound.finish(!!(res && res.hit));
  st.dp = K;
  log('race.end', {
    seed: st.seed, len: st.len.id, winner: winners.map((g) => GAMBLES[g].id), changes: st.changes,
    rate: Object.fromEntries(st.models.map((m, g) => [m.id, +(finals[g] / (K * STAKE)).toFixed(4)])),
    best: Object.fromEntries(st.models.map((m, g) => [m.id, st.best[g]])),
  });
  if (st.placed) log('bet.settle', { pick: GAMBLES[st.placed.pick].id, stake: st.placed.stake, odds: st.placed.odds, ...res, points: st.points });
  void G;
  setPhase('done');
  draw();
}

/* ---------------- 描く ---------------- */
function frac() { return st.hist && st.n < st.len.steps && st.sim > st.n ? Math.min(1, Math.max(0, st.dp - st.n)) : 0; }
function targetView() {
  const K = st.len.steps, n = st.n, fr = frac(), p = n + fr;
  const xMax = Math.max(K * 0.02, p * 1.04);
  let rHi = 1.2, lo = st.lo, hi = st.hi;
  const k0 = Math.max(1, Math.ceil(n * 0.004));
  for (const h of st.hist) {
    const v = headAt(h, n, fr) - p * STAKE;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
    if (n >= k0 && p > 0) rHi = Math.max(rHi, headAt(h, n, fr) / (p * STAKE));
  }
  // 縦軸には、これまでの山と谷（commit で記録した最小・最大と、線の先端）が全部入るようにする
  const worst = -(1 - Math.min(...st.models.map((m) => m.rate))) * xMax * STAKE;
  const yMin = Math.min(lo, worst) * 1.08, yMax = Math.max(hi * 1.1, -yMin * 0.12, STAKE * 10);
  return { xMax, yMin, yMax, rTop: Math.min(4, Math.max(1.2, rHi * 1.1)) };
}

function draw() {
  if (!st.hist) { fitCanvas(el.net); fitCanvas(el.rate); drawEmpty(); return; }
  el.hint.hidden = true;
  const T = targetView();
  const V = st.view, a = 0.25;
  // 広げるときはすぐ、縮めるときはゆっくり
  V.xMax = T.xMax >= V.xMax ? T.xMax : V.xMax + (T.xMax - V.xMax) * a;
  V.yMin = T.yMin <= V.yMin ? T.yMin : V.yMin + (T.yMin - V.yMin) * a;
  V.yMax = T.yMax >= V.yMax ? T.yMax : V.yMax + (T.yMax - V.yMax) * a;
  V.rTop = V.rTop + (T.rTop - V.rTop) * (T.rTop > V.rTop ? 0.5 : 0.08);
  fitCanvas(el.net); fitCanvas(el.rate);
  const emph = new Set([st.leader, st.placed ? st.placed.pick : st.pick].filter((g) => g != null && g >= 0));
  const labels = [...emph].map((g) => [g, GAMBLES[g].short]);
  const S = { n: st.n, frac: frac(), hist: st.hist, stake: STAKE, colors: GAMBLES.map((g) => COLORS[g.id]), rates: st.models.map((m) => m.rate), view: V, hover: st.hover, emph, labels };
  st.map = drawNet(el.net, S);
  drawRate(el.rate, S);
  // 当たりのキラキラは、その回の点（線の先端が向かう先）に出す
  for (const e of st.spawn.splice(0)) fxLayer.burst(e.g, Math.min(e.k, st.sim), COLORS[GAMBLES[e.g].id], e.level, e.label, e.sub || '');
  updateBoard();
  updateTip();
}

// スタート前: 選んだ長さの軸と、回収率どおりに減っていく点線だけを描く
function drawEmpty() {
  el.hint.hidden = false;
  if (!st.models) {
    for (const c of [el.net, el.rate]) c.getContext('2d').clearRect(0, 0, c.width, c.height);
    return;
  }
  const K = st.len.steps;
  const worst = -(1 - Math.min(...st.models.map((m) => m.rate))) * K * STAKE;
  const pick = st.pick != null ? [st.pick] : [];
  const S = {
    n: 0, hist: st.models.map(() => new Float64Array(1)), stake: STAKE, colors: GAMBLES.map((g) => COLORS[g.id]), rates: st.models.map((m) => m.rate),
    view: { xMax: K, yMin: worst * 1.08, yMax: -worst * 0.12, rTop: 1.5 }, hover: null, emph: new Set(pick), labels: [],
  };
  drawNet(el.net, S);
  drawRate(el.rate, S);
}

function updateBoard() {
  const K = st.len.steps, n = st.n, G = rows.length;
  const invest = n * STAKE;
  const order = [...Array(G).keys()].sort((a, b) => st.hist[b][n] - st.hist[a][n]);
  const rank = new Array(G);
  order.forEach((g, i) => { rank[g] = i + 1; });
  placeRows(n ? rank : null);
  rows.forEach((r, g) => {
    r.tr.dataset.rank = n ? String(rank[g]) : '';
    const paid = st.hist[g][n];
    const net = paid - invest;
    r.rank.textContent = n ? String(rank[g]) : '—';
    r.net.textContent = n ? yenShort(net, true) + '円' : '0 円';
    r.net.className = `kr-net ${net > 0 ? 'kr-pos' : net < 0 ? 'kr-neg' : ''}`;
    const rate = n ? paid / invest : 0;
    r.rate.textContent = n ? fmtPct(rate) : '—';
    r.fill.style.inlineSize = `${Math.min(100, (rate / 1.5) * 100)}%`;
    r.best.textContent = st.best[g] ? yenShort(st.best[g]) + '円' : '—';
    r.tr.classList.toggle('is-lead', n > 0 && g === st.leader);
    const share = n ? st.leadCount[g] / n : 0;
    shareRows[g].fill.style.inlineSize = `${share * 100}%`;
    shareRows[g].v.textContent = n ? fmtPct(share) : '—';
  });
  el.invest.textContent = `${yenShort(invest)}円`;
  el.progress.value = n / K;
  el.steps.textContent = `${n.toLocaleString('ja-JP')} / ${K.toLocaleString('ja-JP')} 回`;
  el.leader.textContent = n ? GAMBLES[st.leader].name : '—';
  el.changes.textContent = `${st.changes} 回`;
  root.dataset.step = String(n);
  root.dataset.leader = n ? GAMBLES[st.leader].id : '';
  root.dataset.points = String(st.points);
}

/* ---------------- 十字線 ---------------- */
let hoverPx = null, hoverCanvas = null;
function updateTip() {
  if (hoverPx == null || !st.hist || !st.n) { el.tip.hidden = true; st.hover = null; return; }
  const r = hoverCanvas.getBoundingClientRect();
  const dpr = hoverCanvas.width / r.width;
  const x0 = 58, x1 = r.width - 14;
  const k = Math.round(((hoverPx - x0) / (x1 - x0)) * st.view.xMax);
  if (k < 1 || k > st.n) { el.tip.hidden = true; st.hover = null; return; }
  st.hover = k;
  tipHead.textContent = `${yenShort(k * STAKE)}円 入れた時点（${k.toLocaleString('ja-JP')} 回）`;
  const order = [...rows.keys()].sort((a, b) => st.hist[b][k] - st.hist[a][k]);
  order.forEach((g, i) => {
    const d = tipRows[g];
    d.style.order = String(i);
    d.children[1].textContent = `${yenShort(st.hist[g][k] - k * STAKE, true)}円`;
    d.children[3].textContent = fmtPct(st.hist[g][k] / (k * STAKE));
  });
  el.tip.style.display = 'grid';
  el.tip.hidden = false;
  const box = el.tip.parentElement.getBoundingClientRect();
  const tw = el.tip.offsetWidth;
  let left = r.left - box.left + hoverPx + 16;
  if (left + tw > box.width - 4) left = r.left - box.left + hoverPx - tw - 16;
  el.tip.style.left = `${Math.max(4, left)}px`;
  el.tip.style.top = `${r.top - box.top + 4}px`;
  void dpr;
}
for (const c of [el.net, el.rate]) {
  c.addEventListener('pointermove', (e) => { hoverPx = e.offsetX; hoverCanvas = c; if (st.phase !== 'running') draw(); });
  c.addEventListener('pointerleave', () => { hoverPx = null; if (st.phase !== 'running') draw(); });
}

/* ---------------- ループ ---------------- */
function loop() {
  cancelAnimationFrame(st.raf);
  st.last = performance.now();
  const tick = (now) => {
    if (st.phase !== 'running') return;
    if (!st.visible) { st.last = now; st.raf = requestAnimationFrame(tick); return; }
    const dt = Math.min(0.1, (now - st.last) / 1000);
    st.last = now;
    const K = st.len.steps;
    const sps = (K / DURATION[st.len.id]) * st.speed;
    st.dp = Math.min(K, st.dp + Math.min(dt * sps, 4000));
    const i = Math.min(K, Math.floor(st.dp + 1e-9));
    simulate(Math.min(K, i + 1));
    fireFx(Math.min(K, i + 1), false);
    commit(i);
    if (st.n >= K) { finish(); return; }
    draw();
    if (st.phase === 'running') st.raf = requestAnimationFrame(tick);
  };
  st.raf = requestAnimationFrame(tick);
}

/* ---------------- 操作 ---------------- */
el.start.addEventListener('click', () => {
  if (st.phase === 'ready' || st.phase === 'done') start();
  else if (st.phase === 'running') { setPhase('paused'); log('race.pause', { step: st.n }); }
  else if (st.phase === 'paused') { setPhase('running'); log('race.resume', { step: st.n }); loop(); }
});
el.skip.addEventListener('click', () => {
  log('race.skip', { from: st.n });
  const K = st.len.steps;
  st.dp = K;
  simulate(K);
  fireFx(K, true);
  commit(K);
  finish();
});
el.lenBtns.forEach((b) => b.addEventListener('click', () => {
  const L = LENGTHS.find((l) => l.id === b.dataset.len);
  if (!L || L === st.len) return;
  st.len = L;
  el.lenBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  log('len.change', { len: L.id, ready: !!st.odds[L.id] });
  st.hist = null; st.lo = st.hi = 0; st.map = null;
  placeRows(null);
  fxLayer.clear();
  rows.forEach((r) => { r.tr.classList.remove('is-win', 'is-lead'); r.rank.textContent = '—'; r.net.textContent = '0 円'; r.rate.textContent = '—'; r.fill.style.inlineSize = '0'; r.best.textContent = '—'; });
  el.steps.textContent = `0 / ${L.steps.toLocaleString('ja-JP')} 回`; el.progress.value = 0; el.invest.textContent = '0 円';
  showOdds();
  setPhase(st.odds[L.id] ? 'ready' : 'loading');
  draw();
}));
el.speedBtns.forEach((b) => b.addEventListener('click', () => {
  st.speed = +b.dataset.speed;
  el.speedBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  log('race.speed', { speed: st.speed });
}));
el.stakeBtns.forEach((b) => b.addEventListener('click', () => {
  st.stake = +b.dataset.stake;
  log('stake.change', { stake: st.stake });
  updateBetLine();
}));
el.body.addEventListener('change', (e) => {
  if (e.target.name !== 'kr-pick') return;
  st.pick = +e.target.value;
  log('pick.change', { pick: GAMBLES[st.pick].id, odds: st.odds[st.len.id]?.odds[st.pick] ?? null });
  updateBetLine();
  if (st.phase !== 'running') draw();
});
el.reset.addEventListener('click', () => {
  st.points = START_POINTS;
  save();
  log('points.reset', { points: st.points });
  updateBetLine();
});

/* ---------------- 音 ---------------- */
try { sound.setSound(localStorage.getItem(SOUND_STORE) !== 'off'); } catch { /* 既定は入 */ }
el.sound.setAttribute('aria-pressed', String(sound.soundOn()));
el.sound.addEventListener('click', () => {
  const on = !sound.soundOn();
  sound.setSound(on);
  if (on) sound.unlock();
  el.sound.setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(SOUND_STORE, on ? 'on' : 'off'); } catch { /* 無視 */ }
  log('sound', { on });
});

/* ---------------- ページいっぱい・全画面 ---------------- */
function setFit(on, how) {
  root.classList.toggle('is-fit', on);
  document.documentElement.classList.toggle('kr-fit-open', on);
  el.fit.setAttribute('aria-pressed', String(on));
  el.fit.textContent = on ? 'ページに戻す' : 'ページいっぱい';
  log('fit', { on, how });
  requestAnimationFrame(draw);
}
el.fit.addEventListener('click', () => setFit(!root.classList.contains('is-fit'), 'button'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('is-fit')) setFit(false, 'escape'); });
if (document.fullscreenEnabled && root.requestFullscreen) {
  el.fs.hidden = false;
  el.fs.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else { if (root.classList.contains('is-fit')) setFit(false, 'fullscreen'); await root.requestFullscreen({ navigationUI: 'hide' }); }
    } catch (err) { log('fullscreen.error', { msg: String(err) }, `error ${err.message}`); }
  });
  document.addEventListener('fullscreenchange', () => {
    const on = document.fullscreenElement === root;
    el.fs.textContent = on ? '全画面を終える' : '全画面';
    log('fullscreen', { on });
    requestAnimationFrame(draw);
  });
}

// 画面の外にあるあいだは進めない（戻ると続きから）
new IntersectionObserver((ents) => {
  for (const en of ents) st.visible = en.isIntersecting;
}).observe(root);
new ResizeObserver(() => { if (st.phase !== 'running') draw(); }).observe(root);

/* ---------------- はじめ ---------------- */
el.lenBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.len === st.len.id)));
renderRecord();
showOdds();
setPhase('loading');
draw();
log('init', { logFile, trials: TRIALS, len: st.len.id, seed: params.get('seed') || null, points: st.points, w: innerWidth, h: innerHeight, ua: navigator.userAgent.slice(0, 120) });
if (params.has('debug')) window.__kaishu = { st, start, finish, fx: () => fxLayer.count(), audio: () => sound.state() };
