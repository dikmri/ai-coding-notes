// OP（オープニング）: YuE2 の曲のサビ前の 4 小節から、サビの 16 小節と、終わりの 2 小節まで（22 小節、約 31.8 秒）。
// カットの切れ目は小節の頭に置く。時刻は OP の頭からの秒。曲の 1 小節 = 4 拍 × 60 / 166 秒（楽譜の Q:1/4=166）。
import { buildCrossingStreet, drawCrossingStreet, CROSS_Z, smooth } from './world.mjs';
import { grade } from './look.mjs';

export const BPM = 166;
export const BEAT = 60 / BPM, BAR = 4 * BEAT;
export const OP_BARS = 22;
export const OP_END = OP_BARS * BAR;
// 曲の中で OP が始まる位置（43 小節目の頭）。楽譜: 前奏 9・A メロ 16・サビ前 22・サビ 16・後奏 5 小節
export const SONG_FROM_BAR = 43;
const b = (n) => n * BAR;

const world = buildCrossingStreet();
const lerp3 = (a, c, k) => a.map((v, i) => v + (c[i] - v) * k);
const street = (extra = {}) => (bk, f, cam, t, hips) => drawCrossingStreet(bk, f, cam, world, { t, hips, ...extra });
// 夜の月の向き（高さ約 18 度、o7 で挙げた手と右の×印の間の上に写る。+z を向くカメラでは +x が画面の左）。渡さないと夕方の太陽と同じ地平線のすぐ上になり、月が家並みに隠れて光の輪だけが空に残った
const MOON = [-0.26, 0.34, 1];

