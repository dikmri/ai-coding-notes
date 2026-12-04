// 仕上げ（撮影処理）: 画面の上の光、周辺の暗さ、逆光のにじみ、白いフェード。前景の層の上に重ねる。
export function grade(o = {}) {
  return (ctx, cam, t) => {
    const { w, h } = cam;
    if (o.top) {
      const g = ctx.createLinearGradient(0, 0, 0, h * 0.55);
      g.addColorStop(0, `rgba(255,190,150,${o.top})`); g.addColorStop(1, 'rgba(255,190,150,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    if (o.red) { ctx.fillStyle = `rgba(255,60,50,${o.red * (Math.floor(t * 2.2) % 2 ? 0.4 : 1)})`; ctx.fillRect(0, 0, w, h); }
    if (o.flare) {
      const x = w * 0.82, y = h * 0.12, g = ctx.createRadialGradient(x, y, 0, x, y, h * 0.9);
      g.addColorStop(0, 'rgba(255,220,170,0.42)'); g.addColorStop(0.4, 'rgba(255,170,120,0.12)'); g.addColorStop(1, 'rgba(255,170,120,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    const v = ctx.createRadialGradient(w / 2, h / 2, h * 0.45, w / 2, h / 2, h * 1.05);
    v.addColorStop(0, 'rgba(25,15,40,0)'); v.addColorStop(1, `rgba(25,15,40,${o.vignette ?? 0.38})`);
    ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
    if (o.white) { const k = Math.min(1, Math.max(0, (t - o.white[0]) / (o.white[1] - o.white[0]))); if (k > 0) { ctx.fillStyle = `rgba(255,250,244,${k * k})`; ctx.fillRect(0, 0, w, h); } }
  };
}
