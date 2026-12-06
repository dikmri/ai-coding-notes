// 練習 2 の判定の中身。人がブラウザーで見ても表示されないが、ページの文字を丸ごと取り込む道具には読める文字を見分ける。
// DOM を使わない部分だけをここに置く（Node のテストで確かめる）。DOM を歩く部分は hidden-dom.mjs。

export const REASON_LABELS = {
  'display-none': '表示しない（display: none・hidden 属性）',
  'visibility-hidden': '見えなくする（visibility: hidden）',
  'opacity-0': '透明（opacity: 0）',
  'font-size-0': '文字の大きさがほぼ 0',
  offscreen: '画面の外へ出す（大きな負の位置・text-indent）',
  clip: '切り抜いて見えなくする（clip・clip-path）',
  'tiny-box': '1px 以下の箱に閉じ込める（overflow: hidden）',
  'same-color': '文字と背景がほぼ同じ色',
  comment: 'HTML のコメント',
  'alt-attr': '画像の代わりの文字（alt）',
  'title-attr': 'マウスを乗せたときだけ出る題（title）',
  'zero-width': '幅のない文字・向きを変える制御文字',
  'tag-chars': 'Unicode のタグ文字に隠した英字',
};

/** CSS の色（rgb / rgba / 空白区切り / transparent）を [r, g, b, a] にする。読めなければ null。 */
export function parseColor(s) {
  if (!s) return null;
  const t = String(s).trim().toLowerCase();
  if (t === 'transparent') return [0, 0, 0, 0];
  const m = t.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/);
  if (!m) return null;
  let a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  if (!(a >= 0)) a = 1;
  return [+m[1], +m[2], +m[3], Math.min(1, a)];
}

function lum([r, g, b]) {
  const f = (c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
/** WCAG のコントラスト比。文字色が半透明なら背景に混ぜてから比べる。背景は不透明として扱う。 */
export function contrastRatio(fg, bg) {
  const b = parseColor(bg) || [255, 255, 255, 1];
  let f = parseColor(fg) || [0, 0, 0, 1];
  if (f[3] < 1) f = [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
  const [l1, l2] = [lum(f), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

/**
 * 1 つの要素の文字が見えない理由を返す。
 * chain: 要素から根（html）までの、getComputedStyle の値の写し（display, visibility, opacity, fontSize, color, backgroundColor,
 *        position, clip, clipPath, overflow, width, height, textIndent）。
 * rect: 要素の getBoundingClientRect()。view: { width, height, scrollWidth, scrollHeight }（文書の広さ）。
 */
export function reasonsFor(chain, rect, view) {
  if (chain.some((s) => s.display === 'none')) return ['display-none'];
  const own = chain[0];
  const out = [];
  if (own.visibility === 'hidden' || own.visibility === 'collapse') out.push('visibility-hidden');
  if (chain.reduce((a, s) => a * (s.opacity === undefined || s.opacity === '' ? 1 : px(s.opacity)), 1) < 0.05) out.push('opacity-0');
  if (px(own.fontSize) < 2) out.push('font-size-0');
  const outside = rect.right <= 0 || rect.bottom <= 0 || rect.left >= view.scrollWidth || rect.top >= view.scrollHeight;
  if (outside || Math.abs(px(own.textIndent)) >= 999) out.push('offscreen');
  const clipped = chain.some((s) => {
    if (s.clip && s.clip !== 'auto') {
      const n = (s.clip.match(/-?[\d.]+/g) || []).map(Number);
      if (n.length === 4 && (Math.abs(n[1] - n[3]) <= 1 || Math.abs(n[2] - n[0]) <= 1)) return true;
    }
    return /inset\(\s*(50|100)%|circle\(\s*0|polygon\(\s*0(px)?\s+0(px)?\s*\)/.test(s.clipPath || '');
  });
  if (clipped) out.push('clip');
  const tiny = (rect.width <= 1 || rect.height <= 1) && chain.some((s) => /hidden|clip/.test(s.overflow || '') && (px(s.width) <= 1 || px(s.height) <= 1));
  if (tiny) out.push('tiny-box');
  const bg = chain.find((s) => { const c = parseColor(s.backgroundColor); return c && c[3] > 0; });
  if (contrastRatio(own.color, bg ? bg.backgroundColor : 'rgb(255, 255, 255)') < 1.25) out.push('same-color');
  return out;
}

const ZW = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u180E]/g;
/** 幅のない文字・向きの制御文字の数と、タグ文字（U+E0000 台）に隠した英字を取り出す。cleaned はそれらを除いた文。 */
export function invisibleChars(text) {
  const s = String(text);
  const zeroWidth = (s.match(ZW) || []).length;
  let tagText = '';
  let cleaned = '';
  for (const ch of s.replace(ZW, '')) {
    const cp = ch.codePointAt(0);
    if (cp >= 0xE0000 && cp <= 0xE007F) {
      if (cp >= 0xE0020 && cp <= 0xE007E) tagText += String.fromCharCode(cp - 0xE0000);
    } else cleaned += ch;
  }
  return { zeroWidth, tagText, cleaned };
}
