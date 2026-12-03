// Forma のサンプルを組み立てて書き出す。
// 使い方: node reports/forma/src/forma/build.mjs <サンプル名> [--pkg <forma-3d の場所>] [--note "メモ"]
// ・<サンプル名>.forma を読み、先頭の `# groups:` に並べた部品を 1 つずつ glb に書き出す（Forma の WASM 版は部品ごとに書き出す）
// ・`# preview:` の部品で 4 面の PNG と寸法つきの SVG を書く
// ・1 回ごとの結果（時間・成否・形の点検）を reports/forma/data/runs.jsonl へ 1 行ずつ足す
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT = resolve(HERE, '..', '..');
const ROOT = resolve(REPORT, '..', '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const sample = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!sample) { console.error('サンプル名を渡してください'); process.exit(2); }
const pkg = resolve(opt('--pkg', join(ROOT, 'runtime', 'forma-pkg', 'node_modules', 'forma-3d')));
const note = opt('--note', '');

const srcPath = join(HERE, `${sample}.forma`);
const src = await readFile(srcPath, 'utf8');
const header = (key) => (src.match(new RegExp(`^#\\s*${key}:\\s*(.+)$`, 'm'))?.[1] ?? '').trim();
const groups = header('groups').split(/\s+/).filter(Boolean);
const preview = header('preview') || groups[0];

const { loadForma } = await import(pathToFileURL(join(pkg, 'lib', 'index.mjs')).href);
const pkgJson = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));

await mkdir(join(REPORT, 'models'), { recursive: true });
await mkdir(join(REPORT, 'img'), { recursive: true });
await mkdir(join(REPORT, 'data'), { recursive: true });
const runsPath = join(REPORT, 'data', 'runs.jsonl');
let attempt = 1;
try {
  const prev = (await readFile(runsPath, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  attempt = prev.filter((r) => r.sample === sample && r.tool === 'forma').length + 1;
} catch { /* 初めての記録 */ }

const rec = {
  time: new Date().toISOString(), sample, tool: 'forma', version: pkgJson.version, attempt, note,
  script: { bytes: Buffer.byteLength(src), lines: src.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length },
};
const engine = await loadForma();
const session = engine.createSession();
try {
  const t0 = performance.now();
  const obs = session.eval(src, { strict: true });
  rec.eval_ms = +(performance.now() - t0).toFixed(2);
  rec.ok = !!obs.ok;
  rec.text = obs.text;
  if (!obs.ok) throw new Error(`strict の点検で止まった: ${obs.text}`);
  const t1 = performance.now();
  rec.parts = {};
  for (const g of groups) {
    const bytes = session.exportBytes('glb', { part: g });
    await writeFile(join(REPORT, 'models', `${sample}-forma-${g}.glb`), bytes);
    const inv = session.invariants(g);
    rec.parts[g] = { glb_bytes: bytes.length, verts: inv.verts, faces: inv.faces, watertight: inv.watertight, non_manifold: inv.non_manifold_edges, genus: inv.genus, volume: +inv.volume.toFixed(6) };
  }
  rec.export_ms = +(performance.now() - t1).toFixed(2);
  // `# preview-loose: yes` のときは、絵のための「全部を合わせる」行だけを strict なしで評価する。
  // 部品（groups）の点検は上の strict の評価で済んでいる。合わせた形は glb には書き出さない
  let shotSession = session;
  if (/^yes$/i.test(header('preview-loose'))) {
    shotSession = engine.createSession();
    shotSession.eval(`${src}\n${header('preview-expr')}`.replace(/^#.*$/gm, ''), { strict: false });
    rec.preview_loose = true;
  }
  const t2 = performance.now();
  await writeFile(join(REPORT, 'img', `${sample}-forma-quad.png`), shotSession.exportBytes('png', { part: preview, size: 1024 }));
  rec.render_ms = +(performance.now() - t2).toFixed(2);
  await writeFile(join(REPORT, 'img', `${sample}-forma-draw.svg`), shotSession.exportBytes('svg', { part: preview }));
  if (shotSession !== session) shotSession.free();
  console.log(obs.text);
  console.log(JSON.stringify({ attempt, eval_ms: rec.eval_ms, export_ms: rec.export_ms, render_ms: rec.render_ms, parts: rec.parts }, null, 1));
} catch (e) {
  rec.ok = false;
  rec.error = String(e?.message || e).slice(0, 2000);
  console.error(`ERR: ${rec.error}`);
  process.exitCode = 1;
} finally {
  session.free();
  await appendFile(runsPath, `${JSON.stringify(rec)}\n`);
}
