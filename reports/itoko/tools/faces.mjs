// 表情の確かめ: 顔の寄りで、表情の組を 1 つずつ描いて PNG にする
// 使い方: node faces.mjs <出力フォルダ> <faces.json>   faces.json: { "t": 60, "cam": {...}, "list": [ { "name", "who", "w": {...} } ] }
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { fileURLToPath } from 'node:url';
const PROFILE = fileURLToPath(new URL('../../../runtime/chrome-itoko', import.meta.url));
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [out, spec] = process.argv.slice(2);
const S = JSON.parse(readFileSync(spec, 'utf8'));
mkdirSync(out, { recursive: true });
const page = await openBrowser({ width: 960, height: 620, profile: PROFILE });
try {
  await page.navigate('http://localhost:8801/reports/itoko/player/?capture=1');
  await page.evaluate(`(async () => await window.__itoko.ready)()`);
  let i = 0;
  for (const e of S.list) {
    const test = { face: { [e.who]: e.w }, cam: { who: e.who, ...(S.cam || {}), ...(e.cam || {}) } };
    const r = await page.evaluate(`(() => { const i = window.__itoko.renderAt(${e.t ?? S.t}, 0, ${JSON.stringify(test)}); return { i, url: document.getElementById('stage').toDataURL('image/png') }; })()`);
    const name = `${String(i++).padStart(2, '0')}-${e.who}-${e.name}.png`;
    writeFileSync(join(out, name), Buffer.from(r.url.split(',')[1], 'base64'));
    console.log(name, JSON.stringify(r.i.lens));
  }
  if (page.consoleErrors.length) console.log('console errors:', page.consoleErrors.slice(0, 5));
} finally { await page.close(); }
