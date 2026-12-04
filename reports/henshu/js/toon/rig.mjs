// キャラの骨組み: 時刻 t の骨の行列と表情の重みを、時刻だけから決める（DOM と WebGL を使わない）。
// 書き出し（HyperFrames）はコマを順に、プレーヤーは好きな時刻へ飛んで描く。どちらでも同じ絵になるように、
// 揺れもの（髪・スカート）はカットの始まりの WARM 秒前から 1/60 秒刻みで進め、t はその刻みに丸める。
// 計算の元は図鑑の項目「VRoid のキャラを人の動きで動かす」（core.mjs）。
import { dequant, qmul, qconj, qaxis, qrot, norm3, qslerp, sampleClip, springStep, eyeAngles, trs, mul, view } from './core.mjs';

export const STEP = 1 / 60;
export const WARM = 0.8;          // 揺れものを落ち着かせるため、カットの前に最初の姿勢のまま進める秒数
const FADE = 0.5;                 // 動きと動きを混ぜる秒数（指定が無いとき）
const R = [0, 1, 0, 0];           // VRM 0.x は -Z を向いているので、縦の軸で 180 度回して正面（+Z）へ
const PRESETS = ['blink', 'joy', 'fun', 'sorrow', 'angry', 'a', 'i', 'u', 'e', 'o'];
const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

// 文字列から決まる乱数（まばたきの時刻をカットごとに固定する）
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

