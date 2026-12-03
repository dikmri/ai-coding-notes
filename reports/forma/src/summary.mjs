// 試行の記録（data/runs.jsonl）と書き出した glb から、ページの計器と表に使う数字をまとめる。
// 使い方: node reports/forma/src/summary.mjs  → reports/forma/data/summary.json
// 三角形の数は、両方の道具で同じ数え方にするため、glb の添え字の数 ÷ 3 で数える（Forma の F は多角形の面の数で、三角形ではない）。
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPORT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = [
  { id: 'fan', kind: '無機物', name: '卓上扇風機', period: 4, groups: ['body', 'head', 'blades'] },
  { id: 'fish', kind: '有機物', name: '金魚', period: 2, groups: ['body', 'tail', 'fin_l', 'fin_r'] },
  { id: 'person', kind: 'リアルな人物', name: '作業着の大人', period: 1, groups: ['hips', 'torso', 'head', 'face', 'hair', 'arm_ul', 'arm_ll', 'arm_ur', 'arm_lr', 'leg_ul', 'leg_ll', 'leg_ur', 'leg_lr'] },
  { id: 'house', kind: 'リアルな建物', name: '2 階建ての木造住宅', period: 4, groups: ['house', 'door'] },
  { id: 'shiori', kind: 'アニメ風の萌えキャラ', name: 'シオリ（オリジナル）', period: 3, groups: ['body', 'head', 'face', 'eyes', 'hair', 'arm_ul', 'arm_ll', 'arm_ur', 'arm_lr', 'ribbon'] },
];

function glbInfo(file) {
  const b = readFileSync(file);
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
  let tris = 0;
  for (const m of j.meshes || []) for (const p of m.primitives) tris += (p.indices != null ? j.accessors[p.indices].count : j.accessors[p.attributes.POSITION].count) / 3;
  return { bytes: b.length, tris, meshes: (j.meshes || []).length, materials: (j.materials || []).length, bones: (j.skins || []).reduce((a, s) => a + s.joints.length, 0), anims: (j.animations || []).length, images: (j.images || []).length };
}

const runs = readFileSync(join(REPORT, 'data/runs.jsonl'), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const models = readdirSync(join(REPORT, 'models'));
const out = { generated: new Date().toISOString(), samples: [] };
for (const s of SAMPLES) {
  const entry = { ...s, tools: {} };
  for (const tool of ['forma', 'blender']) {
    const rs = runs.filter((r) => r.sample === s.id && r.tool === tool);
    const ok = rs.filter((r) => r.ok);
    const last = ok.at(-1) || {};
    const files = tool === 'forma' ? s.groups.map((g) => `${s.id}-forma-${g}.glb`) : [`${s.id}-blender.glb`];
    const info = files.map((f) => ({ file: f, ...glbInfo(join(REPORT, 'models', f)) }));
    // 最初の試行から最初の成功まで（台本を書く時間は入らない）。作る時間は成功した回の中央の値（機械の混み具合で回ごとに揺れる）
    const t0 = Date.parse(rs[0]?.time), t1 = Date.parse(ok[0]?.time);
    const makes = ok.map((r) => (tool === 'forma' ? r.eval_ms : r.build_ms)).sort((a, b) => a - b);
    entry.tools[tool] = {
      version: last.version,
      attempts: rs.map((r) => ({ ok: !!r.ok, note: r.note, error: r.ok ? '' : String(r.error || '').split('\n').filter(Boolean).at(-1)?.slice(0, 200) })),
      make_ms: makes.length ? makes[(makes.length - 1) >> 1] : null,
      make_range: makes.length ? [makes[0], makes.at(-1)] : null,
      first_ok: rs.findIndex((r) => r.ok) + 1,
      export_ms: last.export_ms ?? null,
      render_ms: last.render_ms ?? null,
      script_lines: last.script?.lines ?? null,
      script_bytes: last.script?.bytes ?? null,
      common_lines: last.common?.lines ?? null,
      span_min: Number.isFinite(t0) && Number.isFinite(t1) ? Math.round((t1 - t0) / 6000) / 10 : null,
      files: info,
      glb_bytes: info.reduce((a, x) => a + x.bytes, 0),
      tris: info.reduce((a, x) => a + x.tris, 0),
      bones: info.reduce((a, x) => a + x.bones, 0),
      parts: tool === 'forma' ? info.length : info[0].meshes,
      anims: info.reduce((a, x) => a + x.anims, 0),
      images: info.reduce((a, x) => a + x.images, 0),
    };
  }
  out.samples.push(entry);
}
const extra = models.filter((f) => !out.samples.some((s) => Object.values(s.tools).some((t) => t.files.some((x) => x.file === f))));
if (extra.length) console.warn('どの見本にも入らない glb:', extra.join(', '));
writeFileSync(join(REPORT, 'data/summary.json'), `${JSON.stringify(out, null, 1)}\n`);
for (const s of out.samples) {
  for (const [tool, t] of Object.entries(s.tools)) {
    console.log(`${s.id.padEnd(7)} ${tool.padEnd(8)} 試行 ${t.attempts.filter((a) => a.ok).length}/${t.attempts.length}  作る ${String(Math.round(t.make_ms)).padStart(6)} ms  台本 ${String(t.script_lines).padStart(4)} 行  三角形 ${String(t.tris).padStart(6)}  glb ${(t.glb_bytes / 1024).toFixed(0).padStart(5)} KB  骨 ${t.bones}  部品 ${t.parts}  ${t.span_min} 分`);
  }
}
