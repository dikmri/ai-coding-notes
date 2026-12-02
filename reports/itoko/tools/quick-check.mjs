// 再生して 6 秒後と、90 秒へ飛んだ後のエラーを見る（音なし）
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { fileURLToPath } from 'node:url';
const PROFILE = fileURLToPath(new URL('../../../runtime/chrome-itoko', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await openBrowser({ width: 1280, height: 800, profile: PROFILE });
const ev = (s) => page.evaluate(`(() => { ${s} })()`);
try {
  await page.navigate('http://localhost:8801/reports/itoko/');
  for (let i = 0; i < 100 && await ev(`return document.getElementById('play').disabled`); i++) await sleep(200);
  const b = await ev(`const e = document.getElementById('play'); e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
  await page.click(b.x, b.y);
  await sleep(6000);
  await ev(`const s = document.getElementById('seek'); s.value = '90.5'; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return 1`);
  await sleep(5000);
  console.log(JSON.stringify(await ev(`return { cut: document.getElementById('cut').textContent, time: document.getElementById('time').textContent, status: document.getElementById('status').textContent, sub: document.getElementById('sub').textContent }`)));
  console.log('console errors:', page.consoleErrors);
} finally { await page.close(); }
