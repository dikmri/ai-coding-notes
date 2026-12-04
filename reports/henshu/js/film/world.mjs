// 背景をコードで描く部品。道・家・電柱・踏切を 3D の位置に置き、キャラと同じカメラで 2D の平らな塗りに写す。
// 絵は (カメラ, 時刻) だけから決まる。前の状態を持たないので、書き出しでもプレーヤーでも同じ絵になる。

// ---- 小さな道具 ----
export function rng(seed) {
  let h = 2166136261 ^ seed;
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000003) / 1000003; };
}
const mix = (a, b, k) => a + (b - a) * k;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smooth = (x) => { const k = clamp01(x); return k * k * (3 - 2 * k); };
// '#rrggbb' と、lerpColor が返す 'rgb(r,g,b)' の両方を読む（前は rgb() を黒として読み、混ぜた色が暗くなっていた）
function hex(c) {
  if (c[0] !== '#') { const m = c.match(/\d+(\.\d+)?/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0]; }
  const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function lerpColor(a, b, k) { const p = hex(a), q = hex(b); return `rgb(${p.map((v, i) => Math.round(mix(v, q[i], k))).join(',')})`; }
const rgba = (c, a) => { const [r, g, b] = hex(c); return `rgba(${r},${g},${b},${a})`; };

// 3D の点 → 画面。cam = { VP, w, h }。返り値 [x, y, w（奥行き）]
function clip(VP, p) {
  const [x, y, z] = p;
  return [VP[0] * x + VP[4] * y + VP[8] * z + VP[12], VP[1] * x + VP[5] * y + VP[9] * z + VP[13], VP[2] * x + VP[6] * y + VP[10] * z + VP[14], VP[3] * x + VP[7] * y + VP[11] * z + VP[15]];
}
const NEAR = 0.06;
const toScreen = (cam, c) => [(c[0] / c[3] * 0.5 + 0.5) * cam.w, (0.5 - c[1] / c[3] * 0.5) * cam.h, c[3]];
export function project(cam, p) { const c = clip(cam.VP, p); return c[3] > NEAR ? toScreen(cam, c) : null; }
// 多角形をカメラの手前の面で切ってから写す（手前にはみ出した道や壁が裏返らないように）
export function projectPoly(cam, pts) {
  const cs = pts.map((p) => clip(cam.VP, p)), out = [];
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i], b = cs[(i + 1) % cs.length], ia = a[3] > NEAR, ib = b[3] > NEAR;
    if (ia) out.push(a);
    if (ia !== ib) { const k = (NEAR - a[3]) / (b[3] - a[3]); out.push(a.map((v, j) => v + (b[j] - v) * k)); }
  }
  return out.length >= 3 ? out.map((c) => toScreen(cam, c)) : null;
}
function fillPoly(ctx, sp, style) { if (!sp) return; ctx.beginPath(); sp.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fillStyle = style; ctx.fill(); }
// 3D の折れ線（手前の面で切る）
// カメラの手前の面をまたぐ所は、面との交点まで引く（点を捨てるだけだと、線が画面の途中で途切れる）
export function strokePath3(ctx, cam, pts, width, style) {
  ctx.beginPath(); let pen = false, prev = null;
  const cut = (a, b) => { const k = (NEAR * 1.001 - a[3]) / (b[3] - a[3]); return toScreen(cam, a.map((v, j) => v + (b[j] - v) * k)); };
  for (let i = 0; i < pts.length; i++) {
    const c = clip(cam.VP, pts[i]), inside = c[3] > NEAR;
    if (inside) {
      if (!pen && prev) { const [x, y] = cut(c, prev); ctx.moveTo(x, y); pen = true; }
      const [x, y] = toScreen(cam, c); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true;
    } else if (pen) { const [x, y] = cut(prev, c); ctx.lineTo(x, y); pen = false; }
    prev = c;
  }
  ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke();
}
// 画面の上での太さ: 世界の大きさ r（m）を奥行き w で割る
const px = (cam, r, w) => r * cam.focal / w;

// ---- 色の組（時間帯） ----
export const PALETTES = {
  dusk: {
    sky: ['#26335f', '#5a4f8f', '#b06a8e', '#f19a6c', '#ffd49a'], sun: '#fff1c8', glow: '#ffb070',
    // 太陽に背を向けた側の空: 上は青紫、地平線の少し上に桃色の帯、地平線のすぐ上は地球の影の青い帯
    skyAway: ['#212a55', '#3f457f', '#7d6698', '#cf98a6', '#7b78a6'],
    cloudLit: '#ffc590', cloudMid: '#c9879a', cloudShade: '#6c5a8c',
    far: '#4a3e66', farWin: '#ffcf86', wall: ['#e0a98d', '#c99286', '#b98a9a', '#d9b49a', '#a99cb6'], wallShade: '#6f5a82', roof: '#3f3557', block: '#b9a3a9',
    road: '#5c5270', roadLit: '#8a6f7f', line: '#efd9c8', walk: '#7a6a86', pole: '#2b2238', wire: '#241c30', glowWin: '#ffd88f',
    leafShade: '#363a5a', leaf: '#4d5f66', leafLit: '#8e9a6e', castShadow: 'rgba(46,28,82,0.42)',
    tint: [1.0, 0.9, 0.84], rim: [1.0, 0.62, 0.38], light: [-0.25, 0.55, 0.8],
  },
  night: {
    sky: ['#070b24', '#111a45', '#233064', '#3a3f78', '#5a4f86'], sun: '#dfe6ff', glow: '#7e8fd6',
    cloudLit: '#5b628f', cloudMid: '#3a4073', cloudShade: '#1e2350',
    far: '#151a38', farWin: '#ffd27a', wall: ['#4a4c78', '#45487a', '#504a7a'], wallShade: '#23264a', roof: '#151834', block: '#3d3f68',
    road: '#262a4a', roadLit: '#3a3d66', line: '#b8bfe0', walk: '#2f3358', pole: '#0d1028', wire: '#0a0c20', glowWin: '#ffcf70',
    leafShade: '#121632', leaf: '#1d2643', leafLit: '#2b3656',
    // 人物の色の掛け率。0.56・0.6・0.86 では白い上着が夜の壁よりずっと明るく、人物が背景から浮いた（点検 5 回目）
    tint: [0.46, 0.5, 0.78], rim: [0.55, 0.65, 1.0], light: [0.3, 0.7, -0.4],
    sunGlow: 0.3,   // 月の光の輪の半径（画面の高さに対する割合）。夕方の太陽の 0.55 のままでは、月が家に隠れたときに大きな輪だけが空に残った
  },
};

// ---- 空 ----
// 地平線の高さ: カメラの前方、目の高さで十分遠い点を写した y
export function horizonY(cam) {
  const f = [cam.at[0] - cam.eye[0], 0, cam.at[2] - cam.eye[2]], l = Math.hypot(f[0], f[2]) || 1;
  const p = project(cam, [cam.eye[0] + f[0] / l * 4000, cam.eye[1], cam.eye[2] + f[2] / l * 4000]);
  return p ? p[1] : cam.h * 0.5;
}
function dirToScreen(cam, d, dist = 3000) { return project(cam, [cam.eye[0] + d[0] * dist, cam.eye[1] + d[1] * dist, cam.eye[2] + d[2] * dist]); }

