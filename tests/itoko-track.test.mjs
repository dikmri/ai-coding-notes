// reports/itoko/js/track.mjs のテスト。間引いた動きのキーから、時刻の値を正しく補えるか。
import test from 'node:test';
import assert from 'node:assert/strict';
import { cutIndex, clampToCut, sampleVec, sampleQuat, sampleProp, eventAt, voiceAt, cutFade } from '../reports/itoko/js/track.mjs';

const CUTS = [{ id: 'a', f0: 0, f1: 10 }, { id: 'b', f0: 10, f1: 25 }, { id: 'c', f0: 25, f1: 40 }];
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} と ${b} が近くない`);

test('コマの番号から、そのコマを含むカットを選ぶ（両端の外は最初と最後）', () => {
  assert.equal(cutIndex(CUTS, 0), 0);
  assert.equal(cutIndex(CUTS, 9.99), 0);
  assert.equal(cutIndex(CUTS, 10), 1);
  assert.equal(cutIndex(CUTS, 24.5), 1);
  assert.equal(cutIndex(CUTS, 39), 2);
  assert.equal(cutIndex(CUTS, -3), 0);
  assert.equal(cutIndex(CUTS, 500), 2);
});

test('カットの最後の 1 コマの間は、そのカットの最後のキーに留める（次のカットと混ぜない）', () => {
  assert.equal(clampToCut(CUTS[1], 24.6), 24);
  assert.equal(clampToCut(CUTS[1], 12.5), 12.5);
  assert.equal(clampToCut(CUTS[1], 9), 10);
});

test('ベクトル: キーの間は直線で補い、キーの外は端の値', () => {
  const f = Uint16Array.from([0, 10, 20]);
  const v = Float32Array.from([0, 0, 0, 1, 2, 3, 1, 2, 5]);
  const out = [0, 0, 0];
  sampleVec(f, v, 3, 5, out);
  assert.deepEqual(out.map((x) => +x.toFixed(4)), [0.5, 1, 1.5]);
  sampleVec(f, v, 3, 15, out);
  assert.deepEqual(out.map((x) => +x.toFixed(4)), [1, 2, 4]);
  sampleVec(f, v, 3, 25, out);
  assert.deepEqual(out.map((x) => +x.toFixed(4)), [1, 2, 5]);
  sampleVec(f, v, 3, -1, out);
  assert.deepEqual(out, [0, 0, 0]);
  // キーが 1 つだけ
  sampleVec(Uint16Array.from([7]), Float32Array.from([4]), 1, 3, out);
  assert.equal(out[0], 4);
});

test('四元数: 整数（32767 倍）のキーを戻し、間は向きの近い方で補って長さ 1 にする', () => {
  const s = Math.SQRT1_2;
  const f = Uint16Array.from([0, 4]);
  // 0 度と、z 軸まわり 90 度
  const q = Int16Array.from([0, 0, 0, 32767, 0, 0, Math.round(s * 32767), Math.round(s * 32767)]);
  const out = [0, 0, 0, 1];
  sampleQuat(f, q, 1 / 32767, 2, out);
  // 45 度: (0, 0, sin 22.5°, cos 22.5°)
  near(out[2], Math.sin(Math.PI / 8), 1e-3);
  near(out[3], Math.cos(Math.PI / 8), 1e-3);
  near(Math.hypot(...out), 1);
  // 符号が逆のキー（同じ向き）でも、遠回りしない
  const q2 = Float32Array.from([0, 0, 0, 1, 0, 0, -s, -s]);
  sampleQuat(f, q2, 1, 2, out);
  near(Math.abs(out[2]), Math.sin(Math.PI / 8), 1e-3);
  near(Math.abs(out[3]), Math.cos(Math.PI / 8), 1e-3);
});

test('小道具: 書き出したコマの間だけ見え、隣のコマと補う。書き出していないコマでは null', () => {
  const f = Uint16Array.from([5, 6, 7]);
  const m = new Float32Array(48);
  for (let k = 0; k < 3; k++) { m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k, 0, 0, 1], k * 16); }
  const out = new Float32Array(16);
  assert.equal(sampleProp(f, m, 4.5, out), null);
  assert.ok(sampleProp(f, m, 5.5, out));
  near(out[12], 0.5);
  assert.ok(sampleProp(f, m, 7.2, out));
  near(out[12], 2);
  assert.equal(sampleProp(f, m, 8, out), null);
});

test('出来事: そのコマまでに起きた最後の値（まだなら null）', () => {
  const ev = [[516, 'seiza'], [2607, null], [3051, 'seiza']];
  assert.equal(eventAt(ev, 0), null);
  assert.equal(eventAt(ev, 516), 'seiza');
  assert.equal(eventAt(ev, 2606.9), 'seiza');
  assert.equal(eventAt(ev, 2607), null);
  assert.equal(eventAt(ev, 4000), 'seiza');
});

test('声: 時刻に話している声と、話し始めからの秒数', () => {
  const voices = [{ name: 'x', at: 1.5, len: 2 }, { name: 'y', at: 5, len: 1 }];
  assert.equal(voiceAt(voices, 1), null);
  const a = voiceAt(voices, 2);
  assert.equal(a.voice.name, 'x');
  near(a.into, 0.5);
  assert.equal(voiceAt(voices, 3.6), null);
  assert.equal(voiceAt(voices, 5.5).voice.name, 'y');
});

test('暗転: 再生中は始めの暗転と終わりの暗転を掛ける。止めた絵は始めの暗転だけ外し、終わりの暗転は残す', () => {
  const FI = { '7-01': 1.2 }, FO = { '7-14': 2.2 };
  assert.equal(cutFade('7-01', 0, 14, false, FI, FO), 0);          // 再生の始めは真っ黒から
  assert.equal(cutFade('7-01', 0, 14, true, FI, FO), 1);           // 0 秒で止めた絵は見える
  near(cutFade('7-01', 0.6, 14, false, FI, FO), 0.5);              // 半ばは 0.5（なめらかな曲線の中点）
  assert.equal(cutFade('7-08', 3, 3, false, FI, FO), 1);           // 暗転の無いカット
  assert.equal(cutFade('7-14', 22, 0, false, FI, FO), 0);
  assert.equal(cutFade('7-14', 22, 0, true, FI, FO), 0);           // 再生が終わって止まった絵も真っ黒のまま（2026-12-03 作者の指摘）
  near(cutFade('7-14', 21, 1.1, true, FI, FO), cutFade('7-14', 21, 1.1, false, FI, FO));   // 暗くなる途中で止めても、見ていた明るさのまま
});
