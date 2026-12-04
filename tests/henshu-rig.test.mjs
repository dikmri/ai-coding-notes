// 動画編集の道具の検証（reports/henshu）のキャラの骨組み（js/toon/rig.mjs）のテスト。
// 書き出し（HyperFrames）はコマを順に、プレーヤーは好きな時刻へ飛んで描く。どちらでも同じ絵になることを確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRig } from '../reports/henshu/js/toon/rig.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sb = {}; sb.window = sb; vm.createContext(sb);
for (const f of ['data/vroid-b.js', 'data/motion-bn1.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), sb, { filename: f });
const D = sb.DEKIRU_DATA['vroid-b'], MO = sb.DEKIRU_DATA['motion-bn1'];
const b64 = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
const rig = () => createRig(D, MO, b64(D.bin), b64(MO.bin));
const EYE = [0.4, 1.3, 2.5];

const walkThenBow = () => ({ id: 'walk-bow', seq: [{ clip: 'walk', at: 0, from: 0.5 }, { clip: 'bow', at: 2, from: 0 }], place: { x: 0, z: 0, yaw: 0 } });

test('0 秒から順に進めた姿勢と、その時刻へいきなり飛んだ姿勢が、同じになる', () => {
  const a = rig(), b = rig(), sa = walkThenBow(), sbx = walkThenBow();
  let last;
  for (let f = 0; f <= 90; f++) last = a.evaluate(sa, f / 30, EYE);
  const direct = b.evaluate(sbx, 3, EYE);
  assert.deepEqual([...last.joints], [...direct.joints]);
});

test('前へ戻ってから進み直しても、同じ姿勢になる', () => {
  const a = rig(), s = walkThenBow();
  const first = [...a.evaluate(s, 2.5, EYE).joints];
  a.evaluate(s, 3.5, EYE); a.evaluate(s, 0.7, EYE);
  assert.deepEqual([...a.evaluate(s, 2.5, EYE).joints], first);
});

test('歩きから別の動きへ移っても、腰の水平の位置が 1/60 秒で 3cm より飛ばない', () => {
  const a = rig(), s = walkThenBow();
  let prev = null, worst = 0;
  for (let f = 90; f <= 180; f++) {
    const h = a.evaluate(s, f / 60, EYE).hips;
    if (prev) worst = Math.max(worst, Math.hypot(h[0] - prev[0], h[2] - prev[2]));
    prev = h;
  }
  assert.ok(worst < 0.03, `最大の飛び ${worst.toFixed(4)} m`);
});

test('置き場所と向きを指定すると、腰はその位置から始まる', () => {
  const a = rig();
  const s = { id: 'placed', seq: [{ clip: 'bow', at: 0, from: 0 }], place: { x: 2, z: -1, yaw: Math.PI / 2 } };
  const h = a.evaluate(s, 0, EYE).hips;
  assert.ok(Math.hypot(h[0] - 2, h[2] + 1) < 0.05, `腰 ${h.map((v) => v.toFixed(3))}`);
  assert.ok(h[1] > 0.7 && h[1] < 1.1, '腰の高さは 0.7〜1.1m');
});

test('動きのデータを 2 つ渡すと、両方の動きを並びに使える', () => {
  for (const f of ['data/motion-bn2.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), sb, { filename: f });
  const MO2 = sb.DEKIRU_DATA['motion-bn2'];
  const r = createRig(D, [MO, MO2], b64(D.bin), [b64(MO.bin), b64(MO2.bin)]);
  assert.ok(r.clipNames.includes('walk') && r.clipNames.includes('run'));
  const s = { id: 'walk-run', seq: [{ clip: 'walk', at: 0, from: 0.5 }, { clip: 'run', at: 1.5, from: 0.3 }] };
  const a = r.evaluate(s, 1.2, EYE).hips, b = r.evaluate(s, 2.6, EYE).hips;
  assert.ok(Math.hypot(b[0] - a[0], b[2] - a[2]) > 1, '走ると 1.4 秒で 1m より進む');
});

test('まばたきの時刻は、同じカットなら毎回同じで、表情の重みは 0〜1 に収まる', () => {
  const a = rig(), b = rig();
  const s = () => ({ id: 'face', seq: [{ clip: 'bow', at: 0 }], face: (t) => ({ joy: t > 1 ? 1 : 0, a: 0.6 }) });
  const sa = s(), sb2 = s();
  const ws = (r, sp) => Array.from({ length: 120 }, (_, i) => [...r.evaluate(sp, i / 20, EYE).morph.values()].join(','));
  assert.deepEqual(ws(a, sa), ws(b, sb2));
  const m = a.evaluate(sa, 2, EYE).morph;
  assert.ok(m.size > 0);
  for (const v of m.values()) assert.ok(v >= 0 && v <= 1);
});

// プレーヤーは、人が初めて出るカットの最初のコマで刻みをまとめて計算しないよう、前のコマの空き時間に少しずつ進めておく（prepare）
test('前もって細かく分けて刻みを進めてから描いても、evaluate だけで進めた姿勢と同じになる', () => {
  const a = rig(), b = rig(), sa = walkThenBow(), sbx = walkThenBow();
  let calls = 0;
  while (!b.prepare(sbx, 3.5, performance.now() + 0.05).done) calls++;
  assert.ok(calls > 1, `分けて進めた回数 ${calls}`);
  for (const t of [3.5, 3.52, 4.1]) assert.deepEqual([...b.evaluate(sbx, t, EYE).joints], [...a.evaluate(sa, t, EYE).joints], `${t} 秒`);
});

test('期限を過ぎていれば 1 刻みも進めず、済んだあとは 0 刻みで済んだと返す', () => {
  const a = rig(), s = walkThenBow();
  assert.deepEqual(a.prepare(s, 2, 0), { done: false, steps: 0 });
  const r = a.prepare(s, 2, Infinity);
  assert.equal(r.done, true);
  assert.equal(r.steps, Math.round((2 + 0.8) * 60) + 1);
  assert.deepEqual(a.prepare(s, 2, Infinity), { done: true, steps: 0 });
});

test('先へ進んだ揺れものに前の時刻を頼むと、最初から進め直す', () => {
  const a = rig(), s = walkThenBow();
  a.prepare(s, 3, Infinity);
  assert.deepEqual(a.prepare(s, 1, Infinity), { done: true, steps: Math.round((1 + 0.8) * 60) + 1 });
});
