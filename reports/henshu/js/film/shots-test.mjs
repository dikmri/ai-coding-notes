// 効果音の合い方を比べるための 5 秒の試験の映像。アバンのカット 2（後ろから付いて歩く）と同じ歩きを、
// 映す角度だけ変えて撮る。動きの 3.9 秒目から始めるので、着地の時刻はアバンの 3.5〜8.5 秒の区間と同じになる。
import { buildCrossingStreet, drawCrossingStreet } from './world.mjs';
import { grade } from './look.mjs';

const world = buildCrossingStreet();
const street = (b, f, cam, t, hips) => drawCrossingStreet(b, f, cam, world, { t: t + 3.5, hips });
const walker = () => ({ id: 'test-walk', seq: [{ clip: 'walk', at: 0, from: 3.9 }], place: { x: -0.6, z: 9.1, yaw: 0 } });

export const TEST_SHOTS = {
  // 足もとの寄り（地面の高さから横に）
  feet: [{ id: 't-feet', start: 0, end: 5, local: true, actors: [walker()], set: street, grade: grade({ top: 0.2 }),
    camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [h[0] + 1.2, 0.24, h[2] + 0.25], at: [h[0] - 0.2, 0.2, h[2] + 0.1], fov: 40 }; } }],
  // 全身を真横から
  side: [{ id: 't-side', start: 0, end: 5, local: true, actors: [walker()], set: street, grade: grade({ top: 0.2 }),
    camera: (t, ctx) => { const h = ctx.hips(0); return { eye: [3.0, 1.0, h[2] + 0.2], at: [h[0], 0.9, h[2] + 0.2], fov: 42 }; } }],
};