export function createRig(D, MO, bytes, mbytes) {
  const N = D.nodes, H = D.humanoid, kids = N.map(() => []);
  N.forEach((n, i) => { if (n.parent >= 0) kids[n.parent].push(i); });
  const order = []; (function walk(i) { order.push(i); kids[i].forEach(walk); })(0);
  N.forEach((n, i) => { if (n.parent < 0 && i !== 0) (function walk(j) { order.push(j); kids[j].forEach(walk); })(i); });
  const flipZ = (v) => [v[0], v[1], -v[2]];   // VRM 0.x の揺れものの向きと当たり判定の位置は、Z が逆向きで書かれている
  const LIN = [0, 0, 0, 1, 1, 1, 1, 0];
  const LOOK = D.lookAt?.verticalUp ? D.lookAt : { horizontalInner: { curve: LIN, xRange: 90, yRange: 8 }, horizontalOuter: { curve: LIN, xRange: 90, yRange: 12 }, verticalDown: { curve: LIN, xRange: 90, yRange: 10 }, verticalUp: { curve: LIN, xRange: 90, yRange: 10 } };

  // 揺れものの決まり（状態は持たない。状態はカットごとの sim に入れる）
  const springDefs = [];
  for (const g of D.springs) {
    const setup = (n) => {
      const ch = kids[n], local = ch.length ? N[ch[0]].t : (() => { const t = N[n].t, l = Math.hypot(...t) || 1; return t.map((v) => v / l * 0.07); })();
      springDefs.push({ node: n, axis: norm3(local), len: Math.hypot(...local), stiff: g.stiffness, grav: g.gravityPower, gdir: flipZ(g.gravityDir), drag: g.drag, hit: g.hitRadius, cols: g.colliderGroups });
      ch.forEach(setup);
    };
    g.bones.forEach(setup);
  }

  // 動きのデータは 1 つでも、配列で複数でもよい（同じ道具で同じキャラへ変換した物は、骨の並びが同じ）
  const MOS = Array.isArray(MO) ? MO : [MO], MBS = Array.isArray(MO) ? mbytes : [mbytes];
  const bones = MOS[0].bones;
  if (MOS.some((m) => m.bones.join() !== bones.join())) throw new Error('動きのデータの骨の並びが違う');
  const BI = Object.fromEntries(bones.map((b, k) => [b, k]));
  const clips = Object.fromEntries(MOS.flatMap((m, k) => m.clips.map((cl) => [cl.name, { ...cl, rotA: view(MBS[k], cl.rot), hipsA: dequant(view(MBS[k], cl.hips), cl.hips.min, cl.hips.max, 3), len: (cl.frames - 1) / cl.fps }])));
  const humanNode = Object.entries(Object.fromEntries(bones.map((b) => [H[b], b]))).map(([n, b]) => [+n, BI[b]]);
  const skin = D.skins[0], ibm = view(bytes, skin.ibm);
  const exprOf = Object.fromEntries(D.expressions.map((e) => [e.preset, e.binds]));

  // ---- 動きの並び（seq）: [{ clip, at（カットの中の開始秒）, from（動きの中の開始秒）, speed, fade, carry }] ----
  const clipTime = (s, t) => { const c = clips[s.clip]; return Math.min(c.len, Math.max(0, (s.from || 0) + (t - s.at) * (s.speed ?? 1))); };
  const rawPose = (s, t) => { const c = clips[s.clip]; return sampleClip(c, c.rotA, c.hipsA, clipTime(s, t)); };
  // 各区間の腰の起点: 前の区間で歩いた分を引き継ぐ（carry: false なら置き場所へ戻す）
  function origins(seq) {
    if (seq._o) return seq._o;
    const o = [[0, 0]];
    for (let k = 1; k < seq.length; k++) {
      const p = seq[k - 1], a = rawPose(p, seq[k].at).hips, b = rawPose(p, p.at).hips;
      o.push(seq[k].carry === false ? [0, 0] : [o[k - 1][0] + a[0] - b[0], o[k - 1][1] + a[2] - b[2]]);
    }
    Object.defineProperty(seq, '_o', { value: o });
    return o;
  }
  function segPose(seq, k, t) {
    const s = seq[k], p = rawPose(s, t), h0 = rawPose(s, s.at).hips, o = origins(seq)[k];
    return { rot: p.rot, hips: [p.hips[0] - h0[0] + o[0], p.hips[1], p.hips[2] - h0[2] + o[1]] };
  }
  function seqPose(seq, t) {
    let k = 0;
    for (let i = 0; i < seq.length; i++) if (seq[i].at <= t) k = i;
    const cur = segPose(seq, k, t);
    if (k === 0) return cur;
    const w = smooth((t - seq[k].at) / (seq[k].fade ?? FADE));
    if (w >= 1) return cur;
    const prev = segPose(seq, k - 1, t);
    return { rot: cur.rot.map((q, i) => qslerp(prev.rot[i], q, w)), hips: cur.hips.map((v, i) => prev.hips[i] + (v - prev.hips[i]) * w) };
  }

  // ---- 1 刻みの骨の計算（揺れものは sim の状態を進める） ----
  function rootOf(place = {}) {
    const q = qmul(qaxis([0, 1, 0], place.yaw || 0), R);
    return { t: [place.x || 0, place.y || 0, place.z || 0], q };
  }
  function fk(sim, p, dt, camModel) {
    const local = sim.local, Wp = sim.Wp, Wq = sim.Wq;
    for (const [n, bi] of humanNode) local[n] = p.rot[bi];
    for (const i of order) {
      const n = N[i], par = n.parent;
      const t = i === H.hips ? p.hips : n.t;
      const pp = par >= 0 ? Wp[par] : [0, 0, 0], pq = par >= 0 ? Wq[par] : [0, 0, 0, 1];
      const d = qrot(pq, t); Wp[i] = [pp[0] + d[0], pp[1] + d[1], pp[2] + d[2]];
      const s = sim.springs.get(i);
      if (s) {
        const restDir = qrot(pq, s.axis), sph = [];
        for (const g of s.cols) for (const c2 of sim.spheres[g]) sph.push(c2);
        Wq[i] = qmul(springStep(s, Wp[i], restDir, dt, sph), pq);
      } else if (camModel && (i === H.leftEye || i === H.rightEye)) {
        const v = qrot(qconj(pq), [camModel[0] - Wp[i][0], camModel[1] - Wp[i][1], camModel[2] - Wp[i][2]]);
        const [yaw, pit] = eyeAngles(v, i === H.leftEye ? 'left' : 'right', LOOK);
        Wq[i] = qmul(pq, qmul(qaxis([0, 1, 0], yaw), qaxis([1, 0, 0], pit)));
      } else Wq[i] = qmul(pq, local[i]);
    }
    sim.spheres = D.colliders.map((cg) => cg.colliders.map((k) => { const o = qrot(Wq[cg.node], flipZ(k.offset)); return { p: [Wp[cg.node][0] + o[0], Wp[cg.node][1] + o[1], Wp[cg.node][2] + o[2]], r: k.radius }; }));
  }
  const newSim = () => ({
    g: -1,
    springs: new Map(springDefs.map((d) => [d.node, { ...d, cur: null, prev: null }])),
    spheres: D.colliders.map(() => []),
    local: N.map((n) => n.r.slice()), Wp: N.map(() => [0, 0, 0]), Wq: N.map(() => [0, 0, 0, 1]),
  });
  const sims = new WeakMap();

  // ---- 表情: 指定（face(t)）＋カットごとに決まったまばたき ----
  function blinkAt(spec, t) {
    if (!spec._blink) {
      const rnd = seeded(String(spec.id ?? 'cut')), times = [];
      for (let x = 0.6 + rnd() * 1.5; x < 600; x += 2.4 + rnd() * 3) times.push(x);
      Object.defineProperty(spec, '_blink', { value: times });
    }
    for (const b of spec._blink) { if (b > t) break; const u = (t - b) / 0.15; if (u < 1) return Math.sin(u * Math.PI); }
    return 0;
  }
  function morphWeights(spec, t) {
    const f = spec.face ? spec.face(t) : {};
    const want = { ...f };
    want.blink = f.blink ?? blinkAt(spec, t) * (1 - Math.min(1, (f.joy || 0) + (f.fun || 0)));   // 笑顔で目を細めているときは、まばたきしない
    const w = new Map();
    for (const preset of PRESETS) {
      const k = Math.min(1, Math.max(0, want[preset] || 0));
      if (!k) continue;
      for (const b of exprOf[preset] || []) { const key = b.mesh + '/' + b.morph; w.set(key, Math.min(1, (w.get(key) || 0) + b.weight * k)); }
    }
    return w;
  }

  // ---- 時刻 t の最初のコマを描く前に、揺れものの刻みを期限（performance.now() の値）まで前もって進める ----
  // evaluate は、そのカットで初めて描くときに 0 秒から t までの刻みをまとめて計算する（アバンの a2 では 258 刻み、約 45 ms）。
  // カメラ（目線）は刻みの中で揺れものに効かず、evaluate の最後で向け直すので、ここで進めても描く姿勢は変わらない
  function prepare(spec, t, deadline) {
    let sim = sims.get(spec);
    const g = Math.max(0, Math.round((t + WARM) / STEP));
    if (!sim || sim.g > g) { sim = newSim(); sims.set(spec, sim); }
    let steps = 0;
    while (sim.g < g && performance.now() < deadline) {
      sim.g++; steps++;
      fk(sim, seqPose(spec.seq, Math.max(0, sim.g * STEP - WARM)), STEP, null);
      sim.last = null;
    }
    return { done: sim.g >= g, steps };
  }

  // ---- 外へ出す: 時刻 t の骨の行列・腰と足と頭の位置（世界）・表情の重み ----
  function evaluate(spec, t, eyeWorld) {
    let sim = sims.get(spec);
    const g = Math.max(0, Math.round((t + WARM) / STEP));
    if (!sim || sim.g > g) { sim = newSim(); sims.set(spec, sim); }
    const root = rootOf(spec.place);
    const camModel = eyeWorld ? qrot(qconj(root.q), [eyeWorld[0] - root.t[0], eyeWorld[1] - root.t[1], eyeWorld[2] - root.t[2]]) : null;
    if (sim.g < g) {
      while (sim.g < g) {
        sim.g++;
        const tk = Math.max(0, sim.g * STEP - WARM);
        fk(sim, seqPose(spec.seq, tk), STEP, sim.g === g ? camModel : null);
      }
      sim.last = null;
    }
    if (!sim.last || sim.lastEye !== String(camModel)) {
      // 目線だけは、最後の刻みの姿勢のまま、いまのカメラへ向け直す（揺れものは進めない）
      if (camModel) {
        for (const i of [H.leftEye, H.rightEye]) {
          const pq = sim.Wq[N[i].parent], pp = sim.Wp[i];
          const v = qrot(qconj(pq), [camModel[0] - pp[0], camModel[1] - pp[1], camModel[2] - pp[2]]);
          const [yaw, pit] = eyeAngles(v, i === H.leftEye ? 'left' : 'right', LOOK);
          sim.Wq[i] = qmul(pq, qmul(qaxis([0, 1, 0], yaw), qaxis([1, 0, 0], pit)));
        }
      }
      const rootM = trs(root.t, root.q), joints = new Float32Array(16 * skin.joints.length);
      skin.joints.forEach((n, j) => joints.set(mul(mul(rootM, trs(sim.Wp[n], sim.Wq[n])), ibm.subarray(j * 16, j * 16 + 16)), j * 16));
      const world = (p) => { const d = qrot(root.q, p); return [root.t[0] + d[0], root.t[1] + d[1], root.t[2] + d[2]]; };
      const mid = (a, b) => world([(sim.Wp[a][0] + sim.Wp[b][0]) / 2, (sim.Wp[a][1] + sim.Wp[b][1]) / 2, (sim.Wp[a][2] + sim.Wp[b][2]) / 2]);
      sim.last = { joints, hips: world(sim.Wp[H.hips]), head: world(sim.Wp[H.head]), feet: [mid(H.leftFoot, H.leftToes), mid(H.rightFoot, H.rightToes)] };
      sim.lastEye = String(camModel);
    }
    return { ...sim.last, morph: morphWeights(spec, t) };
  }

  return { evaluate, prepare, clipNames: Object.keys(clips), clipLen: (name) => clips[name].len, jointCount: skin.joints.length };
}
