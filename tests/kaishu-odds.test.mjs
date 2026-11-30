// reports/kaishu/js/core.mjs のうち、予想モードのオッズとポイントの計算のテスト。
// 勝つ確率 → オッズ → 払い戻し、の順に、利用者が画面で目にする数字の決まりを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, winProbs, oddsFromWins, settleBet, simulateTotals, makePmf } from '../reports/kaishu/js/core.mjs';

test('勝つ確率: 各試行で合計が一番大きいものを数え、全部足すと 1 になる', () => {
  // 試行 3 回 × 3 つ。1 回目は 0 番、2 回目は 2 番、3 回目は 0 番が 1 位
  const totals = Float64Array.of(9, 1, 2, 0, 1, 5, 7, 3, 3);
  const p = winProbs(totals, 3, 3);
  assert.deepEqual([...p].map((v) => +v.toFixed(6)), [0.666667, 0, 0.333333]);
});

test('勝つ確率: 同着は勝ちを等分する', () => {
  // 1 回目は 0 番と 1 番が同着（1/2 ずつ）、2 回目は 3 つとも同着（1/3 ずつ）
  const totals = Float64Array.of(5, 5, 1, 2, 2, 2);
  const p = winProbs(totals, 3, 2);
  assert.deepEqual([...p].map((v) => +v.toFixed(6)), [0.416667, 0.416667, 0.166667]);
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-12);
});

test('オッズ: 勝つ確率が高いほど低い', () => {
  const o = oddsFromWins([6000, 3000, 900, 100], 10000);
  for (let i = 1; i < o.length; i++) assert.ok(o[i] > o[i - 1], `${o[i - 1]} → ${o[i]}`);
});

test('オッズ: 控除なしなら勝つ確率の逆数を 0.1 倍単位で切り捨てる', () => {
  // 勝ち 2,500 / 10,000 → 4.0 倍、3,000 / 10,000 → 3.33… → 3.3 倍
  const o = oddsFromWins([2500, 3000, 4500], 10000, { smoothing: 0 });
  assert.deepEqual(o, [4, 3.3, 2.2]);
});

test('オッズ: 1 倍を下回らない（ほぼ必ず勝つものでも賭けた分は戻る）', () => {
  const o = oddsFromWins([9990, 10, 0], 10000);
  assert.equal(o[0], 1);
});

test('オッズ: 一度も勝たなかったものにも、有限の高いオッズを付ける', () => {
  const o = oddsFromWins([10000, 0], 10000);
  assert.ok(Number.isFinite(o[1]) && o[1] > 1000, `${o[1]}`);
  assert.ok(o[1] <= 9999.9);
});

test('オッズ: 切り捨てるので、全部に賭けても胴元が損をしない（1/オッズ の合計が 1 以上）', () => {
  const o = oddsFromWins([4321, 2345, 1234, 987, 654, 321, 100, 38], 10000);
  const s = o.reduce((a, x) => a + 1 / x, 0);
  assert.ok(s >= 1, `合計 ${s}`);
});

test('オッズ: 控除率を指定すると、その分だけ下がる', () => {
  const [fair] = oddsFromWins([2000, 8000], 10000, { smoothing: 0 });
  const [taxed] = oddsFromWins([2000, 8000], 10000, { smoothing: 0, takeout: 0.25 });
  assert.equal(fair, 5);
  assert.equal(taxed, 3.7);
});

test('払い戻し: 当たればポイント × オッズ（1 pt 未満は切り捨て）、外れれば 0', () => {
  assert.deepEqual(settleBet({ pick: 2, stake: 300, odds: 4.7 }, 2), { hit: true, payout: 1410, net: 1110 });
  assert.deepEqual(settleBet({ pick: 2, stake: 333, odds: 2.9 }, 2), { hit: true, payout: 965, net: 632 });
  assert.deepEqual(settleBet({ pick: 1, stake: 300, odds: 4.7 }, 2), { hit: false, payout: 0, net: -300 });
});

// 依頼の要: 「回収率が高くて揺れの小さいものはオッズが低い。回収率が低くても、一発のあるものはオッズが高い」
test('回収率が高く揺れの小さいものはオッズが低く、回収率が低くても一発があるものは高いオッズで勝ち目が残る', () => {
  const stake = 1000;
  const steady = { pmf: makePmf([800], [1]), unitsPerStep: 1 };                       // 毎回 800 円戻る（回収率 80%、揺れなし）
  const jackpot = { pmf: makePmf([0, 500000], [1 - 0.001, 0.001]), unitsPerStep: 1 }; // 1,000 回に 1 回 50 万円（回収率 50%）
  const middle = { pmf: makePmf([0, 1500], [0.5, 0.5]), unitsPerStep: 1 };            // 半々で 1,500 円（回収率 75%）
  const g = [steady, jackpot, middle];
  for (const steps of [1000]) {
    const T = 4000;
    const totals = simulateTotals(g, steps, T, makeRng(7));
    const p = winProbs(totals, g.length, T);
    const wins = [...p].map((x) => Math.round(x * T));
    const odds = oddsFromWins(wins, T);
    assert.ok(odds[0] < odds[2] && odds[0] < odds[1], `オッズ ${odds}`);
    assert.ok(wins[1] > 0, '一発のあるものにも勝つ試行がある');
    assert.ok(odds[1] > 2, `一発のあるもののオッズ ${odds[1]}`);
    void stake;
  }
});
