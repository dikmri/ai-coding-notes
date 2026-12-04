// 足が地面に着いた時刻（正解）を、キャラの骨組みから求める。効果音の足音がずれていないかを測る基準にする。
// 使い方: node reports/henshu/tools/contacts.mjs [組] [開始秒] [終了秒] > 出力.json
//   組: avant（既定）・op・feet・side（効果音の試験の映像）。組を省いて秒から書いてもよい（avant）
// 求め方: 1/60 秒ごとに足の水平の速さを見て、振り出した足（2 m/s 超）が 1.2 m/s を下回った時刻を着地（かかとが着く瞬間）とする。
// 間の時刻は、前後の刻みの速さから直線で補う。
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRig, STEP } from '../js/toon/rig.mjs';
import { AVANT } from '../js/film/avant.mjs';
import { OP } from '../js/film/op.mjs';
import { TEST_SHOTS } from '../js/film/shots-test.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const sb = {}; sb.window = sb; vm.createContext(sb);
for (const f of ['data/vroid-b.js', 'data/motion-bn1.js', 'data/motion-bn2.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), sb, { filename: f });
const D = sb.DEKIRU_DATA['vroid-b'], M1 = sb.DEKIRU_DATA['motion-bn1'], M2 = sb.DEKIRU_DATA['motion-bn2'];
const b64 = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
const rig = createRig(D, [M1, M2], b64(D.bin), [b64(M1.bin), b64(M2.bin)]);

const argv = process.argv.slice(2), setName = argv[0] && isNaN(+argv[0]) ? argv.shift() : 'avant';
const CUTS = { avant: AVANT, op: OP, ...TEST_SHOTS }[setName];
if (!CUTS) throw new Error(`組 ${setName} は無い`);
const [t0, t1] = [+(argv[0] ?? 3.5), +(argv[1] ?? 8.5)];
const out = [];
for (const cut of CUTS) {
  if (cut.end <= t0 || cut.start >= t1 || !cut.actors?.length) continue;
  const spec = cut.actors[0], from = Math.max(t0, cut.start), to = Math.min(t1, cut.end);
  let prev = null;
  const swing = [false, false];
  let pv = [0, 0];
  for (let t = from; t <= to + 1e-9; t += STEP) {
    const at = cut.local ? t - cut.start : t, feet = rig.evaluate(spec, at, null).feet;
    if (prev) feet.forEach((f, i) => {
      const vh = Math.hypot(f[0] - prev[i][0], f[2] - prev[i][2]) / STEP;
      if (vh > 2) swing[i] = true;
      if (swing[i] && vh < 1.2) { const k = (pv[i] - 1.2) / (pv[i] - vh); out.push({ t: +(t - STEP + k * STEP).toFixed(4), foot: i ? 'right' : 'left', cut: cut.id }); swing[i] = false; }
      pv[i] = vh;
    });
    prev = feet;
  }
}
out.sort((a, b) => a.t - b.t);
console.log(JSON.stringify({ from: t0, to: t1, contacts: out }, null, 1));
