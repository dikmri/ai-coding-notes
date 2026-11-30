// reports/kaishu/ のレポートと回収率レースを、画面なし・音なしの Chrome で通しで確かめる台本。
// 使い方: node reports/kaishu/tools/check.mjs [--port 8800] [--base <URL>] [--shots]
//   先に node tools/serve.mjs 8800 でページを出しておく。--base で公開版も確かめられる。--shots で build/kaishu/shots/ に写真を残す。
// 確かめること: オッズが Node で計算した値と同じか / レース中に数字とグラフが動くか / 予想とポイントの計算 / 線の先端の補間とキラキラと音のボタン /
//   同じ種なら Node でたどり直した結果と同じか / 最後まで・長さの切り替え / 十字線 / 狭い画面とページいっぱいでスクロールが出ないか
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { buildModels, GAMBLES, LENGTHS, STAKE } from '../js/gambles.mjs';
import { makeRng, simulateTotals, winProbs, oddsFromWins, stepSampler, settleBet, tailThreshold, classifyHit } from '../js/core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const port = args.includes('--port') ? +args[args.indexOf('--port') + 1] : 8800;
const base = args.includes('--base') ? args[args.indexOf('--base') + 1].replace(/\/?$/, '/') : `http://localhost:${port}/reports/kaishu/`;
const SHOTS = args.includes('--shots') ? join(ROOT, 'build', 'kaishu', 'shots') : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'OK ' : 'NG '} ${name}${detail ? `  … ${detail}` : ''}`);
}

// Node 側で、画面と同じ分布・同じ種のオッズとレースを計算しておく
const models = buildModels();
const nodeOdds = (L) => {
  const tot = simulateTotals(models, L.steps, 20000, makeRng(1000 + L.steps));
  const p = winProbs(tot, models.length, 20000);
  return oddsFromWins([...p].map((x) => Math.round(x * 20000)), 20000);
};
const replay = (L, seed) => {
  const rng = makeRng(seed), S = models.map((m) => stepSampler(m)), paid = new Float64Array(models.length);
  for (let k = 0; k < L.steps; k++) for (let g = 0; g < models.length; g++) paid[g] += S[g].sample(rng);
  return [...paid];
};

const page = await openBrowser({ width: 1440, height: 900, profile: join(ROOT, 'build', 'kaishu', `check-profile-${process.pid}`) });
const shot = async (name) => { if (SHOTS) fs.writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(await page.screenshot(), 'base64')); };
const viewport = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
const ds = (k) => page.evaluate(`document.getElementById('race').dataset.${k} ?? ''`);
const click = (sel) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
async function waitPhase(want, ms = 60000) {
  for (let t = 0; t < ms; t += 100) { if ((await ds('phase')) === want) return true; await sleep(100); }
  return false;
}
const boardOdds = () => page.evaluate(`[...document.querySelectorAll('#kr-board tbody .kr-odds')].map((e) => +e.textContent)`);
const overflow = () => page.evaluate(`(() => {
  const r = document.getElementById('race'), b = r.getBoundingClientRect();
  const bad = [...r.querySelectorAll('*')].filter((e) => { const x = e.getBoundingClientRect(); return x.width && (x.right > b.right + 1 || x.bottom > b.bottom + 1 || x.left < b.left - 1); })
    .filter((e) => !e.closest('.kr-board-wrap, .kr-ticker') || e.classList.contains('kr-board-wrap')).slice(0, 4).map((e) => e.className || e.tagName);
  return { pageX: document.documentElement.scrollWidth - innerWidth, racePast: Math.round(b.bottom - innerHeight), rootOver: r.scrollHeight - r.clientHeight, bad,
    boardX: (() => { const w = r.querySelector('.kr-board-wrap'); return w.scrollWidth - w.clientWidth; })(), h: Math.round(b.height), w: Math.round(b.width) };
})()`);

try {
  // ---------------- レポート
  await page.navigate(`${base}?debug=1&len=s&seed=424242`);
  await page.waitFor('#race', 15000);
  const ready = await waitPhase('ready', 30000);
  ok('分布とオッズを計算して、スタートできる状態になる', ready, `状態 ${await ds('phase')}`);
  const rep = await page.evaluate(`({
    h1: document.querySelector('h1').textContent,
    videos: document.querySelectorAll('video').length,
    refs: [...document.querySelectorAll('ol.refs a')].filter((a) => /^https:\\/\\//.test(a.href)).length,
    sups: [...document.querySelectorAll('sup a')].every((a) => document.querySelector(a.getAttribute('href'))),
    rows: document.querySelectorAll('#kr-board tbody tr').length,
    fsShown: !document.getElementById('kr-fs').hidden, fsEnabled: document.fullscreenEnabled,
  })`);
  ok('レポート: 見出しがある', /入れ続ける/.test(rep.h1), rep.h1);
  ok('レポート: 動画を置いていない', rep.videos === 0);
  ok('レポート: 出典のリンクが 9 件以上、注の番号の行き先がある', rep.refs >= 9 && rep.sups, `リンク ${rep.refs}`);
  ok('順位表に 8 つのギャンブルが並ぶ', rep.rows === 8);
  ok('全画面のボタンは、使えるときだけ出る', rep.fsShown === rep.fsEnabled);

  // ---------------- オッズ
  const L = LENGTHS[0];
  const want = nodeOdds(L), got = await boardOdds();
  ok('30 万円のオッズが、Node で同じ種から計算した値と同じ', JSON.stringify(want) === JSON.stringify(got), `画面 ${got.join(' ')} / Node ${want.join(' ')}`);

  // ---------------- 予想して走らせる
  await shot('01-ready');
  await click('#kr-pick-keiba');
  await click('[data-stake="300"]');
  const line = await page.evaluate(`document.getElementById('kr-betline').textContent`);
  ok('予想を選ぶと、賭ける内容が出る', /競馬/.test(line) && /300 pt/.test(line), line);
  await click('#kr-start');
  await sleep(1200);
  const s1 = +(await ds('step'));
  const net1 = await page.evaluate(`document.querySelector('#kr-board tbody .kr-net').textContent`);
  const pts1 = +(await ds('points'));
  await sleep(1500);
  const s2 = +(await ds('step'));
  const net2 = await page.evaluate(`document.querySelector('#kr-board tbody .kr-net').textContent`);
  ok('レース中に回数が進む', s2 > s1 && s1 > 0, `${s1} → ${s2} 回`);
  ok('レース中に順位表の収支が書き換わる', net1 !== net2, `${net1} → ${net2}`);
  ok('スタートで賭けたポイントが引かれる', pts1 === 700, `${pts1} pt`);
  const ink = await page.evaluate(`(() => { const c = document.getElementById('kr-net'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return { n, w: c.width, h: c.height }; })()`);
  ok('収支のグラフに線が描かれる', ink.n > 2000, `描いた画素 ${ink.n}（${ink.w}×${ink.h}）`);
  await shot('02-running');
  // 十字線
  const tip = await page.evaluate(`(() => { const c = document.getElementById('kr-net'), r = c.getBoundingClientRect();
    c.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * 0.6, clientY: r.top + r.height / 2, bubbles: true }));
    return new Promise((res) => setTimeout(() => { const t = document.getElementById('kr-tip'); res({ shown: !t.hidden, rows: t.querySelectorAll('.kr-tip-row').length, head: t.querySelector('.kr-tip-head').textContent }); }, 300)); })()`);
  ok('グラフにポインターを置くと、その時点の 8 つの値が出る', tip.shown && tip.rows === 8, tip.head);
  await shot('03-tooltip');
  await page.evaluate(`document.getElementById('kr-net').dispatchEvent(new PointerEvent('pointerleave'))`);
  await click('[data-speed="4"]');
  const done = await waitPhase('done', 30000);
  ok('×4 でレースが最後まで進む', done && +(await ds('step')) === L.steps, `${await ds('step')} 回`);
  await shot('04-done');

  // 結果とポイント
  const res = await page.evaluate(`(() => { const st = window.__kaishu.st; return { finals: st.hist.map((h) => h[st.len.steps]), points: st.points, placed: st.placed, result: document.getElementById('kr-result').textContent }; })()`);
  const nodeFinals = replay(L, 424242);
  ok('同じ種なら、Node でたどり直したレースと払い戻しが同じ', res.finals.every((v, g) => Math.abs(v - nodeFinals[g]) < 1e-6), `画面 ${res.finals.map((v) => Math.round(v)).join(',')}`);
  const max = Math.max(...res.finals);
  const winners = res.finals.map((v, g) => (v === max ? g : -1)).filter((g) => g >= 0);
  const settle = settleBet(res.placed, winners.length === 1 ? winners[0] : winners);
  ok('予想の払い戻しが「ポイント × オッズ（切り捨て）」どおり', res.points === 700 + settle.payout, `1 位 ${GAMBLES[winners[0]].name}、${settle.hit ? '的中' : '外れ'}、残り ${res.points} pt、表示「${res.result}」`);
  const rateCell = await page.evaluate(`[...document.querySelectorAll('#kr-board tbody .kr-rate-v')].map((e) => e.textContent)`);
  const wantRate = res.finals.map((v) => `${((v / (L.steps * STAKE)) * 100).toFixed(1)}%`);
  ok('順位表の回収率が、払い戻し ÷ 入れた額', JSON.stringify(rateCell) === JSON.stringify(wantRate), rateCell.join(' '));

  // 読み直してもポイントが残る
  await page.navigate(`${base}?debug=1&len=m`);
  await waitPhase('ready', 30000);
  ok('読み直してもポイントが残る', +(await ds('points')) === res.points, `${await ds('points')} pt`);
  const wantM = nodeOdds(LENGTHS[1]), gotM = await boardOdds();
  ok('300 万円のオッズも Node と同じ', JSON.stringify(wantM) === JSON.stringify(gotM), gotM.join(' '));
  // 最後まで
  await click('#kr-start');
  await sleep(500);
  await click('#kr-skip');
  ok('「最後まで」で結果まで進む', await waitPhase('done', 5000) && +(await ds('step')) === 1000, `${await ds('step')} 回`);
  // 3,000 万円に切り替えてオッズが出る
  await click('[data-len="l"]');
  ok('3,000 万円に切り替えると、オッズを出してスタートできる', await waitPhase('ready', 30000));
  const gotL = await boardOdds();
  ok('3,000 万円では、回収率が一番高いパチスロのオッズが一番低い', Math.min(...gotL) === gotL[7], gotL.join(' '));
  await click('#kr-start');
  await sleep(4000);
  await shot('05-long-running');
  await click('#kr-start'); // 一時停止
  ok('一時停止できる', (await ds('phase')) === 'paused');
  await sleep(500);
  const order = await page.evaluate(`(() => { const tr = [...document.querySelectorAll('#kr-board tbody tr')];
    const vis = tr.map((t) => ({ rank: +t.dataset.rank, top: t.getBoundingClientRect().top, name: t.querySelector('label span').textContent })).sort((a, b) => a.top - b.top);
    const st = window.__kaishu.st, n = st.n;
    const byPaid = st.hist.map((h, g) => g).sort((a, b) => st.hist[b][n] - st.hist[a][n]).map((g) => tr[g].querySelector('label span').textContent);
    return { ranks: vis.map((v) => v.rank), names: vis.map((v) => v.name), byPaid, moved: tr.filter((t) => t.style.transform).length };
  })()`);
  ok('順位表の行が、上から 1 位・2 位…の順に並ぶ', JSON.stringify(order.ranks) === '[1,2,3,4,5,6,7,8]' && JSON.stringify(order.names) === JSON.stringify(order.byPaid), `${order.names.join(' ')}（動いた行 ${order.moved}）`);

  // ---------------- 滑らかさ・キラキラ・音
  // 一気に首位へ（mega）が早い回で起きる種を、Node で同じレースをたどり直して探す
  const findMega = (L, maxStep) => {
    for (let seed = 1; seed < 4000; seed++) {
      const rng = makeRng(seed), S = models.map((m) => stepSampler(m)), paid = new Float64Array(models.length);
      let rank = models.map((_, g) => g + 1);
      for (let k = 0; k < maxStep; k++) {
        const x = [], mx = [];
        for (let g = 0; g < models.length; g++) { const v = S[g].sample(rng); paid[g] += v; x.push(v - (models[g].fixed || 0)); mx.push(S[g].lastMax); }
        const order = [...paid.keys()].sort((a, b) => paid[b] - paid[a]), after = [];
        order.forEach((g, i) => { after[g] = i + 1; });
        for (let g = 0; g < models.length; g++) {
          const big = tailThreshold(models[g].pmf, models[g].unitsPerStep, 1 / 1500);
          if (classifyHit({ x: x[g], unitMax: mx[g], stake: STAKE, big, rankBefore: rank[g], rankAfter: after[g] }) === 'mega') return { seed, step: k + 1, g };
        }
        rank = after;
      }
    }
    return null;
  };
  const mega = findMega(LENGTHS[0], 40);
  ok('Node で、30 万円の 40 回目までに「一気に首位へ」が起きる種が見つかる', !!mega, mega ? `種 ${mega.seed}、${mega.step} 回目、${GAMBLES[mega.g].name}` : '');
  await page.navigate(`${base}?debug=1&len=s&seed=${mega ? mega.seed : 1}`);
  await waitPhase('ready', 30000);
  // 音の仕組みは人の操作でしか動かないので、ここは本物のマウスで押す（Chrome は音なしで開いている）
  const sb = await page.evaluate(`(() => { const r = document.getElementById('kr-start'); r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  await page.click(sb[0], sb[1]);
  // 30 万円は 1 秒に 5 回。50 ミリ秒ごとに表示の位置を測り、回の数より細かく進んでいるか
  const samples = [];
  for (let i = 0; i < 20; i++) { samples.push(await page.evaluate(`[window.__kaishu.st.dp, window.__kaishu.st.n]`)); await sleep(50); }
  const dps = new Set(samples.map(([d]) => d.toFixed(3))), ns = new Set(samples.map(([, n]) => n));
  const between = samples.filter(([d, n]) => d - n > 0.05 && d - n < 0.95).length;
  ok('30 万円: 線の先端が回と回の間を細かく進む（滑らか）', dps.size >= 12 && between >= 10, `表示の位置 ${dps.size} 通り、回の数 ${ns.size} 通り、回の途中 ${between} / 20`);
  let sawFx = 0, sawMega = false;
  for (let t = 0; t < 120 && (await ds('phase')) === 'running'; t++) {
    const r = await page.evaluate(`({ fx: window.__kaishu.fx(), mega: document.querySelector('.kr-fig-net').classList.contains('is-mega') })`);
    sawFx = Math.max(sawFx, r.fx);
    if (r.mega && !sawMega) { sawMega = true; await sleep(250); await shot('07-mega'); }
    await sleep(100);
  }
  ok('当たると、線の先にキラキラの粒が出る', sawFx > 0, `粒などの数の最大 ${sawFx}`);
  ok('3 位以下から大当たりで首位に上がると、グラフの枠が光る', sawMega);
  await waitPhase('done', 40000);
  const au = await page.evaluate('window.__kaishu.audio()');
  ok('音: 音の仕組みが動き、キン・キュイーン・一気に首位・終わりの音を鳴らす処理が通る', au.ctx === 'running' && au.kin > 0 && au.mega >= 1 && au.finish === 1, JSON.stringify(au));
  if (!args.includes('--base')) {
    await sleep(800);
    const lines = fs.readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8').split('\n').slice(-300);
    ok('記録に fx.mega（一気に首位へ）が残る', mega && lines.some((l) => l.includes(' kaishu.fx.mega ') && l.includes(`"step":${mega.step}`)));
  }
  // 音のボタン
  const so1 = await page.evaluate(`document.getElementById('kr-sound').getAttribute('aria-pressed')`);
  await click('#kr-sound');
  const so2 = await page.evaluate(`document.getElementById('kr-sound').getAttribute('aria-pressed')`);
  await page.navigate(`${base}?debug=1&len=s`);
  await waitPhase('ready', 30000);
  const so3 = await page.evaluate(`document.getElementById('kr-sound').getAttribute('aria-pressed')`);
  ok('音のボタンで切れ、読み直しても切れたまま', so1 === 'true' && so2 === 'false' && so3 === 'false', `${so1} → ${so2} → 読み直し ${so3}`);
  await click('#kr-sound');

  // ---------------- 画面の大きさ
  for (const [w, h, mobile, name] of [[1920, 1080, false, 'fhd'], [1280, 800, false, 'pc'], [1024, 768, false, 'small'], [390, 844, true, 'phone']]) {
    await viewport(w, h, mobile);
    await sleep(400);
    const o = await overflow();
    ok(`${w}×${h}: ページに横のスクロールが出ない`, o.pageX <= 0, `はみ出し ${o.pageX}px`);
    if (!mobile) ok(`${w}×${h}: レースの画面が 1 画面に収まる`, o.h <= h && o.rootOver <= 1 && o.bad.length === 0, `高さ ${o.h}px、中のはみ出し ${o.rootOver}px ${o.bad.join(',')}`);
    await click('#kr-fit');
    await sleep(400);
    const f = await overflow();
    ok(`${w}×${h}: ページいっぱいで、スクロールもはみ出しもない`, f.racePast <= 0 && f.rootOver <= 1 && f.bad.length === 0 && f.boardX <= 0, `高さ ${f.h}、はみ出し ${f.rootOver}px、表の横 ${f.boardX}px ${f.bad.join(',')}`);
    await shot(`06-fit-${name}`);
    await click('#kr-fit');
  }
  await viewport(1440, 900);

  // ---------------- 記録
  const logPath = join(ROOT, 'logs', 'app.log');
  if (!args.includes('--base') && fs.existsSync(logPath)) {
    await sleep(800);
    const lines = fs.readFileSync(logPath, 'utf8').split('\n').slice(-400);
    const has = (ev) => lines.some((l) => l.includes(` kaishu.${ev} `));
    ok('記録に init・race.start・race.end・bet.settle が残る', ['init', 'race.start', 'race.end', 'bet.settle'].every(has));
    ok('記録に例外が無い', !lines.some((l) => / kaishu\.exception/.test(l)));
  }
} catch (e) {
  fail++;
  console.log('NG 台本が途中で止まった: ' + (e.stack || e));
} finally {
  await page.close();
}
console.log(`\n通過 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);
