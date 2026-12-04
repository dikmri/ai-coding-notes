// 1 コマを 3 枚の層で描く: 背景（2D）・キャラ（WebGL、背景は透明）・前景（2D、キャラより手前の電柱など）。
// 層を分けておくと、キャラだけの層（正解の切り抜き）を、背景抜きの検証にそのまま使える。
import { createRig } from '../toon/rig.mjs';
import { createToon } from '../toon/toon.mjs';
import { persp, lookAt, mul } from '../toon/core.mjs';
import { PALETTES, drawBlobShadow } from './world.mjs';

const b64 = async (s) => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : new Uint8Array(await (await fetch('data:application/octet-stream;base64,' + s)).arrayBuffer()));

export function makeCamera(eye, at, fovDeg, w, h) {
  const fov = fovDeg * Math.PI / 180;
  return { eye, at, fov, w, h, focal: h / 2 / Math.tan(fov / 2), VP: mul(persp(fov, w / h, 0.05, 2000), lookAt(eye, at)) };
}

// maskFront: 前景の層（キャラより手前の電車・電柱など）を緑一色で塗り、色の仕上げ（周辺の暗さ・光）を描かない。
//   キャラだけの正解の版で、手前の物に隠れた所を「人ではない」と数えるため
export async function createStage(root, { width, height, scale = 1, maskFront = false }) {
  const W = Math.round(width * scale), H = Math.round(height * scale);
  const mk = (cls) => { const c = document.createElement('canvas'); c.className = cls; c.width = W; c.height = H; root.append(c); return c; };
  const back = mk('layer back'), glc = mk('layer chara'), front = mk('layer front');
  const gl = glc.getContext('webgl2', { antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true });
  const D = window.DEKIRU_DATA['vroid-b'], M1 = window.DEKIRU_DATA['motion-bn1'], M2 = window.DEKIRU_DATA['motion-bn2'];
  const [bytes, m1, m2] = await Promise.all([b64(D.bin), b64(M1.bin), b64(M2.bin)]);
  const rig = createRig(D, [M1, M2], bytes, [m1, m2]);
  const toon = createToon(gl, D, bytes);
  await toon.ready;
  const bx = back.getContext('2d'), fx = front.getContext('2d');

  // cut: { start, local, camera(t, ctx) → {eye, at, fov}, actors: [spec], set(back, front, cam, t, hips), palette, grade(ctx, cam, t) }
  // t は全体の時刻。local のカットでは、人の動きだけカットの頭からの時刻で進める
  function render(cut, t) {
    const at = cut.local ? t - cut.start : t, actors = cut.actors || [];
    const c = cut.camera(t, { hips: (i) => rig.evaluate(actors[i], at, null).hips }), cam = makeCamera(c.eye, c.at, c.fov ?? 30, W, H);
    const P = PALETTES[cut.palette || 'dusk'];
    const poses = actors.map((a) => rig.evaluate(a, at, c.eye));
    bx.setTransform(1, 0, 0, 1, 0, 0); fx.setTransform(1, 0, 0, 1, 0, 0);
    bx.clearRect(0, 0, W, H); fx.clearRect(0, 0, W, H);
    cut.set(bx, fx, cam, t, poses[0]?.hips);
    for (const p of poses) drawBlobShadow(bx, cam, p.feet, P);
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const L = cut.light || P.light, n = Math.hypot(...L);
    for (const p of poses) toon.draw(p, { VP: cam.VP, L: L.map((v) => v / n), camPos: c.eye, rim: cut.rim || P.rim, rimPow: cut.rimPow ?? 2.4, tint: cut.tint || P.tint, outlineScale: cut.outline ?? 1 });
    if (maskFront) { fx.save(); fx.globalCompositeOperation = 'source-in'; fx.fillStyle = '#00ff00'; fx.fillRect(0, 0, W, H); fx.restore(); }
    else if (cut.grade) cut.grade(fx, cam, t);
    return { cam, poses };
  }
  // カットの最初のコマの前に、そのカットの人の揺れものを期限まで進めておく（rig.prepare）。
  // busy（いま描いているカットの人）には触らない。全員が済んだら done: true
  function prepare(cut, deadline, busy = []) {
    let done = true, steps = 0;
    for (const a of cut.actors || []) {
      if (busy.includes(a)) continue;
      const r = rig.prepare(a, cut.local ? 0 : cut.start, deadline);
      steps += r.steps; done = done && r.done;
    }
    return { done, steps };
  }
  return { render, prepare, rig, layers: { back, chara: glc, front }, size: [W, H] };
}
