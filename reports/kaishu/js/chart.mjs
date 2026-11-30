// レースの 2 枚のグラフ（収支・回収率の推移）を canvas に描く。
// 横軸はどちらも「入れた額」。進むにつれて横軸も縦軸も伸びる。点が多いときは、画面の 1 列ごとに最初・最小・最大・最後だけを結ぶ。

export const INK = {
  surface: '#101214', grid: '#20262c', axis: '#3a434c', zero: '#69737d',
  text: '#e6ebf0', text2: '#a9b3be', muted: '#7f8994',
};

// canvas の大きさを表示の大きさと画素密度に合わせる。変わったら true
export function fitCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true; }
  return false;
}

// きりのよい目盛り
export function niceTicks(min, max, count = 5) {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

// 円を短く書く（目盛り・ラベル用）
export function yenShort(v, sign = false) {
  const s = sign && v > 0 ? '+' : v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (a >= 1e8) return `${s}${trim(a / 1e8, a >= 1e10 ? 0 : 2)}億`;
  if (a >= 1e4) return `${s}${trim(a / 1e4, a >= 1e6 ? 0 : 1)}万`;
  return `${s}${Math.round(a).toLocaleString('ja-JP')}`;
}
const trim = (x, d) => String(Number(x.toFixed(d)));

function frame(ctx, W, H, dpr) {
  const pad = { l: 58 * dpr, r: 14 * dpr, t: 8 * dpr, b: 22 * dpr };
  return { x0: pad.l, x1: W - pad.r, y0: pad.t, y1: H - pad.b, dpr };
}

// 1 本の線を描く。値は get(k)（k = 0..n）、x は k、y は値
function series(ctx, n, get, X, Y, plotW) {
  const per = Math.max(1, n / (plotW * 1.2));
  ctx.beginPath();
  ctx.moveTo(X(0), Y(get(0)));
  if (per <= 1.5) {
    for (let k = 1; k <= n; k++) ctx.lineTo(X(k), Y(get(k)));
  } else {
    for (let b = 0; b * per < n; b++) {
      const a = Math.floor(b * per) + 1, e = Math.min(n, Math.floor((b + 1) * per));
      if (e < a) continue;
      let lo = Infinity, hi = -Infinity, klo = a, khi = a;
      for (let k = a; k <= e; k++) { const v = get(k); if (v < lo) { lo = v; klo = k; } if (v > hi) { hi = v; khi = k; } }
      ctx.lineTo(X(a), Y(get(a)));
      if (klo < khi) { ctx.lineTo(X(klo), Y(lo)); ctx.lineTo(X(khi), Y(hi)); }
      else { ctx.lineTo(X(khi), Y(hi)); ctx.lineTo(X(klo), Y(lo)); }
      ctx.lineTo(X(e), Y(get(e)));
    }
  }
  ctx.stroke();
}

function axisText(ctx, dpr) {
  ctx.font = `${11 * dpr}px "JetBrains Mono", ui-monospace, Consolas, monospace`;
  ctx.fillStyle = INK.muted;
}

function xAxis(ctx, f, xMax, stake, X) {
  const { dpr } = f;
  axisText(ctx, dpr);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const v of niceTicks(0, xMax * stake, 5)) {
    const x = X(v / stake);
    if (x > f.x1 + 1) continue;
    ctx.fillText(yenShort(v), Math.min(f.x1 - 14 * dpr, Math.max(f.x0 + 8 * dpr, x)), f.y1 + 6 * dpr);
  }
}

function crosshair(ctx, f, x) {
  ctx.strokeStyle = INK.text2;
  ctx.lineWidth = 1 * f.dpr;
  ctx.beginPath(); ctx.moveTo(x, f.y0); ctx.lineTo(x, f.y1); ctx.stroke();
}

function dot(ctx, x, y, color, dpr, r = 3.5) {
  ctx.fillStyle = INK.surface;
  ctx.beginPath(); ctx.arc(x, y, (r + 2) * dpr, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r * dpr, 0, Math.PI * 2); ctx.fill();
}