// カメラが太陽に背を向けている度合い（0〜1）。水平の向きだけで見る
export function awayFromSun(cam, sunDir) {
  const f = [cam.at[0] - cam.eye[0], cam.at[2] - cam.eye[2]], fl = Math.hypot(f[0], f[1]) || 1, sl = Math.hypot(sunDir[0], sunDir[2]) || 1;
  return smooth(-(f[0] * sunDir[0] + f[1] * sunDir[2]) / (fl * sl) + 0.2);
}
export function drawSky(ctx, cam, P, o = {}) {
  const hy = horizonY(cam), { w, h } = cam;
  const g = ctx.createLinearGradient(0, Math.min(hy - h * 1.1, -10), 0, hy + 2);
  const away = P.skyAway ? awayFromSun(cam, o.sunDir || [0.25, 0.06, 1]) : 0;
  P.sky.forEach((c, i) => g.addColorStop(i / (P.sky.length - 1), away > 0 ? lerpColor(c, P.skyAway[i], away) : c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // 太陽（夕方）か月（夜）
  const sd = o.sunDir || [0.25, 0.06, 1], sl = Math.hypot(...sd), sp = dirToScreen(cam, sd.map((v) => v / sl));
  if (sp) {
    const R = h * (o.sunGlow ?? 0.55);
    const rg = ctx.createRadialGradient(sp[0], sp[1], 0, sp[0], sp[1], R);
    rg.addColorStop(0, rgba(P.sun, 0.95)); rg.addColorStop(0.08, rgba(P.glow, 0.7)); rg.addColorStop(0.35, rgba(P.glow, 0.22)); rg.addColorStop(1, rgba(P.glow, 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = P.sun; ctx.beginPath(); ctx.arc(sp[0], sp[1], h * 0.028, 0, Math.PI * 2); ctx.fill();
  }
  if (o.stars) drawStars(ctx, cam, o.stars, o.t || 0);
  drawClouds(ctx, cam, P, sp, o);
}

function drawStars(ctx, cam, amount, t) {
  const r = rng(77);
  for (let i = 0; i < 900; i++) {
    const az = r() * Math.PI * 2, el = Math.asin(r()) * 0.9 + 0.04, d = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
    const s = r(), tw = 0.6 + 0.4 * Math.sin(t * (1 + s * 3) + i);
    if (s > amount) continue;
    const p = dirToScreen(cam, d); if (!p || p[0] < -5 || p[0] > cam.w + 5 || p[1] < -5 || p[1] > cam.h) continue;
    const big = s < amount * 0.06;
    // 小さい星は、縮小して見ても消えないように半径 1.2 画素・濃さ 0.7 にする（0.9 画素・0.55 では一覧の絵でほぼ見えなかった）
    ctx.fillStyle = `rgba(235,240,255,${(big ? 0.95 : 0.7) * tw})`;
    ctx.beginPath(); ctx.arc(p[0], p[1], (big ? 1.7 : 1.2) * cam.h / 1080, 0, Math.PI * 2); ctx.fill();
    if (big) { ctx.fillStyle = `rgba(200,215,255,${0.18 * tw})`; ctx.beginPath(); ctx.arc(p[0], p[1], 6 * cam.h / 1080, 0, Math.PI * 2); ctx.fill(); }
  }
}

// 雲: 横に長い塊を、陰・中間・日の当たる縁の 3 色の丸の重ねで描く（アニメの夕焼けの雲の塗り分け）
// 雲の形（向き・長さ・厚さ・丸ごとの乱数）は、雲ごとの乱数でカメラに依らずに決める。
// 画面に写らない雲を飛ばしても、ほかの雲の形は変わらない。丸の数もカメラで変わらないので、コマの間で雲が飛ばない
function cloudShape(seed, i) {
  const r = rng(seed * 101 + i * 7919 + 1);
  const az = (r() - 0.5) * 2.2, el = 0.05 + r() * 0.22, len = 0.18 + r() * 0.35, thick = 0.012 + r() * 0.02;
  const k = Math.min(48, Math.max(5, Math.round(len / (thick * 1.12))));
  const puffs = [];
  for (let j = 0; j < k; j++) puffs.push({ jx: r(), jy: r(), js: r(), top: r() < 0.55, tx: r(), ty: r(), ts: r() });
  return { az, el, len, thick, puffs };
}

function drawClouds(ctx, cam, P, sun, o) {
  const seed = o.cloudSeed ?? 11, drift = (o.t || 0) * 0.004;
  const n = o.clouds ?? 9;
  for (let i = 0; i < n; i++) {
    const s = cloudShape(seed, i), az = s.az + (o.cloudAz ?? 0) + drift, H = s.thick * cam.focal * 1.6, k = s.puffs.length;
    // 丸の中心は、空の向きの上で端から端へ並べ、1 つずつ画面に写す（画面の上で 2 点の間を割ると、
    // 端がカメラの真横に近い雲で座標が極端に大きくなる）
    const puffs = [];
    // base: 雲の底の線。ふくらみを足す前の位置のうち、いちばん下。画面の外で捨てる丸も含めて決めるので、コマの間で動かない
    let base = -Infinity, mid = null;
    for (let j = 0; j < k; j++) {
      const u = j / (k - 1), bulge = Math.sin(u * Math.PI), q = s.puffs[j], a = az + s.len * u;
      const p = dirToScreen(cam, [Math.sin(a) * Math.cos(s.el), Math.sin(s.el), Math.cos(a) * Math.cos(s.el)]);
      if (!p) continue;
      base = Math.max(base, p[1]);
      const x = p[0] + (q.jx - 0.5) * H * 0.5, y = p[1] - bulge * H * (0.25 + q.jy * 0.5);
      const rr = H * (0.32 + bulge * 0.85) * (0.55 + q.js * 0.9);
      if (x < -4 * H || x > cam.w + 4 * H || y < -4 * H || y > cam.h + 4 * H) continue;
      puffs.push([x, y, rr]);
      if (j === Math.floor(k / 2)) mid = p;
      if (bulge > 0.45 && q.top) puffs.push([x + (q.tx - 0.5) * rr, y - rr * (0.6 + q.ty * 0.3), rr * (0.45 + q.ts * 0.3)]);
    }
    if (!puffs.length) continue;
    const toSun = sun && mid ? Math.sign(sun[1] - mid[1]) || 1 : 1;
    const layer = (dy, rs, col) => { ctx.fillStyle = col; ctx.beginPath(); for (const [x, y, rr] of puffs) { ctx.moveTo(x + rr * rs, y + dy); ctx.arc(x, y + dy, rr * rs, 0, Math.PI * 2); } ctx.fill(); };
    // 底を水平に切る（積雲は底が平らで、盛り上がるのは上だけ）。前は底に帯を重ねたが、
    // 真ん中の大きな丸が帯より下へはみ出し、雲の途中に横棒が通って見えた
    ctx.save(); ctx.beginPath(); ctx.rect(-cam.w, -cam.h * 4, cam.w * 3, base + H * 0.12 + cam.h * 4); ctx.clip();
    layer(0, 1, P.cloudShade);
    layer(toSun * -H * 0.18, 0.86, P.cloudMid);
    layer(toSun * -H * 0.34, 0.62, P.cloudLit);
    ctx.restore();
  }
}

// ---- 地面と物 ----
// 物は { kind, ... } の配列。奥から手前へ並べて描く
function depthOf(cam, p) { const c = clip(cam.VP, p); return c[3]; }

function drawBox(ctx, cam, P, b) {
  // b: { x0, x1, z0, z1, hgt, roof, roofType（'gable' か 'flat'）, wall, win }
  // 陸屋根（flat）の家は、壁を 0.4 m 立ち上げて縁（パラペット）にし、切妻の屋根を描かない
  const { x0, x1, z0, z1, hgt } = b, flat = b.roofType === 'flat', y = flat ? hgt + 0.4 : hgt;
  const faces = [
    { pts: [[x0, 0, z1], [x1, 0, z1], [x1, y, z1], [x0, y, z1]], n: [0, 0, 1] },
    { pts: [[x1, 0, z0], [x0, 0, z0], [x0, y, z0], [x1, y, z0]], n: [0, 0, -1] },
    { pts: [[x0, 0, z0], [x0, 0, z1], [x0, y, z1], [x0, y, z0]], n: [-1, 0, 0] },
    { pts: [[x1, 0, z1], [x1, 0, z0], [x1, y, z0], [x1, y, z1]], n: [1, 0, 0] },
  ];
  const L = P.light;
  for (const f of faces) {
    const c = f.pts[0], v = [cam.eye[0] - c[0], cam.eye[1] - c[1], cam.eye[2] - c[2]];
    if (v[0] * f.n[0] + v[1] * f.n[1] + v[2] * f.n[2] <= 0) continue;
    const lit = clamp01(f.n[0] * L[0] + f.n[2] * L[2]), wallCol = lerpColor(P.wallShade, b.wall, 0.25 + lit * 0.75);
    fillPoly(ctx, projectPoly(cam, f.pts), wallCol);
    // 面の上の細部: 軒の下の影、2 階の床の帯、雨どい。面から少しだけ浮かせて描く
    const off = (p, d = 0.012) => [p[0] + f.n[0] * d, p[1], p[2] + f.n[2] * d];
    const [a0, a1] = [f.pts[0], f.pts[1]], band = (y0, y1, col) => fillPoly(ctx, projectPoly(cam, [off([a0[0], y0, a0[2]]), off([a1[0], y0, a1[2]]), off([a1[0], y1, a1[2]]), off([a0[0], y1, a0[2]])]), col);
    if (flat) { band(y - 0.12, y, lerpColor(wallCol, '#ffffff', 0.2)); band(y - 0.5, y - 0.4, lerpColor(wallCol, P.wallShade, 0.3)); }
    else band(y - 0.45, y, lerpColor(wallCol, P.wallShade, 0.55));
    if (y > 4.2) band(2.95, 3.08, lerpColor(wallCol, P.wallShade, 0.35));
    const gx = [a0[0] + (a1[0] - a0[0]) * 0.03, a0[2] + (a1[2] - a0[2]) * 0.03];
    strokePath3(ctx, cam, [off([gx[0], 0, gx[1]], 0.05), off([gx[0], y - 0.2, gx[1]], 0.05)], Math.max(1, px(cam, 0.07, depthOf(cam, a0))), lerpColor(P.wallShade, '#000000', 0.2));
    // 窓（灯りの付いた窓は暖色）。引き違いの窓: 枠、真ん中の縦の桟、片側のカーテン、下の手すり
    if (b.win) for (const wv of b.win) if (wv.face === f.n.join()) drawWindow(ctx, cam, P, wv, f.n, wallCol);
  }
  if (b.ac) drawAC(ctx, cam, P, b.ac);
  if (flat) {
    if (cam.eye[1] > y) fillPoly(ctx, projectPoly(cam, [[x0, y - 0.3, z0], [x1, y - 0.3, z0], [x1, y - 0.3, z1], [x0, y - 0.3, z1]]), lerpColor(P.roof, P.wallShade, 0.4));
    return;
  }
  // 屋根（切妻: 棟は z 方向）
  const ry = y + b.roof, mx = (x0 + x1) / 2, e = 0.35;
  const rl = [[x0 - e, y - 0.1, z0 - e], [mx, ry, z0 - e], [mx, ry, z1 + e], [x0 - e, y - 0.1, z1 + e]];
  const rr = [[mx, ry, z0 - e], [x1 + e, y - 0.1, z0 - e], [x1 + e, y - 0.1, z1 + e], [mx, ry, z1 + e]];
  const gable = (z) => [[x0, y, z], [mx, ry, z], [x1, y, z]];
  const zNear = Math.abs(cam.eye[2] - z0) < Math.abs(cam.eye[2] - z1) ? z0 : z1;
  fillPoly(ctx, projectPoly(cam, gable(zNear)), lerpColor(P.wallShade, b.wall, 0.45));
  const lx = cam.eye[0] < mx;
  fillPoly(ctx, projectPoly(cam, lx ? rr : rl), lerpColor(P.roof, '#000000', 0.15));
  fillPoly(ctx, projectPoly(cam, lx ? rl : rr), P.roof);
}

// 窓 1 枚。wv.pts は面に沿った 4 隅（左下・右下・右上・左上）、n は面の向き
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
function drawWindow(ctx, cam, P, wv, n, wallCol) {
  const [p0, p1, p2, p3] = wv.pts, d = sub3(p1, p0), l = Math.hypot(d[0], d[2]) || 1, u = [d[0] / l, 0, d[2] / l];
  const out = (p, k) => [p[0] + n[0] * k, p[1], p[2] + n[2] * k];
  const grow = (p, du, dv, k) => out([p[0] + u[0] * du, p[1] + dv, p[2] + u[2] * du], k);
  const depth = depthOf(cam, p0), frameCol = lerpColor(wallCol, '#000000', 0.42), e = 0.07;
  if (depth > 90) { fillPoly(ctx, projectPoly(cam, wv.pts.map((p) => out(p, 0.01))), wv.lit ? P.glowWin : frameCol); return; }
  fillPoly(ctx, projectPoly(cam, [grow(p0, -e, -e, 0.008), grow(p1, e, -e, 0.008), grow(p2, e, e, 0.008), grow(p3, -e, e, 0.008)]), frameCol);
  const glass = wv.lit ? P.glowWin : lerpColor(P.wallShade, '#000000', 0.22);
  fillPoly(ctx, projectPoly(cam, wv.pts.map((p) => out(p, 0.012))), glass);
  if (wv.lit) {
    // カーテン（片側に寄せた布）と、桟の影
    const k = wv.curtain ?? 0.3, side = wv.curtainRight;
    const c0 = side ? 1 - k : 0, c1 = side ? 1 : k;
    fillPoly(ctx, projectPoly(cam, [out(lerp3(p0, p1, c0), 0.014), out(lerp3(p0, p1, c1), 0.014), out(lerp3(p3, p2, c1), 0.014), out(lerp3(p3, p2, c0), 0.014)]), lerpColor(P.glowWin, '#b0604a', 0.38));
  } else {
    // 空の映り込み: 斜めの明るい帯
    fillPoly(ctx, projectPoly(cam, [out(lerp3(p0, p1, 0.12), 0.014), out(lerp3(p0, p1, 0.32), 0.014), out(lerp3(p3, p2, 0.62), 0.014), out(lerp3(p3, p2, 0.42), 0.014)]), lerpColor(glass, P.sky[3], 0.32));
  }
  const lw = Math.max(1, px(cam, 0.035, depth));
  strokePath3(ctx, cam, [out(lerp3(p0, p1, 0.5), 0.016), out(lerp3(p3, p2, 0.5), 0.016)], lw, frameCol);
  // 窓台（下の明るい縁）
  fillPoly(ctx, projectPoly(cam, [grow(p0, -e * 1.4, -e, 0.03), grow(p1, e * 1.4, -e, 0.03), grow(p1, e * 1.4, -e - 0.06, 0.03), grow(p0, -e * 1.4, -e - 0.06, 0.03)]), lerpColor(wallCol, '#ffffff', 0.25));
  if (wv.rail) {
    // 2 階の窓の前の手すり（面から 0.35 m 出す）
    const r0 = grow(p0, -0.15, -0.12, 0.35), r1 = grow(p1, 0.15, -0.12, 0.35), top = 0.62;
    const q = [r0, r1, [r1[0], r1[1] + top, r1[2]], [r0[0], r0[1] + top, r0[2]]];
    fillPoly(ctx, projectPoly(cam, q), `rgba(40,30,55,0.22)`);
    strokePath3(ctx, cam, [q[3], q[2]], Math.max(1, px(cam, 0.05, depth)), frameCol);
    strokePath3(ctx, cam, [q[0], q[1]], Math.max(1, px(cam, 0.04, depth)), frameCol);
    for (let k = 0; k <= 8; k++) { const a = lerp3(q[0], q[1], k / 8), b = lerp3(q[3], q[2], k / 8); strokePath3(ctx, cam, [a, b], Math.max(0.8, px(cam, 0.02, depth)), frameCol); }
  }
}
// 室外機（家の壁ぎわの地面に置いた箱と、丸い羽根の窓）
function drawAC(ctx, cam, P, a) {
  const { x, z, n } = a, w = 0.8, h = 0.62, dd = 0.3;
  const u = [-n[2], 0, n[0]], fx = x + n[0] * dd, fz = z + n[2] * dd;
  const c = (du, y, k = 0) => [fx + u[0] * du + n[0] * k, y, fz + u[2] * du + n[2] * k];
  const depth = depthOf(cam, [fx, 0.3, fz]); if (depth < 0.3 || depth > 60) return;
  const body = lerpColor(P.wallShade, '#e9e5ec', 0.55);
  fillPoly(ctx, projectPoly(cam, [c(-w / 2, 0), c(w / 2, 0), c(w / 2, h), c(-w / 2, h)]), body);
  fillPoly(ctx, projectPoly(cam, [c(-w / 2, h), c(w / 2, h), [fx + u[0] * w / 2 - n[0] * dd, h, fz + u[2] * w / 2 - n[2] * dd], [fx - u[0] * w / 2 - n[0] * dd, h, fz - u[2] * w / 2 - n[2] * dd]]), lerpColor(body, '#ffffff', 0.2));
  const fc = project(cam, c(-w * 0.12, h / 2, 0.01)); if (!fc) return;
  const r = px(cam, 0.22, fc[2]);
  ctx.fillStyle = lerpColor(P.wallShade, '#000000', 0.35); ctx.beginPath(); ctx.ellipse(fc[0], fc[1], r * Math.max(0.25, Math.abs(n[2] * (cam.eye[2] - fz) + n[0] * (cam.eye[0] - fx)) / (Math.hypot(cam.eye[0] - fx, cam.eye[2] - fz) || 1)), r, 0, 0, Math.PI * 2); ctx.fill();
}
// ブロック塀: 道の側の面と上の笠木。近いときだけ目地を描く
function drawBlockWall(ctx, cam, P, b) {
  const { x, z0, z1, hgt } = b, nx = b.side > 0 ? -1 : 1, depth = depthOf(cam, b.at);
  const face = [[x, 0, z0], [x, 0, z1], [x, hgt, z1], [x, hgt, z0]];
  const toward = (cam.eye[0] - x) * nx > 0;
  const base = P.block, dark = lerpColor(base, P.wallShade, 0.6);
  if (toward) fillPoly(ctx, projectPoly(cam, face), base);
  // 笠木（上の面と、少し暗い縁）
  const t = 0.12, cap = [[x - t, hgt, z0], [x + t, hgt, z0], [x + t, hgt, z1], [x - t, hgt, z1]];
  if (cam.eye[1] > hgt) fillPoly(ctx, projectPoly(cam, cap), lerpColor(base, '#ffffff', 0.18));
  fillPoly(ctx, projectPoly(cam, [[x + nx * 0.02, hgt - 0.07, z0], [x + nx * 0.02, hgt - 0.07, z1], [x + nx * 0.02, hgt, z1], [x + nx * 0.02, hgt, z0]]), dark);
  if (!toward) return;
  // 端の小口
  const zEnd = Math.abs(cam.eye[2] - z0) < Math.abs(cam.eye[2] - z1) ? z0 : z1;
  fillPoly(ctx, projectPoly(cam, [[x - t, 0, zEnd], [x + t, 0, zEnd], [x + t, hgt, zEnd], [x - t, hgt, zEnd]]), lerpColor(base, P.wallShade, 0.3));
  if (depth > 26) return;
  const lw = Math.max(0.7, px(cam, 0.012, depth)), xf = x + nx * 0.01, joint = lerpColor(base, P.wallShade, 0.42);
  for (let y = 0.2; y < hgt - 0.05; y += 0.2) strokePath3(ctx, cam, [[xf, y, z0], [xf, y, z1]], lw, joint);
  for (let row = 0, y = 0; y < hgt - 0.05; row++, y += 0.2) for (let z = z0 + (row % 2 ? 0.2 : 0.4); z < z1 - 0.05; z += 0.4) strokePath3(ctx, cam, [[xf, y, z], [xf, Math.min(hgt - 0.07, y + 0.2), z]], lw, joint);
}
// 自動販売機: 道に向いた明るい面に、飲み物の見本の列。足元が明るくなる
function drawVending(ctx, cam, P, v, night) {
  const { x, z } = v, nx = v.face, W = 1.0, D = 0.75, H = 1.85;
  const fx = x + nx * D / 2, za = z - W / 2, zb = z + W / 2, bx = x - nx * D / 2;
  const depth = depthOf(cam, [fx, 1, z]); if (depth < 0.3) return;
  // 足元の明るさ（地面）
  const g0 = project(cam, [fx + nx * 0.8, 0.01, z]);
  // 夕方はまだ外が明るいので、足元の明かりは小さく薄くする（大きいと、通る人の影の周りの明るい輪に見える）
  if (g0) { const R = px(cam, night ? 2.6 : 0.9, g0[2]), g = ctx.createRadialGradient(g0[0], g0[1], 0, g0[0], g0[1], R); g.addColorStop(0, `rgba(220,240,255,${night ? 0.4 : 0.07})`); g.addColorStop(1, 'rgba(220,240,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(g0[0], g0[1], R, R * 0.35, 0, 0, Math.PI * 2); ctx.fill(); }
  const body = lerpColor(P.wallShade, '#f2f2f6', 0.62);
  // 横の面と上の面
  const sz = Math.abs(cam.eye[2] - za) < Math.abs(cam.eye[2] - zb) ? za : zb;
  fillPoly(ctx, projectPoly(cam, [[bx, 0, sz], [fx, 0, sz], [fx, H, sz], [bx, H, sz]]), lerpColor(body, P.wallShade, 0.45));
  if (cam.eye[1] > H) fillPoly(ctx, projectPoly(cam, [[bx, H, za], [fx, H, za], [fx, H, zb], [bx, H, zb]]), lerpColor(body, '#ffffff', 0.15));
  if ((cam.eye[0] - fx) * nx <= 0) return;
  const F = (zz, y, k = 0.01) => [fx + nx * k, y, zz];
  fillPoly(ctx, projectPoly(cam, [F(za, 0, 0), F(zb, 0, 0), F(zb, H, 0), F(za, H, 0)]), body);
  // 見本の窓（明るい）と、3 段の飲み物
  const glow = night ? '#eaf6ff' : '#dfeaf2';
  fillPoly(ctx, projectPoly(cam, [F(za + 0.08, 0.95), F(zb - 0.08, 0.95), F(zb - 0.08, 1.75), F(za + 0.08, 1.75)]), glow);
  const cols = ['#d9534a', '#3f7fd0', '#e8a23b', '#3aa56a', '#f4f0e6', '#7a4fb0', '#d9534a'];
  for (let row = 0; row < 3; row++) for (let k = 0; k < 7; k++) {
    const zz = za + 0.14 + k * (W - 0.28) / 6.5, y0 = 1.0 + row * 0.25;
    fillPoly(ctx, projectPoly(cam, [F(zz, y0, 0.012), F(zz + 0.07, y0, 0.012), F(zz + 0.07, y0 + 0.16, 0.012), F(zz, y0 + 0.16, 0.012)]), cols[(k + row * 3) % cols.length]);
  }
  // 押しボタンの帯、お金を入れる所、取り出し口
  fillPoly(ctx, projectPoly(cam, [F(za + 0.08, 0.86), F(zb - 0.08, 0.86), F(zb - 0.08, 0.92), F(za + 0.08, 0.92)]), lerpColor(body, '#3a3550', 0.5));
  fillPoly(ctx, projectPoly(cam, [F(za + 0.12, 0.12), F(zb - 0.12, 0.12), F(zb - 0.12, 0.34), F(za + 0.12, 0.34)]), '#1d1a24');
  fillPoly(ctx, projectPoly(cam, [F(zb - 0.2, 0.55), F(zb - 0.12, 0.55), F(zb - 0.12, 0.75), F(zb - 0.2, 0.75)]), lerpColor(body, '#3a3550', 0.55));
  if (night || depth < 30) { const c = project(cam, F(z, 1.35, 0.02)); if (c) { const R = px(cam, 1.1, c[2]), g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], R); g.addColorStop(0, `rgba(230,245,255,${night ? 0.35 : 0.12})`); g.addColorStop(1, 'rgba(230,245,255,0)'); ctx.fillStyle = g; ctx.fillRect(c[0] - R, c[1] - R, R * 2, R * 2); } }
}

function drawPole(ctx, cam, P, p) {
  const top = [p.x, p.h, p.z], base = [p.x, 0, p.z], a = project(cam, base), b = project(cam, top);
  if (!a || !b) return;
  const wa = px(cam, 0.16, a[2]), wb = px(cam, 0.12, b[2]);
  ctx.fillStyle = P.pole; ctx.beginPath(); ctx.moveTo(a[0] - wa, a[1]); ctx.lineTo(a[0] + wa, a[1]); ctx.lineTo(b[0] + wb, b[1]); ctx.lineTo(b[0] - wb, b[1]); ctx.closePath(); ctx.fill();
  // 腕木と碍子
  for (const [dy, half] of [[-0.35, 0.9], [-1.0, 0.7]]) strokePath3(ctx, cam, [[p.x - half, p.h + dy, p.z], [p.x + half, p.h + dy, p.z]], Math.max(1, px(cam, 0.1, b[2])), P.pole);
  // 変圧器（ある電柱だけ）
  if (p.trans) { const c = project(cam, [p.x + 0.25, p.h - 2.2, p.z]); if (c) { const s = px(cam, 0.34, c[2]); ctx.fillStyle = P.pole; ctx.fillRect(c[0] - s * 0.6, c[1] - s, s * 1.2, s * 2); } }
}
// 電線（たるみ = 放物線）
// hidden(点) が true の所は描かない（電車の向こうを通る部分。電線は物を全部描いた後に描くため、隠れる所を自分で抜く）
function drawWires(ctx, cam, P, poles, hidden = null) {
  for (let i = 0; i + 1 < poles.length; i++) {
    const a = poles[i], b = poles[i + 1];
    for (const [dy, dx] of [[-0.35, -0.75], [-0.35, 0.75], [-0.35, 0], [-1.0, -0.6], [-1.0, 0.6]]) {
      const pts = [];
      for (let k = 0; k <= 48; k++) { const u = k / 48; pts.push([mix(a.x, b.x, u) + dx, mix(a.h, b.h, u) + dy - Math.sin(u * Math.PI) * 0.55, mix(a.z, b.z, u)]); }
      const mid = project(cam, pts[24]); if (!mid) continue;
      const w = Math.max(0.8, px(cam, 0.025, mid[2]));
      if (!hidden) { strokePath3(ctx, cam, pts, w, P.wire); continue; }
      let run = [];
      for (const q of pts) { if (hidden(q)) { if (run.length > 1) strokePath3(ctx, cam, run, w, P.wire); run = []; } else run.push(q); }
      if (run.length > 1) strokePath3(ctx, cam, run, w, P.wire);
    }
  }
}
// 電車の側面（カメラの側の面）に隠れる点か。カメラから点への線が、その面の電車の範囲を通れば隠れる
export function trainOccluder(cam, head) {
  const tail = head + TRAIN.cars * (TRAIN.len + TRAIN.gap) - TRAIN.gap, e = cam.eye;
  const nz = e[2] > CROSS_Z ? CROSS_Z + TRAIN.w / 2 : CROSS_Z - TRAIN.w / 2;
  return (q) => {
    if ((q[2] - nz) * (e[2] - nz) >= 0) return false;
    const k = (nz - e[2]) / (q[2] - e[2]), x = e[0] + k * (q[0] - e[0]), y = e[1] + k * (q[1] - e[1]);
    return y < TRAIN.h && x > head && x < tail;
  };
}

// 踏切の警報機。active なら 2 つの赤い灯が 1 秒に 2 回ずつ交互に光る
function drawCrossingSignal(ctx, cam, P, s, t) {
  const base = project(cam, [s.x, 0, s.z]), top = project(cam, [s.x, 3.6, s.z]); if (!base || !top) return;
  const w = px(cam, 0.07, base[2]);
  ctx.fillStyle = '#1d1a24'; ctx.fillRect(base[0] - w, top[1], w * 2, base[1] - top[1]);
  // ×印（黄と黒の縞）
  const c = project(cam, [s.x, 3.25, s.z]), R = px(cam, 0.55, c[2]), th = px(cam, 0.12, c[2]);
  for (const ang of [Math.PI / 4, -Math.PI / 4]) {
    ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(ang);
    ctx.fillStyle = '#f2c94c'; ctx.fillRect(-R, -th, R * 2, th * 2);
    ctx.fillStyle = '#1d1a24'; for (let k = -3; k <= 3; k += 2) ctx.fillRect(k * R / 4 - R / 16, -th, R / 8, th * 2);
    ctx.restore();
  }
  // 灯の箱と灯
  const lc = project(cam, [s.x, 2.45, s.z]), sp = px(cam, 0.3, lc[2]), rr = px(cam, 0.13, lc[2]);
  ctx.fillStyle = '#1d1a24'; ctx.fillRect(lc[0] - sp * 1.6, lc[1] - rr * 1.6, sp * 3.2, rr * 3.2);
  const phase = Math.floor(t * (s.rate ?? 2.2)) % 2;   // rate: 1 秒あたりの点滅の切り替え（OP では曲の拍に合わせる）
  [-1, 1].forEach((side, k) => {
    const on = s.active && phase === k, x = lc[0] + side * sp;
    ctx.fillStyle = on ? '#ff4a3a' : '#5a1f24'; ctx.beginPath(); ctx.arc(x, lc[1], rr, 0, Math.PI * 2); ctx.fill();
    if (on) { const g = ctx.createRadialGradient(x, lc[1], 0, x, lc[1], rr * 7); g.addColorStop(0, 'rgba(255,90,60,0.55)'); g.addColorStop(1, 'rgba(255,90,60,0)'); ctx.fillStyle = g; ctx.fillRect(x - rr * 7, lc[1] - rr * 7, rr * 14, rr * 14); }
  });
}

// 遮断機: 鳴り始めから 1.5 秒かけて竿が下りる。竿は黄と黒の縞
function drawGate(ctx, cam, P, g, down) {
  const pivot = [g.x, 1.0, g.z], ang = (1 - down) * Math.PI / 2 * 0.98, L = 3.6;
  const tip = [g.x + g.dir * Math.cos(ang) * L, 1.0 + Math.sin(ang) * L, g.z];
  const b = project(cam, [g.x, 0, g.z]), pv = project(cam, pivot); if (!b || !pv) return;
  ctx.fillStyle = '#1d1a24'; const w = px(cam, 0.12, b[2]); ctx.fillRect(b[0] - w, pv[1] - w, w * 2, b[1] - pv[1] + w);
  const segs = 10;
  for (let k = 0; k < segs; k++) {
    const u0 = k / segs, u1 = (k + 1) / segs;
    const p0 = pivot.map((v, i) => v + (tip[i] - v) * u0), p1 = pivot.map((v, i) => v + (tip[i] - v) * u1);
    const a = project(cam, p0); if (!a) continue;
    strokePath3(ctx, cam, [p0, p1], Math.max(1.2, px(cam, 0.07, a[2])), k % 2 ? '#1d1a24' : '#f2c94c');
  }
}

// 電車: 4 両。前の端の x を head、走る向きは -x。車体はクリーム色に帯、窓は灯りの色
// 寸法は日本の通勤電車に寄せる: 車体の裾はレールの上 0.95 m、屋根 4.0 m、幅 2.9 m、車輪の直径 0.86 m、レールの間 1.07 m
export const TRAIN = { cars: 4, len: 19.5, gap: 0.6, h: 4.0, floor: 0.95, w: 2.9, gauge: 1.07, speed: 22 };
const RAIL_Y = 0.15;
// 縦の円板（車輪・前照灯）を、面に沿った多角形で描く。画面の円で描くと、斜めから見たときに浮いて見える
function discYZ(cx, cy, z, r, n = 16) { const pts = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]); } return pts; }
function discZY(x, cy, cz, r, n = 16) { const pts = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; pts.push([x, cy + Math.sin(a) * r, cz + Math.cos(a) * r]); } return pts; }
function drawTrainCar(ctx, cam, P, x0, x1, zc, night, seeThrough, k) {
  const z0 = zc - TRAIN.w / 2, z1 = zc + TRAIN.w / 2, y0 = TRAIN.floor, y1 = TRAIN.h;
  const s = cam.eye[2] > zc ? 1 : -1, near = s > 0 ? z1 : z0, nrm = s > 0 ? '0,0,1' : '0,0,-1';
  const side = [[x0, y0, near], [x1, y0, near], [x1, y1, near], [x0, y1, near]];
  const body = night ? '#9aa0bf' : '#ecdcc8', stripe = '#d0574a', shade = lerpColor(body, P.wallShade, 0.55), dark = '#1d1a24';
  const dz = s * 0.01, depth = Math.max(1, depthOf(cam, [(x0 + x1) / 2, 2, near]));
  const thin = (r) => Math.max(1, px(cam, r, depth));
  const under = lerpColor(dark, P.wallShade, 0.4), steel = lerpColor(P.line, P.glow, 0.3);
  // 床下: 台車の間の機器箱（車体の側面より奥）
  for (const [a, b] of [[x0 + 5.0, x0 + 8.6], [x0 + 9.2, x1 - 6.4], [x1 - 6.0, x1 - 5.0]]) fillPoly(ctx, projectPoly(cam, [[a, 0.5, zc + s * 1.15], [b, 0.5, zc + s * 1.15], [b, y0, zc + s * 1.15], [a, y0, zc + s * 1.15]]), under);
  // 台車: 車輪 2 つ（手前のレールの上）と、その外の台枠・軸箱
  for (const bx of [x0 + 2.7, x1 - 2.7]) {
    const zr = zc + s * TRAIN.gauge / 2, zf = zc + s * 0.95;
    // 車輪: 外周（踏面）を明るい鉄の色、内側を暗く、真ん中に軸。2 つの車輪が台枠に埋もれず、別々の輪に見えるようにする
    for (const wx of [bx - 1.05, bx + 1.05]) {
      // 望遠で大きく写るので 40 角形にする（16 角形では角が見えた）
      fillPoly(ctx, projectPoly(cam, discYZ(wx, RAIL_Y + 0.43, zr, 0.43, 40)), lerpColor(under, steel, 0.45));
      fillPoly(ctx, projectPoly(cam, discYZ(wx, RAIL_Y + 0.43, zr + s * 0.01, 0.37, 40)), dark);
      fillPoly(ctx, projectPoly(cam, discYZ(wx, RAIL_Y + 0.43, zr + s * 0.02, 0.12, 10)), lerpColor(under, steel, 0.6));
    }
    fillPoly(ctx, projectPoly(cam, [[bx - 1.5, 0.44, zf], [bx + 1.5, 0.44, zf], [bx + 1.5, 0.74, zf], [bx - 1.5, 0.74, zf]]), under);
    strokePath3(ctx, cam, [[bx - 1.5, 0.74, zf + s * 0.01], [bx + 1.5, 0.74, zf + s * 0.01]], thin(0.03), lerpColor(under, steel, 0.4));
    fillPoly(ctx, projectPoly(cam, [[bx - 0.5, 0.74, zf], [bx + 0.5, 0.74, zf], [bx + 0.5, y0, zf], [bx - 0.5, y0, zf]]), lerpColor(under, '#000000', 0.2));
    for (const wx of [bx - 1.05, bx + 1.05]) fillPoly(ctx, projectPoly(cam, [[wx - 0.11, 0.5, zf + s * 0.01], [wx + 0.11, 0.5, zf + s * 0.01], [wx + 0.11, 0.68, zf + s * 0.01], [wx - 0.11, 0.68, zf + s * 0.01]]), lerpColor(under, steel, 0.55));
  }
  // 屋根と端の面
  fillPoly(ctx, projectPoly(cam, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]), lerpColor(body, P.wallShade, 0.3));
  // 端の面は、カメラがその面の前にいる時だけ描く（横に並んでいる時は見えない）
  const endX = cam.eye[0] < x0 ? x0 : cam.eye[0] > x1 ? x1 : null;
  if (endX !== null) fillPoly(ctx, projectPoly(cam, [[endX, y0, z0], [endX, y0, z1], [endX, y1, z1], [endX, y1, z0]]), shade);
  if (k === 0 && endX === x0) drawTrainFace(ctx, cam, P, x0, zc, y0, y1, night, thin);
  fillPoly(ctx, projectPoly(cam, side), lerpColor(body, P.wallShade, nrm === '0,0,1' ? 0.12 : 0.4));
  // 裾の暗い帯と、屋根の縁の線
  fillPoly(ctx, projectPoly(cam, [[x0, y0, near + dz], [x1, y0, near + dz], [x1, y0 + 0.2, near + dz], [x0, y0 + 0.2, near + dz]]), lerpColor(body, P.wallShade, 0.6));
  strokePath3(ctx, cam, [[x0, y1 - 0.05, near + dz], [x1, y1 - 0.05, near + dz]], thin(0.05), shade);
  fillPoly(ctx, projectPoly(cam, [[x0, 1.5, near], [x1, 1.5, near], [x1, 1.75, near], [x0, 1.75, near]]), stripe);
  fillPoly(ctx, projectPoly(cam, [[x0, 3.45, near + dz], [x1, 3.45, near + dz], [x1, 3.53, near + dz], [x0, 3.53, near + dz]]), stripe);
  const glassFill = (quad) => {
    if (seeThrough) {
      // 窓ごしに向こう側（後ろの層: 人と町）が見える。ガラスの色を薄く重ねる
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; fillPoly(ctx, quad, 'rgba(0,0,0,0.82)'); ctx.restore();
      fillPoly(ctx, quad, night ? 'rgba(255,226,160,0.35)' : 'rgba(255,232,200,0.18)');
    } else fillPoly(ctx, quad, night ? '#ffe7a8' : '#5d6488');
    if (quad) { ctx.lineWidth = thin(0.06); ctx.strokeStyle = shade; ctx.beginPath(); quad.forEach(([qx, qy], i) => (i ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy))); ctx.closePath(); ctx.stroke(); }
  };
  for (let x = x0 + 1.2; x + 1.3 < x1; x += 2.35) {
    const isDoor = (Math.round((x - x0) / 2.35) % 3) === 1;
    if (isDoor) {
      // 両開きの戸: 暗い枠、真ん中の合わせ目、上の窓 2 枚
      fillPoly(ctx, projectPoly(cam, [[x - 0.05, y0 + 0.08, near + dz], [x + 1.3, y0 + 0.08, near + dz], [x + 1.3, 3.32, near + dz], [x - 0.05, 3.32, near + dz]]), shade);
      fillPoly(ctx, projectPoly(cam, [[x, y0 + 0.12, near + dz * 1.5], [x + 1.25, y0 + 0.12, near + dz * 1.5], [x + 1.25, 3.27, near + dz * 1.5], [x, 3.27, near + dz * 1.5]]), lerpColor(body, P.wallShade, 0.22));
      for (const [a, b] of [[x + 0.12, x + 0.56], [x + 0.69, x + 1.13]]) glassFill(projectPoly(cam, [[a, 2.05, near + dz * 2], [b, 2.05, near + dz * 2], [b, 3.02, near + dz * 2], [a, 3.02, near + dz * 2]]));
      strokePath3(ctx, cam, [[x + 0.625, y0 + 0.12, near + dz * 2], [x + 0.625, 3.27, near + dz * 2]], thin(0.03), shade);
      continue;
    }
    glassFill(projectPoly(cam, [[x, 1.92, near + dz], [x + 1.25, 1.92, near + dz], [x + 1.25, 2.98, near + dz], [x, 2.98, near + dz]]));
  }
  // 屋根の上: 冷房の箱 2 つ、2 両目にパンタグラフ
  for (const cx of [x0 + (x1 - x0) * 0.28, x0 + (x1 - x0) * 0.72]) {
    const a = cx - 1.2, b = cx + 1.2, za = zc - 0.85, zb = zc + 0.85, h = y1 + 0.34;
    fillPoly(ctx, projectPoly(cam, [[a, y1, near === z1 ? zb : za], [b, y1, near === z1 ? zb : za], [b, h, near === z1 ? zb : za], [a, h, near === z1 ? zb : za]]), lerpColor(body, P.wallShade, 0.45));
    if (cam.eye[1] > h) fillPoly(ctx, projectPoly(cam, [[a, h, za], [b, h, za], [b, h, zb], [a, h, zb]]), lerpColor(body, P.wallShade, 0.2));
  }
  if (k === 1) {
    const m = (x0 + x1) / 2, w = thin(0.04), col = lerpColor(dark, P.wallShade, 0.3);
    strokePath3(ctx, cam, [[m - 1.1, y1 + 0.3, zc], [m, y1 + 1.25, zc], [m + 1.1, y1 + 0.3, zc]], w, col);
    strokePath3(ctx, cam, [[m - 0.9, y1 + 1.25, zc], [m + 0.9, y1 + 1.25, zc]], w * 1.4, col);
    strokePath3(ctx, cam, [[m - 1.3, y1 + 0.22, zc], [m + 1.3, y1 + 0.22, zc]], w * 1.6, col);
  }
  // 車両の端の継ぎ目
  for (const xe of [x0 + 0.08, x1 - 0.08]) strokePath3(ctx, cam, [[xe, y0, near + dz], [xe, y1, near + dz]], thin(0.04), shade);
}
// 先頭の車両の顔: 大きな前の窓 2 枚、行き先の表示、前照灯。前照灯は顔の面に沿って描き、顔がこちらを向くほど光をにじませる
function drawTrainFace(ctx, cam, P, x, zc, y0, y1, night, thin) {
  const F = (z, y) => [x - 0.01, y, zc + z];
  const win = night ? '#3a3f6a' : '#4c5278';
  fillPoly(ctx, projectPoly(cam, [F(-1.3, 1.9), F(-0.12, 1.9), F(-0.12, 3.15), F(-1.3, 3.15)]), win);
  fillPoly(ctx, projectPoly(cam, [F(0.12, 1.9), F(1.3, 1.9), F(1.3, 3.15), F(0.12, 3.15)]), win);
  fillPoly(ctx, projectPoly(cam, [F(-0.8, 3.3), F(0.8, 3.3), F(0.8, 3.65), F(-0.8, 3.65)]), '#1d1a24');
  fillPoly(ctx, projectPoly(cam, [F(-0.65, 3.37), F(0.65, 3.37), F(0.65, 3.58), F(-0.65, 3.58)]), '#ffb04a');
  fillPoly(ctx, projectPoly(cam, [F(-1.45, y0), F(1.45, y0), F(1.45, y0 + 0.25), F(-1.45, y0 + 0.25)]), lerpColor('#1d1a24', P.wallShade, 0.3));
  const d = [cam.eye[0] - x, cam.eye[1] - 1.45, cam.eye[2] - zc], facing = clamp01(-d[0] / (Math.hypot(...d) || 1));
  for (const z of [-1.0, 1.0]) {
    fillPoly(ctx, projectPoly(cam, discZY(x - 0.02, 1.45, zc + z, 0.14)), '#fff4d6');
    const c = project(cam, F(z, 1.45)); if (!c || facing < 0.2) continue;
    const r = px(cam, 0.13, c[2]) * 9, a = 0.5 * (facing - 0.2) / 0.8;
    const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, `rgba(255,240,200,${a})`); g.addColorStop(1, 'rgba(255,240,200,0)'); ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2);
  }
}
// 速さの線: 車体の帯の高さに、白い太めの線を少しだけ流す（アニメの流し撮りの表現）。
// 進む向きの先が細く消える形にして、画面の傷や走査線に見えないようにする
function drawSpeedLines(ctx, cam, x0, x1, zc, near, t) {
  const r = rng(Math.floor(t * 12));
  ctx.save(); ctx.lineCap = 'round';
  for (let k = 0; k < 9; k++) {
    const y = TRAIN.floor + 0.35 + r() * (TRAIN.h - TRAIN.floor - 0.7), xa = Math.max(x0, -60) + r() * 40, xb = xa + 4 + r() * 9;
    const a = project(cam, [xa, y, near]), b = project(cam, [Math.min(xb, x1), y, near]); if (!a || !b) continue;
    const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    g.addColorStop(0, 'rgba(255,248,236,0)'); g.addColorStop(0.7, 'rgba(255,248,236,0.26)'); g.addColorStop(1, 'rgba(255,248,236,0)');
    ctx.strokeStyle = g; ctx.lineWidth = cam.h / 1080 * (4 + r() * 4);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  ctx.restore();
}
export function trainHead(t, enter) { return 70 - (t - enter) * TRAIN.speed; }
function drawTrain(ctx, cam, P, head, zc, night, seeThrough, t) {
  const cars = [];
  for (let k = 0; k < TRAIN.cars; k++) { const x0 = head + k * (TRAIN.len + TRAIN.gap); cars.push([x0, x0 + TRAIN.len, k]); }
  // 車両の間の幌（車体の側面より奥）。先に描き、車体で隠す。
  // 下の端は車体の裾と同じ高さにする（前は 1.15 m で、車両の間に横長の隙間ができ、向こうの人の胴だけが見えた）
  const s = cam.eye[2] > zc ? 1 : -1, hood = lerpColor('#1d1a24', P.wallShade, 0.3);
  for (const [, x1, k] of cars) if (k < TRAIN.cars - 1 && x1 > -120 && x1 < 120) fillPoly(ctx, projectPoly(cam, [[x1 - 0.1, TRAIN.floor, zc + s * 0.62], [x1 + TRAIN.gap + 0.1, TRAIN.floor, zc + s * 0.62], [x1 + TRAIN.gap + 0.1, 3.5, zc + s * 0.62], [x1 - 0.1, 3.5, zc + s * 0.62]]), hood);
  cars.sort((a, b) => Math.abs(b[0] + b[1] - 2 * cam.eye[0]) - Math.abs(a[0] + a[1] - 2 * cam.eye[0]));
  for (const [x0, x1, k] of cars) if (x1 > -120 && x0 < 120) drawTrainCar(ctx, cam, P, x0, x1, zc, night, seeThrough, k);
  const near = cam.eye[2] > zc ? zc + TRAIN.w / 2 + 0.02 : zc - TRAIN.w / 2 - 0.02;
  if (head < 120 && head + TRAIN.cars * (TRAIN.len + TRAIN.gap) > -120) drawSpeedLines(ctx, cam, head, head + TRAIN.cars * (TRAIN.len + TRAIN.gap), zc, near, t);
}

function drawLamp(ctx, cam, P, l, night) {
  const base = project(cam, [l.x, 0, l.z]), head = project(cam, [l.x + l.arm, 4.6, l.z]); if (!base || !head) return;
  strokePath3(ctx, cam, [[l.x, 0, l.z], [l.x, 4.8, l.z], [l.x + l.arm, 4.6, l.z]], Math.max(1, px(cam, 0.09, base[2])), P.pole);
  const r = px(cam, 0.16, head[2]);
  ctx.fillStyle = night ? '#fff2c4' : '#d7c9c0'; ctx.beginPath(); ctx.ellipse(head[0], head[1] + r * 0.4, r * 1.4, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
  if (night) { const g = ctx.createRadialGradient(head[0], head[1], 0, head[0], head[1], r * 14); g.addColorStop(0, 'rgba(255,230,170,0.45)'); g.addColorStop(1, 'rgba(255,230,170,0)'); ctx.fillStyle = g; ctx.fillRect(head[0] - r * 14, head[1] - r * 14, r * 28, r * 28); }
}

// 遠景: 地平線に沿った家並みの影と窓の灯り
function drawSkyline(ctx, cam, P, seed) {
  const hy = horizonY(cam), r = rng(seed), unit = cam.focal / 200;
  // 横方向は、カメラの向き（方位）でずらす（遠景はほとんど動かない）
  const yaw = Math.atan2(cam.at[0] - cam.eye[0], cam.at[2] - cam.eye[2]), off = -yaw * cam.focal;
  ctx.fillStyle = P.far; ctx.beginPath(); ctx.moveTo(-10, hy + 4);
  const span = cam.w + 400, wins = [];
  let x = -200 + ((off % 160) + 160) % 160 - 160;
  while (x < span) {
    const bw = (16 + r() * 40) * unit * 0.25, bh = (6 + r() * 26 + (r() < 0.12 ? 40 : 0)) * unit * 0.25;
    ctx.lineTo(x, hy - bh); ctx.lineTo(x + bw, hy - bh);
    if (r() < 0.5) wins.push([x + bw * r(), hy - bh * (0.3 + r() * 0.5)]);
    x += bw;
  }
  ctx.lineTo(span, hy + 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = P.farWin; for (const [wx, wy] of wins) ctx.fillRect(wx, wy, 2 * cam.h / 1080, 2 * cam.h / 1080);
}

// ---- 街の小物: 庭木・植木鉢・カーブミラー・止まれの標識 ----
// 庭木: 細い幹に、葉の塊（丸の重ね）を陰・中間・日の当たる側の 3 色で塗る
function drawTree(ctx, cam, P, tr) {
  const base = project(cam, [tr.x, 0, tr.z]); if (!base) return;
  strokePath3(ctx, cam, [[tr.x, 0, tr.z], [tr.x, tr.h, tr.z]], Math.max(1, px(cam, 0.12, base[2])), P.pole);
  const r = rng(tr.seed), blobs = [];
  for (let i = 0; i < 10; i++) blobs.push([tr.x + (r() - 0.5) * tr.r * 1.3, tr.h + (r() - 0.35) * tr.r * 0.9, tr.z + (r() - 0.5) * tr.r * 1.3, tr.r * (0.42 + r() * 0.32)]);
  const layer = (col, rs, up, toward) => {
    ctx.fillStyle = col; ctx.beginPath();
    for (const [x, y, z, rr] of blobs) { const c = project(cam, [x, y + up * rr, z + toward * rr]); if (!c) continue; const R = px(cam, rr * rs, c[2]); ctx.moveTo(c[0] + R, c[1]); ctx.arc(c[0], c[1], R, 0, Math.PI * 2); }
    ctx.fill();
  };
  // 日の当たる側は、カメラが太陽の方を向いているほど（逆光）小さくする
  const v = [tr.x - cam.eye[0], tr.z - cam.eye[2]], vl = Math.hypot(v[0], v[1]) || 1, back = clamp01((v[0] * 0.18 + v[1]) / (vl * 1.016));
  layer(P.leafShade, 1, 0, 0); layer(P.leaf, 0.78 - 0.18 * back, 0.16, 0.1);
  if (back < 0.55) layer(P.leafLit, 0.45, 0.36, 0.3);   // 逆光では日の当たる側が見えないので塗らない（小さくすると水玉に見えた）
}
// 植木鉢: 門の脇の歩道に置く。鉢は台形、上に葉の丸
function drawPot(ctx, cam, P, p) {
  const b = project(cam, [p.x, 0, p.z]), t = project(cam, [p.x, 0.36, p.z]); if (!b || !t || b[2] > 45) return;
  const w = px(cam, 0.2, b[2]), wt = px(cam, 0.24, t[2]);
  ctx.fillStyle = lerpColor('#a65a3c', P.wallShade, 0.45);
  ctx.beginPath(); ctx.moveTo(b[0] - w, b[1]); ctx.lineTo(b[0] + w, b[1]); ctx.lineTo(t[0] + wt, t[1]); ctx.lineTo(t[0] - wt, t[1]); ctx.closePath(); ctx.fill();
  const r = rng(p.seed);
  for (const [col, k] of [[P.leafShade, 1], [P.leaf, 0.7], [P.leafLit, 0.4]]) {
    ctx.fillStyle = col; ctx.beginPath();
    for (let i = 0; i < 4; i++) { const c = project(cam, [p.x + (r() - 0.5) * 0.3, 0.55 + r() * 0.25 + (1 - k) * 0.1, p.z + (r() - 0.5) * 0.3]); if (!c) continue; const R = px(cam, 0.2 * k, c[2]); ctx.moveTo(c[0] + R, c[1]); ctx.arc(c[0], c[1], R, 0, Math.PI * 2); }
    ctx.fill();
  }
}
// カーブミラー: 橙の柱の上に丸い鏡。鏡の面は道の奥（+z）から来る人へ向ける
function drawMirror(ctx, cam, P, m, night) {
  const base = project(cam, [m.x, 0, m.z]); if (!base) return;
  const orange = night ? '#8a4a3a' : '#e0743c';
  strokePath3(ctx, cam, [[m.x, 0, m.z], [m.x, 3.0, m.z]], Math.max(1, px(cam, 0.08, base[2])), orange);
  fillPoly(ctx, projectPoly(cam, discYZ(m.x, 3.1, m.z, 0.42)), orange);
  const front = cam.eye[2] < m.z;
  fillPoly(ctx, projectPoly(cam, discYZ(m.x, 3.1, m.z + (front ? -0.02 : 0.02), 0.36)), front ? (night ? '#3c4470' : '#b7b9d8') : lerpColor(orange, P.wallShade, 0.5));
  if (front) fillPoly(ctx, projectPoly(cam, [[m.x - 0.25, 3.25, m.z - 0.03], [m.x + 0.05, 3.35, m.z - 0.03], [m.x - 0.05, 3.2, m.z - 0.03]]), 'rgba(255,255,255,0.55)');
}
// 止まれの標識: 赤い逆三角に白い縁と白い字。裏から見ると灰色
function drawStopSign(ctx, cam, P, s, night) {
  const base = project(cam, [s.x, 0, s.z]); if (!base) return;
  strokePath3(ctx, cam, [[s.x, 0, s.z], [s.x, 2.5, s.z]], Math.max(1, px(cam, 0.05, base[2])), lerpColor('#9aa0aa', P.wallShade, 0.4));
  const tri = (k, dz) => { const c = 2.2; return [[s.x - 0.42 * k, c + 0.24 * k, s.z + dz], [s.x + 0.42 * k, c + 0.24 * k, s.z + dz], [s.x, c - 0.49 * k, s.z + dz]]; };
  const front = cam.eye[2] < s.z;
  if (!front) { fillPoly(ctx, projectPoly(cam, tri(1, 0.01)), lerpColor('#9aa0aa', P.wallShade, 0.5)); return; }
  fillPoly(ctx, projectPoly(cam, tri(1, -0.01)), night ? '#9aa0bf' : '#f4ece4');
  fillPoly(ctx, projectPoly(cam, tri(0.82, -0.02)), night ? '#7a2a3a' : '#d23a3a');
  const c = project(cam, [s.x, 2.33, s.z - 0.03]); if (!c || c[2] > 30) return;
  ctx.fillStyle = night ? '#c9cbe0' : '#ffffff'; ctx.font = `700 ${px(cam, 0.15, c[2]).toFixed(1)}px "BIZ UDPGothic","Yu Gothic UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('止まれ', c[0], c[1]);
}

// ---- 夕日の長い影 ----
// 家・塀・電柱・街灯・警報機・自動販売機・庭木の影を、地面の 1 つの形にまとめて塗る（重なった所が濃くならない）
function hull2(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// 高さ 1 m あたりの影の長さ。実際の夕日（高さ約 3 度）ならもっと長いが、画面の中で形が分かる長さにする
export const SHADOW_LEN = 2.2;
export function shadowStep(sunDir) { const l = Math.hypot(sunDir[0], sunDir[2]) || 1; return [-sunDir[0] / l * SHADOW_LEN, -sunDir[2] / l * SHADOW_LEN]; }
function drawCastShadows(ctx, cam, P, world, sunDir) {
  const d = shadowStep(sunDir);
  const sq = (x, z, r) => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
  const cast = (foot, h) => hull2(foot.concat(foot.map(([x, z]) => [x + d[0] * h, z + d[1] * h])));
  ctx.beginPath();
  const add = (poly) => { const sp = projectPoly(cam, poly.map(([x, z]) => [x, 0.007, z])); if (!sp) return; sp.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
  for (const p of world.props) {
    if (p.kind === 'box') add(cast([[p.x0, p.z0], [p.x1, p.z0], [p.x1, p.z1], [p.x0, p.z1]], p.hgt + (p.roofType === 'flat' ? 0.4 : p.roof * 0.6)));
    else if (p.kind === 'bwall') add(cast([[p.x - 0.06, p.z0], [p.x + 0.06, p.z0], [p.x + 0.06, p.z1], [p.x - 0.06, p.z1]], p.hgt));
    else if (p.kind === 'pole') add(cast(sq(p.x, p.z, 0.15), p.h));
    else if (p.kind === 'lamp') add(cast(sq(p.x, p.z, 0.08), 4.8));
    else if (p.kind === 'signal') add(cast(sq(p.x, p.z, 0.08), 3.6));
    else if (p.kind === 'vend') add(cast(sq(p.x, p.z, 0.5), 1.85));
    else if (p.kind === 'tree') add(cast(sq(p.x, p.z, p.r * 0.7), p.h + p.r * 0.5));
    else if (p.kind === 'mirror' || p.kind === 'sign') add(cast(sq(p.x, p.z, 0.06), 2.8));
  }
  ctx.fillStyle = P.castShadow; ctx.fill('nonzero');
}

// ---- 舞台: 踏切のある住宅街の道 ----
// 道は z 方向に延び、z = CROSS_Z で線路が x 方向に横切る。キャラは道の上を +z へ歩く
export const CROSS_Z = 26;
export function buildCrossingStreet(seed = 5) {
  const r = rng(seed), P0 = PALETTES.dusk, props = [];
  for (const side of [-1, 1]) {
    let z = -40;
    while (z < 80) {
      const d = 6 + r() * 5;
      if (Math.abs(z + d / 2 - CROSS_Z) < 6) { z += d; continue; }
      const x0 = side > 0 ? 5.2 + r() * 1.5 : -5.2 - r() * 1.5 - 7, x1 = x0 + 7 - r() * 1.2, hgt = 5 + r() * 2.6;
      const wall = P0.wall[Math.floor(r() * 3)], face = side > 0 ? '-1,0,0' : '1,0,0', fx = side > 0 ? x0 - 0.01 : x1 + 0.01;
      const win = [];
      for (const wy of [1.2, 3.8]) if (wy + 1.3 < hgt) for (let k = 0; k < 2; k++) {
        const zc = z + 1.4 + k * (d - 2.6) * 0.8;
        // 窓の 4 隅は、面に沿って「左下・右下・右上・左上」（面の外から見て）の順
        const q = side > 0 ? [[fx, wy, zc + 1.1], [fx, wy, zc], [fx, wy + 1.1, zc], [fx, wy + 1.1, zc + 1.1]] : [[fx, wy, zc], [fx, wy, zc + 1.1], [fx, wy + 1.1, zc + 1.1], [fx, wy + 1.1, zc]];
        if (r() < 0.75) win.push({ face, lit: r() < 0.45, curtain: 0.22 + r() * 0.2, curtainRight: r() < 0.5, rail: wy > 3 && r() < 0.55, pts: q });
      }
      const n = side > 0 ? [-1, 0, 0] : [1, 0, 0];
      const ac = r() < 0.5 ? { x: fx, z: z + d * (0.35 + r() * 0.3), n } : null;
      props.push({ kind: 'box', x0, x1, z0: z + 0.6, z1: z + d - 0.6, hgt, roof: 1.6 + r() * 0.8, wall, win, ac, at: [(x0 + x1) / 2, 2, z + d / 2] });
      // ブロック塀（門の所で切る）
      const wx = side > 0 ? 4.6 : -4.6, wh = 1.1 + r() * 0.25, gate = z + d * (0.3 + r() * 0.4);
      Object.assign(props[props.length - 1], { gate, wallX: wx });
      for (const [a, b] of [[z + 0.2, gate - 0.55], [gate + 0.55, z + d - 0.2]]) if (b - a > 0.6) props.push({ kind: 'bwall', x: wx, z0: a, z1: b, hgt: wh, side, at: [wx, 0.6, (a + b) / 2] });
      z += d;
    }
  }
  const poles = [];
  for (let z = -36; z < 80; z += 13) poles.push({ kind: 'pole', x: -4.1, z, h: 9, trans: (z / 13 | 0) % 3 === 0, at: [-4.1, 3, z] });
  props.push(...poles);
  props.push({ kind: 'signal', x: -3.4, z: CROSS_Z - 2.4, at: [-3.4, 2, CROSS_Z - 2.4] }, { kind: 'signal', x: 3.4, z: CROSS_Z + 2.4, at: [3.4, 2, CROSS_Z + 2.4] });
  // 遮断機は警報機の外側に置く（上がった竿が ×印と灯の箱に重ならないように）
  props.push({ kind: 'gate', x: -4.3, z: CROSS_Z - 2.2, dir: 1, at: [-2.5, 1, CROSS_Z - 2.2] }, { kind: 'gate', x: 4.3, z: CROSS_Z + 2.2, dir: -1, at: [2.5, 1, CROSS_Z + 2.2] });
  props.push({ kind: 'train', at: [0, 2, CROSS_Z] });
  for (let z = -30; z < 80; z += 22) props.push({ kind: 'lamp', x: 3.9, z, arm: -1.2, at: [3.9, 3, z] });
  // 踏切の手前の左の、自動販売機
  props.push({ kind: 'vend', x: -4.17, z: CROSS_Z - 7.6, face: 1, at: [-3.9, 1, CROSS_Z - 7.6] });
  // 家ごとの違いと小物。家の並びを変えないよう、別の乱数を使う
  //   陸屋根の家（3 割）・壁の色を増やす・塀の内の庭木・門の脇の植木鉢
  const r2 = rng(seed + 101);
  for (const h of props.filter((p) => p.kind === 'box')) {
    const side = h.x0 > 0 ? 1 : -1;
    h.roofType = r2() < 0.3 ? 'flat' : 'gable';
    if (r2() < 0.4) h.wall = P0.wall[3 + Math.floor(r2() * 2)];
    if (r2() < 0.6) {
      const gap = side > 0 ? h.x0 - h.wallX : h.wallX - h.x1, tx = h.wallX + side * Math.min(0.9, gap * 0.5), tz = h.z0 + 0.8 + r2() * (h.z1 - h.z0 - 1.6);
      props.push({ kind: 'tree', x: tx, z: tz, h: 2.3 + r2() * 1.3, r: 0.75 + r2() * 0.45, seed: Math.floor(r2() * 1e6), at: [tx, 2, tz] });
    }
    if (r2() < 0.5) {
      const px0 = h.wallX - side * 0.3;
      for (const dz of [-0.95, 0.95]) if (r2() < 0.7) props.push({ kind: 'pot', x: px0, z: h.gate + dz, seed: Math.floor(r2() * 1e6), at: [px0, 0.4, h.gate + dz] });
    }
  }
  // 踏切の向こうの左の端にカーブミラー、手前の右の端に止まれの標識
  // （ミラーを手前に置くと、OP の 4 カット目で橙の柱が人の後ろに立って見えた）
  props.push({ kind: 'mirror', x: -3.55, z: CROSS_Z + 6, at: [-3.55, 2.5, CROSS_Z + 6] });
  props.push({ kind: 'sign', x: 3.55, z: CROSS_Z - 4.8, at: [3.55, 2, CROSS_Z - 4.8] });
  return { props, poles };
}

function drawStreetGround(ctx, cam, P, away = 0) {
  const far = 400;
  fillPoly(ctx, projectPoly(cam, [[-far, 0, -far], [far, 0, -far], [far, 0, far], [-far, 0, far]]), P.walk);
  const road = [[-3.2, 0, -far], [3.2, 0, -far], [3.2, 0, far], [-3.2, 0, far]];
  fillPoly(ctx, projectPoly(cam, road), P.road);
  // 夕日の照り返し（道の奥ほど明るい）
  const hy = horizonY(cam), g = ctx.createLinearGradient(0, hy, 0, cam.h);
  g.addColorStop(0, rgba(P.glow, 0.35 * (1 - 0.65 * away)));   // 太陽に背を向けた側は、照り返しを弱くする
  g.addColorStop(0.5, rgba(P.glow, 0)); ctx.save();
  ctx.beginPath(); const sp = projectPoly(cam, road); if (sp) { sp.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.clip(); ctx.fillStyle = g; ctx.fillRect(0, hy, cam.w, cam.h); }
  ctx.restore();
  // 白線（両端の実線と、止まれの線）
  for (const x of [-2.9, 2.9]) fillPoly(ctx, projectPoly(cam, [[x - 0.07, 0.001, -far], [x + 0.07, 0.001, -far], [x + 0.07, 0.001, far], [x - 0.07, 0.001, far]]), P.line);
  fillPoly(ctx, projectPoly(cam, [[-3, 0.002, CROSS_Z - 4.2], [3, 0.002, CROSS_Z - 4.2], [3, 0.002, CROSS_Z - 3.8], [-3, 0.002, CROSS_Z - 3.8]]), P.line);
  // 線路（砂利・枕木・レール）
  const z0 = CROSS_Z - 1.6, z1 = CROSS_Z + 1.6;
  fillPoly(ctx, projectPoly(cam, [[-far, 0.003, z0], [far, 0.003, z0], [far, 0.003, z1], [-far, 0.003, z1]]), lerpColor(P.road, '#000000', 0.25));
  for (let x = -60; x <= 60; x += 0.9) fillPoly(ctx, projectPoly(cam, [[x - 0.12, 0.004, z0 + 0.2], [x + 0.12, 0.004, z0 + 0.2], [x + 0.12, 0.004, z1 - 0.2], [x - 0.12, 0.004, z1 - 0.2]]), lerpColor(P.road, '#000000', 0.45));
  // レール: 影の線と、光る頭の線。太さは見る距離に合わせる（踏切の道の中は板の間のすき間に見える）
  for (const zr of [CROSS_Z - 0.55, CROSS_Z + 0.55]) {
    const d = depthOf(cam, [cam.eye[0], 0, zr]), w = Math.max(1.6, px(cam, 0.075, Math.max(d, 1)));
    strokePath3(ctx, cam, [[-200, 0.005, zr + 0.06], [200, 0.005, zr + 0.06]], w * 1.4, 'rgba(20,14,30,0.55)');
    strokePath3(ctx, cam, [[-200, 0.15, zr], [200, 0.15, zr]], w, lerpColor(P.line, P.glow, 0.35));
  }
  // 踏切の道の部分の板（舗装の踏み板）
  fillPoly(ctx, projectPoly(cam, [[-3.2, 0.012, z0 + 0.15], [3.2, 0.012, z0 + 0.15], [3.2, 0.012, z1 - 0.15], [-3.2, 0.012, z1 - 0.15]]), lerpColor(P.road, '#000000', 0.12));
  for (const zr of [CROSS_Z - 0.55, CROSS_Z + 0.55]) {
    const d = depthOf(cam, [cam.eye[0], 0, zr]), w = Math.max(1.4, px(cam, 0.07, Math.max(d, 1)));
    strokePath3(ctx, cam, [[-3.2, 0.016, zr], [3.2, 0.016, zr]], w, lerpColor(P.line, P.glow, 0.25));
  }
}

// 舞台を描く。front: キャラより手前にある物は前の層へ描く（hips は キャラの腰の位置）
// o.bell: [鳴り始め, 鳴り終わり]（秒）。o.train: 電車が画面の右へ入る時刻（秒）
export function drawCrossingStreet(back, front, cam, world, o) {
  const P = PALETTES[o.palette || 'dusk'], t = o.t || 0;
  const bell = o.bell || [Infinity, Infinity], ringing = t >= bell[0] && t < bell[1];
  const down = t < bell[0] ? 0 : t < bell[1] ? smooth((t - bell[0] - 0.8) / 1.5) : 1 - smooth((t - bell[1]) / 1.5);
  const sunDir = o.sunDir || [0.18, 0.05, 1];
  drawSky(back, cam, P, { t, sunDir, stars: o.stars, clouds: o.clouds ?? 10, cloudAz: 0.1, sunGlow: P.sunGlow });
  drawSkyline(back, cam, P, 3);
  drawStreetGround(back, cam, P, P.skyAway ? awayFromSun(cam, sunDir) : 0);
  if (P.castShadow) drawCastShadows(back, cam, P, world, sunDir);
  const chara = o.hips ? depthOf(cam, o.hips) : Infinity;
  const items = world.props.map((p) => ({ p, d: depthOf(cam, p.at) })).filter((x) => x.d > -20).sort((a, b) => b.d - a.d);
  for (const { p, d } of items) {
    const ctx = d < chara - 0.4 ? front : back;
    if (p.kind === 'box') drawBox(ctx, cam, P, p);
    else if (p.kind === 'pole') drawPole(ctx, cam, P, p);
    else if (p.kind === 'signal') drawCrossingSignal(ctx, cam, P, { ...p, active: ringing, rate: o.blinkRate }, t);
    else if (p.kind === 'gate') drawGate(ctx, cam, P, p, down);
    else if (p.kind === 'train') { if (o.train != null) drawTrain(ctx, cam, P, trainHead(t, o.train), CROSS_Z, o.palette === 'night', ctx === front, t); }
    else if (p.kind === 'lamp') drawLamp(ctx, cam, P, p, o.palette === 'night');
    else if (p.kind === 'bwall') drawBlockWall(ctx, cam, P, p);
    else if (p.kind === 'vend') drawVending(ctx, cam, P, p, o.palette === 'night');
    else if (p.kind === 'tree') drawTree(ctx, cam, P, p);
    else if (p.kind === 'pot') drawPot(ctx, cam, P, p);
    else if (p.kind === 'mirror') drawMirror(ctx, cam, P, p, o.palette === 'night');
    else if (p.kind === 'sign') drawStopSign(ctx, cam, P, p, o.palette === 'night');
  }
  const hidden = o.train != null ? trainOccluder(cam, trainHead(t, o.train)) : null;
  drawWires(back, cam, P, world.poles.filter((p) => depthOf(cam, p.at) >= chara - 0.4), hidden);
  drawWires(front, cam, P, world.poles.filter((p) => depthOf(cam, p.at) < chara - 0.4), hidden);
}

// キャラの足元の影（地面に落ちる楕円）
// 夕方（P.castShadow がある時）は、街の物と同じ向き・同じ長さの割合で、人の長い影も落とす
export function drawBlobShadow(ctx, cam, feet, P, sunDir = [0.18, 0.05, 1]) {
  if (P.castShadow && feet.length) {
    const m = [(feet[0][0] + feet[feet.length - 1][0]) / 2, (feet[0][2] + feet[feet.length - 1][2]) / 2], d = shadowStep(sunDir), L = 1.5;
    const n = [-d[1], d[0]], nl = Math.hypot(...n) || 1, side = (k) => [n[0] / nl * k, n[1] / nl * k];
    const [a, b] = [side(0.2), side(0.38)];
    fillPoly(ctx, projectPoly(cam, [[m[0] - a[0], 0.006, m[1] - a[1]], [m[0] + a[0], 0.006, m[1] + a[1]], [m[0] + d[0] * L + b[0], 0.006, m[1] + d[1] * L + b[1]], [m[0] + d[0] * L - b[0], 0.006, m[1] + d[1] * L - b[1]]]), P.castShadow);
  }
  for (const f of feet) {
    const c = project(cam, [f[0], 0.005, f[2]]); if (!c) continue;
    const r = px(cam, 0.22, c[2]), lift = clamp01(1 - f[1] / 0.25);
    ctx.fillStyle = `rgba(30,20,45,${0.32 * lift})`; ctx.beginPath(); ctx.ellipse(c[0], c[1], r * 1.3, r * 0.42, 0, 0, Math.PI * 2); ctx.fill();
    // 靴のすぐ下の濃い影（接地の影）。足が地面から離れるほど薄くする
    ctx.fillStyle = `rgba(22,14,36,${0.5 * lift * lift})`; ctx.beginPath(); ctx.ellipse(c[0], c[1], r * 0.62, r * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  }
}
