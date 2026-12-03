// 見比べのページの確かめ。画面の外（headless の Chrome、音なし）で開き、項目ごとに 通過／失敗 を出す。
// 使い方: node tools/serve.mjs 8802 を動かしてから、node reports/forma/src/check.mjs [ベースの URL]
//   ベースの URL の既定は http://localhost:8802/reports/forma/ 。公開版を確かめるときは、その URL を渡す（記録のファイルの項目は飛ばす）
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import { decodePng } from '../../../tools/lib/image.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://localhost:8802/reports/forma/';
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)/.test(BASE);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LOG = `${ROOT}logs/app.log`;
const PROFILE = `${ROOT}runtime/chrome-forma-check`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? '通過' : '失敗'}  ${name}${detail ? `  (${detail})` : ''}`); };

const page = await openBrowser({ width: 1280, height: 800, profile: PROFILE });
// 前の回のモジュールや glb をキャッシュから読まないようにする（設定のフォルダは消さずに使い回す）
await page.send('Network.enable');
await page.send('Network.setCacheDisabled', { cacheDisabled: true });
const ev = (s) => page.evaluate(`(() => { ${s} })()`);
const logSize = () => (LOCAL && existsSync(LOG) ? readFileSync(LOG, 'utf8').length : 0);
const logSince = (from) => (LOCAL && existsSync(LOG) ? readFileSync(LOG, 'utf8').slice(from) : '');
const center = async (sel) => ev(`const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, top: r.top, left: r.left };`);
const clickSel = async (sel) => { const c = await center(sel); await page.click(c.x, c.y); return c; };
const waitReady = async (id, ms = 30000) => { for (let t = 0; t < ms; t += 200) { if (await ev(`return document.getElementById('fv').dataset.ready === ${JSON.stringify(id)}`)) return true; await sleep(200); } return false; };

// 絵の左右の半分に、地の色と違う画素がどれだけあるか（模型が描けているか）
async function inked(region) {
  const png = decodePng(Buffer.from(await page.screenshot(), 'base64'));
  const { width, data } = png;
  const ch = data.length / (png.width * png.height);
  const halves = [0, 0];
  const x0 = Math.round(region.left), y0 = Math.round(region.top), w = Math.round(region.w), h = Math.round(region.h);
  for (let y = y0 + 30; y < y0 + h - 30; y += 3) {
    for (let x = x0 + 4; x < x0 + w - 4; x += 3) {
      const i = (y * width + x) * ch;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      // 地は (11, 13, 16) 前後、床の線は暗い青灰色。それより明るいか色の付いた画素を数える
      if (r + g + b > 150 || Math.max(r, g, b) - Math.min(r, g, b) > 40) halves[x < x0 + w / 2 ? 0 : 1]++;
    }
  }
  return halves;
}

try {
  let mark = logSize();
  await page.navigate(BASE);
  check('最初の見本（扇風機）が読み込まれる', await waitReady('fan'));
  await sleep(800);

  // 記事の部分
  const imgs = await ev(`return [...document.querySelectorAll('article img')].map((i) => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0, alt: i.alt.length }))`);
  await ev(`document.querySelectorAll('article img').forEach((i) => { i.loading = 'eager'; }); return 1`);
  await sleep(1500);
  const imgs2 = await ev(`return [...document.querySelectorAll('article img')].map((i) => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0, alt: i.alt.length }))`);
  check('記事の絵 10 枚がすべて読める', imgs.length === 10 && imgs2.every((i) => i.ok), imgs2.filter((i) => !i.ok).map((i) => i.src).join(' '));
  check('絵にすべて代わりの文がある', imgs2.every((i) => i.alt > 10));
  const links = await ev(`return [...document.querySelectorAll('article a[href]')].map((a) => a.getAttribute('href')).filter((h) => !/^(https?:|#)/.test(h))`);
  const bad = [];
  for (const h of links) { const st = await page.evaluate(`fetch(${JSON.stringify(new URL(h, BASE).href)}, { method: 'HEAD' }).then((r) => r.status)`); if (st !== 200) bad.push(`${h}:${st}`); }
  check('ページの中のリンク先がある', bad.length === 0, bad.join(' ') || `${links.length} 本`);
  const h2 = await ev(`return [...document.querySelectorAll('article h2')].map((h) => h.id)`);
  check('見出しがそろっている', ['result', 'what', 'method', 'samples', 'numbers', 'findings', 'compare', 'use', 'limits', 'repro', 'sources'].every((id) => h2.includes(id)), h2.join(','));

  // 計器
  const meters = await ev(`return ['forma', 'blender'].map((t) => document.querySelectorAll('#fv-meter-' + t + ' .fv-row').length)`);
  check('計器が両方の道具で 6 行ずつ', meters[0] === 6 && meters[1] === 6, meters.join('/'));
  const leds = await ev(`return [document.querySelectorAll('#fv-meter-forma .fv-led').length, document.querySelectorAll('#fv-meter-forma .fv-led.is-ng').length, document.querySelectorAll('#fv-meter-blender .fv-led').length]`);
  check('扇風機の試行の印（Forma 6 回のうち失敗 4、Blender 2 回）', leds[0] === 6 && leds[1] === 4 && leds[2] === 2, leds.join('/'));
  check('床の目の大きさが出る', /床の 1 マス \d/.test(await ev(`return document.getElementById('fv-grid').textContent`)));

  // 5 つの見本を順に
  for (const id of ['fan', 'fish', 'person', 'house', 'shiori']) {
    await clickSel(`.fv-samples button[data-sample="${id}"]`);
    const ok = await waitReady(id);
    await sleep(700);
    const st = await center('.fv-stage');
    const [l, r] = await inked(st);
    const info = await ev(`return { title: document.getElementById('fv-title').textContent, live: document.getElementById('fv-live-forma').textContent, perf: document.getElementById('fv-perf').textContent, pressed: document.querySelector('.fv-samples [aria-pressed="true"]').dataset.sample }`);
    const calls = Number((info.perf.match(/描く命令 (\d+)/) || [])[1] || 0);
    check(`${id}: 読み込み・左右とも描ける・計器が動く`, ok && l > 400 && r > 400 && calls > 0 && info.live.length > 0 && info.pressed === id, `左 ${l} 右 ${r} 命令 ${calls} ${info.title}`);
  }

  // 並べ方
  for (const v of ['forma', 'blender', 'both']) {
    await clickSel(`.fv-views button[data-view="${v}"]`);
    await sleep(300);
    const st = await center('.fv-stage');
    const [l, r] = await inked(st);
    const dv = await ev(`return document.getElementById('fv').dataset.view`);
    const shape = v === 'both' ? l > 400 && r > 400 : l + r > 800;
    check(`並べ方「${v}」`, dv === v && shape, `左 ${l} 右 ${r}`);
  }

  // 再生と停止
  const clock = () => ev(`return document.getElementById('fv-clock-text').textContent`);
  const a = await clock(); await sleep(600); const b = await clock();
  check('再生中は周期の時刻が進む', a !== b, `${a} → ${b}`);
  await clickSel('#fv-play');
  const p1 = await clock(); await sleep(600); const p2 = await clock();
  check('止めると時刻が止まる', p1 === p2 && (await ev(`return document.getElementById('fv-play').textContent`)) === '再生', `${p1} → ${p2}`);
  await clickSel('#fv-restart'); await sleep(150);
  check('最初からで 0 秒へ戻る', (await clock()).startsWith('0.00'), await clock());
  await clickSel('#fv-play');

  // 回す（つかんで動かす・矢印のキー）と寄る
  mark = logSize();
  const st = await center('.fv-stage');
  await page.drag(st.x - 100, st.y, st.x + 60, st.y + 30);
  await clickSel('#fv-canvas');
  await page.key('ArrowLeft');
  await clickSel('#fv-in');
  await clickSel('#fv-home');
  await sleep(800);
  if (LOCAL) {
    const lines = logSince(mark);
    check('操作が記録のファイルに残る（回す・キー・寄る・戻す）', /forma\.ui\.orbit args=\{"yaw"/.test(lines) && /"key":"ArrowLeft"/.test(lines) && /forma\.ui\.zoom/.test(lines) && /forma\.ui\.home/.test(lines), LOG);
  }

  // ページいっぱい: 窓に収まり、スクロールが出ない
  await clickSel('#fv-fit');
  await sleep(500);
  const fit = await ev(`const f = document.getElementById('fv').getBoundingClientRect(); const p = document.querySelector('.fv-bar-row').getBoundingClientRect(); return { on: document.getElementById('fv').classList.contains('is-fit'), w: f.width, h: f.height, iw: innerWidth, ih: innerHeight, barBottom: p.bottom, htmlOver: getComputedStyle(document.documentElement).overflow, stageH: document.querySelector('.fv-stage').getBoundingClientRect().height }`);
  check('ページいっぱいで窓に収まる', fit.on && Math.abs(fit.w - fit.iw) < 2 && Math.abs(fit.h - fit.ih) < 2 && fit.barBottom <= fit.ih + 1 && fit.htmlOver === 'hidden' && fit.stageH > 300, JSON.stringify(fit));
  await page.key('Escape');
  await sleep(300);
  check('Esc でページいっぱいを戻す', !(await ev(`return document.getElementById('fv').classList.contains('is-fit')`)));

  // 狭い画面（スマートフォンの幅）
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(700);
  const narrow = await ev(`return { sw: document.documentElement.scrollWidth, iw: innerWidth }`);
  check('幅 390 px で横にはみ出さない', narrow.sw <= narrow.iw + 1, JSON.stringify(narrow));
  await clickSel('#fv-fit'); await sleep(400);
  const nfit = await ev(`const p = document.querySelector('.fv-bar-row').getBoundingClientRect(); return { bottom: p.bottom, ih: innerHeight, stage: document.querySelector('.fv-stage').getBoundingClientRect().height }`);
  check('幅 390 px でもページいっぱいが窓に収まる', nfit.bottom <= nfit.ih + 1 && nfit.stage > 150, JSON.stringify(nfit));
  await clickSel('#fv-fit'); await sleep(200);

  // 動きを減らす設定では止まった状態で始まる
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.navigate(`${BASE}?sample=house`);
  await waitReady('house');
  const r1 = await clock(); await sleep(600); const r2 = await clock();
  check('動きを減らす設定では止まって始まる（URL で住宅を開く）', r1 === r2 && (await ev(`return document.getElementById('fv-play').textContent`)) === '再生', `${r1} → ${r2}`);
  await page.send('Emulation.setEmulatedMedia', { features: [] });

  check('コンソールにエラーが出ない', page.consoleErrors.length === 0, page.consoleErrors.slice(0, 3).join(' | '));
} catch (err) {
  check('台本が最後まで動く', false, err.stack);
} finally {
  await page.close();
}
const ng = results.filter((r) => !r.ok).length;
console.log(`\n${results.length} 項目のうち 通過 ${results.length - ng}、失敗 ${ng}`);
process.exit(ng ? 1 : 0);
