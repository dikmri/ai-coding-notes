// いとこ同志のプレーヤー: 声が鳴る間だけ曲の音量を下げる折れ線（duckCurve）と、その時刻の音量（gainAt）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duckCurve, gainAt } from '../reports/itoko/js/mix.mjs';

const opt = { base: 0.5, duck: 0.2, attack: 0.5, release: 1 };
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('声が無ければ、ずっと同じ音量', () => {
  const c = duckCurve([], opt);
  for (const t of [0, 10, 100]) assert.ok(near(gainAt(c, t), 0.5));
});

test('声の少し前から下げ始め、声の間は下げたまま、終わって少ししてから戻す', () => {
  const c = duckCurve([{ at: 10, len: 3 }], opt);
  assert.ok(near(gainAt(c, 9), 0.5));        // 下げ始める前
  assert.ok(near(gainAt(c, 9.75), 0.35));    // 下げている途中（半分）
  assert.ok(near(gainAt(c, 10), 0.2));       // 声の始まり
  assert.ok(near(gainAt(c, 12.9), 0.2));     // 声の間
  assert.ok(near(gainAt(c, 13.5), 0.35));    // 戻している途中（半分）
  assert.ok(near(gainAt(c, 14), 0.5));       // 戻った
  assert.ok(near(gainAt(c, 50), 0.5));
});

test('次の声までの間が短いときは、間で戻さない', () => {
  const c = duckCurve([{ at: 10, len: 3 }, { at: 14, len: 2 }], opt);   // 13 + 1 + 0.5 > 14
  for (const t of [13, 13.5, 14, 15]) assert.ok(near(gainAt(c, t), 0.2), `t=${t}`);
  assert.ok(near(gainAt(c, 17), 0.5));
});

test('間が長いときは、間で一度戻す', () => {
  const c = duckCurve([{ at: 10, len: 3 }, { at: 20, len: 2 }], opt);
  assert.ok(near(gainAt(c, 16), 0.5));
  assert.ok(near(gainAt(c, 20), 0.2));
});

test('最初の声が 0 秒の近くでも、時刻は 0 より前にならず、音量の値の範囲に収まる', () => {
  const c = duckCurve([{ at: 0.2, len: 1 }], opt);
  assert.ok(c.every(([t]) => t >= 0));
  for (let i = 1; i < c.length; i++) assert.ok(c[i][0] >= c[i - 1][0]);
  const g0 = gainAt(c, 0);
  assert.ok(g0 <= 0.5 && g0 >= 0.2);
  assert.ok(near(gainAt(c, 0.2), 0.2));
});

test('声の並びが時刻の順でなくても同じ折れ線になる', () => {
  const a = duckCurve([{ at: 10, len: 3 }, { at: 30, len: 2 }], opt);
  const b = duckCurve([{ at: 30, len: 2 }, { at: 10, len: 3 }], opt);
  assert.deepEqual(a, b);
});
