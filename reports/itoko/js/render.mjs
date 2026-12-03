// 場面 7 を WebGL2 で描く。時刻 t（秒）を渡すと、その瞬間の 1 コマを描く。
//   場所: Blender で作った形と絵（set.json / set.bin / tex）。太陽の影（影の地図）と、上から見た「空の見え方」で明るさを決める
//   人:   VRM を vrm2js で詰めたデータ。骨の向きは track、髪は揺れもの（VRM 0.x の決まり）で動かす。目は視線の先を見る
//   小道具: 修業証書（文字は canvas で描く）とお手玉 2 つ。障子 1 枚は開け閉めする
// 座標は glTF（VRM 0.x）の軸: +Y が上、人は -Z を向く。
import { cutIndex, clampToCut, sampleVec, sampleQuat, sampleProp, eventAt, voiceAt } from './track.mjs';

const TYPES = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Float32Array };

// ---------------------------------------------------------------- 数の計算
function b64(s) { const r = atob(s), u = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; }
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
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
function qrot(q, v) {
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
}
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function qfromTo(a, b) {
  a = norm3(a); b = norm3(b);
  const d = dot(a, b);
  if (d < -0.999999) return [0, 0, 1, 0];
  const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + d], l = Math.hypot(...q);
  return q.map((v) => v / l);
}
// 着物の胸を平らにする（読み込みの時に 1 回）。着物は体の形に沿って作ったので、胸の丸みが布の上に出る。
// 明治の着付けは胸を平らに整えるので、胸の上と帯の上を結ぶ線より前（-z）に出た分を下げる。
// 下げる量は「その場所で一番前にある着物の面」から 1cm 角の格子で決め、着物の重なった布・襟・半襟・胸の肌にも同じ量を使う（重なりの順を保つ）。
// P・Nrm: メッシュごとの位置と法線（休みの姿勢）。書き換える。返すのは確かめ用の数
function flattenChest(D, P, Nrm, key) {
  const ND = D.nodes;
  const wpos = (i) => { const p = [0, 0, 0]; for (let j = i; j >= 0; j = ND[j].parent) { p[0] += ND[j].t[0]; p[1] += ND[j].t[1]; p[2] += ND[j].t[2]; } return p; };
  const tipI = ND.map((n, i) => (/^J_Sec_[LR]_Bust2$/.test(n.name) ? i : -1)).filter((i) => i >= 0);
  const ki = D.meshes.findIndex((m) => new RegExp(`^${key}_kimono(\\.|$)`).test(m.name));
  if (tipI.length !== 2 || ki < 0) return null;
  const tips = tipI.map(wpos), yb = (tips[0][1] + tips[1][1]) / 2;
  const zBody = wpos(ND[ND[tipI[0]].parent].parent)[2];   // 胸の骨の付け根（これより前が体の前の面）
  const yTop = yb + 0.12, yBot = yb - 0.12, X = 0.17, C = 0.01;   // 線は襟の下と帯の上を結ぶ（頂点の高さで測ると、線が出っ張りの近くを通って平らにならない）
  const kp = P[ki];
  let zTop = Infinity, zBot = Infinity;
  for (let v = 0; v < kp.length; v += 3) {
    const x = kp[v], y = kp[v + 1], z = kp[v + 2];
    if (Math.abs(x) > 0.15 || z > zBody) continue;
    if (Math.abs(y - yTop) < 0.01) zTop = Math.min(zTop, z);
    if (Math.abs(y - yBot) < 0.015) zBot = Math.min(zBot, z);
  }
  if (!Number.isFinite(zTop) || !Number.isFinite(zBot)) return null;
  const zLine = (y) => zTop + (zBot - zTop) * (yTop - y) / (yTop - yBot);
  // 格子ごとに一番前の着物の z → 線より前に出た量
  const gx = Math.ceil((2 * X) / C) + 1, gy = Math.ceil((yTop - yBot) / C) + 1, zmin = new Float32Array(gx * gy).fill(Infinity);
  const cell = (x, y) => [Math.round((x + X) / C), Math.round((y - yBot) / C)];
  for (let v = 0; v < kp.length; v += 3) {
    const x = kp[v], y = kp[v + 1], z = kp[v + 2];
    if (y < yBot || y > yTop || Math.abs(x) > X || z > zBody) continue;
    const [i, j] = cell(x, y); zmin[j * gx + i] = Math.min(zmin[j * gx + i], z);
  }
  const raw = new Float32Array(gx * gy);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) { const z = zmin[j * gx + i]; raw[j * gx + i] = Number.isFinite(z) ? Math.max(0, zLine(yBot + j * C) - z) : 0; }
  // まわり 3×3 の最大を取ってから 3×3 でならす（ならすだけだと出っ張りの頂点で量が足りず、線まで下がらない）
  const pass = (src, f) => {
    const dst = new Float32Array(gx * gy);
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      let s = f === 'max' ? 0 : 0, k = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < gx && jj < gy) { const v = src[jj * gx + ii]; s = f === 'max' ? Math.max(s, v) : s + v; k++; } }
      dst[j * gx + i] = f === 'max' ? s : s / k;
    }
    return dst;
  };
  const field = pass(pass(raw, 'max'), 'avg');
  const sample = (x, y) => {
    const fx = (x + X) / C, fy = (y - yBot) / C, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j;
    const at = (ii, jj) => (ii >= 0 && jj >= 0 && ii < gx && jj < gy ? field[jj * gx + ii] : 0);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
  };
  const ln = norm3([0, zTop - zBot, -(yTop - yBot)]);   // 線の面の、前を向いた法線
  const target = new RegExp(`^${key}_(kimono|eri|haneri|Body)`);   // 体も下げる（襟元に見える胸の肌が、布の前へ出ないように）
  let moved = 0, maxD = 0;
  D.meshes.forEach((m, mi) => {
    if (!target.test(m.name)) return;
    const p = P[mi], nr = Nrm[mi];
    for (let v = 0; v < p.length; v += 3) {
      const x = p[v], y = p[v + 1], z = p[v + 2];
      if (y < yBot || y > yTop || Math.abs(x) > X || z > zBody) continue;
      const d = sample(x, y);
      if (d <= 1e-5) continue;
      p[v + 2] = z + d; moved++; maxD = Math.max(maxD, d);
      const k = Math.min(1, d / 0.006), n2 = norm3([nr[v] * 0.6, ln[1], ln[2]]);
      const nn = norm3([nr[v] * (1 - k) + n2[0] * k, nr[v + 1] * (1 - k) + n2[1] * k, nr[v + 2] * (1 - k) + n2[2] * k]);
      nr[v] = nn[0]; nr[v + 1] = nn[1]; nr[v + 2] = nn[2];
    }
  });
  const prof = [];   // 確かめ用: 高さごとの一番前の z（cm、平らにした後）。render.ready のログに出る
  for (let dy = -0.2; dy <= 0.16; dy += 0.02) { let z = Infinity; for (let v = 0; v < kp.length; v += 3) if (Math.abs(kp[v + 1] - (yb + dy)) < 0.006 && Math.abs(kp[v]) < 0.15) z = Math.min(z, kp[v + 2]); prof.push(`${Math.round(dy * 100)}:${(z * 100).toFixed(1)}`); }
  return { yb: +yb.toFixed(3), zTop: +zTop.toFixed(3), zBot: +zBot.toFixed(3), zBody: +zBody.toFixed(3), tips: tips.map((t) => +(t[2] * 100).toFixed(1)), moved, maxD: +maxD.toFixed(4), prof: prof.join(' ') };
}

