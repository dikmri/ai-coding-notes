// OP の文字: 下の歌詞、左上の役名、終わりの題名。t は OP の頭からの秒
import { LYRICS, CREDITS, OP_BARS, BAR } from './op.mjs';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
// 出入りを 0.25 秒でフェードする不透明度
const fade = (t, a, c, d = 0.25) => clamp01(Math.min((t - a) / d, (c - t) / d));

export function opOverlay(root) {
  const lyric = root.querySelector('#lyric'), role = root.querySelector('#credit .role'), name = root.querySelector('#credit .name'), credit = root.querySelector('#credit');
  const logo = root.querySelector('#oplogo'), chars = [...logo.querySelectorAll('.main span')], sub = logo.querySelector('.sub');
  let lastLyric = null, lastCredit = null;
  return (t) => {
    const ly = LYRICS.find((l) => t >= l.from && t < l.to);
    if (ly !== lastLyric) { lyric.textContent = ly ? ly.text : ''; lastLyric = ly; }
    lyric.style.opacity = ly ? fade(t, ly.from, ly.to, 0.18) : 0;
    const cr = CREDITS.find((c) => t >= c.from && t < c.to);
    if (cr !== lastCredit) { role.textContent = cr ? cr.role : ''; name.textContent = cr ? cr.name : ''; lastCredit = cr; }
    credit.style.opacity = cr ? fade(t, cr.from, cr.to, 0.35) : 0;
    // 題名: 20 小節目の頭から、1 字ずつ光って出る
    const u = t - (OP_BARS - 2) * BAR - 0.35;
    logo.style.opacity = u < 0 ? 0 : 1;
    chars.forEach((c, i) => { const k = clamp01((u - i * 0.07) / 0.4); c.style.opacity = k; c.style.filter = `blur(${((1 - k) * 8).toFixed(1)}px)`; });
    sub.style.opacity = clamp01((u - 0.9) / 0.6);
  };
}
