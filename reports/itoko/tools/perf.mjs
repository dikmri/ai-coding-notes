// 1 コマを描く時間（GPU の終わりまで待つ）を、1920x1080 でカットごとに測る
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { fileURLToPath } from 'node:url';
const PROFILE = fileURLToPath(new URL('../../../runtime/chrome-itoko', import.meta.url));
const page = await openBrowser({ width: 1920, height: 1160, profile: PROFILE });
try {
  await page.navigate('http://localhost:8801/reports/itoko/player/?capture=1');
  const info = await page.evaluate(`(async () => await window.__itoko.ready)()`);
  const res = await page.evaluate(`(() => {
    const cv = document.getElementById('stage'), gl = cv.getContext('webgl2'), px = new Uint8Array(4), out = [];
    for (const c of ${JSON.stringify(info.cuts)}) {
      const t0 = (c.start + c.end) / 2; window.__itoko.renderAt(t0, 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const s = performance.now();
      for (let i = 1; i <= 20; i++) { window.__itoko.renderAt(t0 + i / 24, 1 / 24); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      out.push([c.id, +((performance.now() - s) / 20).toFixed(1)]);
    }
    return { size: cv.width + 'x' + cv.height, ms: out, renderer: gl.getParameter(gl.RENDERER) };
  })()`);
  console.log(JSON.stringify(res));
} finally { await page.close(); }