// 揺れもの 1 つ分（VRM 0.x の決まり）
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
  return qfromTo(rest, [nx[0] - pos[0], nx[1] - pos[1], nx[2] - pos[2]]);
}
// 視線の縮め方（VRM の lookAt の決まり。目は 8〜12 度までしか回さない）
function lookAtMap(a, m) {
  const k = m.curve || [], n = k.length / 4, x = Math.min(1, Math.max(0, a / m.xRange));
  if (n < 2 || x <= k[0]) return (n ? k[1] : x) * m.yRange;
  let j = 0; while (j < n - 2 && x > k[(j + 1) * 4]) j++;
  const [t0, v0, , o0] = k.slice(j * 4, j * 4 + 4), [t1, v1, i1] = k.slice(j * 4 + 4, j * 4 + 7), d = t1 - t0;
  if (x >= t1 || d <= 0) return v1 * m.yRange;
  const s = (x - t0) / d, s2 = s * s, s3 = s2 * s;
  return ((2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * d * o0 + (3 * s2 - 2 * s3) * v1 + (s3 - s2) * d * i1) * m.yRange;
}
function eyeAngles(v, side, la) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1, D2R = Math.PI / 180;
  const yaw = Math.atan2(-v[0], -v[2]) / D2R, pit = Math.asin(Math.max(-1, Math.min(1, v[1] / l))) / D2R;
  const outer = (yaw > 0) === (side === 'left');
  const y = Math.sign(yaw) * lookAtMap(Math.abs(yaw), outer ? la.horizontalOuter : la.horizontalInner);
  const p = Math.sign(pit) * lookAtMap(Math.abs(pit), pit > 0 ? la.verticalUp : la.verticalDown);
  return [y * D2R, p * D2R];
}
function trs(t, r, m = new Float32Array(16)) {
  const [x, y, z, w] = r;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w); m[3] = 0;
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w); m[7] = 0;
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y); m[11] = 0;
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}
function mul(a, b, o = new Float32Array(16)) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function viewMat(p, fwd, up) {
  const f = norm3(fwd), s = norm3(cross(f, up)), u = cross(s, f);
  return Float32Array.of(s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, p), -dot(u, p), dot(f, p), 1);
}
function perspective(fovy, asp, n, f) {
  const k = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
  m[0] = k / asp; m[5] = k; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
  return m;
}
function ortho(l, r, b, t, n, f) {
  const m = new Float32Array(16);
  m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n); m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); m[15] = 1;
  return m;
}
// VRM 0.x の MToon の色と、Blender の頂点の色（空）は sRGB の値。光の計算の前に直線の値へ戻す
const lin = (c) => c.slice(0, 3).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const IDENT = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------------------------------------------------------------- 光（カットの光: 昼と夕方）
//   空と雲: skyTop・skyHor は sRGB、cloudLit・cloudShade は直線の値。paperT: 障子の紙を透ける光の割合。rimK: 逆光の縁の光
//   volK・volG: 光の筋の空気の濃さと、前へ散る強さ。dustK: 埃の明るさ。bloomK・flareK: にじみとゴースト
//   sat・lift・gain: 色の調子（彩度、暗い所に足す色、明るい所に掛ける色）。streakK: 明るい所から横に伸びる光の線。vigK: 周辺の暗さ
//   sunGlowK: 太陽の方のまぶしさ（太陽が画面の外や障子の向こうにあっても、その方の明るい所ほど暖かく光る）
//   2026-12-03 作者「レンズ効果、太陽の効果、光の効果にもっとこだわってもいい」: 逆光の縁・光の筋・埃・にじみ・ゴーストを 3〜6 割強め、
//   横の光の線と周辺の暗さの強さを足した
const LIGHTS = {
  day: {
    sun: [1.0, 0.95, 0.86], sunK: 2.6, ambSky: [0.5, 0.6, 0.78], ambGround: [0.36, 0.3, 0.24], indoorMin: 0.42,
    skyTop: [0.16, 0.4, 0.84], skyHor: [0.76, 0.87, 0.97], skyGain: 1.2, cloudLit: [1.25, 1.22, 1.16], cloudShade: [0.46, 0.53, 0.68],
    char: [1.0, 0.98, 0.95], haze: 0.006, back: 0.42, expo: 1.0, paperT: 0.3, rimK: 0.95,
    volK: 0.15, volG: 0.6, dustK: 1.6, bloomK: 0.28, flareK: 0.75, sat: 1.14, lift: [0.0, 0.006, 0.016], gain: [1.02, 1.0, 0.96],
    streakK: 0.3, vigK: 0.46, sunGlowK: 0.35,
  },
  evening: {
    sun: [1.0, 0.62, 0.32], sunK: 3.6, ambSky: [0.34, 0.3, 0.4], ambGround: [0.24, 0.17, 0.13], indoorMin: 0.28,
    skyTop: [0.24, 0.26, 0.52], skyHor: [1.1, 0.62, 0.38], skyGain: 0.95, cloudLit: [1.4, 0.74, 0.44], cloudShade: [0.34, 0.27, 0.4],
    char: [0.86, 0.72, 0.62], haze: 0.008, back: 0.62, expo: 1.05, paperT: 0.34, rimK: 1.15,
    volK: 0.18, volG: 0.65, dustK: 1.9, bloomK: 0.32, flareK: 0.9, sat: 1.15, lift: [0.016, 0.006, 0.02], gain: [1.04, 0.97, 0.9],
    streakK: 0.45, vigK: 0.5, sunGlowK: 0.7,
  },
};
// 材質ごとの照り（磨いた木・漆）
// 髪の揺れものに足す重力（モデルの値は 0）。芳子の長い髪は、頭を前へ傾けると元の形のまま後ろへ跳ね上がり、風に吹かれたように
// 見えた（7-03 で証書を読む所、2026-12-03）。重力で下へ垂らす。政子の短い髪は形を保つほうが自然なので足さない。
// 0.5 では、深くうつむいた時（7-06 の始め）に後ろの髪が首を抜けて襟の前に筋が出た。0.3 では細い線 1 本まで減る
const HAIR_GRAV = { yoshiko: 0.3 };
const GLOSS = { m_wood_floor: 0.25, m_lacquer: 0.8, m_desk: 0.35, m_wood_dark: 0.18, m_wood: 0.12, m_vase: 0.6 };
// 暗転（カットの始まりと終わり、秒）。作品の最初と最後だけ（小津はカットの間を普通のカットでつなぎ、フェードは最初と最後にだけ使った。2026-12-03）
const FADE_IN = { '7-01': 1.2 }, FADE_OUT = { '7-14': 2.2 };
// カメラの近い面・遠い面（m）と、埃の点の数
const NEAR = 0.04, FAR = 400, DUST = 900;
// 六畳の部屋の箱（glTF の座標。Blender の sets.py の RX 1.8・RY 1.35・天井 2.4 を写した）。光の筋はこの中の空気だけ
const ROOM_BOX = [[-1.82, 0.0, -1.37], [1.82, 2.42, 1.37]];
const MOUTH_OPEN = 0.6;
const GARDEN = /^m_(bark|blossom|pine|leaf|stone|moss|shrub|hedge|maple|tree_far|gravel|water)$/;   // 庭の木と石の材質（夕方は影を落とさない）   // 話す口の開き（あいうえお の形の重み）。1 だと叫ぶほど開く。涙ぐんで静かに話す場面なので小さく

// ---------------------------------------------------------------- シェーダー
const LIGHT = `
uniform highp sampler2DShadow SM, SM2; uniform highp mat4 LVP; uniform float smTexel, paperT;
uniform highp sampler2D SV; uniform highp mat4 SVP;
uniform vec3 sunDir, sunCol, ambSky, ambGround, camPos, hazeCol; uniform float indoorMin, hazeK;
// 太陽の届き方: 影の地図を 2 枚使う。SM は障子の紙も影にした地図、SM2 は紙を除いた地図
//   SM2 で影 → 柱や格子の影（0）。SM だけで影 → 紙を透けた光（paperT）。どちらも日なた → 1
float sunVis(vec3 w) {
  vec4 p = LVP * vec4(w, 1.); vec3 c = p.xyz * .5 + .5;
  if (c.x <= 0. || c.x >= 1. || c.y <= 0. || c.y >= 1. || c.z >= 1.) return 1.;
  float a = 0., b = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 q = vec3(c.xy + vec2(x, y) * smTexel, c.z - .0004);
    a += texture(SM, q); b += texture(SM2, q);
  }
  return b / 9. * mix(paperT, 1., a / 9.);
}
// 紙を除いた影だけ（紙そのものの裏から透ける光に使う）
float shadowNoPaper(vec3 w) {
  vec4 p = LVP * vec4(w, 1.); vec3 c = p.xyz * .5 + .5;
  if (c.x <= 0. || c.x >= 1. || c.y <= 0. || c.y >= 1. || c.z >= 1.) return 1.;
  float s = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(SM2, vec3(c.xy + vec2(x, y) * smTexel, c.z - .0004));
  return s / 9.;
}
// 空の見え方: 上から見た場所の高さの地図で、まわり 1.4m の 9 か所の上に屋根や軒が無いかを数える
float skyVis(vec3 w) {
  float v = 0.;
  for (int i = 0; i < 9; i++) {
    float a = float(i) * 2.39996, r = i == 0 ? 0. : .3 + .13 * float(i);
    vec4 p = SVP * vec4(w.x + cos(a) * r, w.y + .1, w.z + sin(a) * r, 1.); vec3 c = p.xyz * .5 + .5;
    v += (c.x <= 0. || c.x >= 1. || c.y <= 0. || c.y >= 1.) ? 1. : step(c.z, texture(SV, c.xy).r + .001);
  }
  return v / 9.;
}
vec3 haze(vec3 col, vec3 w) { return mix(col, hazeCol, 1. - exp(-length(w - camPos) * hazeK)); }`;

const VS_STATIC = `#version 300 es
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec2 aUV;
uniform mat4 VP, M;
out vec3 vW, vN; out vec2 vUV;
void main() { vec4 w = M * vec4(aP, 1.); vW = w.xyz; vN = mat3(M) * aN; vUV = aUV; gl_Position = VP * w; }`;

const FS_STATIC = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D TX; uniform int kind; uniform vec3 base, skyTop, skyHor, cloudLit, cloudShade; uniform float skyGain, back, gloss, T;
in vec3 vW, vN; in vec2 vUV; out vec4 O;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.), f.x), f.y); }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 6; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
// 空: 上は濃い青、地平は明るく。太陽の円盤とまわりの輝き、積雲（平面に貼った雲の模様。太陽の側の縁を明るくする）
vec3 skyCol(vec3 d) {
  float k = pow(max(d.y, 0.), .45), mu = max(dot(d, sunDir), 0.);
  vec3 c = mix(skyHor, skyTop, k) * skyGain;
  c += sunCol * (.025 * pow(mu, 8.) + .16 * pow(mu, 90.)) + sunCol * 8. * smoothstep(.99945, .9997, mu);
  if (d.y > .005) {
    vec2 p = d.xz / (d.y + .12) * .32 + vec2(T * .004, T * .0015);
    float n = fbm(p), cov = smoothstep(.54, .66, n) * smoothstep(.005, .14, d.y);
    float lit = clamp((n - fbm(p + sunDir.xz * .06)) * 6. + .6, 0., 1.);
    vec3 cc = mix(cloudShade, cloudLit, lit) + sunCol * .5 * pow(mu, 12.) * (1. - smoothstep(.5, .7, n));
    c = mix(c, cc * skyGain, cov);
  }
  return c;
}
void main() {
  if (kind == 2) { O = vec4(skyCol(normalize(vW - camPos)), 1.); return; }
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  vec3 a = base;
  if (kind != 3) a *= texture(TX, vUV).rgb;
  if (kind == 4 && !gl_FrontFacing) a = base * .9;   // 証書の裏は無地
  float sh = sunVis(vW + N * .006), sv = skyVis(vW);
  vec3 amb = mix(ambGround, ambSky, N.y * .5 + .5) * mix(indoorMin, 1., sv);
  vec3 col = a * (amb + sunCol * max(dot(N, sunDir), 0.) * sh);
  // 磨いた木と漆: 日の照り返しと、明るい外の映り込み
  if (gloss > 0.) {
    vec3 V = normalize(camPos - vW), H = normalize(sunDir + V);
    float fr = .04 + .96 * pow(1. - max(dot(N, V), 0.), 5.);
    col += sunCol * sh * pow(max(dot(N, H), 0.), 90.) * gloss * 1.5;
    col += hazeCol * fr * gloss * .6 * mix(.35, 1., sv);
  }
  // 障子の紙と証書: 反対側から日が当たると、透けて明るくなる。影の地図（紙を除く）を紙の向こう側で読むので、人の影が紙に映る
  if (kind == 1 || kind == 4) col += a * sunCol * max(dot(-N, sunDir), 0.) * shadowNoPaper(vW + sunDir * .03) * back;
  O = vec4(haze(col, vW), 1.);
}`;

const VS_SKIN = `#version 300 es
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec2 aUV; layout(location = 3) in uvec4 aJ; layout(location = 4) in vec4 aW;
uniform highp sampler2D J; uniform sampler2D TW; uniform mat4 VP; uniform vec3 camPos; uniform float outline;
out vec3 vN, vW; out vec2 vUV;
mat4 jm(uint i) { int k = int(i); return mat4(texelFetch(J, ivec2(0, k), 0), texelFetch(J, ivec2(1, k), 0), texelFetch(J, ivec2(2, k), 0), texelFetch(J, ivec2(3, k), 0)); }
void main() {
  mat4 S = jm(aJ.x) * aW.x + jm(aJ.y) * aW.y + jm(aJ.z) * aW.z + jm(aJ.w) * aW.w;
  vec4 p = S * vec4(aP, 1.); vec3 n = normalize(mat3(S) * aN);
  // 輪郭線: 遠いほど少し太くして、引いた画面でも線が消えないようにする
  if (outline > 0.) p.xyz += n * outline * texture(TW, aUV).r * clamp(length(p.xyz - camPos) / 1.2, .7, 2.5);
  vN = n; vW = p.xyz; vUV = aUV; gl_Position = VP * p;
}`;

const FS_SKIN = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D TM, TA, TS; uniform int mode, isOutline, part, inner; uniform float cutoff, shadeShift, shadeToony, outlineMix, alphaFromMask, rimK, wet;
uniform vec3 color, shadeColor, outlineColor, Lk, charLight; uniform vec4 irisUV;
in vec3 vN, vW; in vec2 vUV; out vec4 O;
void main() {
  vec4 m = texture(TM, vUV); float a = alphaFromMask > .5 ? texture(TA, vUV).r : 1.;
  if (mode == 1 && a < cutoff) discard;
  vec3 lit = color * m.rgb, shade = shadeColor * texture(TS, vUV).rgb;
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  float sh = sunVis(vW + N * .02), sv = skyVis(vW);
  float hi = mix(1., shadeShift, shadeToony);
  float li = clamp((dot(N, Lk) - shadeShift) / max(1e-4, hi - shadeShift), 0., 1.) * mix(.8, 1., sh);   // 影の中は陰の色が少し増える（アニメの絵なので、髪の影などで顔を汚さない）
  vec3 col = mix(shade, lit, li) * charLight * mix(.82, 1., sv) * mix(.9, 1., sh);
  vec3 V = normalize(camPos - vW);
  // 縁の光: 太陽（や明るい障子）を背にしているときほど、太陽の側の輪郭が光る
  float bk = clamp(dot(-V, sunDir) * .6 + .4, 0., 1.), rim = smoothstep(.62, .86, 1. - max(dot(N, V), 0.)) * clamp(dot(N, sunDir) + .5, 0., 1.);
  col += sunCol * rim * (.03 + rimK * bk * bk * (.25 + .75 * sh));
  // 袖と袴の内側: 面の向きが逆に作られていて、表向きの面が内側。内側は陰なので暗くする（明るいままだと、袖口から見える内側が布越しに透けて見える）
  if ((inner == 1 && gl_FrontFacing) || (inner == 2 && !gl_FrontFacing)) col = shade * charLight * .18;
  if (isOutline == 1) col = outlineColor * mix(vec3(1.), col, outlineMix);
  // 涙をためた目: 瞳の光（モデルの EyeHighlight）を明るくしてにじませ、瞳を少し明るく潤ませる（モデルに涙の形が無いため）
  if (part == 1) col *= 1. + wet * 2.4;
  if (part == 3) col = mix(vec3(dot(col, vec3(.3, .59, .11))), col, .55) * vec3(.55, .43, .43);   // 口の中: 濃い赤が口紅や血に見えるので、暗く落ち着いた赤茶に
  if (part == 2 && wet > 0.) {
    // 瞳の下の側: 明るく透けた三日月と、揺れる光の線（絵の UV の上下で決める。0 が上、1 が下）
    vec2 q = (vUV - irisUV.xy) / max(irisUV.zw - irisUV.xy, vec2(1e-4));
    float band = smoothstep(.5, .82, q.y) * (1. - smoothstep(.9, 1., q.y));
    float line = exp(-pow((q.y - .8 - .012 * sin(q.x * 31.)) / .012, 2.)) * smoothstep(.08, .25, q.x) * (1. - smoothstep(.75, .92, q.x));
    // 光の粒: 下の側に小さな丸を 3 つ（水の玉の映り）
    float dots = 0.;
    for (int k = 0; k < 3; k++) { vec2 c = vec2(.32 + .18 * float(k), .7 + .04 * float(k % 2)); dots += smoothstep(.05, .025, length((q - c) * vec2(1., 1.3))); }
    vec3 water = vec3(1.5, 1.6, 1.75) * charLight;   // 白〜淡い水色（瞳の色に溶けないように、混ぜて置き換える）
    col = col * (1. + wet * .12) + wet * band * .22 * (col + .2);
    col = mix(col, water, clamp(wet * (line * .9 + dots * .8), 0., 1.));
  }
  float alpha = mode == 2 ? min(1., a * m.a * (part == 1 ? 1. + wet * .6 : 1.)) : 1.;
  O = vec4(haze(col, vW), alpha);
}`;

