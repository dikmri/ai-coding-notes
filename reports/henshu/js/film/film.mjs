// 書き出し（HyperFrames）とプレーヤーで共通の本体。絵は draw(t) が時刻 t だけから決める。
import { createStage } from './stage.mjs';

// GSAP の timeline と同じ名前の関数を持つ時計。時間を進めるのは HyperFrames の runtime（毎コマ seek を呼ぶ）
export class Clock {
  constructor(dur, draw) { this._d = dur; this._t = 0; this._p = true; this._s = 1; this._draw = draw; this._cb = {}; draw(0); }
  duration(v) { if (v === undefined) return this._d; this._d = v; return this; }
  totalDuration(v) { return this.duration(v); }
  time(v) { if (v === undefined) return this._t; this._t = Math.min(Math.max(+v || 0, 0), this._d); this._draw(this._t); return this; }
  totalTime(v) { return this.time(v); }
  seek(v) { return this.time(v); }
  progress(v) { if (v === undefined) return this._t / this._d; return this.time(v * this._d); }
  play(from) { if (from != null) this.time(from); this._p = false; return this; }
  pause(at) { if (at != null) this.time(at); this._p = true; return this; }
  paused(v) { if (v === undefined) return this._p; return v ? this.pause() : this.play(); }
  timeScale(v) { if (v === undefined) return this._s; this._s = v; return this; }
  isActive() { return !this._p && this._t < this._d; }
  kill() { return this.pause(); }
  getChildren() { return []; }
  eventCallback(type, fn) { if (fn === undefined) return this._cb[type]; this._cb[type] = fn; return this; }
}

export function pickCut(cuts, t) {
  for (const c of cuts) if (t >= c.start && t < c.end) return c;
  return t < cuts[0].start ? cuts[0] : cuts[cuts.length - 1];
}

// root: data-composition-id を持つ要素。中の .stage に層を作る。?t=秒 ならその 1 コマだけ描く（撮影用）
// ?only=chara（または root の data-only="chara"）なら、キャラの層だけを見せる（背景抜きの検証の正解を書き出す用）
export async function startFilm(root, { cuts, duration, overlay }) {
  const q = new URLSearchParams(location.search);
  const only = (q.get('only') || root.dataset.only) === 'chara';
  // キャラだけの版: 背景の層と字幕を隠し、前景の層は緑一色にする（手前の物に隠れた所は正解でも人ではない）
  const stage = await createStage(root.querySelector('.stage'), { width: +root.dataset.width, height: +root.dataset.height, maskFront: only });
  if (only) { stage.layers.back.hidden = true; root.querySelectorAll('.overlay').forEach((e) => (e.style.display = 'none')); }   // .overlay は display を書いてあるので hidden では隠れない
  const draw = (t) => { const cut = pickCut(cuts, t); stage.render(cut, t); if (overlay) overlay(t, cut); };
  const clock = new Clock(duration, draw);
  if (q.has('t')) clock.time(+q.get('t'));
  else { window.__timelines = window.__timelines || {}; window.__timelines[root.dataset.compositionId] = clock; }
  document.documentElement.dataset.ready = '1';
  window.__film = { clock, stage, cuts };
  return { clock, stage };
}