// 線の先端: 確定した回 n から次の回 n+1 へ、端数 frac の分だけ進めた位置の値（30 万円の 1 秒 5 回でも滑らかに伸ばす）
export const headAt = (h, n, frac) => (frac > 0 && n + 1 < h.length ? h[n] + (h[n + 1] - h[n]) * frac : h[n]);

// 収支（払い戻し − 入れた額）。点線は回収率どおりに減った場合の線
// S: { n, frac, hist[g], stake, colors[g], rates[g], view: { xMax, yMin, yMax }, hover, emph: Set, labels: [[g, name]] }
// 戻り値の at(g, k) と head(g) は、その回・先端の canvas 上の位置（CSS ピクセル）。キラキラを出す場所に使う
export function drawNet(canvas, S) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const dpr = W / Math.max(1, canvas.getBoundingClientRect().width);
  ctx.clearRect(0, 0, W, H);
  const f = frame(ctx, W, H, dpr);
  const { view, stake, n } = S;
  const frac = S.frac || 0, p = n + frac;
  const X = (k) => f.x0 + (k / view.xMax) * (f.x1 - f.x0);
  const Y = (v) => f.y1 - ((v - view.yMin) / (view.yMax - view.yMin)) * (f.y1 - f.y0);
  const headNet = (g) => headAt(S.hist[g], n, frac) - p * stake;
  // 目盛りと格子
  axisText(ctx, dpr);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (const v of niceTicks(view.yMin, view.yMax, 5)) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.strokeStyle = v === 0 ? INK.zero : INK.grid;
    ctx.beginPath(); ctx.moveTo(f.x0, y); ctx.lineTo(f.x1, y); ctx.stroke();
    ctx.fillText(yenShort(v, true), f.x0 - 6 * dpr, y);
  }
  xAxis(ctx, f, view.xMax, stake, X);
  ctx.save();
  ctx.beginPath(); ctx.rect(f.x0, f.y0 - 4 * dpr, f.x1 - f.x0, f.y1 - f.y0 + 8 * dpr); ctx.clip();
  // 回収率どおりの線（点線）
  ctx.lineWidth = 1 * dpr;
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.globalAlpha = 0.55;
  S.rates.forEach((r, g) => {
    ctx.strokeStyle = S.colors[g];
    ctx.beginPath(); ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(view.xMax), Y(-(1 - r) * view.xMax * stake)); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  // 実際の線（強調するものを最後に描いて上に出す）
  if (n > 0) {
    const order = S.hist.map((_, g) => g).sort((a, b) => (S.emph.has(a) ? 1 : 0) - (S.emph.has(b) ? 1 : 0));
    for (const g of order) {
      const h = S.hist[g];
      ctx.strokeStyle = S.colors[g];
      ctx.lineWidth = (S.emph.has(g) ? 2.5 : 1.5) * dpr;
      ctx.globalAlpha = S.emph.size && !S.emph.has(g) ? 0.75 : 1;
      series(ctx, n, (k) => h[k] - k * stake, X, Y, f.x1 - f.x0);
      if (frac > 0) { ctx.beginPath(); ctx.moveTo(X(n), Y(h[n] - n * stake)); ctx.lineTo(X(p), Y(headNet(g))); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    for (const g of order) dot(ctx, X(p), Y(headNet(g)), S.colors[g], dpr, S.emph.has(g) ? 4 : 3);
  }
  ctx.restore();
  // 線の端の名前（首位と予想したものだけ）
  if (n > 0 && S.labels.length) {
    ctx.font = `700 ${12 * dpr}px "IBM Plex Sans JP", system-ui, sans-serif`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    const used = [];
    for (const [g, name] of S.labels) {
      let y = Y(headNet(g)) - 7 * dpr;
      while (used.some((u) => Math.abs(u - y) < 15 * dpr)) y += 15 * dpr;
      used.push(y);
      y = Math.max(f.y0 + 14 * dpr, Math.min(f.y1 - 2 * dpr, y));
      const x = Math.min(f.x1 - 2 * dpr, X(p) - 8 * dpr);
      ctx.fillStyle = INK.surface; ctx.globalAlpha = 0.85;
      const w = ctx.measureText(name).width;
      ctx.fillRect(x - w - 3 * dpr, y - 14 * dpr, w + 6 * dpr, 15 * dpr);
      ctx.globalAlpha = 1; ctx.fillStyle = INK.text;
      ctx.fillText(name, x, y);
    }
  }
  if (S.hover != null && S.hover <= n) {
    const x = X(S.hover);
    crosshair(ctx, f, x);
    S.hist.forEach((h, g) => dot(ctx, x, Y(h[S.hover] - S.hover * stake), S.colors[g], dpr, 3));
  }
  const css = (px) => px / dpr;
  return {
    X, f,
    // kf は端数のある回（k−1 回目から k 回目へ跳ね上がった線の途中にも星を置く）
    at: (g, kf) => { const k = Math.floor(kf); return [css(X(kf)), css(Y(headAt(S.hist[g], k, kf - k) - kf * stake))]; },
    head: (g) => [css(X(p)), css(Y(headNet(g)))],
  };
}

// 回収率（払い戻し ÷ 入れた額）の推移。右端の短い線は、それぞれの元の回収率
export function drawRate(canvas, S) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const dpr = W / Math.max(1, canvas.getBoundingClientRect().width);
  ctx.clearRect(0, 0, W, H);
  const f = frame(ctx, W, H, dpr);
  const { view, stake, n } = S;
  const frac = S.frac || 0, p = n + frac;
  const top = view.rTop;
  const X = (k) => f.x0 + (k / view.xMax) * (f.x1 - f.x0);
  const Y = (r) => f.y1 - (Math.min(r, top * 1.02) / top) * (f.y1 - f.y0);
  axisText(ctx, dpr);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (const v of niceTicks(0, top, 4)) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.strokeStyle = INK.grid;
    ctx.beginPath(); ctx.moveTo(f.x0, y); ctx.lineTo(f.x1, y); ctx.stroke();
    ctx.fillText(`${Math.round(v * 100)}%`, f.x0 - 6 * dpr, y);
  }
  // 100%（入れた額がそのまま戻る線）
  const y100 = Math.round(Y(1)) + 0.5;
  ctx.strokeStyle = INK.zero;
  ctx.beginPath(); ctx.moveTo(f.x0, y100); ctx.lineTo(f.x1, y100); ctx.stroke();
  xAxis(ctx, f, view.xMax, stake, X);
  // 元の回収率の印（右端）
  S.rates.forEach((r, g) => {
    ctx.strokeStyle = S.colors[g]; ctx.lineWidth = 2 * dpr;
    const y = Y(r);
    ctx.beginPath(); ctx.moveTo(f.x1 + 2 * dpr, y); ctx.lineTo(f.x1 + 10 * dpr, y); ctx.stroke();
  });
  ctx.save();
  ctx.beginPath(); ctx.rect(f.x0, f.y0 - 4 * dpr, f.x1 - f.x0, f.y1 - f.y0 + 8 * dpr); ctx.clip();
  if (n > 0) {
    const k0 = Math.max(1, Math.ceil(n * 0.004));
    const order = S.hist.map((_, g) => g).sort((a, b) => (S.emph.has(a) ? 1 : 0) - (S.emph.has(b) ? 1 : 0));
    for (const g of order) {
      const h = S.hist[g];
      ctx.strokeStyle = S.colors[g];
      ctx.lineWidth = (S.emph.has(g) ? 2.5 : 1.5) * dpr;
      ctx.globalAlpha = S.emph.size && !S.emph.has(g) ? 0.75 : 1;
      // 最初のほうは 1 回の当たりで何千 % にもなるので、0.4% 進んでから描く
      const get = (k) => h[k + k0] / ((k + k0) * stake);
      const Xs = (k) => X(k + k0);
      if (n - k0 >= 1) series(ctx, n - k0, get, Xs, Y, f.x1 - f.x0);
      if (frac > 0 && n >= k0) { ctx.beginPath(); ctx.moveTo(X(n), Y(h[n] / (n * stake))); ctx.lineTo(X(p), Y(headAt(h, n, frac) / (p * stake))); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  if (S.hover != null && S.hover >= 1 && S.hover <= n) {
    const x = X(S.hover);
    crosshair(ctx, f, x);
    S.hist.forEach((h, g) => dot(ctx, x, Y(h[S.hover] / (S.hover * stake)), S.colors[g], dpr, 3));
  }
  return { X, f };
}
