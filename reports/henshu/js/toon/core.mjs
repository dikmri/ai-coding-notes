// VRoid のキャラを描くための計算（DOM を使わない）。
// 図鑑の項目「VRoid のキャラを人の動きで動かす」（entries/3d-more.js の 3d-vroid-motion）の core() と、
// カメラの行列の 2 つの関数を、そのまま写した物。写し方は reports/henshu/tools/extract-core.mjs。
// データを戻す計算（変換の道具の逆）・四元数・動きの再生・揺れもの。DOM を使わない
const TYPES = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Float32Array };
const view = (bytes, r) => new TYPES[r.t](bytes.buffer, bytes.byteOffset + r.o, r.n);
function dequant(q, min, max, k) {
  const out = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) { const a = i % k; out[i] = min[a] + q[i] / 65535 * (max[a] - min[a]); }
  return out;
}
function octDecode(e) {
  const out = new Float32Array(e.length / 2 * 3);
  for (let i = 0, j = 0; i < e.length; i += 2, j += 3) {
    let x = e[i] / 127, y = e[i + 1] / 127; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1); y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1); }
    const l = Math.hypot(x, y, z) || 1; out[j] = x / l; out[j + 1] = y / l; out[j + 2] = z / l;
  }
  return out;
}
function morphInto(dst, base, morphs) {
  dst.set(base);
  for (const { idx, d, scale, w } of morphs) {
    if (!w) continue;
    for (let k = 0; k < idx.length; k++) { const v = idx[k] * 3; dst[v] += d[k * 3] * scale * w; dst[v + 1] += d[k * 3 + 1] * scale * w; dst[v + 2] += d[k * 3 + 2] * scale * w; }
  }
  return dst;
}
// ---- 四元数 [x, y, z, w] と向き ----
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
function qrot(q, v) {
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
}
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
function qfromTo(a, b) {
  a = norm3(a); b = norm3(b);
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) return [0, 0, 1, 0];
  const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + d], l = Math.hypot(...q);
  return q.map((v) => v / l);
}
// 2 つの回転の間を、球面の上でなめらかにつなぐ
function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map((v) => -v); d = -d; }
  if (d > 0.9995) { const q = a.map((v, i) => v + (b[i] - v) * t), l = Math.hypot(...q); return q.map((v) => v / l); }
  const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + b[i] * wb);
}
// 動きの t 秒の姿勢: 前後のコマの回転を球面でつなぎ、腰の位置を直線でつなぐ
function sampleClip(clip, rot, hips, t) {
  const n = clip.frames, B = rot.length / n / 4, f = Math.max(0, Math.min(n - 1.0001, t * clip.fps)), i = Math.floor(f), u = f - i;
  const out = [];
  for (let k = 0; k < B; k++) {
    const a = [0, 1, 2, 3].map((c) => rot[(i * B + k) * 4 + c] / 32767), b = [0, 1, 2, 3].map((c) => rot[((i + 1) * B + k) * 4 + c] / 32767);
    out.push(qslerp(a, b, u));
  }
  return { rot: out, hips: [0, 1, 2].map((c) => hips[i * 3 + c] + (hips[(i + 1) * 3 + c] - hips[i * 3 + c]) * u) };
}
// 揺れもの 1 つ分（VRM 0.x の決まり）: 先端を、慣性・元の向きへ戻る力・重さで動かし、長さを保ち、当たり判定の球から押し出す
function springStep(s, pos, rest, dt, spheres) {
  const tail = [pos[0] + rest[0] * s.len, pos[1] + rest[1] * s.len, pos[2] + rest[2] * s.len];
  if (!s.cur) { s.cur = tail; s.prev = tail.slice(); }
  let nx = [0, 1, 2].map((c) => s.cur[c] + (s.cur[c] - s.prev[c]) * (1 - s.drag) + rest[c] * s.stiff * dt + s.gdir[c] * s.grav * dt);
  const fix = () => { const d = norm3([nx[0] - pos[0], nx[1] - pos[1], nx[2] - pos[2]]); nx = [pos[0] + d[0] * s.len, pos[1] + d[1] * s.len, pos[2] + d[2] * s.len]; };
  fix();
  for (const c of spheres) {
    const r = s.hit + c.r, d = [nx[0] - c.p[0], nx[1] - c.p[1], nx[2] - c.p[2]], l = Math.hypot(...d);
    if (l < r && l > 1e-6) { nx = [c.p[0] + d[0] / l * r, c.p[1] + d[1] / l * r, c.p[2] + d[2] / l * r]; fix(); }
  }
  s.prev = s.cur; s.cur = nx;
  return qfromTo(rest, [nx[0] - pos[0], nx[1] - pos[1], nx[2] - pos[2]]);   // 元の向きから、いまの先端の向きへの回転
}
// 視線の縮め方（VRM 0.x の firstPerson の lookAt）: 視線の角度（度）を xRange で割って曲線に通し、yRange を掛けて目の骨の角度（度）にする。
// curve は [時刻, 値, 入りの傾き, 出の傾き] を並べた曲線（間はエルミート補間）。VRoid は 90 度で 8〜12 度しか回さない
function lookAtMap(a, m) {
  const k = m.curve || [], n = k.length / 4, x = Math.min(1, Math.max(0, a / m.xRange));
  if (n < 2 || x <= k[0]) return (n ? k[1] : x) * m.yRange;
  let j = 0; while (j < n - 2 && x > k[(j + 1) * 4]) j++;
  const [t0, v0, , o0] = k.slice(j * 4, j * 4 + 4), [t1, v1, i1] = k.slice(j * 4 + 4, j * 4 + 7), d = t1 - t0;
  if (x >= t1 || d <= 0) return v1 * m.yRange;
  const s = (x - t0) / d, s2 = s * s, s3 = s2 * s;
  return ((2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * d * o0 + (3 * s2 - 2 * s3) * v1 + (s3 - s2) * d * i1) * m.yRange;
}
// 目線: 頭から見た目標の向き v（VRM 0.x の顔は -Z、-X がキャラの左）から、目の骨の左右（+Y 軸まわり）と上下（+X 軸まわり）の角度（ラジアン）。
// キャラの左（+ の角度）を見るとき、左目は外側・右目は内側の縮め方を使う
function eyeAngles(v, side, la) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1, D2R = Math.PI / 180;
  const yaw = Math.atan2(-v[0], -v[2]) / D2R, pit = Math.asin(Math.max(-1, Math.min(1, v[1] / l))) / D2R;
  const outer = (yaw > 0) === (side === 'left');
  const y = Math.sign(yaw) * lookAtMap(Math.abs(yaw), outer ? la.horizontalOuter : la.horizontalInner);
  const p = Math.sign(pit) * lookAtMap(Math.abs(pit), pit > 0 ? la.verticalUp : la.verticalDown);
  return [y * D2R, p * D2R];
}
// 4x4 の行列（列の順）
function trs(t, r) {
  const [x, y, z, w] = r, m = new Float32Array(16);
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w);
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y);
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); };
function lookAt(e, t) {
  const z = norm3([e[0] - t[0], e[1] - t[1], e[2] - t[2]]), x = norm3([z[2], 0, -z[0]]), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1]);
}
export { dequant, octDecode, morphInto, qmul, qconj, qaxis, qrot, norm3, qfromTo, qslerp, sampleClip, springStep, lookAtMap, eyeAngles, trs, mul, persp, lookAt, view };
