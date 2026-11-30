// reports/kaishu/js/core.mjs のテスト。ギャンブルごとの「1 回の払い戻しの分布」が、決めた回収率どおりの平均になるか。
// 速いモンテカルロ（まれな当たりは個数、よく出る当たりは合計を近似）が、1 回ずつ引く素直な方法と同じ結果になるか。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRng, makePmf, pmfMean, pmfVar, buildAlias, aliasSample, binomial,
  lotteryPmf, totoBigPmf, racePmf, pachinkoSpinPmf, slotGamePmf, unitsForRate,
  stepSampler, simulateTotals, tailThreshold, classifyHit, makeLimiter,
} from '../reports/kaishu/js/core.mjs';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} と ${b} の差が ${tol} を超える`);

test('乱数: 同じ種なら同じ列、[0, 1) に収まる', () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 1000; i++) {
    const x = a.next();
    assert.equal(x, b.next());
    assert.ok(x >= 0 && x < 1);
  }
});

test('分布: 同じ値はまとめ、確率の合計を 1 にする', () => {
  const pmf = makePmf([0, 300, 0, 3000], [0.5, 0.3, 0.1, 0.1]);
  assert.deepEqual([...pmf.values], [0, 300, 3000]);
  near(pmf.probs[0], 0.6, 1e-12);
  near(pmfMean(pmf), 390, 1e-9);
});

test('別名法: 引いた割合が確率に近い', () => {
  const pmf = makePmf([1, 2, 3, 4], [0.1, 0.2, 0.3, 0.4]);
  const alias = buildAlias(pmf.probs);
  const rng = makeRng(1), cnt = [0, 0, 0, 0];
  const N = 200000;
  for (let i = 0; i < N; i++) cnt[aliasSample(alias, rng)]++;
  cnt.forEach((c, i) => near(c / N, pmf.probs[i], 0.005, `区分 ${i}`));
});

test('二項分布: 平均と分散が n·p と n·p·(1−p) に近い（小さい平均・大きい平均の両方）', () => {
  for (const [n, p] of [[50, 0.02], [1000, 0.3], [100000, 0.0004], [500000, 0.6]]) {
    const rng = makeRng(n);
    let s = 0, s2 = 0; const N = 20000;
    for (let i = 0; i < N; i++) { const k = binomial(n, p, rng); assert.ok(k >= 0 && k <= n); s += k; s2 += k * k; }
    const m = s / N, v = s2 / N - m * m;
    near(m, n * p, Math.max(0.05, 4 * Math.sqrt(n * p * (1 - p) / N)), `n=${n} p=${p} 平均`);
    near(v / (n * p * (1 - p)), 1, 0.06, `n=${n} p=${p} 分散の比`);
  }
});

test('宝くじ: 年末ジャンボ（第 1134 回）の本数から、1 枚あたりの平均が売上の 50% 弱になる', () => {
  const prizes = [[700000000, 23], [150000000, 46], [100000, 4577], [100000000, 23], [10000000, 46], [1000000, 1380], [10000, 1380000], [3000, 4600000], [300, 46000000]];
  const pmf = lotteryPmf(prizes, 460000000);
  const want = prizes.reduce((s, [y, c]) => s + y * c, 0) / 460000000;
  near(pmfMean(pmf), want, 1e-6);
  near(pmfMean(pmf) / 300, 0.49998, 1e-5, '回収率');
  near(pmf.probs[0], 1 - prizes.reduce((s, [, c]) => s + c, 0) / 460000000, 1e-12, '外れの確率');
});

test('toto BIG: 14 試合をでたらめに選ぶ。1 等は 1/3^14、平均は 1 口 300 円の 50%', () => {
  const pmf = totoBigPmf({ price: 300, rate: 0.5, shares: [0.8, 0.07, 0.02, 0.03, 0.03, 0.05] });
  near(pmfMean(pmf), 150, 1e-6);
  const top = pmf.values.length - 1;
  near(pmf.probs[top], 1 / 3 ** 14, 1e-15, '1 等の確率');
  near(pmf.values[top], 300 * 0.5 * 0.8 * 3 ** 14, 1e-3, '1 等の額');
});

test('公営競技: 単勝と 3 連単の払い戻しの平均が、払戻率 × 賭け金にちょうど合う', () => {
  for (const [bet, field, rate] of [['win', 16, 0.8], ['trifecta', 6, 0.75], ['trifecta', 9, 0.75], ['trifecta', 8, 0.7]]) {
    const pmf = racePmf({ field, sigma: 0.9, bias: [], bet, rate, stake: 3000, races: 400, rng: makeRng(3) });
    near(pmfMean(pmf), rate * 3000, 1e-6, `${bet} ${field}`);
    assert.ok(pmf.probs[0] > 0.3, '外れが一番多い');
  }
});

test('公営競技: 3 連単は単勝より当たりにくく、当たると大きい（揺れが大きい）', () => {
  const win = racePmf({ field: 8, sigma: 0.8, bias: [], bet: 'win', rate: 0.75, stake: 3000, races: 400, rng: makeRng(5) });
  const tri = racePmf({ field: 8, sigma: 0.8, bias: [], bet: 'trifecta', rate: 0.75, stake: 3000, races: 400, rng: makeRng(5) });
  assert.ok(tri.probs[0] > win.probs[0], '外れの確率');
  assert.ok(pmfVar(tri) > 3 * pmfVar(win), '分散');
});

test('パチンコ: 1 回転の価値が、当たりの確率と連チャンの式どおり', () => {
  const spec = { p: 319.7, hesoBalls: 450, rushBalls: 1500, hesoSt: 0.5, stSpins: 163, stP: 99.4, jitanSpins: 100, yenPerBall: 100 / 28 };
  const pmf = pachinkoSpinPmf(spec);
  const c = 1 - (1 - 1 / 99.4) ** 163;            // ST の継続率
  const j = 1 - (1 - 1 / 319.7) ** 100;           // 時短の引き戻し
  const chain = c / (1 - c);                       // ST に入ってからの 10R の平均の回数
  const balls = 450 + 0.5 * chain * 1500 + 0.5 * j * (1500 + chain * 1500);
  near(pmfMean(pmf), balls * (100 / 28) / 319.7, 1e-3);
  near(pmf.probs[0], 1 - 1 / 319.7, 1e-12);
});

test('パチンコ・パチスロ: 店の平均の回収率に合う 1 回あたりの回転数（ゲーム数）を決められる', () => {
  const pmf = pachinkoSpinPmf({ p: 319.7, hesoBalls: 450, rushBalls: 1500, hesoSt: 0.5, stSpins: 163, stP: 99.4, jitanSpins: 100, yenPerBall: 100 / 28 });
  const u = unitsForRate(pmf, 3000, 0.822);
  near(u * pmfMean(pmf), 0.822 * 3000, 1e-9);
  const slot = slotGamePmf({ p: 265, setCoins: 100, kinds: [[0.88, 0.7], [0.12, 0.89]], maxSets: 30, yenPerCoin: 100 / 5.6 });
  assert.ok(slot.values[slot.values.length - 1] <= 3000 * (100 / 5.6) + 1e-6, '1 回の AT は 3,000 枚まで');
});

test('1 回の払い戻し: 回転数に端数があっても、長く続けると平均が合う', () => {
  const pmf = makePmf([0, 100], [0.5, 0.5]);
  const s = stepSampler({ pmf, unitsPerStep: 2.5 });
  const rng = makeRng(9);
  let sum = 0; const K = 40000;
  for (let i = 0; i < K; i++) sum += s.sample(rng);
  near(sum / K, 2.5 * 50, 1.5);
});

// 3 連単の払い戻しは裾が重く、標本の標準偏差は試行ごとに 1 割以上揺れる。比べるのは、平均と「元本の何倍を超えた割合」
test('速いモンテカルロ: 1 回ずつ引く素直な方法と、平均・元本の 0.5 倍 / 1 倍 / 1.5 倍を超える割合が合う', () => {
  const pmf = racePmf({ field: 6, sigma: 0.7, bias: [1.2, 0.4, 0.2, 0, -0.3, -0.6], bet: 'trifecta', rate: 0.75, stake: 3000, races: 300, rng: makeRng(11) });
  const g = { pmf, unitsPerStep: 1 };
  for (const steps of [30, 300]) {
    const T = 6000;
    const fast = simulateTotals([g], steps, T, makeRng(12));
    const s = stepSampler(g), rng = makeRng(13), slow = new Float64Array(T);
    for (let t = 0; t < T; t++) { let x = 0; for (let k = 0; k < steps; k++) x += s.sample(rng); slow[t] = x; }
    const over = (a, k) => a.filter((x) => x >= k * steps * 3000).length / a.length;
    const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    near(mean(fast) / (steps * 3000), mean(slow) / (steps * 3000), 0.06, `${steps} 回 平均`);
    for (const k of [0.5, 1, 1.5]) near(over(fast, k), over(slow, k), 0.03, `${steps} 回 元本の ${k} 倍を超える割合`);
  }
});

test('大きな当たりの基準: 1 回あたり tail の割合でしか出ない、一番小さい払い戻し', () => {
  const pmf = makePmf([0, 100, 1000, 10000], [0.9, 0.08, 0.019, 0.001]);
  assert.equal(tailThreshold(pmf, 1, 0.005), 10000);
  assert.equal(tailThreshold(pmf, 1, 0.05), 1000);
  // 1 回に 10 単位なら、確率は 10 倍で数える
  assert.equal(tailThreshold(pmf, 10, 0.05), 10000);
  // 一番上でも tail より出やすいときは、一番上の値
  assert.equal(tailThreshold(makePmf([0, 5], [0.5, 0.5]), 1, 0.01), 5);
});

test('当たりの段階: 1 回 6,000 円以上で小、知らせの基準以上で大、3 位以下から一気に首位なら特大', () => {
  const base = { stake: 3000, big: 300000 };
  assert.equal(classifyHit({ ...base, x: 5999, unitMax: 5999, rankBefore: 5, rankAfter: 5 }), null);
  assert.equal(classifyHit({ ...base, x: 6000, unitMax: 6000, rankBefore: 5, rankAfter: 4 }), 'small');
  assert.equal(classifyHit({ ...base, x: 300000, unitMax: 300000, rankBefore: 5, rankAfter: 2 }), 'big');
  assert.equal(classifyHit({ ...base, x: 300000, unitMax: 300000, rankBefore: 3, rankAfter: 1 }), 'mega');
  // 2 位から 1 位は「一気に」ではない
  assert.equal(classifyHit({ ...base, x: 900000, unitMax: 900000, rankBefore: 2, rankAfter: 1 }), 'big');
  // 首位のまま大当たり
  assert.equal(classifyHit({ ...base, x: 900000, unitMax: 900000, rankBefore: 1, rankAfter: 1 }), 'big');
  // 小さな当たりでは、首位に上がっても特大にしない
  assert.equal(classifyHit({ ...base, x: 9000, unitMax: 9000, rankBefore: 4, rankAfter: 1 }), 'small');
});

test('回数の上限: 1 秒にこの回数までしか通さない（音と光が鳴りっぱなしにならないように）', () => {
  const allow = makeLimiter(3);
  assert.deepEqual([0, 100, 200, 300, 400].map((t) => allow(t)), [true, true, true, false, false]);
  assert.equal(allow(1001), true, '最初の 1 回から 1 秒たてば、また通す');
  assert.equal(allow(1050), false);
  assert.equal(allow(1250), true);
});

test('1 回ごとに決まって戻る額（宝くじ 10 枚の 7 等 300 円）: 1 回ずつでも速いモンテカルロでも必ず足される', () => {
  const pmf = makePmf([0, 10000], [0.999, 0.001]);
  const g = { pmf, unitsPerStep: 9, fixed: 300 };
  const s = stepSampler(g), rng = makeRng(31);
  let min = Infinity, sum = 0; const K = 20000;
  for (let i = 0; i < K; i++) { const x = s.sample(rng); min = Math.min(min, x); sum += x; }
  assert.equal(min, 300);
  near(sum / K, 300 + 9 * 10, 25); // 1 回の標準偏差は約 950 円、2 万回の平均の標準誤差は約 6.7 円
  const tot = simulateTotals([g], 50, 5000, makeRng(32));
  assert.ok(Math.min(...tot) >= 50 * 300);
  near(tot.reduce((a, b) => a + b, 0) / 5000, 50 * (300 + 90), 50 * 6);
});

test('速いモンテカルロ: 宝くじのように、よく出る小さな当たりとまれな大当たりが混ざっても平均が合う', () => {
  const prizes = [[700000000, 23], [150000000, 46], [100000, 4577], [100000000, 23], [10000000, 46], [1000000, 1380], [10000, 1380000], [3000, 4600000], [300, 46000000]];
  const g = { pmf: lotteryPmf(prizes, 460000000), unitsPerStep: 10 };
  const steps = 1000, T = 20000;
  const tot = simulateTotals([g], steps, T, makeRng(21));
  // 平均は大当たりに引っぱられて揺れるので、大当たりを除いた中央値の近く（小さな当たりの合計）で確かめる
  const sorted = [...tot].sort((a, b) => a - b);
  const median = sorted[T >> 1];
  const small = (0.1 * 300 + 0.01 * 3000 + 0.003 * 10000) * 10 * steps; // 7 等・6 等・5 等の平均
  near(median / small, 1, 0.08, '中央値');
});
