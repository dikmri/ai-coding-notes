// Forma の模型の動き。Forma には骨も時刻も無いので、部品（glb 1 つ = 1 部品）ごとに、関節の点を中心にページの JS で回す。
// 角度と周期は Blender の側のキーフレームと同じ式にそろえる。座標は Forma の台本と同じ（Z が上、正面は -Y、本人の左は +X）で書き、
// 最後に glTF の座標（Y が上）へ直す: (x, y, z) → (x, z, -y)。
import { about, ident, mul, rotate, scale, translate } from './mat4.mjs';

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const R = (axis, deg) => rotate(axis, deg);
const at = (p, m) => about(p, m);
// Forma の座標 → glTF の座標（-90 度の X 回し）。C·M·C⁻¹
const C = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
const Ci = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
const toGl = (m) => mul(mul(C, m), Ci);
const rad = (d) => (d * Math.PI) / 180;
const smooth = (a, b, t) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };

export const RIGS = {
  // 卓上扇風機: 4 秒で首を左右に 30 度、羽根は 6 回転
  fan(t) {
    const yaw = 30 * Math.sin((Math.PI * 2 * t) / 4);
    const head = at([0, 0.045, 0.29], R(Z, yaw));
    const blades = mul(head, at([0, -0.03, 0.335], R(Y, (-2160 * t) / 4)));
    return { values: { 首振り: `${yaw.toFixed(1)}°`, 羽根: `${(((2160 * t) / 4) % 360).toFixed(0)}°` }, parts: { body: ident(), head, blades } };
  },
  // 金魚: 2 秒で 1 回。尾に近いほど大きく遅れて振り、胸びれはあおぐ
  fish(t) {
    const ph = (Math.PI * 2 * t) / 2;
    const bob = translate(0, 0, 0.003 * Math.sin(ph));
    const body = mul(bob, at([0.02, 0, 0], R(Z, 4 * Math.sin(ph - rad(35)))));
    const tail = mul(body, at([-0.088, 0, 0], R(Z, 20 * Math.sin(ph - rad(155)))));
    const flap = 22 * Math.sin(2 * ph);
    const finL = mul(body, at([0.018, 0.02, -0.016], R(X, flap)));
    const finR = mul(body, at([0.018, -0.02, -0.016], R(X, -flap)));
    return { values: { 尾: `${(20 * Math.sin(ph - rad(155))).toFixed(1)}°`, 胸びれ: `${flap.toFixed(1)}°` }, parts: { body, tail, fin_l: finL, fin_r: finR } };
  },
  // 作業着の大人: 1 秒で 1 歩ずつの歩き（その場で歩く）
  person(t) {
    const p = Math.PI * 2 * t;
    const root = mul(translate(0.008 * Math.sin(p), 0, -0.012 * Math.cos(2 * p)), at([0, 0, 0.9], R(Z, 5 * Math.cos(p))));
    const upper = mul(root, at([0, 0, 1.05], mul(R(Z, -8 * Math.cos(p)), R(X, 3))));
    const parts = { hips: root, torso: upper, head: upper, face: upper, hair: upper };
    const v = {};
    for (const [side, s, ph] of [['l', 1, p], ['r', -1, p + Math.PI]]) {
      const th = -22 * Math.cos(ph);
      const sh = 4 + 55 * Math.max(0, -Math.sin(ph)) ** 1.5 + 8 * Math.max(0, Math.sin(ph + 0.4)) ** 2;
      parts[`leg_u${side}`] = mul(root, at([0.095 * s, 0, 0.9], R(X, th)));
      parts[`leg_l${side}`] = mul(parts[`leg_u${side}`], at([0.095 * s, 0, 0.49], R(X, sh)));
      parts[`arm_u${side}`] = mul(upper, at([0.2 * s, 0, 1.43], R(X, 16 * Math.cos(ph))));
      parts[`arm_l${side}`] = mul(parts[`arm_u${side}`], at([0.21 * s, 0, 1.14], R(X, -(10 + 16 * Math.max(0, -Math.cos(ph))))));
      v[side === 'l' ? '左ひざ' : '右ひざ'] = `${sh.toFixed(0)}°`;
      v[side === 'l' ? '左もも' : '右もも'] = `${th.toFixed(0)}°`;
    }
    return { values: v, parts };
  },
  // 木造住宅: 4 秒で玄関の引き戸を左の壁の中へ 0.95 m 引いて、戻す
  house(t) {
    const tt = t % 4;
    const dx = -0.95 * (smooth(0.8, 1.8, tt) - smooth(2.8, 3.8, tt));
    return { values: { 引き戸: `${(dx * 100).toFixed(0)} cm` }, parts: { house: ident(), door: translate(dx, 0, 0) } };
  },
  // シオリ: 3 秒で右手を上げて 3 回振る・首を少しかしげる・2 秒目のすぐ前にまばたき・リボンが揺れる
  shiori(t) {
    const u = t / 3, w = Math.sin(Math.PI * 2 * 3 * u), sway = Math.sin(Math.PI * 2 * u);
    const tilt = -7 + 3 * sway;
    const head = mul(at([0, 0, 1.21], R([0, -1, 0], -2)), at([0, 0, 1.3], mul(R([0, -1, 0], tilt), R(X, 2))));
    const tb = t % 3;
    const blink = tb < 1.8 ? 1 : tb < 1.9 ? 1 - 9 * (tb - 1.8) : tb < 2.0 ? 0.1 + 9 * (tb - 1.9) : 1;
    const eyes = mul(head, at([0, -0.087, 1.408], scale(1, 1, blink)));
    const armUR = at([-0.15, 0, 1.21], R(Y, 72 + 4 * w));
    const armLR = mul(armUR, at([-0.175, 0, 0.98], mul(R(Y, 78 + 22 * w), R(X, -8))));
    const armUL = at([0.15, 0, 1.21], mul(R(Y, -6), R(X, 4)));
    const armLL = mul(armUL, at([0.175, 0, 0.98], R(X, -12)));
    const ribbon = at([0, 0.19, 1.09], mul(R(Y, 12 * Math.sin(Math.PI * 2 * u - 0.4)), R(X, 4 * sway)));
    return {
      values: { 手: `${(78 + 22 * w).toFixed(0)}°`, 首: `${tilt.toFixed(1)}°`, まぶた: `${(blink * 100).toFixed(0)}%` },
      parts: { body: ident(), head, face: head, hair: head, eyes, arm_ur: armUR, arm_lr: armLR, arm_ul: armUL, arm_ll: armLL, ribbon },
    };
  },
};

/** 部品の行列を glTF の座標へ直して返す */
export function poseForma(sample, t) {
  const r = RIGS[sample](t);
  const parts = {};
  for (const [k, m] of Object.entries(r.parts)) parts[k] = toGl(m);
  return { values: r.values, parts };
}
