// 当たりの音。ファイルは使わず、Web Audio でその場で合成する。
// kin（キン）: 小さな当たり / kyuin（キュイーン）: 大きな当たり / mega（キュイン×3 → キンキンキン）: 一気に首位へ / finish: レースの終わり。
// AudioContext はボタンを押したとき（unlock）に作る。音を切っているときは何も鳴らさない。
let ac = null, out = null, on = true;

export function setSound(v) { on = !!v; if (!on && ac) ac.suspend().catch(() => {}); if (on && ac) ac.resume().catch(() => {}); }
export const soundOn = () => on;

export function unlock() {
  if (!on) return false;
  try {
    if (!ac) {
      ac = new AudioContext();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 6;
      out = ac.createGain();
      out.gain.value = 0.32;
      out.connect(comp);
      comp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return true;
  } catch { return false; }
}

const played = { kin: 0, kyuin: 0, mega: 0, finish: 0 };
const ready = () => on && ac && ac.state === 'running';
// 確かめの台本用: 音の仕組みの状態と、鳴らした回数
export const state = () => ({ ctx: ac ? ac.state : 'none', on, ...played });

// 鐘のような音（基音と 2.76 倍の倍音）
function bell(f, t, dur = 0.28, gain = 0.2) {
  for (const [mul, g] of [[1, 1], [2.76, 0.35], [5.4, 0.12]]) {
    const o = ac.createOscillator(), v = ac.createGain();
    o.type = 'sine';
    o.frequency.value = f * mul;
    v.gain.setValueAtTime(0.0001, t);
    v.gain.exponentialRampToValueAtTime(gain * g, t + 0.004);
    v.gain.exponentialRampToValueAtTime(0.0001, t + dur / mul ** 0.3);
    o.connect(v).connect(out);
    o.start(t); o.stop(t + dur + 0.05);
  }
}

// キン（pitch はギャンブルごとに少し変える）
export function kin(pitch = 1) {
  if (!ready()) return;
  played.kin++;
  bell(1975 * pitch, ac.currentTime + 0.005, 0.22, 0.16);
}

// キュイーン: のこぎり波の高さと、こもりを取る帯域を一緒に上げる。細かく震わせる
function sweep(t, p = 1, dur = 0.34, gain = 0.2) {
  const o = ac.createOscillator(), o2 = ac.createOscillator();
  o.type = 'sawtooth'; o2.type = 'square';
  o.frequency.setValueAtTime(420 * p, t);
  o.frequency.exponentialRampToValueAtTime(2300 * p, t + dur);
  o2.frequency.setValueAtTime(840 * p, t);
  o2.frequency.exponentialRampToValueAtTime(4600 * p, t + dur);
  const lfo = ac.createOscillator(), lg = ac.createGain();
  lfo.frequency.value = 26; lg.gain.value = 70 * p;
  lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency);
  const fl = ac.createBiquadFilter();
  fl.type = 'lowpass'; fl.Q.value = 8;
  fl.frequency.setValueAtTime(900, t);
  fl.frequency.exponentialRampToValueAtTime(8000, t + dur);
  const v = ac.createGain(), v2 = ac.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(gain, t + 0.02);
  v.gain.setValueAtTime(gain, t + dur);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.22);
  v2.gain.value = 0.25;
  o.connect(fl); o2.connect(v2).connect(fl);
  fl.connect(v).connect(out);
  for (const x of [o, o2, lfo]) { x.start(t); x.stop(t + dur + 0.3); }
}

export function kyuin(pitch = 1) {
  if (!ready()) return;
  played.kyuin++;
  const t = ac.currentTime + 0.005;
  sweep(t, pitch);
  bell(2637 * pitch, t + 0.3, 0.35, 0.12);
}

// キンキンキン（上がっていく鐘）
function kinkin(t, p = 1) {
  [1568, 1976, 2349, 3136, 3951].forEach((f, i) => bell(f * p, t + i * 0.075, 0.4, 0.17));
}

// キュイン、キュイン、キュイン → キンキンキン
export function mega() {
  if (!ready()) return;
  played.mega++;
  const t = ac.currentTime + 0.005;
  for (let i = 0; i < 3; i++) sweep(t + i * 0.27, 1 + i * 0.12, 0.24, 0.22);
  kinkin(t + 0.85, 1);
  kinkin(t + 1.25, 1.26);
}

// レースの終わり。予想が当たったら上がる和音、それ以外は短い 2 音
export function finish(win) {
  if (!ready()) return;
  played.finish++;
  const t = ac.currentTime + 0.01;
  if (win) { kinkin(t, 1); [1047, 1319, 1568, 2093].forEach((f) => bell(f, t + 0.45, 1.2, 0.09)); }
  else { bell(988, t, 0.3, 0.12); bell(740, t + 0.16, 0.45, 0.12); }
}
