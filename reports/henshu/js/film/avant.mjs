// アバン（本編の前の短い場面）の 5 カット。時刻はすべてアバンの頭からの秒。
// 千種ナツメが、夕方の踏切で、通り過ぎる電車の向こうから手を挙げる。
import { buildCrossingStreet, drawCrossingStreet, CROSS_Z, smooth } from './world.mjs';
import { grade } from './look.mjs';

const world = buildCrossingStreet();
export const BELL = [7.4, 17.2];     // 踏切が鳴っている間
export const TRAIN_ENTER = 9.0;      // 電車が画面の右の外（x = 70）にいる時刻
const lerp3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const street = (extra = {}) => (b, f, cam, t, hips) => drawCrossingStreet(b, f, cam, world, { t, hips, bell: BELL, train: TRAIN_ENTER, ...extra });

// 歩いて踏切へ向かう（カット 1 と 2 で同じ人として続ける）
const walker = { id: 'avant-walk', seq: [{ clip: 'walk', at: 0, from: 0.4 }], place: { x: -0.6, z: 6, yaw: 0 } };
// 踏切の手前で待つ（向こう側から見る）。腕を体に沿わせた立ち姿（walksad の歩き出す前の 1 コマ）で止める
const waiter = { id: 'avant-wait', seq: [{ clip: 'walksad', at: 0, from: 0, speed: 0 }], place: { x: -0.7, z: CROSS_Z - 4.3, yaw: 0 }, face: (t) => ({ fun: 0.25 * smooth((t - 1.5) / 2) }) };
// 電車が過ぎたあと、手を挙げて笑う
const raiser = { id: 'avant-raise', seq: [{ clip: 'walksad', at: 0, from: 0, speed: 0 }, { clip: 'respond', at: 0.7, from: 0.35, fade: 0.6 }], place: { x: -0.7, z: CROSS_Z - 4.3, yaw: 0 }, face: (t) => ({ joy: smooth((t - 0.9) / 0.5) }) };

export const AVANT = [
  { // 1. 夕焼けの空と電線から、道へ下りる
    id: 'a1', start: 0, end: 3.5,
    camera: (t) => { const k = smooth(t / 3.5); return { eye: [1.2, 1.25, 1.5], at: lerp3([1.8, 10, 20], [0.2, 1.6, 30], k), fov: 34 }; },
    actors: [], set: street(), grade: grade({ top: 0.35 }),
  },
  { // 2. 後ろから付いて歩く
    id: 'a2', start: 3.5, end: 8.5,
    camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [h[0] + 0.9, 1.05, h[2] - 3.6], at: [h[0] + 0.2, 1.25, h[2] + 6], fov: 36 }; },
    actors: [walker], set: street(), grade: grade({ top: 0.3 }),
  },
  { // 3. 警報機のアップ（灯が交互に光り、竿が下りる）
    id: 'a3', start: 8.5, end: 11,
    camera: (t) => { const k = smooth((t - 8.5) / 2.5); return { eye: lerp3([-2.2, 1.7, CROSS_Z - 5.6], [-2.45, 1.85, CROSS_Z - 5.0], k), at: [-3.4, 2.75, CROSS_Z - 2.4], fov: 30 }; },
    actors: [], set: street(), grade: grade({ top: 0.25, red: 0.12 }),
  },
  { // 4. 向こう側から。待つナツメの前を電車が通り過ぎる
    // カメラの高さ 1.6 m: 車体の裾（0.95 m）の線が、ナツメの位置で膝（0.48 m）と指先（0.69 m）の間の 0.56 m を通る。
    // 前の 1.3 m では 0.74 m を通り、スカートの裾と指先にちょうど重なって、腰から上が電車にめり込んで見えた
    id: 'a4', start: 11, end: 17.6,
    camera: () => ({ eye: [0.7, 1.6, CROSS_Z + 11], at: [-0.68, 1.05, CROSS_Z - 4.3], fov: 15 }),
    actors: [waiter], local: true, set: street(), grade: grade({ top: 0.2 }),
  },
  { // 5. 手を挙げて笑う（夕日を正面から受ける）
    id: 'a5', start: 17.6, end: 22,
    camera: (t) => { const k = smooth((t - 17.6) / 4.4); return { eye: lerp3([0.0, 1.42, CROSS_Z - 1.2], [-0.15, 1.45, CROSS_Z - 1.6], k), at: [-0.75, 1.32, CROSS_Z - 4.3], fov: 32 }; },
    actors: [raiser], local: true, tint: [1.08, 1.0, 0.95], set: street(), grade: grade({ top: 0.2, flare: true, white: [21.3, 22] }),
  },
];
export const AVANT_END = 22;