const FS_DEPTH = `#version 300 es
precision mediump float;
void main() {}`;
const FS_DEPTH_SKIN = `#version 300 es
precision mediump float;
uniform sampler2D TM, TA; uniform int mode; uniform float alphaFromMask;
in vec2 vUV;
void main() { if (mode != 0) { float a = alphaFromMask > .5 ? texture(TA, vUV).r : texture(TM, vUV).a; if (a < .5) discard; } }`;

const VS_FULL = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;
const HASH = `float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`;
// 深さの値（0〜1）→ カメラからの前向きの距離（m）
const LINZ = `uniform float zn, zf; float linZ(float d) { float n = d * 2. - 1.; return 2. * zn * zf / (zf + zn - n * (zf - zn)); }`;

// 舞う埃: カメラのまわり 6m の箱の中に、時刻で決まる位置の点を置く。日の当たる所だけ光る（足し算で描く）
const VS_DUST = `#version 300 es
precision highp float;
${LIGHT}
uniform mat4 VP; uniform float T, pxK, dustK; uniform vec3 camF;
out float vA;
float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float i = float(gl_VertexID);
  vec3 b = vec3(h(i * 1.31), h(i * 2.17 + 3.1), h(i * 3.71 + 7.3)) * 6.;
  b += vec3(sin(T * .21 + i), sin(T * .13 + i * 1.7) * .6 - T * .012, cos(T * .17 + i * .9)) * .18;
  vec3 p = camPos + mod(b - camPos + 3., 6.) - 3.;
  float z = dot(p - camPos, camF), vis = sunVis(p);
  float sv = skyVis(p);   // 屋根の下だけ（外の日なたでは光らせない）
  vA = vis * smoothstep(.4, .1, sv) * (.5 + .5 * h(i * 5.3)) * dustK * smoothstep(.15, .5, z) * smoothstep(3., 2.4, length(p - camPos));
  gl_Position = vA > .002 ? VP * vec4(p, 1.) : vec4(2., 2., 2., 1.);
  gl_PointSize = clamp(pxK * .0035 / max(z, .05), 1.5, 28.);
}`;
const FS_DUST = `#version 300 es
precision highp float;
uniform vec3 sunCol; in float vA; out vec4 O;
void main() { float r = length(gl_PointCoord - .5) * 2.; O = vec4(sunCol * vA * (1. - smoothstep(.3, 1., r)), 1.); }`;

// 光の筋（半分の大きさで描く）: 画素の奥までの線の上を 24 か所調べ、日の当たる所の空気の明るさを足す。太陽の方を見るほど強い
const FS_VOL = `#version 300 es
precision highp float;
${LIGHT}
${HASH}
${LINZ}
uniform highp sampler2D D; uniform vec2 R; uniform vec3 camR, camU, camF, roomA, roomB; uniform vec2 tanH; uniform float volK, volG, maxD;
out vec4 O;
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  float z = min(linZ(texture(D, uv).r), maxD);
  vec3 rd = camF + (uv.x * 2. - 1.) * tanH.x * camR + (uv.y * 2. - 1.) * tanH.y * camU;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), acc = 0.;   // むらの少ないずらし方（interleaved gradient noise）
  for (int i = 0; i < 24; i++) {
    vec3 p = camPos + rd * (z * (float(i) + j) / 24.);
    // 六畳の部屋の箱の外（縁側・庭）は数えない。縁側は軒の下でも開けているので、数えると画面全体が白くかすむ
    if (any(lessThan(p, roomA)) || any(greaterThan(p, roomB))) continue;
    vec4 q = LVP * vec4(p, 1.); vec3 c = q.xyz * .5 + .5;
    float a = 1., b = 1.;
    if (c.x > 0. && c.x < 1. && c.y > 0. && c.y < 1. && c.z < 1.) { a = texture(SM, c); b = texture(SM2, c); }
    // 部屋の中の空気だけを数える（まわり 1.2m の 5 か所とも屋根の下。軒の下の縁側や外の空気の明るさは haze が受け持つ）
    float roof = 1.;
    for (int k = 0; k < 5; k++) {
      vec2 o = k == 0 ? vec2(0.) : vec2(k == 1 ? 1.2 : k == 2 ? -1.2 : 0., k == 3 ? 1.2 : k == 4 ? -1.2 : 0.);
      vec4 s4 = SVP * vec4(p.x + o.x, p.y + .1, p.z + o.y, 1.); vec3 sc = s4.xyz * .5 + .5;
      roof *= (sc.x <= 0. || sc.x >= 1. || sc.y <= 0. || sc.y >= 1.) ? 0. : 1. - step(sc.z, texture(SV, sc.xy).r + .001);
    }
    acc += roof * b * mix(paperT * .2, 1., a);
  }
  float mu = dot(normalize(rd), sunDir), g2 = volG * volG;
  float ph = .3 + .7 * (1. - g2) / pow(1. + g2 - 2. * volG * mu, 1.5) / 4.;
  O = vec4(sunCol * acc / 24. * z * length(rd) * volK * ph, 1.);
}`;

// 被写界深度: 薄いレンズの式で、ピントからの距離に応じたぼけの大きさ（画素）を決め、黄金角のらせんで周りを集める（1 回で描く）
const FS_DOF = `#version 300 es
precision highp float; precision highp sampler2D;
${LINZ}
uniform sampler2D C; uniform highp sampler2D D; uniform vec2 R; uniform float focus, band, cocK, maxR, radStep;
out vec4 O;
// ピントの前後 band（m）はぼかさない（顔の奥行きの分。アニメの絵なので顔は全体をくっきりさせる）
float coc(float z) { return min(cocK * max(abs(z - focus) - band, 0.) / z, maxR); }
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  vec3 c0 = texture(C, uv).rgb;
  if (maxR < .75) { O = vec4(c0, 1.); return; }
  float cz = linZ(texture(D, uv).r), cs = coc(cz);
  vec3 col = c0; float tot = 1., r = radStep, ang = 0.;
  for (int i = 0; i < 96; i++) {
    if (r >= maxR) break;
    vec2 tc = uv + vec2(cos(ang), sin(ang)) * r / R;
    vec3 sc = texture(C, tc).rgb; float sz = linZ(texture(D, tc).r), ss = coc(sz);
    if (sz > cz) ss = min(ss, cs * 2.);
    float m = smoothstep(r - .5, r + .5, ss);
    col += mix(col / tot, sc, m); tot += 1.;
    ang += 2.39996323; r += radStep / r;
  }
  O = vec4(col / tot, 1.);
}`;

