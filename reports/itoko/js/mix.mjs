// 曲と声の重ね方（純粋な関数）

// 声が鳴る間だけ曲の音量を下げる折れ線 [[時刻, 音量], ...]（時刻の順、0 秒から）
//   base: ふだんの音量、duck: 声の間の音量、attack: 声の何秒前から下げ始めるか、release: 声のあと何秒かけて戻すか
//   次の声の下げ始めが、前の声の戻り終わりより早いときは、間で戻さずに下げたままにする
export function duckCurve(voices, { base, duck, attack, release }) {
  const vs = [...voices].sort((a, b) => a.at - b.at);
  const groups = [];
  for (const v of vs) {
    const g = groups[groups.length - 1];
    if (g && v.at - attack <= g.e + release) g.e = Math.max(g.e, v.at + v.len);
    else groups.push({ a: v.at, e: v.at + v.len });
  }
  const pts = [[0, base]];
  for (const g of groups) pts.push([g.a - attack, base], [g.a, duck], [g.e, duck], [g.e + release, base]);
  // 0 秒より前に始まる下げ方は、0 秒の音量を途中の値にして切り落とす
  const v0 = pts.length > 1 && pts[1][0] < 0 ? gainAt(pts.slice(1), 0) : base;
  return [[0, v0], ...pts.slice(1).filter(([t]) => t > 0)];
}

// 折れ線の時刻 t の音量（線で補う。範囲の外は端の値）
export function gainAt(curve, t) {
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [t1, v1] = curve[i];
    if (t <= t1) {
      const [t0, v0] = curve[i - 1];
      return t1 === t0 ? v1 : v0 + (v1 - v0) * (t - t0) / (t1 - t0);
    }
  }
  return curve[curve.length - 1][1];
}
