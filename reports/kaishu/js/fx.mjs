// 当たったときのキラキラ。収支のグラフに重ねた canvas（マウスの操作は受け取らない）に描く。
// 段階: 'small'（火花と小さな星）・'big'（星が弾け、跳ね上がった線に星が並び、光の輪と金額）・'mega'（金色の星をたくさん、輪を 3 つ、「首位！」）。
// 位置は画面の座標ではなく「ギャンブル g の kf 回目の点」で持ち、毎コマ pos(g, kf) で今の軸の位置に直す（軸が伸びても線から離れない）。
// 粒の数には上限を付ける。動きを減らす設定のときは、粒を飛ばさず、その場で光の輪だけを出す。
import { fitCanvas } from './chart.mjs';

const GOLD = '#ffd24a', WHITE = '#ffffff';
const MAX_PARTS = 900;

export function createFx(canvas, { reduceMotion, pos }) {
  const ctx = canvas.getContext('2d');
  const parts = [], rings = [], texts = [], glows = [];
  let raf = 0, last = 0;

  function star(x, y, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = rot + (i * Math.PI) / 4, rr = i % 2 ? r * 0.26 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }

  function add(p) {
    parts.push(p);
    if (parts.length > MAX_PARTS) parts.splice(0, parts.length - MAX_PARTS);
  }

  // g の k 回目の点で弾ける。big と mega は、k−1 回目から k 回目へ跳ね上がった線にも星を並べる
  function burst(g, k, color, level, label = '', sub = '') {
    const still = reduceMotion();
    const R = Math.random;
    const mega = level === 'mega', big = level === 'big';
    const n = still ? 0 : mega ? 120 : big ? 56 : 14;
    for (let i = 0; i < n; i++) {
      const a = R() * Math.PI * 2;
      const sp = (mega ? 120 : big ? 90 : 50) + R() * (mega ? 320 : big ? 220 : 100);
      const kind = level === 'small' ? (i % 3 ? 'spark' : 'star') : i % 3 ? 'star' : 'spark';
      const c = mega ? [GOLD, WHITE, color][i % 3] : [WHITE, GOLD, color, color][i % 4];
      add({
        g, kf: k, ox: 0, oy: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
        life: 0, max: (mega ? 1.2 : big ? 0.9 : 0.5) + R() * (mega ? 1.2 : big ? 0.7 : 0.4),
        size: kind === 'star' ? (mega ? 7 : big ? 6 : 3) + R() * (mega ? 9 : big ? 7 : 3) : 1.4 + R() * 1.6,
        rot: R() * Math.PI, vr: (R() - 0.5) * 8, kind, c, drag: 1.4,
      });
    }
    // 跳ね上がった線に並ぶ星（下から順に光る）
    if (!still && (big || mega)) {
      const m = mega ? 34 : 18;
      for (let i = 0; i < m; i++) {
        const u = R();
        add({
          g, kf: k - 1 + u, ox: (R() - 0.5) * 10, oy: (R() - 0.5) * 10, vx: (R() - 0.5) * 30, vy: -10 - R() * 30,
          life: -0.25 * (1 - u) - R() * 0.15, max: 0.7 + R() * 0.8, size: 4 + R() * (mega ? 9 : 6),
          rot: R() * Math.PI, vr: (R() - 0.5) * 6, kind: 'star', c: R() < 0.5 ? GOLD : WHITE, drag: 0.6,
        });
      }
    }
    const ringCount = mega ? 3 : big ? 2 : still ? 1 : 0;
    for (let i = 0; i < ringCount; i++) rings.push({ g, kf: k, life: -i * 0.16, max: mega ? 0.9 : 0.7, r: mega ? 150 : big ? 80 : 26, c: i === 1 ? GOLD : i === 2 ? WHITE : color });
    if (level !== 'small') glows.push({ g, kf: k, life: 0, max: mega ? 1.3 : 0.7, r: mega ? 200 : 110, c: mega ? GOLD : color });
    else glows.push({ g, kf: k, life: 0, max: 0.35, r: 34, c: color });
    if (label) texts.push({ g, kf: k, life: 0, max: mega ? 2.4 : 1.5, label, sub, c: color, big: mega });
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); }
  }

  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    fitCanvas(canvas);
    const w = canvas.getBoundingClientRect().width;
    const dpr = canvas.width / Math.max(1, w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, canvas.height / dpr);
    ctx.globalCompositeOperation = 'lighter';
    const at = (o) => pos(o.g, o.kf);
    // 光のにじみ
    for (let i = glows.length - 1; i >= 0; i--) {
      const g = glows[i];
      g.life += dt;
      if (g.life >= g.max) { glows.splice(i, 1); continue; }
      const [x, y] = at(g);
      const t = g.life / g.max;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, g.r * (0.5 + 0.5 * t));
      grad.addColorStop(0, hexA(g.c, 0.5 * (1 - t)));
      grad.addColorStop(1, hexA(g.c, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(x - g.r, y - g.r, g.r * 2, g.r * 2);
    }
    // 光の輪
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life += dt;
      if (r.life >= r.max) { rings.splice(i, 1); continue; }
      if (r.life < 0) continue;
      const [x, y] = at(r);
      const t = r.life / r.max;
      ctx.strokeStyle = hexA(r.c, 0.95 * (1 - t));
      ctx.lineWidth = 4 * (1 - t) + 0.6;
      ctx.beginPath(); ctx.arc(x, y, r.r * (1 - (1 - t) ** 3), 0, Math.PI * 2); ctx.stroke();
    }
    // 粒
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt;
      if (p.life >= p.max) { parts.splice(i, 1); continue; }
      if (p.life < 0) continue;
      p.vy += 140 * dt;
      p.vx *= 1 - p.drag * dt; p.vy *= 1 - p.drag * dt;
      p.ox += p.vx * dt; p.oy += p.vy * dt; p.rot += p.vr * dt;
      const [ax, ay] = at(p);
      const x = ax + p.ox, y = ay + p.oy;
      const t = p.life / p.max, a = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      ctx.fillStyle = hexA(p.c, a);
      if (p.kind === 'star') {
        // きらめき: 大きさを細かく揺らし、細い十字の光を添える
        const s = p.size * (0.7 + 0.3 * Math.sin(p.life * 28 + p.rot * 3));
        star(x, y, s, p.rot);
        ctx.strokeStyle = hexA(p.c, a * 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - s * 1.9, y); ctx.lineTo(x + s * 1.9, y); ctx.moveTo(x, y - s * 1.9); ctx.lineTo(x, y + s * 1.9); ctx.stroke();
      } else {
        ctx.strokeStyle = hexA(p.c, a);
        ctx.lineWidth = p.size;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - p.vx * 0.04, y - p.vy * 0.04); ctx.stroke();
      }
    }
    // 金額・「首位！」の文字（上へ浮かんで消える）
    ctx.globalCompositeOperation = 'source-over';
    const H = canvas.height / dpr;
    for (let i = texts.length - 1; i >= 0; i--) {
      const s = texts[i];
      s.life += dt;
      if (s.life >= s.max) { texts.splice(i, 1); continue; }
      const [px, py] = at(s);
      const t = s.life / s.max, a = t < 0.1 ? t / 0.1 : t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
      const up = reduceMotion() ? 0 : 40 * (1 - (1 - t) ** 2);
      const size = s.big ? 34 : 18;
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      const x = Math.min(w - 100, Math.max(100, px));
      const y = Math.min(H - 30, Math.max(size + 22, py - 22 - up));
      ctx.font = `800 ${size}px "IBM Plex Sans JP", "JetBrains Mono", system-ui, sans-serif`;
      ctx.shadowColor = s.big ? GOLD : s.c; ctx.shadowBlur = s.big ? 24 : 12;
      ctx.fillStyle = hexA(WHITE, a);
      ctx.fillText(s.label, x, y);
      if (s.sub) {
        ctx.font = `700 ${s.big ? 15 : 12}px "JetBrains Mono", "IBM Plex Sans JP", monospace`;
        ctx.shadowBlur = 8;
        ctx.fillStyle = hexA(s.big ? GOLD : WHITE, a * 0.95);
        ctx.fillText(s.sub, x, y + (s.big ? 21 : 15));
      }
      ctx.shadowBlur = 0;
    }
    if (parts.length || rings.length || texts.length || glows.length) raf = requestAnimationFrame(loop);
    else { raf = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }
  }

  function clear() {
    parts.length = rings.length = texts.length = glows.length = 0;
    cancelAnimationFrame(raf); raf = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  return { burst, clear, count: () => parts.length + rings.length + texts.length + glows.length };
}

// '#rrggbb' に透明度を付ける
function hexA(hex, a) {
  const v = parseInt(hex.slice(1), 16);
  return `rgb(${(v >> 16) & 255} ${(v >> 8) & 255} ${v & 255} / ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