// 仕上げ: レンズの歪み（広角ほど樽型）と色ずれ → 光の筋を足す → にじみ（霧のフィルターのような柔らかさ）→ ゴーストとハロー → 太陽の光芒
//         → 明るさの調子（ACES）→ 色の調子（彩度・暗い所と明るい所の色味）→ 周辺の暗さ → 粒子 → 暗転
const FS_POST = `#version 300 es
precision highp float; precision highp sampler2D;
${HASH}
uniform sampler2D C, V; uniform highp sampler2D D; uniform vec2 R, sunUV; uniform float fade, expo, T, distK, caK, bloomK, flareK, sunOn, sat, streakK, vigK;
uniform vec3 lift, gain; uniform vec2 sunRaw; uniform float sunGlowK;
out vec4 O;
vec2 bend(vec2 uv, float k) { vec2 c = (uv - .5) * vec2(R.x / R.y, 1.); float r2 = dot(c, c), m = .25 * (R.x * R.x / (R.y * R.y) + 1.); return .5 + (uv - .5) * (1. + k * r2) / (1. + k * m); }
vec3 bright(vec2 uv, float lod, float thr) { return max(textureLod(C, uv, lod).rgb * expo - thr, 0.); }
void main() {
  vec2 uv = gl_FragCoord.xy / R, d = bend(uv, distK);
  vec2 c2 = (d - .5) * vec2(R.x / R.y, 1.); vec2 e = (d - .5) * caK * dot(c2, c2) / (.25 * (R.x * R.x / (R.y * R.y) + 1.));
  vec3 col = vec3(texture(C, d + e).r, texture(C, d).g, texture(C, d - e).b) * expo;
  vec2 vt = 1.5 / R;   // 光の筋は半分の大きさで計算したので、5 か所を混ぜてむらを消す
  col += (texture(V, d).rgb * .4 + (texture(V, d + vt).rgb + texture(V, d - vt).rgb + texture(V, d + vec2(vt.x, -vt.y)).rgb + texture(V, d - vec2(vt.x, -vt.y)).rgb) * .15) * expo;
  // にじみ: 細かい mip から粗い mip まで重ねる。明るい所ほど強く、赤みを少し残す（フィルムのハレーション）
  vec3 b = textureLod(C, d, 2.).rgb * .18 + textureLod(C, d, 3.5).rgb * .27 + textureLod(C, d, 5.).rgb * .3 + textureLod(C, d, 6.5).rgb * .25;
  b *= expo;
  col = mix(col, b, bloomK * .2) + max(b - .9, 0.) * vec3(1., .8, .62) * bloomK * 2.;
  // ゴースト（画面の中心をはさんで反対側に出る、明るい所の映り）とハロー
  vec2 gv = (.5 - d) * .62; vec3 fl = vec3(0.);
  for (int i = 1; i < 5; i++) {
    vec2 s = d + gv * float(i); float w = pow(max(1. - length(s - .5) / .72, 0.), 4.);
    fl += bright(s, 5., 1.6) * w * mix(vec3(.4, .65, 1.), vec3(1., .6, .35), float(i) / 4.) * .6;
  }
  vec2 hv = normalize(gv + 1e-5) * .36; float hw = pow(max(1. - length(d + hv - .5) / .7, 0.), 5.);
  fl += bright(d + hv, 4., 1.6) * hw * vec3(1., .85, .9) * .5;
  col += fl * flareK * .35;
  // 横に伸びる光の線（シネマのレンズで、とても明るい所から横に出る筋）: 横に 12 か所、粗い mip の明るい所を、離れるほど弱く足す
  vec3 st = vec3(0.);
  for (int i = 1; i <= 12; i++) {
    float o = float(i) * .018, w = exp(-float(i) * .3);
    st += (bright(d + vec2(o, 0.), 3., .95) + bright(d - vec2(o, 0.), 3., .95)) * w;
  }
  col += st * vec3(.75, .85, 1.) * streakK * .12;
  // 太陽の方のまぶしさ: 太陽が前にある時（画面の外や、障子の紙の向こうでも）、その方の明るい所ほど暖かい光を足す。影は暗いまま
  if (sunGlowK > 0.) {
    float lg = length((uv - sunRaw) * vec2(R.x / R.y, 1.)), lumC = dot(col, vec3(.2126, .7152, .0722));
    col += vec3(1., .8, .55) * sunGlowK * exp(-lg * 1.8) * smoothstep(.3, 1.1, lumC) * .45;
  }
  // 太陽の光芒: 太陽が画面にあり、何にも隠れていない分だけ
  if (sunOn > 0.) {
    float vis = 0.;
    for (int i = 0; i < 9; i++) { vec2 o = vec2(float(i % 3 - 1), float(i / 3 - 1)) * .008; vis += step(.99999, texture(D, sunUV + o).r); }
    vis *= sunOn / 9.;
    vec2 q = (uv - sunUV) * vec2(R.x / R.y, 1.); float l = length(q), a = atan(q.y, q.x);
    float star = pow(abs(cos(a * 3.)), 60.) + pow(abs(cos(a * 3. + .52)), 90.) * .6;
    vec3 sc = vec3(1., .9, .75);
    col += sc * vis * (exp(-l * 14.) * .9 + exp(-l * 4.) * .35 + star * exp(-l * 5.) * .45 + exp(-abs(q.y) * 120.) * exp(-abs(q.x) * 2.5) * .3);
    // 太陽のゴースト: 太陽から画面の中心を通る線の上に、色の付いた淡い丸と輪を並べる
    vec2 axis = (vec2(.5) - sunUV);
    for (int i = 0; i < 5; i++) {
      float k = float[5](.55, .9, 1.25, 1.6, 2.1)[i], rad = float[5](.035, .02, .06, .028, .09)[i];
      vec3 tint = vec3[5](vec3(.5, .8, 1.), vec3(1., .7, .4), vec3(.6, 1., .7), vec3(1., .55, .7), vec3(.55, .7, 1.))[i];
      float g = length((uv - (sunUV + axis * k)) * vec2(R.x / R.y, 1.));
      float disc = i == 4 ? smoothstep(rad, rad * .95, g) * smoothstep(rad * .84, rad * .9, g) * 1.5 : smoothstep(rad, rad * .9, g) * (.6 + .4 * g / rad);   // 丸（縁が少し明るい）、最後は輪
      col += tint * tint * disc * vis * .05;
    }
  }
  col = col * (2.51 * col + .03) / (col * (2.43 * col + .59) + .14);
  float lum = dot(col, vec3(.2126, .7152, .0722));
  col = max(mix(vec3(lum), col, sat), 0.);
  col = col * gain + lift * (1. - col);
  col *= 1. - vigK + vigK * pow(16. * uv.x * uv.y * (1. - uv.x) * (1. - uv.y), .22);
  col = pow(clamp(col, 0., 1.), vec3(1. / 2.2)) + (hash(gl_FragCoord.xy + fract(T * 7.) * 517.) - .5) * .014;
  O = vec4(col * fade, 1.);
}`;

