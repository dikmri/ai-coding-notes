// プレーヤーの確かめ: 画面の無い Chrome（音なし）で ?capture=1 を開き、指定の時刻の絵を PNG にする
// 使い方: node shots.mjs <出力フォルダ> [時刻,時刻,...|cuts] [幅]
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { fileURLToPath } from 'node:url';
const PROFILE = fileURLToPath(new URL('../../../runtime/chrome-itoko', import.meta.url));
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const which = process.argv[3] || 'cuts';
const width = Number(process.argv[4] || 1280);
mkdirSync(out, { recursive: true });
const page = await openBrowser({ width, height: Math.round(width * 9 / 16) + 80, profile: PROFILE });
try {
  await page.navigate('http://localhost:8801/reports/itoko/player/?capture=1');
  const info = await page.evaluate(`(async () => { const r = await window.__itoko.ready; return r; })()`);
  if (!info) throw new Error('ready が返らない: ' + page.consoleErrors.join(' | '));
  let times;
  if (which === 'cuts') times = info.cuts.map((c) => +((c.start + c.end) / 2).toFixed(2));
  else times = which.split(',').map(Number);
  const res = [];
  for (const t of times) {
    const r = await page.evaluate(`(() => { const i = window.__itoko.renderAt(${t}); return { i, url: document.getElementById('stage').toDataURL('image/png') }; })()`);
    const name = `t${String(t.toFixed(2)).padStart(7, '0')}.png`;
    writeFileSync(join(out, name), Buffer.from(r.url.split(',')[1], 'base64'));
    res.push({ t, name, ...r.i });
  }
  console.log(JSON.stringify(res));
  if (page.consoleErrors.length) console.log('console errors:', page.consoleErrors.slice(0, 10));
} finally {
  await page.close();
}
