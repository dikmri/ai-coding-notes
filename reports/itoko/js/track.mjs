// 動きのデータ（data/track.json と track.bin）から、時刻の値を読む計算。DOM も WebGL も使わない。
// 書き出し（src/blender/export.py）は、直線で補える所のキーを間引いている。カットの境目のコマは必ず残してあるので、
// 時刻をカットの中に留めれば、補う計算がカットをまたがない。

// キーの並び f（増える順）で、F 以下の最後のキーの番号。F が最初のキーより前なら -1
function keyBefore(f, F) {
  let lo = 0, hi = f.length - 1;
  if (hi < 0 || F < f[0]) return -1;
  if (F >= f[hi]) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f[m] <= F) lo = m; else hi = m; }
  return lo;
}

// コマ F を含むカットの番号（f0 ≤ F < f1）。両端の外は最初と最後のカット
export function cutIndex(cuts, F) {
  let lo = 0, hi = cuts.length - 1;
  if (F < cuts[0].f1) return 0;
  if (F >= cuts[hi].f0) return hi;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cuts[m].f1 <= F) lo = m + 1; else hi = m; }
  return lo;
}

// コマ F を、カットの最初のコマから最後のコマ（f1 - 1）の間に留める
export function clampToCut(cut, F) {
  return Math.min(cut.f1 - 1, Math.max(cut.f0, F));
}

// ベクトル（k 個ずつ）を直線で補う。キーの外は端の値
export function sampleVec(f, v, k, F, out) {
  const i = keyBefore(f, F);
  if (i < 0 || i === f.length - 1) {
    const j = Math.max(0, i) * k;
    for (let c = 0; c < k; c++) out[c] = v[j + c];
    return out;
  }
  const u = (F - f[i]) / (f[i + 1] - f[i]), a = i * k, b = a + k;
  for (let c = 0; c < k; c++) out[c] = v[a + c] + (v[b + c] - v[a + c]) * u;
  return out;
}

// 四元数（x, y, z, w）を補う。q は整数なら scale = 1/32767 で戻す。向きの近い方で直線に補い、長さ 1 にする
// （書き出しは 0.4 度の誤差まで間引いているので、隣どうしのキーは近く、直線で補っても差は見えない）
export function sampleQuat(f, q, scale, F, out) {
  const i = keyBefore(f, F);
  if (i < 0 || i === f.length - 1) {
    const j = Math.max(0, i) * 4;
    for (let c = 0; c < 4; c++) out[c] = q[j + c] * scale;
  } else {
    const u = (F - f[i]) / (f[i + 1] - f[i]), a = i * 4, b = a + 4;
    const d = q[a] * q[b] + q[a + 1] * q[b + 1] + q[a + 2] * q[b + 2] + q[a + 3] * q[b + 3], s = d < 0 ? -1 : 1;
    for (let c = 0; c < 4; c++) out[c] = (q[a + c] * (1 - u) + s * q[b + c] * u) * scale;
  }
  const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
  for (let c = 0; c < 4; c++) out[c] /= l;
  return out;
}

// 小道具: 見えるコマだけを書き出してある（f は見えるコマの番号、m は 4×4 の行列を 16 個ずつ）。
// floor(F) が無ければ見えない（null）。次のコマもあれば、行列の成分を直線で補う
export function sampleProp(f, m, F, out) {
  const i = keyBefore(f, F);
  if (i < 0 || f[i] !== Math.floor(F)) return null;
  const a = i * 16;
  if (i + 1 < f.length && f[i + 1] === f[i] + 1) {
    const u = F - f[i], b = a + 16;
    for (let c = 0; c < 16; c++) out[c] = m[a + c] + (m[b + c] - m[a + c]) * u;
  } else for (let c = 0; c < 16; c++) out[c] = m[a + c];
  return out;
}

// 出来事の並び [[コマ, 値], …] で、F までに起きた最後の値（まだ何も起きていなければ null）
export function eventAt(ev, F) {
  let cur = null;
  for (const [f, v] of ev) { if (f <= F) cur = v; else break; }
  return cur;
}

// 時刻 t（秒）に話している声と、話し始めからの秒数。話していなければ null
export function voiceAt(voices, t) {
  for (const v of voices) if (t >= v.at && t < v.at + v.len) return { voice: v, into: t - v.at };
  return null;
}

// カットの暗転の明るさ（0 真っ黒〜1）。into はカットの始まりからの秒、left は終わりまでの秒。
// fadeIn・fadeOut はカットごとの暗転の秒。still（止めた絵）は始めの暗転だけを外す（0 秒で止めても場面が見える）。
// 終わりの暗転は止めた絵にも掛ける（再生が終わった後も真っ黒のまま。2026-12-03 作者の指摘）
export function cutFade(id, into, left, still, fadeIn, fadeOut) {
  let f = 1;
  if (!still && fadeIn[id]) f = Math.min(f, Math.max(0, into / fadeIn[id]));
  if (fadeOut[id]) f = Math.min(f, Math.max(0, left / fadeOut[id]));
  return f * f * (3 - 2 * f);
}