// ---------------------------------------------------------------- 本体
export function createRenderer(canvas, A, { log = () => {}, capture = false } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: capture, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 が使えません');
  const HDR = !!gl.getExtension('EXT_color_buffer_float');
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const T = A.track;

  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  function program(vs, fs) {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, nm); }
    return { p, u };
  }
  const P = {
    stat: program(VS_STATIC, FS_STATIC), skin: program(VS_SKIN, FS_SKIN),
    depth: program(VS_STATIC, FS_DEPTH), depthSkin: program(VS_SKIN, FS_DEPTH_SKIN), post: program(VS_FULL, FS_POST),
    dust: program(VS_DUST, FS_DUST), vol: program(VS_FULL, FS_VOL), dof: program(VS_FULL, FS_DOF),
  };
  // 画像の番号: 0 影の地図、1 空の見え方、2〜5 材質の絵、6 骨、7 場面の深さ、8 影の地図（紙を除く）、9 場面の色、10 光の筋、11 ぼかした場面
  for (const pr of [P.stat, P.skin, P.depthSkin, P.dust, P.vol]) {
    gl.useProgram(pr.p);
    for (const [n, unit] of [['SM', 0], ['SV', 1], ['TX', 2], ['TM', 2], ['TA', 3], ['TS', 4], ['TW', 5], ['J', 6], ['D', 7], ['SM2', 8]]) if (pr.u[n]) gl.uniform1i(pr.u[n], unit);
  }
  gl.useProgram(P.dof.p); gl.uniform1i(P.dof.u.C, 9); gl.uniform1i(P.dof.u.D, 7);
  gl.useProgram(P.post.p); gl.uniform1i(P.post.u.C, 11); gl.uniform1i(P.post.u.V, 10); gl.uniform1i(P.post.u.D, 7);

  // ---- 絵 ----
  const white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  function upload(src, { srgb = true, flip = false } = {}) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  async function image(url, opt) { const im = new Image(); im.src = url; await im.decode(); return upload(im, opt); }

  // ---- 場所 ----
  const setParts = [], setMats = {};
  const sbuf = A.set ? A.sbin : null;
  const sview = (r) => new TYPES[r.t](sbuf, r.o, r.n);
  const jobs = [];
  for (const [name, m] of Object.entries(A.set.materials)) {
    const kind = { lit: 0, paper: 1, sky: 2, plain: 3 }[m.kind] ?? 0;
    const mat = { name, kind, base: m.color || [1, 1, 1], tex: white, gloss: GLOSS[name] || 0 };
    if (kind === 0 || kind === 1) mat.base = [1, 1, 1];
    if (m.file) jobs.push(image(A.base + 'data/' + m.file, { flip: true }).then((t) => {
      mat.tex = t; gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    }));
    setMats[name] = mat;
  }
  function staticMesh(pos, nrm, nrmNorm, uv, idx) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const attr = (data, loc, size, type, normd) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, normd, 0, 0); };
    attr(pos, 0, 3, gl.FLOAT, false);
    attr(nrm, 1, 3, nrm instanceof Int8Array ? gl.BYTE : gl.FLOAT, nrmNorm);
    attr(uv, 2, 2, gl.FLOAT, false);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: idx.length, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
  }
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const part of A.set.parts) {
    const pos = sview(part.pos);
    const mesh = staticMesh(pos, sview(part.nrm), true, sview(part.uv), sview(part.idx));
    const mat = setMats[part.mat];
    setParts.push({ ...mesh, mat, node: part.node });
    if (mat.kind !== 2 && !part.node) for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { bounds[c] = Math.min(bounds[c], pos[i + c]); bounds[c + 3] = Math.max(bounds[c + 3], pos[i + c]); }
  }

  // ---- 小道具 ----
  // 証書: Blender の形（横 30cm・縦 22cm、+Z が表）を glTF の軸へ。お手玉: 半径 2.8cm、縦を 0.75 倍
  const C3 = (v) => [-v[0], v[2], v[1]];
  const certTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 600; cv.height = 440;
    const g = cv.getContext('2d');
    g.fillStyle = '#efe8d4'; g.fillRect(0, 0, 600, 440);
    g.strokeStyle = '#6b5a3e'; g.lineWidth = 6; g.strokeRect(22, 22, 556, 396); g.lineWidth = 2; g.strokeRect(34, 34, 532, 372);
    const MIN = '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
    g.fillStyle = '#2a2018'; g.textAlign = 'center'; g.textBaseline = 'middle';
    // 縦書き: 1 列の文字を上から並べる（題は親指に隠れないよう、右の縁から少し内側に置く）
    const col = (s, x, y0, size, step, weight = 500) => { g.font = `${weight} ${size}px ${MIN}`; [...s].forEach((ch, i) => g.fillText(ch, x, y0 + i * step)); };
    col('修業證書', 458, 92, 44, 58, 700);
    col('芳子', 392, 120, 34, 46, 600);
    col('右ハ本校所定ノ學科ヲ', 336, 72, 27, 33);
    col('修業シタルコトヲ證ス', 296, 72, 27, 33);
    col('明治三十二年', 222, 110, 25, 31);
    col('女學校長', 150, 96, 27, 35);
    g.fillStyle = '#b8322a'; g.globalAlpha = .85; g.fillRect(84, 258, 58, 58); g.globalAlpha = 1;
    g.strokeStyle = '#efe8d4'; g.lineWidth = 3; g.strokeRect(91, 265, 44, 44);
    return upload(cv, { flip: true });
  })();
  const certMat = { name: 'cert', kind: 4, base: [1, 1, 1], tex: certTex };
  const cert = (() => {
    const w = 0.30, h = 0.22, B = [[-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0]];
    return staticMesh(Float32Array.from(B.flatMap(C3)), Float32Array.from([0, 1, 2, 3].flatMap(() => C3([0, 0, 1]))), false,
      Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1), Uint16Array.of(0, 1, 2, 0, 2, 3));
  })();
  const ball = (() => {
    const P2 = [], N2 = [], U2 = [], I2 = [], S = 12, R = 0.028;
    for (let i = 0; i <= S; i++) for (let j = 0; j <= S * 2; j++) {
      const th = i / S * Math.PI, ph = j / (S * 2) * Math.PI * 2, n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      P2.push(n[0] * R, n[1] * R * 0.75, n[2] * R); const nn = norm3([n[0], n[1] / 0.75, n[2]]); N2.push(...nn); U2.push(j / (S * 2), i / S);
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < S * 2; j++) { const a = i * (S * 2 + 1) + j, b = a + S * 2 + 1; I2.push(a, a + 1, b, a + 1, b + 1, b); }
    return staticMesh(Float32Array.from(P2), Float32Array.from(N2), false, Float32Array.from(U2), Uint16Array.from(I2));
  })();
  // お手玉は 1 人 2 個（政子 0・2、芳子 1・3）。色は scene7.py の OTEDAMA_COLORS と同じ（赤・藍・山吹・萌黄）
  const ballMats = [[0.75, 0.15, 0.2], [0.2, 0.35, 0.65], [0.86, 0.62, 0.22], [0.30, 0.55, 0.36]].map((base, i) => ({ name: 'otedama' + i, kind: 3, base, tex: white }));

  // ---- 動きのデータ ----
  const tview = (r) => new TYPES[r.t](A.tbin, r.o, r.n);
  const chan = (c) => ({ f: tview(c.f), v: c.v ? tview(c.v) : null, q: c.q ? tview(c.q) : null, m: c.m ? tview(c.m) : null });
  const camT = Object.fromEntries(Object.entries(T.cam).map(([k, c]) => [k, chan(c)]));
  const propT = Object.fromEntries(Object.entries(T.props).map(([k, c]) => [k, chan(c)]));
  const shojiT = chan(T.shoji0);
  const mouthOf = Object.fromEntries(Object.entries(A.mouth.mouth).map(([k, s]) => [k, b64(s)]));

  // ---- 人 ----
  const chars = Object.entries(A.chars).map(([key, D], ci) => makeChar(key, D, T.chars[key], ci));
  function makeChar(key, D, TC, ci) {
    const bytes = b64(D.bin);
    const view = (r) => new TYPES[r.t](bytes.buffer, bytes.byteOffset + r.o, r.n);
    const texColor = {}, texAlpha = {};
    for (const [k, im] of Object.entries(D.images)) {
      jobs.push(image(im.color).then((t) => { texColor[k] = t; }));
      if (im.alpha) jobs.push(image(im.alpha, { srgb: false }).then((t) => { texAlpha[k] = t; }));
    }
    const draws = [], faces = [];
    const P0 = D.meshes.map((m) => dequant(view(m.pos), m.pos.min, m.pos.max, 3)), N0 = D.meshes.map((m) => octDecode(view(m.nrm)));
    const flat = /[?&]noflat=1/.test(location.search) ? null : flattenChest(D, P0, N0, key);   // ?noflat=1: 確かめ用（平らにする前の形）
    D.meshes.forEach((m, mi) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const attr = (data, loc, size, type, normd, int, dyn) => {
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); gl.enableVertexAttribArray(loc);
        if (int) gl.vertexAttribIPointer(loc, size, type, 0, 0); else gl.vertexAttribPointer(loc, size, type, normd, 0, 0);
        return b;
      };
      const pos = P0[mi];
      const posBuf = attr(pos, 0, 3, gl.FLOAT, false, false, m.morphs.length > 0);
      attr(N0[mi], 1, 3, gl.FLOAT, false);
      const uv = dequant(view(m.uv), m.uv.min, m.uv.max, 2);
      attr(uv, 2, 2, gl.FLOAT, false);
      attr(view(m.jnt), 3, 4, gl.UNSIGNED_BYTE, false, true);
      attr(view(m.wgt), 4, 4, gl.UNSIGNED_BYTE, true);
      if (m.morphs.length) faces.push({ mi, base: pos, cur: new Float32Array(pos), buf: posBuf, morphs: m.morphs.map((x) => ({ idx: view(x.idx), d: view(x.d), scale: x.scale, w: 0 })) });
      const hakama = /_hakama_stand/.test(m.name) ? 'stand' : /_hakama_seiza/.test(m.name) ? 'seiza' : null;
      // 衣装の内側の面: 右の袖と袴は表向きの面が内側（1）。左の袖は右を鏡に写して作ったので、裏向きの面が内側（2）
      const inner = /_sleeve_R|_hakama_(stand|seiza)/.test(m.name) ? 1 : /_sleeve_L/.test(m.name) ? 2 : 0;
      for (const p of m.prims) {
        const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); const idx = view(p.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
        const mat = D.materials[p.mat];
        if (/EyeIris/.test(mat.name)) {   // 瞳の絵の UV の範囲（涙をためた目で、瞳の下の側を潤ませるのに使う）
          const b = mat.irisUV ||= [Infinity, Infinity, -Infinity, -Infinity];
          for (const i of idx) { b[0] = Math.min(b[0], uv[i * 2]); b[1] = Math.min(b[1], uv[i * 2 + 1]); b[2] = Math.max(b[2], uv[i * 2]); b[3] = Math.max(b[3], uv[i * 2 + 1]); }
        }
        draws.push({ vao, ib, count: p.idx.n, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mat, hakama, inner });
      }
    });
    gl.bindVertexArray(null);
    draws.sort((a, b) => a.mat.queue - b.mat.queue);

    const N = D.nodes, H = D.humanoid, kids = N.map(() => []);
    N.forEach((n, i) => { if (n.parent >= 0) kids[n.parent].push(i); });
    const order = [];
    N.forEach((n, i) => { if (n.parent < 0) (function walk(j) { order.push(j); kids[j].forEach(walk); })(i); });
    const nodeOf = Object.fromEntries(N.map((n, i) => [n.name, i]));
    const LIN = [0, 0, 0, 1, 1, 1, 1, 0];
    const LOOK = D.lookAt?.verticalUp ? D.lookAt : { horizontalInner: { curve: LIN, xRange: 90, yRange: 8 }, horizontalOuter: { curve: LIN, xRange: 90, yRange: 12 }, verticalDown: { curve: LIN, xRange: 90, yRange: 10 }, verticalUp: { curve: LIN, xRange: 90, yRange: 10 } };
    // 揺れもの: 髪だけ（胸・スカート・フードの揺れものは使わない。衣装はそれらの骨を使っていない）
    const springs = new Map();
    // HAIR_GRAV は、先が頭の中心より後ろへ垂れる束（後ろの髪）だけに足す。前髪と顔の横の房に足すと、うつむいた時に目を隠し、
    // 首の前に筋が出た。休みの姿の位置は、親から順に足した平行移動（VRM 0.x は -Z が前）
    const restW = (k) => { const p = [0, 0, 0]; for (let j = k; j >= 0; j = N[j].parent) for (let c = 0; c < 3; c++) p[c] += N[j].t[c]; return p; };
    const tipOf = (n) => { while (kids[n].length) n = kids[n][0]; return n; };
    const headZ = nodeOf.J_Bip_C_Head !== undefined ? restW(nodeOf.J_Bip_C_Head)[2] : 0;
    for (const g of D.springs) {
      if (/bust|skirt|hood/i.test(g.comment || '')) continue;
      const back = g.bones.every((b) => restW(tipOf(b))[2] > headZ);
      const grav = g.gravityPower || (back ? HAIR_GRAV[key] || 0 : 0);
      const setup = (n) => {
        const ch = kids[n], local = ch.length ? N[ch[0]].t : (() => { const t = N[n].t, l = Math.hypot(...t) || 1; return t.map((v) => v / l * 0.07); })();
        springs.set(n, { axis: norm3(local), len: Math.hypot(...local), stiff: g.stiffness, grav, gdir: g.gravityDir.slice(), drag: g.drag, hit: g.hitRadius, cols: g.colliderGroups, cur: null, prev: null });
        ch.forEach(setup);
      };
      g.bones.forEach(setup);
    }
    const flipZ = (v) => [v[0], v[1], -v[2]];
    let spheres = D.colliders.map(() => []);
    // 表情: 名前（部品の組は小文字の名前、ほかは preset）→ 形のキー
    const exprOf = {};
    for (const e of D.expressions) exprOf[e.preset !== 'unknown' ? e.preset : (e.name || '').toLowerCase()] = e.binds;
    // 骨の動き
    const boneCh = TC.bones.map((b) => ({ node: nodeOf[b], ...chan(TC.chan[b]) })).filter((c) => c.node !== undefined);
    const hipsT = chan(TC.hips), posT = chan(TC.pos), rootT = chan(TC.root), faceT = chan(TC.face), lookT = chan(TC.look);
    const skin = D.skins[0], ibm = view(skin.ibm);
    const jtex = gl.createTexture(), jdata = new Float32Array(16 * skin.joints.length);
    gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const local = N.map((n) => n.r.slice()), Wp = N.map(() => [0, 0, 0]), Wq = N.map(() => [0, 0, 0, 1]);
    const tmpQ = [0, 0, 0, 1], tmpV = [0, 0, 0], faceV = new Float32Array(TC.faces.length), mouth = [0, 0, 0, 0, 0], jm = new Float32Array(16);
    const st = { key, ci, draws, faces, texColor, texAlpha, jtex, show: null, hipsW: [0, 0, 0], speaking: false, flat };

    // 1 コマの姿勢: 骨の向き（track）→ 世界の位置 → 髪の揺れもの → 目線
    st.pose = (F, dt, steps = 1) => {
      sampleVec(posT.f, posT.v, 3, F, tmpV); const pos = tmpV.slice();
      sampleQuat(rootT.f, rootT.q, 1, F, tmpQ); const root = tmpQ.slice();
      for (const c of boneCh) local[c.node] = sampleQuat(c.f, c.q, 1 / 32767, F, [0, 0, 0, 1]);
      const hips = sampleVec(hipsT.f, hipsT.v, 3, F, [0, 0, 0]);
      sampleVec(lookT.f, lookT.v, 3, F, tmpV); const look = Math.hypot(...tmpV) > 1e-4 ? tmpV.slice() : null;
      for (let s = 0; s < steps; s++) {
        for (const i of order) {
          const n = N[i], par = n.parent, t2 = i === H.hips ? hips : n.t;
          const pp = par >= 0 ? Wp[par] : pos, pq = par >= 0 ? Wq[par] : root;
          const d = qrot(pq, t2); Wp[i] = [pp[0] + d[0], pp[1] + d[1], pp[2] + d[2]];
          const sp = springs.get(i);
          if (sp && dt > 0) {
            const restDir = qrot(pq, sp.axis), sph = [];
            for (const g of sp.cols) for (const c2 of spheres[g]) sph.push(c2);
            Wq[i] = qmul(springStep(sp, Wp[i], restDir, dt, sph), pq);
          } else if (sp && sp.cur) {
            Wq[i] = qmul(qfromTo(qrot(pq, sp.axis), [sp.cur[0] - Wp[i][0], sp.cur[1] - Wp[i][1], sp.cur[2] - Wp[i][2]]), pq);   // 止めている間は、前の揺れの形のまま
          } else if (look && (i === H.leftEye || i === H.rightEye)) {
            const v = qrot(qconj(pq), [look[0] - Wp[i][0], look[1] - Wp[i][1], look[2] - Wp[i][2]]);
            const [yaw, pit] = eyeAngles(v, i === H.leftEye ? 'left' : 'right', LOOK);
            Wq[i] = qmul(pq, qmul(qaxis([0, 1, 0], yaw), qaxis([1, 0, 0], pit)));
          } else Wq[i] = qmul(pq, local[i]);
        }
        spheres = D.colliders.map((cg) => cg.colliders.map((k) => { const o = qrot(Wq[cg.node], flipZ(k.offset)); return { p: [Wp[cg.node][0] + o[0], Wp[cg.node][1] + o[1], Wp[cg.node][2] + o[2]], r: k.radius }; }));
      }
      skin.joints.forEach((n, j) => { trs(Wp[n], Wq[n], jm); mul(jm, ibm.subarray(j * 16, j * 16 + 16), jdata.subarray(j * 16, j * 16 + 16)); });
      gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, skin.joints.length, 0, gl.RGBA, gl.FLOAT, jdata);
      st.hipsW = Wp[H.hips]; st.headW = Wp[H.head];
      // ピントを合わせる点（両目の間）と、顔の向き
      const le = Wp[H.leftEye], re = Wp[H.rightEye];
      st.eyeW = le && re && H.leftEye >= 0 && H.rightEye >= 0 ? [(le[0] + re[0]) / 2, (le[1] + re[1]) / 2, (le[2] + re[2]) / 2] : Wp[H.head];
      st.faceF = qrot(Wq[H.head], [0, 0, -1]);
    };
    st.resetSprings = () => { for (const s of springs.values()) s.cur = s.prev = null; };
    // 表情: 眉・目・口の部品（track）、話している間の口の形（あいうえお）、まばたき
    //   ov（確かめの道具用）: 表情の組の名前 → 重み。渡すと track の表情・口・まばたきの代わりにそれだけを使う
    st.face = (F, t, dt, ov) => {
      sampleVec(faceT.f, faceT.v, TC.faces.length, F, faceV);
      const w = ov ? { ...ov } : Object.fromEntries(TC.faces.map((n, k) => [n, faceV[k]]));
      st.wet = Math.min(1, Math.max(0, w.tear || 0));   // 涙をためている量（形ではなく、目の光の強さで見せる）
      const v = !ov && voiceAt(T.voices, t), mine = v && v.voice.who === key && mouthOf[v.voice.name];
      let want = [0, 0, 0, 0, 0];
      if (mine) {
        const f = Math.floor(v.into * A.mouth.tick);
        if (f >= 0 && f < mine.length) { const b = mine[f], s = b >> 5; if (s >= 1 && s <= 5) want[s - 1] = Math.min(1, (b & 31) / 31 * 1.15) * MOUTH_OPEN; }
      }
      st.speaking = !!mine;
      for (let k = 0; k < 5; k++) mouth[k] = dt > 0 && dt < 0.2 ? mouth[k] + (want[k] - mouth[k]) * Math.min(1, dt * 30) : want[k];
      const open = Math.max(...mouth);
      // まばたき: 時刻で決める（同じ時刻なら同じ絵になる）。笑って目を細めている間はしない
      const bt = t + ci * 1.37, k = Math.floor(bt / 4.1), ph = bt - k * 4.1 - hash1(k + ci * 31) * 2.4;
      const blink = ov ? 0 : (ph > 0 && ph < 0.16 ? Math.sin(ph / 0.16 * Math.PI) : 0) * (1 - Math.min(1, (w.eye_joy || 0) * 1.6));
      const acc = new Map(), add = (name, k2) => { if (!(k2 > 1e-3)) return; for (const b of exprOf[name] || []) { const kk = b.mesh + '/' + b.morph; acc.set(kk, Math.min(1, (acc.get(kk) || 0) + b.weight * k2)); } };
      for (const [n, x] of Object.entries(w)) add(n, n.startsWith('mth_') ? x * (1 - open * 0.7) : x);   // 話している間は口の部品を弱め、あいうえお の形を見せる
      ['a', 'i', 'u', 'e', 'o'].forEach((p, k2) => add(p, mouth[k2]));
      add('blink', blink);
      for (const f of faces) {
        let changed = false;
        f.morphs.forEach((mo, k2) => { const x = acc.get(f.mi + '/' + k2) || 0; if (Math.abs(mo.w - x) > 1e-3) { mo.w = x; changed = true; } });
        if (changed) { morphInto(f.cur, f.base, f.morphs); gl.bindBuffer(gl.ARRAY_BUFFER, f.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.cur); }
      }
    };
    st.springCount = springs.size;
    st.showEv = TC.show;
    return st;
  }

  // ---- 描く入れ物 ----
  const FMT = HDR ? gl.RGBA16F : gl.RGBA8;
  const SAMPLES = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, FMT, gl.SAMPLES)?.[0] || 0);
  const scene = { w: 0, h: 0, ms: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), fb: gl.createFramebuffer(), tex: gl.createTexture(), dtex: gl.createTexture(),
    vol: { fb: gl.createFramebuffer(), tex: gl.createTexture(), w: 0, h: 0 }, dof: { fb: gl.createFramebuffer(), tex: gl.createTexture() } };
  // 色の入れ物（unit の番号に結びつけたまま作る。描く先と読む元が同じにならないよう、番号を分けてある）
  function colorTarget(unit, fb, tex, w, h, mips) {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, FMT, w, h, 0, gl.RGBA, HDR ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  function sizeScene(w, h) {
    if (scene.w === w && scene.h === h) return;
    scene.w = w; scene.h = h;
    colorTarget(11, scene.dof.fb, scene.dof.tex, w, h, true);
    scene.vol.w = Math.ceil(w / 2); scene.vol.h = Math.ceil(h / 2);
    colorTarget(10, scene.vol.fb, scene.vol.tex, scene.vol.w, scene.vol.h, false);
    // 深さ: 4 か所で調べた深さを 1 つにまとめて写し、被写界深度と光の筋で読む
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, scene.dtex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    colorTarget(9, scene.fb, scene.tex, w, h, false);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, scene.dtex, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, scene.color);
    if (SAMPLES) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, FMT, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, FMT, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.ms); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, scene.color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, scene.depth);
    if (SAMPLES) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, gl.DEPTH_COMPONENT24, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, scene.depth);
  }
  function depthTarget(w, h, compare) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
    const f = compare ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (compare) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); }
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    return { tex: t, fb, w, h };
  }
  const SMS = 2048, smap = depthTarget(SMS, SMS, true), smap2 = depthTarget(SMS, SMS, true);
  // 空の見え方の地図: 動かない場所を真上から 1 回だけ描く
  const svW = Math.max(1, bounds[3] - bounds[0]), svD = Math.max(1, bounds[5] - bounds[2]), svS = 2048 / Math.max(svW, svD);
  const svmap = depthTarget(Math.ceil(svW * svS), Math.ceil(svD * svS), false);
  const SVP = mul(ortho(bounds[0], bounds[3], -bounds[5], -bounds[2], 0.1, bounds[4] - bounds[1] + 20.2), viewMat([0, bounds[4] + 10, 0], [0, -1, 0], [0, 0, -1]));
  // viewMat([0, top, 0], 下向き, 上は -Z): 画面の右 = +X、上 = -Z。ortho の上下は -Z の範囲
  (function bakeSky() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, svmap.fb); gl.viewport(0, 0, svmap.w, svmap.h);
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
    gl.useProgram(P.depth.p); gl.uniformMatrix4fv(P.depth.u.VP, false, SVP); gl.uniformMatrix4fv(P.depth.u.M, false, IDENT);
    for (const p of setParts) if (p.mat.kind !== 2 && !p.node) { gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.count, p.type, 0); }
    gl.bindVertexArray(null);
  })();

  // ---------------------------------------------------------------- 1 コマを描く
  let lastCut = -1, lastT = -1;
  const shojiBase = A.set.nodes.shoji0 || [0, 0, 0];
  // near: 手前を切る距離（m）。壁の外にカメラを置くカット（小津の撮り方、2026-12-03）は大きくして壁を切る
  const camV = { pos: [0, 0, 0], fwd: [0, 0, -1], up: [0, 1, 0], fov: [0.6], near: [NEAR] };
  const propM = { cert: new Float32Array(16), otedama0: new Float32Array(16), otedama1: new Float32Array(16), otedama2: new Float32Array(16), otedama3: new Float32Array(16) };
  const stats = { draws: 0 };

  function state(t) {
    const F0 = t * T.fps, ci = cutIndex(T.cuts, F0), cut = T.cuts[ci], F = clampToCut(cut, F0);
    for (const k of ['pos', 'fwd', 'up']) sampleVec(camT[k].f, camT[k].v, 3, F, camV[k]);
    sampleVec(camT.fov.f, camT.fov.v, 1, F, camV.fov);
    if (camT.near) sampleVec(camT.near.f, camT.near.v, 1, F, camV.near); else camV.near[0] = NEAR;
    const props = {};
    for (const [k, c] of Object.entries(propT)) { const m = sampleProp(c.f, c.m, F, propM[k]); if (m) props[k] = m; }
    const shoji = sampleVec(shojiT.f, shojiT.v, 1, F, [0])[0];
    const into = (F0 - cut.f0) / T.fps, left = (cut.f1 - F0) / T.fps;
    let fade = 1;
    if (FADE_IN[cut.id]) fade = Math.min(fade, Math.max(0, into / FADE_IN[cut.id]));
    if (FADE_OUT[cut.id]) fade = Math.min(fade, Math.max(0, left / FADE_OUT[cut.id]));
    return { F0, F, ci, cut, props, shoji, fade: fade * fade * (3 - 2 * fade) };
  }

  function drawStatic(prog, mesh, mat, M, main) {
    if (main) {
      gl.uniform1i(prog.u.kind, mat.kind); gl.uniform3fv(prog.u.base, mat.base); gl.uniform1f(prog.u.gloss, mat.gloss || 0);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, mat.tex);
    }
    gl.uniformMatrix4fv(prog.u.M, false, M);
    gl.bindVertexArray(mesh.vao); gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    stats.draws++;
  }
  function eachStatic(fn, withSky) {
    const shojiM = trs([shojiBase[0] + cur.shoji, shojiBase[1], shojiBase[2]], [0, 0, 0, 1]);
    for (const p of setParts) { if (p.mat.kind === 2 && !withSky) continue; fn(p, p.mat, p.node ? shojiM : IDENT); }
    if (cur.props.cert) fn(cert, certMat, cur.props.cert);
    ballMats.forEach((m) => { if (cur.props[m.name]) fn(ball, m, cur.props[m.name]); });
  }
  function bindCharMat(prog, c, m, outlinePass) {
    const bind = (unit, t2) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t2 || white); };
    bind(2, c.texColor[m.tex.main]); bind(3, c.texAlpha[m.tex.main]);
    gl.uniform1f(prog.u.alphaFromMask, c.texAlpha[m.tex.main] ? 1 : 0); gl.uniform1i(prog.u.mode, { opaque: 0, cutout: 1, blend: 2 }[m.mode]);
    if (prog === P.depthSkin) return;
    bind(4, c.texColor[m.tex.shade]); bind(5, c.texColor[m.tex.outline]);
    gl.uniform1i(prog.u.isOutline, outlinePass ? 1 : 0); gl.uniform1f(prog.u.outline, outlinePass ? m.outlineWidth : 0);
    m.part ??= /EyeHighlight/.test(m.name) ? 1 : /EyeIris/.test(m.name) ? 2 : /FaceMouth/.test(m.name) ? 3 : 0;
    gl.uniform1i(prog.u.part, m.part); gl.uniform1f(prog.u.wet, m.part === 1 || m.part === 2 ? c.wet || 0 : 0);
    if (m.part === 2) gl.uniform4fv(prog.u.irisUV, m.irisUV);
    gl.uniform1f(prog.u.cutoff, m.cutoff); gl.uniform1f(prog.u.shadeShift, m.shadeShift); gl.uniform1f(prog.u.shadeToony, m.shadeToony); gl.uniform1f(prog.u.outlineMix, m.outlineMix);
    gl.uniform3fv(prog.u.color, m.linColor ||= lin(m.color)); gl.uniform3fv(prog.u.shadeColor, m.linShade ||= lin(m.shadeColor)); gl.uniform3fv(prog.u.outlineColor, m.linOutline ||= lin(m.outlineColor));
  }
  function drawChar(prog, c, filter, outlinePass) {
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, c.jtex);
    for (const d of c.draws) {
      if (d.hakama && d.hakama !== c.show) continue;
      if (!filter(d.mat)) continue;
      bindCharMat(prog, c, d.mat, outlinePass);
      if (prog !== P.depthSkin) {
        gl.uniform1i(prog.u.inner, outlinePass ? 0 : d.inner);
        if (outlinePass) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); } else if (d.mat.cull === 2) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); } else gl.disable(gl.CULL_FACE);
      }
      gl.bindVertexArray(d.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ib); gl.drawElements(gl.TRIANGLES, d.count, d.type, 0);
      stats.draws++;
    }
  }

  let cur = null, testCam = null;
  // still: 止めている間の絵。暗転（フェード）を掛けない（0 秒や最後で止めても真っ黒にしない）
  //   test（確かめの道具用）: { face: { 人: { 表情の組: 重み } }, cam: { who, dist, mm, yaw, pitch } } 顔の寄りを、決めた表情で描く
  function render(t, dt, { width, height, still = false, test = null }) {
    stats.draws = 0;
    cur = state(t);
    const L = test?.L ? { ...(LIGHTS[cur.cut.light] || LIGHTS.day), ...test.L } : LIGHTS[cur.cut.light] || LIGHTS.day, sunDir = norm3(T.sun[cur.cut.light] || T.sun.day);
    const jump = cur.ci !== lastCut || Math.abs(t - lastT) > 0.5 || dt <= 0 && lastT < 0;
    // 人: カットが変わったときと飛んだときは、髪の揺れを休みの形から作り直す（同じ姿勢で 40 回動かして落ち着かせる）
    for (const c of chars) {
      // show は袴の形（'stand' / 'seiza'）か null。真偽値にすると袴の部品が描かれない。test.hide: 試しの絵で画面から外す人
      const show = test?.hide?.includes(c.key) ? null : eventAt(c.showEv, cur.F);
      const appeared = show && !c.show;
      c.show = show;
      if (!show) continue;
      if (jump || appeared) { c.resetSprings(); c.pose(cur.F, 1 / 60, 40); }
      else c.pose(cur.F, Math.min(dt, 1 / 20), dt > 1 / 50 ? 2 : 1);
      c.face(cur.F, t, jump ? 0 : dt, test?.face?.[c.key]);
    }
    lastCut = cur.ci; lastT = t;
    testCam = test?.cam || null;
    if (test?.cam?.pos) {   // 部屋の中の位置と注視点（Blender の座標、m）と焦点距離で撮る（カメラの置き場所を試す）
      const g = (v) => [-v[0], v[2], v[1]], { pos, at, mm = 50 } = test.cam, p = g(pos), a = g(at);
      camV.pos = p; camV.fwd = norm3([a[0] - p[0], a[1] - p[1], a[2] - p[2]]); camV.up = [0, 1, 0]; camV.fov = [2 * Math.atan(12 / mm)];
      camV.near = [test.cam.near ?? NEAR];
    } else if (test?.cam) {   // 顔の正面（yaw・pitch 度だけ回した向き）から dist m 離れて、両目の間を見る
      const c = chars.find((x) => x.key === test.cam.who), { dist = 0.45, mm = 50, yaw = 0, pitch = 0, drop = 0 } = test.cam;
      const f = norm3([c.faceF[0], 0, c.faceF[2]]), Y = yaw * Math.PI / 180, P2 = pitch * Math.PI / 180;
      const d = [(f[0] * Math.cos(Y) + f[2] * Math.sin(Y)) * Math.cos(P2), Math.sin(P2), (-f[0] * Math.sin(Y) + f[2] * Math.cos(Y)) * Math.cos(P2)];
      camV.pos = [c.eyeW[0] + d[0] * dist, c.eyeW[1] + d[1] * dist, c.eyeW[2] + d[2] * dist];
      camV.pos[1] -= drop; camV.fwd = [-d[0], -d[1], -d[2]]; camV.up = [0, 1, 0]; camV.fov = [2 * Math.atan(12 / mm)];
    }

    // カメラ
    const asp = width / height;
    const V = viewMat(camV.pos, camV.fwd, camV.up), Pm = perspective(camV.fov[0], asp, camV.near[0], FAR), VP = mul(Pm, V);
    // 太陽の影の地図: カメラの 3m 先を中心に 11m 四方。1 画素の幅に合わせて中心をそろえ、動いても影の縁がちらつかないようにする
    // 夕方（7-14）は障子に映る 2 人の影が主役なので、範囲を障子と 2 人のまわりに固定して狭め、細かくする。縁は広めにぼかす（低い日の影は縁が階段に見えやすい）
    const evening = cur.cut.light === 'evening';
    const fwd = norm3(camV.fwd), ctr = evening ? [0, 0.9, -1.55] : [camV.pos[0] + fwd[0] * 3, camV.pos[1] + fwd[1] * 3, camV.pos[2] + fwd[2] * 3];
    const upL = Math.abs(sunDir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0], LV = viewMat([0, 0, 0], [-sunDir[0], -sunDir[1], -sunDir[2]], upL);
    const HALF = evening ? 2.6 : 5.5, tex = HALF * 2 / SMS;
    const cx = Math.round((LV[0] * ctr[0] + LV[4] * ctr[1] + LV[8] * ctr[2]) / tex) * tex, cy = Math.round((LV[1] * ctr[0] + LV[5] * ctr[1] + LV[9] * ctr[2]) / tex) * tex;
    const cz = LV[2] * ctr[0] + LV[6] * ctr[1] + LV[10] * ctr[2];
    const LVP = mul(ortho(cx - HALF, cx + HALF, cy - HALF, cy + HALF, -cz - 30, -cz + 30), LV);

    // 1. 影の地図（2 枚: 障子の紙も影にしたものと、紙を除いたもの）
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
    for (const [map, paper] of [[smap, true], [smap2, false]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, map.fb); gl.viewport(0, 0, SMS, SMS); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(P.depth.p); gl.uniformMatrix4fv(P.depth.u.VP, false, LVP);
      // 夕方は庭の木の影を障子に落とさない（低い夕日の線上に桜があり、2 人の影が木の影に埋もれる）
      eachStatic((mesh, mat, M) => { if ((paper || mat.kind !== 1) && !(evening && GARDEN.test(mat.name))) drawStatic(P.depth, mesh, mat, M, false); }, false);
      gl.useProgram(P.depthSkin.p); gl.uniformMatrix4fv(P.depthSkin.u.VP, false, LVP);
      for (const c of chars) if (c.show) drawChar(P.depthSkin, c, (m) => m.mode !== 'blend' || m.queue < 3100, false);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 2. 場面（明るさの幅の広い絵、1 画素を 4 か所で調べて描く）
    sizeScene(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, SAMPLES ? scene.ms : scene.fb); gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const sunCol = L.sun.map((v) => v * L.sunK), hazeCol = lin(L.skyHor).map((v) => v * L.skyGain);
    const common = (pr) => {
      const u = pr.u;
      gl.uniformMatrix4fv(u.VP, false, VP); gl.uniformMatrix4fv(u.LVP, false, LVP); gl.uniformMatrix4fv(u.SVP, false, SVP);
      gl.uniform1f(u.smTexel, (evening ? 2.6 : 1) / SMS); gl.uniform3fv(u.sunDir, sunDir); gl.uniform3fv(u.sunCol, sunCol);
      gl.uniform3fv(u.ambSky, L.ambSky); gl.uniform3fv(u.ambGround, L.ambGround); gl.uniform1f(u.indoorMin, L.indoorMin);
      gl.uniform3fv(u.camPos, camV.pos); gl.uniform3fv(u.hazeCol, hazeCol); gl.uniform1f(u.hazeK, L.haze); gl.uniform1f(u.paperT, L.paperT);
    };
    const bindShadows = () => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, smap.tex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, svmap.tex);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, smap2.tex);
    };
    bindShadows();
    gl.disable(gl.CULL_FACE);
    gl.useProgram(P.stat.p); common(P.stat);
    gl.uniform3fv(P.stat.u.skyTop, lin(L.skyTop)); gl.uniform3fv(P.stat.u.skyHor, lin(L.skyHor)); gl.uniform1f(P.stat.u.skyGain, L.skyGain); gl.uniform1f(P.stat.u.back, L.back);
    gl.uniform3fv(P.stat.u.cloudLit, L.cloudLit); gl.uniform3fv(P.stat.u.cloudShade, L.cloudShade); gl.uniform1f(P.stat.u.T, t);
    eachStatic((mesh, mat, M) => drawStatic(P.stat, mesh, mat, M, true), true);
    // 人: 光は太陽と、カメラの側から少し（顔が暗くなりすぎないように）
    gl.useProgram(P.skin.p); common(P.skin);
    const Lk = norm3([sunDir[0] * 0.55 - fwd[0] * 0.45, sunDir[1] * 0.55 - fwd[1] * 0.45 + 0.25, sunDir[2] * 0.55 - fwd[2] * 0.45]);
    gl.uniform3fv(P.skin.u.Lk, Lk); gl.uniform3fv(P.skin.u.charLight, L.char); gl.uniform1f(P.skin.u.rimK, L.rimK);
    const vis = chars.filter((c) => c.show);
    for (const c of vis) drawChar(P.skin, c, (m) => m.mode !== 'blend', false);
    for (const c of vis) drawChar(P.skin, c, (m) => m.outlineWidth > 0 && m.mode !== 'blend', true);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (const c of vis) drawChar(P.skin, c, (m) => m.mode === 'blend', false);
    // 埃（足し算）
    const tanY = Math.tan(camV.fov[0] / 2), camR = norm3(cross(fwd, camV.up)), camU = cross(camR, fwd);
    gl.useProgram(P.dust.p); common(P.dust); bindShadows();
    gl.uniform1f(P.dust.u.T, t); gl.uniform1f(P.dust.u.pxK, height / (2 * tanY)); gl.uniform1f(P.dust.u.dustK, L.dustK); gl.uniform3fv(P.dust.u.camF, fwd);
    gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(null); gl.drawArrays(gl.POINTS, 0, DUST);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    if (SAMPLES) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fb); gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST); }
    gl.disable(gl.DEPTH_TEST);

    // 3. 光の筋（半分の大きさ）
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.vol.fb); gl.viewport(0, 0, scene.vol.w, scene.vol.h);
    gl.useProgram(P.vol.p); common(P.vol); bindShadows();
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, scene.dtex);
    gl.uniform2f(P.vol.u.R, scene.vol.w, scene.vol.h); gl.uniform3fv(P.vol.u.camR, camR); gl.uniform3fv(P.vol.u.camU, camU); gl.uniform3fv(P.vol.u.camF, fwd);
    gl.uniform2f(P.vol.u.tanH, tanY * asp, tanY); gl.uniform1f(P.vol.u.zn, camV.near[0]); gl.uniform1f(P.vol.u.zf, FAR);
    gl.uniform1f(P.vol.u.volK, L.volK); gl.uniform1f(P.vol.u.volG, L.volG); gl.uniform1f(P.vol.u.maxD, 8);
    gl.uniform3fv(P.vol.u.roomA, ROOM_BOX[0]); gl.uniform3fv(P.vol.u.roomB, ROOM_BOX[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 4. 被写界深度
    const lens = lensAt(cur.F, fwd, camR, camU, tanY, asp, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.dof.fb); gl.viewport(0, 0, width, height);
    gl.useProgram(P.dof.p);
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, scene.dtex);
    gl.uniform2f(P.dof.u.R, width, height); gl.uniform1f(P.dof.u.zn, camV.near[0]); gl.uniform1f(P.dof.u.zf, FAR);
    gl.uniform1f(P.dof.u.focus, lens.focus); gl.uniform1f(P.dof.u.band, lens.band); gl.uniform1f(P.dof.u.cocK, lens.cocK); gl.uniform1f(P.dof.u.maxR, lens.maxR); gl.uniform1f(P.dof.u.radStep, lens.radStep);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, scene.dof.tex); gl.generateMipmap(gl.TEXTURE_2D);

    // 5. 仕上げ（レンズの歪みと色ずれ・にじみ・ゴースト・太陽の光芒・明るさと色の調子・周辺の暗さ・暗転）
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height);
    gl.useProgram(P.post.p);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, scene.vol.tex);
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, scene.dtex);
    const fade = still ? 1 : cur.fade;
    // 太陽が画面のどこにあるか（画面の外や後ろなら光芒を出さない）
    const sp = [camV.pos[0] + sunDir[0] * 300, camV.pos[1] + sunDir[1] * 300, camV.pos[2] + sunDir[2] * 300];
    const sw = VP[3] * sp[0] + VP[7] * sp[1] + VP[11] * sp[2] + VP[15];
    const sx = (VP[0] * sp[0] + VP[4] * sp[1] + VP[8] * sp[2] + VP[12]) / sw * 0.5 + 0.5, sy = (VP[1] * sp[0] + VP[5] * sp[1] + VP[9] * sp[2] + VP[13]) / sw * 0.5 + 0.5;
    const edge = Math.min(sx, 1 - sx, sy, 1 - sy), sunOn = sw > 0 && edge > 0.02 ? Math.min(1, (edge - 0.02) / 0.08) : 0;
    const u = P.post.u;
    gl.uniform2f(u.R, width, height); gl.uniform1f(u.fade, fade); gl.uniform1f(u.expo, L.expo); gl.uniform1f(u.T, t);
    gl.uniform1f(u.distK, lens.distK); gl.uniform1f(u.caK, lens.caK); gl.uniform1f(u.bloomK, L.bloomK); gl.uniform1f(u.flareK, L.flareK); gl.uniform1f(u.streakK, L.streakK ?? 0); gl.uniform1f(u.vigK, L.vigK ?? 0.4);
    gl.uniform2f(u.sunUV, sx, sy); gl.uniform1f(u.sunOn, sunOn);
    gl.uniform2f(u.sunRaw, sx, sy); gl.uniform1f(u.sunGlowK, sw > 0 ? (L.sunGlowK ?? 0) : 0);
    gl.uniform1f(u.sat, L.sat); gl.uniform3fv(u.lift, L.lift); gl.uniform3fv(u.gain, L.gain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { cut: cur.cut.id, frame: Math.round(cur.F0), fade, speaking: chars.filter((c) => c.speaking).map((c) => c.key), draws: stats.draws, lens: { mm: +lens.mm.toFixed(1), fstop: lens.fstop, focus: +lens.focus.toFixed(2), maxR: +lens.maxR.toFixed(1), src: lens.src } };
  }

  // レンズ: 焦点距離は画角から（縦 24mm の撮像面）。ピントと絞りは track にあればそれを使う。
  //   track のピントが 0 のときは、決められた人（who: 1 芳子、2 政子）の両目の間に合わせる。どちらも無ければ、画面の中心に近い顔に合わせる
  const focusV = [0], fstopV = [0], whoV = [0];
  function lensAt(F, fwd, camR, camU, tanY, asp, height) {
    const mm = 12 / tanY;
    let focus = 0, fstop = 2.8, src = 'auto';
    if (camT.focus) { focus = sampleVec(camT.focus.f, camT.focus.v, 1, F, focusV)[0]; src = 'track'; }
    if (camT.fstop) fstop = sampleVec(camT.fstop.f, camT.fstop.v, 1, F, fstopV)[0];
    if (testCam?.pos) {   // 置き場所を試す: ピントは注視点までの距離（focus で m を指定してもよい）
      const d = [testCam.at[0] - testCam.pos[0], testCam.at[1] - testCam.pos[1], testCam.at[2] - testCam.pos[2]];
      fstop = testCam.fstop ?? 4; focus = testCam.focus ?? Math.hypot(...d); src = 'test';
    } else if (testCam) { fstop = testCam.fstop ?? 16; focus = testCam.dist ?? 0.45; src = 'test'; }   // 顔の確かめ: 撮る顔の目に合わせる
    const who = camT.who ? Math.round(sampleVec(camT.who.f, camT.who.v, 1, F, whoV)[0]) : 0;
    const wc = who > 0 && chars.find((c) => c.key === ['yoshiko', 'masako'][who - 1]);
    if (!(focus > 0) && wc && wc.show && wc.eyeW) {
      focus = Math.max(0.05, dot([wc.eyeW[0] - camV.pos[0], wc.eyeW[1] - camV.pos[1], wc.eyeW[2] - camV.pos[2]], fwd)); src = 'eyes:' + wc.key;
    }
    if (!(focus > 0)) {
      let best = Infinity;
      for (const c of chars) {
        if (!c.show || !c.eyeW) continue;
        const v = [c.eyeW[0] - camV.pos[0], c.eyeW[1] - camV.pos[1], c.eyeW[2] - camV.pos[2]], z = dot(v, fwd);
        if (z < 0.12) continue;
        // 画面の中心に近い顔ほど、こちらを向いている顔ほど選ぶ（後ろ頭は後回し）
        const x = dot(v, camR) / (z * tanY * asp), y = dot(v, camU) / (z * tanY), back = dot(c.faceF, v) > 0 ? 1.5 : 0, s = x * x + y * y + back;
        if (Math.abs(x) < 1.1 && Math.abs(y) < 1.2 && s < best) { best = s; focus = z; }
      }
      if (!(focus > 0)) { focus = 30; fstop = 64; src = 'none'; }   // 合わせる人がいない: ぼかさない
    }
    const f = mm / 1000, S = Math.max(focus, f * 2);
    const cocK = f * f / (fstop * (S - f)) / 0.024 * height;
    const band = Math.max(0.06, S * 0.12), cap = 0.013 * height, maxR = Math.min(cap, Math.max(cocK, cocK * Math.max(S - band - 0.2, 0) / 0.2));
    return { mm, fstop, focus, src, cocK, maxR, band: Math.max(0.06, S * 0.12), radStep: Math.max(0.5, maxR * maxR / 128),
      distK: Math.min(0.1, Math.max(0, 1.4 / mm - 0.02)), caK: 0.0028 + Math.min(0.0015, Math.max(0, 0.04 / mm - 0.0005)) };
  }

  const ready = Promise.all(jobs).then(() => {
    const info = { hdr: HDR, samples: SAMPLES, renderer: gl.getParameter(gl.RENDERER), setParts: setParts.length, springs: Object.fromEntries(chars.map((c) => [c.key, c.springCount])), flat: Object.fromEntries(chars.map((c) => [c.key, c.flat])), skyMap: `${svmap.w}x${svmap.h}` };
    log('render.ready', info);
    return info;
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); log('render.context_lost', {}, 'error context lost'); });
  return { ready, render, duration: T.frames / T.fps, cuts: T.cuts.map((c) => ({ id: c.id, start: c.f0 / T.fps, end: c.f1 / T.fps, light: c.light })) };
}
