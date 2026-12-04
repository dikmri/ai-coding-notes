// 題名の札: 白から文字が 1 字ずつ落ちてきて、下に音の波形が走る。t0 は札が出る時刻
const ease = (x) => { const k = Math.min(1, Math.max(0, x)); return 1 - Math.pow(1 - k, 3); };
export function titleOverlay(el, t0) {
  const chars = [...el.querySelectorAll('.main span')], wave = el.querySelector('#wave'), sub = el.querySelector('.sub');
  return (t) => {
    const u = t - t0;
    el.style.opacity = u < 0 ? 0 : 1;
    if (u < 0) return;
    chars.forEach((c, i) => { const k = ease((u - 0.1 - i * 0.06) / 0.35); c.style.opacity = k; c.style.transform = `translateY(${(1 - k) * -60}px)`; });
    // 波形: 左から右へ描かれていき、振れ幅は時間とともに落ち着く
    const len = ease((u - 0.5) / 0.9), pts = [];
    for (let x = 0; x <= 1100 * len; x += 6) { const a = 30 * Math.exp(-Math.abs(x - 550) / 260) * Math.sin(x * 0.11 + u * 9) * (0.6 + 0.4 * Math.sin(x * 0.023)); pts.push(`${x.toFixed(1)},${(45 + a).toFixed(1)}`); }
    wave.setAttribute('d', pts.length > 1 ? 'M' + pts.join(' L') : '');
    sub.style.opacity = ease((u - 1.1) / 0.5);
  };
}
