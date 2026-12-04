// 動画編集の道具の検証（reports/henshu）の町の描き方（js/film/world.mjs）のテスト。
// 点検係が見つけた「電線が画面の途中で途切れる」の 2 つの原因を、直したあとも戻らないように確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strokePath3, trainOccluder, TRAIN, CROSS_Z } from '../reports/henshu/js/film/world.mjs';
import { makeCamera } from '../reports/henshu/js/film/stage.mjs';

// moveTo・lineTo の点だけを記録する、2D の描き先の代わり
function recorder() {
  const ops = [];
  return { ops, beginPath() {}, stroke() {}, moveTo(x, y) { ops.push(['M', x, y]); }, lineTo(x, y) { ops.push(['L', x, y]); }, set lineWidth(v) {}, set strokeStyle(v) {} };
}

test('カメラの手前の面をまたぐ線は、画面の外まで引かれる（途中で途切れない）', () => {
  // カメラは原点で +z を向く。線は前方 6 m から、カメラの後ろ 1 m まで（少し上を通る）
  const cam = makeCamera([0, 0, 0], [0, 0, 1], 40, 1920, 1080);
  const ctx = recorder();
  // 前方 3 m の点は画面の中に写る。前の版は、その次の点（カメラの後ろ）を捨てて、ここで線を止めていた
  strokePath3(ctx, cam, [[0.5, 1, 6], [0.5, 1, 3], [0.5, 1, -1]], 1, '#000');
  const last = ctx.ops[ctx.ops.length - 1];
  assert.equal(last[0], 'L');
  // 最後の点は画面（1920×1080）のずっと外
  assert.ok(Math.abs(last[1]) > 1920 * 4 || Math.abs(last[2]) > 1080 * 4, `最後の点 ${last[1].toFixed(0)}, ${last[2].toFixed(0)}`);
});

test('手前の面より後ろから入ってくる線も、画面の外から引き始める', () => {
  const cam = makeCamera([0, 0, 0], [0, 0, 1], 40, 1920, 1080);
  const ctx = recorder();
  strokePath3(ctx, cam, [[0.5, 1, -1], [0.5, 1, 3], [0.5, 1, 6]], 1, '#000');
  const first = ctx.ops[0];
  assert.equal(first[0], 'M');
  assert.ok(Math.abs(first[1]) > 1920 * 4 || Math.abs(first[2]) > 1080 * 4);
});

test('全部がカメラの前にある線は、点の数だけそのまま引く', () => {
  const cam = makeCamera([0, 1, 0], [0, 1, 10], 40, 1920, 1080);
  const ctx = recorder();
  strokePath3(ctx, cam, [[-1, 1, 5], [0, 1.2, 6], [1, 1, 7]], 1, '#000');
  assert.deepEqual(ctx.ops.map((o) => o[0]), ['M', 'L', 'L']);
});

test('電車の向こうで、電車の高さより下に見える点は隠れる。上に見える点と、手前の点は隠れない', () => {
  // カメラは線路の手前 8 m・高さ 1.2 m。電車は線路（z = CROSS_Z）の上、x = -40〜+40 m 付近
  const eye = [0, 1.2, CROSS_Z - 8];
  const cam = makeCamera(eye, [0, 2, CROSS_Z], 40, 1920, 1080);
  const head = -40;
  const hidden = trainOccluder(cam, head);
  // 線路の向こう 6 m、高さ 5 m: カメラから見ると電車の側面（高さ 4 m）の中を通る → 隠れる
  assert.equal(hidden([0, 5, CROSS_Z + 6]), true);
  // 線路の向こう 6 m、高さ 14 m: 電車の屋根より上を通って見える → 隠れない
  assert.equal(hidden([0, 14, CROSS_Z + 6]), false);
  // 線路より手前の点 → 隠れない
  assert.equal(hidden([0, 2, CROSS_Z - 3]), false);
  // 電車の端より外（x = 200）を通る点 → 隠れない
  assert.equal(hidden([200, 5, CROSS_Z + 6]), false);
  // 電車の長さは 4 両分
  assert.equal(TRAIN.cars, 4);
});

// ---- 雲（点検係の「雲が飛ぶ」と、描くと止まる不具合の回帰） ----
import { buildCrossingStreet, drawCrossingStreet, smooth } from '../reports/henshu/js/film/world.mjs';

// arc の中心と半径を記録する 2D の描き先の代わり（ほかの命令は何もしない）
function arcRecorder() {
  const arcs = [];
  const o = new Proxy({}, {
    get: (t, k) => k in t ? t[k] : k === 'arc' ? (x, y, r) => arcs.push([x, y, r]) : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {},
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return { ctx: o, arcs };
}
const world = buildCrossingStreet();
const lerp3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
// アバンの a1（空から道へカメラが下りる）と同じカメラ
const a1Camera = (t) => makeCamera([1.2, 1.25, 1.5], lerp3([1.8, 10, 20], [0.2, 1.6, 30], smooth(t / 3.5)), 34, 1920, 1080);
const skyArcs = (t) => { const b = arcRecorder(), f = arcRecorder(); drawCrossingStreet(b.ctx, f.ctx, a1Camera(t), world, { t, bell: [7.4, 17.2], train: 9.0 }); return b.arcs.filter((a) => a[2] > 6); };

test('カメラが空から道へ下りる間、どのコマでも描き終わり、雲の丸の数は限られる', () => {
  for (let i = 0; i <= 105; i++) {
    const t = i / 30;
    let n = 0;
    assert.doesNotThrow(() => { n = skyArcs(t).length; }, `${t.toFixed(3)} 秒`);
    assert.ok(n < 4000, `${t.toFixed(3)} 秒の丸 ${n} 個`);
  }
});

test('隣のコマで雲が飛ばない（丸の中心は、前のコマのいちばん近い丸から 1 コマで 40 px 以内）', () => {
  let worst = 0, at = 0;
  for (let i = 0; i < 105; i++) {
    let a, b;
    try { a = skyArcs(i / 30); b = skyArcs((i + 1) / 30); } catch { continue; }
    // 丸が多すぎて描き終わらないコマは、1 つ前の試験で捕まえる
    if (!a.length || !b.length || a.length > 4000 || b.length > 4000) continue;
    const d = b.map(([x, y]) => Math.min(...a.map(([u, v]) => Math.hypot(x - u, y - v)))).sort((p, q) => p - q);
    const med = d[Math.floor(d.length / 2)];
    if (med > worst) { worst = med; at = i / 30; }
  }
  assert.ok(worst < 40, `いちばん大きく動いたのは ${at.toFixed(3)} 秒の次のコマで、中央値 ${worst.toFixed(0)} px`);
});
