// entries/3d-more.js の「3d-vroid-motion」の core() の中身と、カメラの行列の 2 つの関数を、
// reports/henshu/js/toon/core.mjs へそのまま写す（手で写すと誤りが入るため）。
// 使い方: node extract-core.mjs <worktree>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const lines = readFileSync(join(root, 'entries/3d-more.js'), 'utf8').split('\n');
const find = (re, from = 0) => { for (let i = from; i < lines.length; i++) if (re.test(lines[i])) return i; throw new Error('not found: ' + re); };
const item = find(/^  id: '3d-vroid-motion'/);
const coreStart = find(/^  core\(\) \{/, item) + 1;
const coreEnd = find(/^  \},$/, coreStart);          // core() の閉じ
const body = lines.slice(coreStart, coreEnd).map((l) => l.replace(/^    /, ''));
const js = find(/^  js\(\) \{/, coreEnd);
const persp = find(/^    const persp = /, js);
const look = find(/^    function lookAt\(e, t\) \{/, js);
const cam = [lines[persp], ...lines.slice(look, look + 4)].map((l) => l.replace(/^    /, ''));
const names = ['dequant', 'octDecode', 'morphInto', 'qmul', 'qconj', 'qaxis', 'qrot', 'norm3', 'qfromTo', 'qslerp', 'sampleClip', 'springStep', 'lookAtMap', 'eyeAngles', 'trs', 'mul', 'persp', 'lookAt', 'view'];
const out = [
  '// VRoid のキャラを描くための計算（DOM を使わない）。',
  '// 図鑑の項目「VRoid のキャラを人の動きで動かす」（entries/3d-more.js の 3d-vroid-motion）の core() と、',
  '// カメラの行列の 2 つの関数を、そのまま写した物。写し方は reports/henshu/tools/extract-core.mjs。',
  ...body,
  ...cam,
  `export { ${names.join(', ')} };`,
  '',
].join('\n');
mkdirSync(join(root, 'reports/henshu/js/toon'), { recursive: true });
writeFileSync(join(root, 'reports/henshu/js/toon/core.mjs'), out);
console.log('wrote', out.split('\n').length, 'lines');