// 1. 警報機を見上げる。灯は曲の拍ごとに入れ替わる（鳴っている扱い）
const c1 = {
  id: 'o1', start: b(0), end: b(2),
  camera: (t) => { const k = smooth(t / b(2)); return { eye: lerp3([-2.0, 1.05, CROSS_Z - 5.8], [-2.3, 1.2, CROSS_Z - 5.0], k), at: [-3.75, 3.75, CROSS_Z - 2.2], fov: 32 }; },
  actors: [], set: street({ bell: [-100, 100], blinkRate: 1 / BEAT, clouds: 12 }), grade: grade({ top: 0.3, red: 0.06 }),
};
// 2. 後ろ姿。カメラが低い所から上がり、空を見上げる
const back = { id: 'op-back', seq: [{ clip: 'walksad', at: 0, from: 0, speed: 0 }], place: { x: -0.4, z: CROSS_Z - 7, yaw: 0 } };
const c2 = {
  id: 'o2', start: b(2), end: b(4), local: true,
  camera: (t) => { const k = smooth((t - b(2)) / b(2)); return { eye: lerp3([0.35, 0.55, CROSS_Z - 10.2], [0.3, 2.3, CROSS_Z - 10.8], k), at: lerp3([-0.4, 1.4, CROSS_Z + 6], [-0.4, 3.6, CROSS_Z + 8], k), fov: 38 }; },
  actors: [back], set: street(), grade: grade({ top: 0.35, flare: true }),
};
// 3. サビ 1 行目: 夕日を背に、こちらへ走ってくる（カメラは前を後ろ向きに下がる）
const runner = { id: 'op-run', seq: [{ clip: 'runhappy', at: 0, from: 0.3 }, { clip: 'run', at: 4.0, from: 0.6, fade: 0.5 }], place: { x: -0.3, z: CROSS_Z - 6, yaw: Math.PI }, face: () => ({ joy: 0.85 }) };
const c3 = {
  id: 'o3', start: b(4), end: b(8), local: true,
  camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [h[0] + 0.35, 0.7, h[2] - 4.4], at: [h[0], 1.1, h[2] + 3], fov: 34 }; },   // 向きを少し下げ、靴と歌詞の帯の間を空ける
  actors: [runner], set: street({ sunDir: [0.05, 0.04, 1] }), tint: [1.05, 0.95, 0.9], grade: grade({ top: 0.25, flare: true }),
};
// 4. サビ 2 行目: 横から付いて歩く。手前を街灯とブロック塀が流れ、奥に自動販売機
//    （walkhappy は腕を前へ伸ばしたままの区間があり、棒を握っているように見えたので、ふつうの walk にした）
const walker = { id: 'op-walk', seq: [{ clip: 'walk', at: 0, from: 0.3 }], place: { x: -0.7, z: 12.5, yaw: 0 }, face: () => ({ joy: 0.6 }) };
const c4 = {
  id: 'o4', start: b(8), end: b(12), local: true,
  camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [4.25, 1.15, h[2] - 0.6], at: [h[0], 1.05, h[2] + 0.5], fov: 40 }; },
  actors: [walker], set: street(), grade: grade({ top: 0.25 }),
};
// 5. サビ 3 行目の前半: 夜になる。足もとの寄り。足音が 2 拍ごとに着く速さと位置で歩かせる
//    （walk は 1 歩 約 0.656 秒。0.9076 倍で 1 歩 = 2 拍 = 0.723 秒。動きの 4.17 秒目が着地なので、そこから始める。tools/contacts.mjs op で確かめた）
const feet = { id: 'op-feet', seq: [{ clip: 'walk', at: 0, from: 4.17, speed: 0.9076 }], place: { x: -0.6, z: 8, yaw: 0 } };
const c5 = {
  id: 'o5', start: b(12), end: b(14), local: true, palette: 'night',
  camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [h[0] + 1.15, 0.22, h[2] + 0.35], at: [h[0] - 0.2, 0.25, h[2] + 0.1], fov: 40 }; },
  actors: [feet], set: street({ palette: 'night', sunDir: MOON, stars: 0.5 }), grade: grade({ vignette: 0.5 }),
};
// 6. サビ 3 行目の後半: 夜の踏切。後ろを灯りの点いた電車が流れる
const stander = { id: 'op-stand', seq: [{ clip: 'walksad', at: 0, from: 0, speed: 0 }], place: { x: -0.5, z: CROSS_Z - 4.3, yaw: Math.PI }, face: () => ({ fun: 0.4 }) };
const c6 = {
  id: 'o6', start: b(14), end: b(16), local: true, palette: 'night',
  camera: (t) => { const k = smooth((t - b(14)) / b(2)); return { eye: lerp3([0.6, 1.25, CROSS_Z - 13], [0.5, 1.3, CROSS_Z - 12.2], k), at: [-0.5, 1.25, CROSS_Z - 2], fov: 24 }; },   // 足もとが歌詞の帯より上に来る高さ
  actors: [stander], set: street({ palette: 'night', sunDir: MOON, stars: 0.65, bell: [-100, 100], blinkRate: 1 / BEAT, train: b(12) - 0.06 }), grade: grade({ vignette: 0.45 }),
};
// 7. サビ 4 行目: 星空を背に、呼びかけてから手を挙げる（低い所から見上げる）
const caller = { id: 'op-call', seq: [{ clip: 'call', at: 0, from: 0.4 }, { clip: 'respond', at: 2.9, from: 0.35, fade: 0.6 }], place: { x: -0.4, z: CROSS_Z - 6, yaw: Math.PI }, face: (t) => ({ joy: smooth((t - 3.1) / 0.5) }) };
const c7 = {
  id: 'o7', start: b(16), end: b(20), local: true, palette: 'night',
  camera: (t) => { const k = smooth((t - b(16)) / b(4)); return { eye: lerp3([0.1, 0.6, CROSS_Z - 11.4], [-0.1, 0.62, CROSS_Z - 10.8], k), at: [-0.4, 0.98, CROSS_Z - 6], fov: 34 }; },   // 全身を入れ、足もとを歌詞の帯より上に置く（1.1 では靴の底が帯に接した）
  // 歌詞は「星が降るまで」。雲を 4 つに減らし、星空が見えるようにする（10 では頭の後ろまで雲がふさいだ）
  actors: [caller], set: street({ palette: 'night', sunDir: MOON, stars: 0.8, clouds: 4 }), grade: grade({ vignette: 0.42 }),
};
// 8. 終わりの 2 小節: 星空へカメラが上がり、題名が出る
const c8 = {
  id: 'o8', start: b(20), end: OP_END + 2,
  camera: (t) => { const k = smooth((t - b(20)) / b(2)); return { eye: [0.2, 1.4, CROSS_Z - 9], at: lerp3([0, 3.5, CROSS_Z + 8], [0, 22, CROSS_Z + 14], k), fov: 40 }; },
  actors: [], palette: 'night', set: street({ palette: 'night', sunDir: MOON, stars: 1 }), grade: grade({ vignette: 0.5 }),
};
export const OP = [c1, c2, c3, c4, c5, c6, c7, c8];

// サビの歌詞（4 小節ずつ）と、OP の字幕の役名（実在の名前は道具と素材の出どころだけ）
export const LYRICS = [
  { from: b(4), to: b(8), text: '鳴らせ まちなり 夕焼けのフォーリー' },
  { from: b(8), to: b(12), text: '拾いあつめた音で 世界を描こう' },
  { from: b(12), to: b(16), text: 'わたしの足音も ここにいた しるし' },
  { from: b(16), to: b(20), text: '鳴らせ まちなり 星が降るまで' },
];
export const CREDITS = [
  { from: b(0.25), to: b(3.6), role: '作詞・脚本・絵・編集', name: 'Claude（Opus 5.5）' },
  { from: b(4.25), to: b(7.6), role: '作曲・歌', name: 'YuE2（m-a-p）' },
  { from: b(8.25), to: b(11.6), role: '人物', name: 'VRoid AvatarSample_B（pixiv）' },
  { from: b(12.25), to: b(15.6), role: '動き', name: 'Bandai Namco Research Motiondataset' },
  { from: b(16.25), to: b(19.6), role: '効果音（アバン）', name: 'ControlFoley（Xiaomi）' },
];
