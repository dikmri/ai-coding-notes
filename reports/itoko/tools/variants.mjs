// 光の設定を変えた絵を並べる: node variants.mjs <出力フォルダ> <spec.json>  spec: [{ "name", "t", "test": {...} }]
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
  await page.navigate('http://localhost:8801/reports/itoko/player/?capture=1' + (process.env.ITOKO_QUERY || ''));   // 例: ITOKO_QUERY='&noflat=1'
  await page.evaluate(`(async () => await window.__itoko.ready)()`);
  let i = 0;
  for (const e of S) {
    const r = await page.evaluate(`(() => { window.__itoko.renderAt(${e.t}, 0, ${JSON.stringify(e.test || null)}); const i = window.__itoko.renderAt(${e.t}, 0, ${JSON.stringify(e.test || null)}); return { i, url: document.getElementById('stage').toDataURL('image/png') }; })()`);
    const name = `${String(i++).padStart(2, '0')}-${e.name}.png`;
    writeFileSync(join(out, name), Buffer.from(r.url.split(',')[1], 'base64'));
  }
  if (page.consoleErrors.length) console.log('console errors:', page.consoleErrors.slice(0, 5));
} finally { await page.close(); }
