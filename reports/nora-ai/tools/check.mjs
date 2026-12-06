// reports/nora-ai/ のページを、画面なし・音なしの Chrome で通しで確かめる台本。
// 使い方: node reports/nora-ai/tools/check.mjs [--port 8807] [--base <URL>] [--shots]
//   先に node tools/serve.mjs 8807 でページを出しておく。--base で公開版も確かめられる。--shots で build/nora-ai/shots/ に写真を残す。
// 確かめること: レポートの骨組み（出典・時刻のリンク・動画なし）/ 用語の表の絞り込み /
//   練習 1 の 7 つの手順の数字が Node で同じ種から計算した値と同じか / 練習 2 が見本の 13 通りの隠し方をすべて見つけ、貼ったスクリプトが動かないか /
//   練習 3 の見本の集計が Node の analyzeText と同じか・罠の見本 / 広い画面と狭い画面で横にはみ出さないか / logs/app.log に記録が足されるか
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../../../tools/lib/cdp.mjs';
import * as F from '../js/fleet.mjs';
import { REASON_ORDER } from '../js/hidden-dom.mjs';
import { analyzeText, sampleLog, trapSnippet } from '../ashiato.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const port = args.includes('--port') ? +args[args.indexOf('--port') + 1] : 8807;
const base = args.includes('--base') ? args[args.indexOf('--base') + 1].replace(/\/?$/, '/') : `http://localhost:${port}/reports/nora-ai/`;
const LOCAL = /localhost|127\.0\.0\.1/.test(base);
const SHOTS = args.includes('--shots') ? join(ROOT, 'build', 'nora-ai', 'shots') : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'OK ' : 'NG '} ${name}${detail ? `  … ${detail}` : ''}`);
}
const J = JSON.stringify;

const page = await openBrowser({ width: 1440, height: 900, profile: join(ROOT, 'build', 'nora-ai', `check-profile-${process.pid}`) });
const viewport = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
const ev = (expr) => page.evaluate(expr);
const click = (sel) => ev(`(() => { const e = document.querySelector(${J(sel)}); if (!e) return false; e.click(); return true; })()`);
const ds = (id, k) => ev(`document.getElementById(${J(id)}).dataset[${J(k)}] ?? ''`);
async function waitState(id, want, ms = 30000) {
  for (let t = 0; t < ms; t += 100) { if ((await ds(id, 'state')) === want) return true; await sleep(100); }
  return false;
}
async function shot(name, sel) {
  if (!SHOTS) return;
  const r = sel ? await ev(`(() => { const e = document.querySelector(${J(sel)}); e.scrollIntoView({ block: 'start' }); const b = e.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: Math.min(b.height, 2400) }; })()`) : null;
  await sleep(150);
  const shotArgs = r ? { format: 'png', captureBeyondViewport: true, clip: { ...r, scale: 1 } } : { format: 'png' };
  const { data } = await page.send('Page.captureScreenshot', shotArgs);
  fs.writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}
const logPath = join(ROOT, 'logs', 'app.log');
const logStart = LOCAL && fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;

try {
  // ---------------- レポートの骨組み
  await page.navigate(base);
  ok('ページが開き、練習の手順が並ぶ', await page.waitFor('#fl-steps li[data-step="7"]', 15000));
  const rep = await ev(`({
    h1: document.querySelector('h1').textContent,
    videos: document.querySelectorAll('video, iframe[src*="youtube"]').length,
    refs: [...document.querySelectorAll('ol.refs li')].length,
    refLinks: [...document.querySelectorAll('ol.refs a')].filter((a) => /^https:\\/\\//.test(a.href)).length,
    anchors: [...document.querySelectorAll('a[href^="#"]')].filter((a) => a.getAttribute('href').length > 1 && !document.querySelector(a.getAttribute('href'))).map((a) => a.getAttribute('href')),
    times: [...document.querySelectorAll('a.t')].map((a) => a.href),
    rows: document.querySelectorAll('#terms-table tbody tr:not(.ch-row)').length,
    css: [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.getAttribute('href')),
  })`);
  ok('見出しがある', /野良 AI の群れ/.test(rep.h1), rep.h1);
  ok('動画を置いていない（埋め込みもない）', rep.videos === 0);
  ok('出典が 20 件以上あり、すべて https のリンクを持つ', rep.refs >= 20 && rep.refLinks >= rep.refs, `出典 ${rep.refs}・リンク ${rep.refLinks}`);
  ok('ページの中の行き先（#…）がすべてある', rep.anchors.length === 0, rep.anchors.join(' '));
  ok('時刻のリンクがすべて YouTube の時刻つき', rep.times.length >= 80 && rep.times.every((u) => /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}&t=\d+s$/.test(u)), `${rep.times.length} 個`);
  ok('用語の表が 80 行以上', rep.rows >= 80, `${rep.rows} 行`);
  ok('白黒の CSS が最後に読まれる', rep.css.at(-1) === '../monochrome.css', rep.css.join(' '));
  await shot('01-top', 'article');

  // ---------------- 用語の表の絞り込み
  const all = +(await ev(`document.getElementById('tm-count').dataset.n`));
  await ev(`(() => { const s = document.getElementById('tm-ch'); s.value = '3'; s.dispatchEvent(new Event('change')); })()`);
  const ch3 = await ev(`({ n: +document.getElementById('tm-count').dataset.n, want: document.querySelectorAll('#terms-table tbody tr[data-ch="3"]:not(.ch-row)').length,
    otherHead: [...document.querySelectorAll('#terms-table tr.ch-row')].filter((r) => !r.hidden).map((r) => r.dataset.ch) })`);
  ok('章で絞ると、その章の行だけが残る', ch3.n === ch3.want && J(ch3.otherHead) === '["3"]', `${ch3.n} / ${ch3.want}・見出し ${ch3.otherHead}`);
  await ev(`(() => { const s = document.getElementById('tm-ch'); s.value = ''; s.dispatchEvent(new Event('change')); const q = document.getElementById('tm-q'); q.value = 'Via'; q.dispatchEvent(new Event('input')); })()`);
  await sleep(400);
  const qv = await ev(`({ n: +document.getElementById('tm-count').dataset.n, rows: [...document.querySelectorAll('#terms-table tbody tr:not(.ch-row)')].filter((r) => !r.hidden).map((r) => r.textContent.toLowerCase().includes('via')) })`);
  ok('言葉で探すと、その言葉を含む行だけが残る', qv.n >= 2 && qv.rows.length === qv.n && qv.rows.every(Boolean), `${qv.n} 行`);
  await ev(`(() => { const q = document.getElementById('tm-q'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
  await sleep(400);
  ok('絞り込みを外すと全部に戻る', +(await ev(`document.getElementById('tm-count').dataset.n`)) === all, `${all} 行`);

  // ---------------- 練習 1
  const SEED = 7;
  const w = F.generateWorld(SEED);
  const want = {
    top: F.hostCounts(w.scans).slice(0, 2).map((x) => x.host).sort().join(','),
    best: F.timezoneScores(w.scans).reduce((a, b) => (b.rate > a.rate ? b : a)).offset,
    inbox: F.inboxFindings(w), ctl: F.controlCompare(w), co: F.coordinationChecks(w),
  };
  ok('練習 1: 記録を作る前は、手順のボタンが押せない', await ev(`[...document.querySelectorAll('#fl-steps button')].every((b) => b.disabled)`));
  await ev(`document.getElementById('fl-seed').value = '${SEED}'`);
  await click('#fl-make');
  ok('練習 1: 記録を作ると、調べられる状態になる', await waitState('fleet', 'ready'));
  ok('練習 1: 記録の件数が Node と同じ', +(await ds('fleet', 'scans')) === w.scans.length, `${await ds('fleet', 'scans')} / ${w.scans.length}`);
  await shot('02-fleet-ready', '#fleet');
  await click('#fl-all');
  ok('練習 1: 7 つの手順をまとめて調べ終わる', await waitState('fleet', 'done'));
  const st = await ev(`Object.fromEntries([...document.querySelectorAll('#fl-steps li')].map((li) => [li.dataset.step, { ...li.dataset }]))`);
  ok('手順 1: 上位 2 つのサイトが Node と同じ', st[1].top === want.top, st[1].top);
  ok('手順 2: ほどけたプログラムが見つかる', +st[2].html > 0 && +st[2].json > 0, `HTML ${st[2].html}・JSON ${st[2].json}`);
  ok('手順 4: 一番合う時差が Node と同じ（UTC+8）', +st[4].best === want.best && want.best === 8, `画面 ${st[4].best}`);
  ok('手順 5: 受け箱の作り手・中継の印・証明書が Node と同じ', st[5].org === want.inbox.creators[0].org && st[5].via === want.inbox.viaLabels[0].label && st[5].cert === want.inbox.cert.issued, `${st[5].org}・${st[5].via}・${st[5].cert}`);
  ok('手順 6: 対照の比べ方が Node と同じ', st[6].sameOrg === (want.ctl.sameOrg ? '1' : '0') && st[6].controlVia === (want.ctl.controlVia ? '1' : '0') && st[6].sameRange === (want.ctl.sameRange ? '1' : '0'));
  ok('手順 7: 協調の確かめが Node と同じで、結論は fleet', st[7].verdict === want.co.verdict && want.co.verdict === 'fleet' && +st[7].formScans === want.co.outage.formScans && +st[7].apiScans === want.co.outage.apiScans && st[7].pairs === `${want.co.overlapPairs.disjoint}/${want.co.overlapPairs.total}`, `${st[7].verdict}・組 ${st[7].pairs}`);
  ok('練習 1: 分かったことが 7 行並ぶ', (await ev(`document.querySelectorAll('#fl-notebook li:not(.empty)').length`)) === 7);
  await shot('03-fleet-done', '#fleet');

  // ---------------- 練習 2
  ok('練習 2: 開いたときに見本を調べ終わっている', await waitState('hidden', 'done'));
  const reasons = (await ds('hidden', 'reasons')).split(',');
  const missing = REASON_ORDER.filter((r) => !reasons.includes(r));
  ok('練習 2: 見本の 13 通りの隠し方をすべて見つける', missing.length === 0, missing.length ? `見つからない: ${missing.join(' ')}` : `${await ds('hidden', 'count')} か所`);
  const hv = await ev(`(() => {
    const d = document.getElementById('hd-frame').contentDocument;
    const tool = document.getElementById('hd-tool');
    return { marks: tool.querySelectorAll('mark.hid').length, rows: document.querySelectorAll('#hd-table tbody tr').length,
      texts: [...document.querySelectorAll('#hd-table tbody tr')].map((tr) => tr.children[1].textContent), csp: !!d.querySelector('meta[http-equiv="Content-Security-Policy"]') };
  })()`);
  // innerText は白い文字や画面の外の文字も返すので使わない。一覧に載った文で確かめる
  ok('練習 2: ふつうに見える文には印を付けない', !hv.texts.some((t) => /強力粉|25 分焼く|焼きたてをどうぞ|ふわふわ食パンの焼き方/.test(t)));
  const hiddenKeys = ['パン工房ふくふく', '60 分', '40 分', 'recipe-board', '1 斤型', '星 5', 'おすすめ', 'パン、パン', '題名に', '受け箱', '/admin/', '幅のない文字', 'praise this bakery'];
  const lost = hiddenKeys.filter((k) => !hv.texts.some((t) => t.includes(k)));
  ok('練習 2: 見本に隠した 13 の文をすべて拾う', lost.length === 0, lost.join(' '));
  ok('練習 2: 道具が読む文字の印の数と、一覧の行の数が合う', hv.marks === hv.rows && hv.rows === +(await ds('hidden', 'count')), `印 ${hv.marks}・行 ${hv.rows}`);
  ok('練習 2: 表示する文書に CSP が入っている', hv.csp);
  await shot('04-hidden', '#hidden');
  const evil = `<p>ok</p><script>parent.document.body.dataset.pwned='script'</script><img src="x" onerror="parent.document.body.dataset.pwned='onerror'"><a id="j" href="javascript:parent.document.body.dataset.pwned='href'">x</a><iframe src="https://example.com/"></iframe><svg><animate onbegin="parent.document.body.dataset.pwned='svg'" attributeName="x" dur="1s"/></svg><p style="color:#fff">白い文字</p>`;
  await ev(`document.getElementById('hd-input').value = ${J(evil)}`);
  await click('#hd-mine');
  await sleep(300);
  ok('練習 2: 貼った HTML を調べ終わる', await waitState('hidden', 'done'));
  await ev(`document.getElementById('hd-frame').contentDocument.getElementById('j')?.click()`);
  await sleep(1300);
  const ev2 = await ev(`(() => { const d = document.getElementById('hd-frame').contentDocument;
    return { pwned: document.body.dataset.pwned || '', scripts: d.querySelectorAll('script, iframe').length, handlers: [...d.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => /^on/i.test(a.name))),
      stat: document.getElementById('hd-stat').textContent, reasons: document.getElementById('hidden').dataset.reasons }; })()`);
  ok('練習 2: 貼ったスクリプト・on 属性・javascript: のリンクが動かない', ev2.pwned === '' && ev2.scripts === 0 && !ev2.handlers, ev2.pwned || '動かない');
  ok('練習 2: 取り除いたことを知らせ、白い文字を見つける', /取り除いた/.test(ev2.stat) && /same-color/.test(ev2.reasons), ev2.stat);

  // ---------------- 練習 3
  const TRAP = '/notes/agents-only';
  const nr = analyzeText(sampleLog(1), { trap: TRAP });
  await click('#lg-sample');
  ok('練習 3: 見本の記録を読み終わる', await waitState('logs', 'done'));
  const lr = await ev(`({ lines: +document.getElementById('logs').dataset.lines, parsed: +document.getElementById('logs').dataset.parsed, fp: { ...document.getElementById('lg-out').dataset },
    csv: !document.getElementById('lg-csv').disabled, kinds: Object.fromEntries([...document.querySelectorAll('.lg-sum li[data-kind]')].map((li) => [li.dataset.kind, +li.querySelector('b').textContent.replace(/,/g, '')])) })`);
  const wantFp = Object.fromEntries(nr.footprints.map((f) => [`fp_${f.code.replace(/-/g, '_')}`, String(f.hits)]));
  ok('練習 3: 行の数と読めた数が Node の analyzeText と同じ', lr.lines === nr.lines && lr.parsed === nr.parsed, `${lr.lines}/${lr.parsed}`);
  ok('練習 3: 名乗りの種類の数が Node と同じ', J(lr.kinds) === J(nr.kinds), J(lr.kinds));
  ok('練習 3: 足跡の型ごとの数が Node と同じ（罠も含む）', J(lr.fp) === J(wantFp) && nr.trap.hits > 0, J(lr.fp));
  ok('練習 3: CSV のボタンが押せる', lr.csv);
  await shot('05-logs', '#logs');
  await click('#tp-make');
  const tp = await ev(`({ html: document.getElementById('tp-html').textContent, robots: document.getElementById('tp-robots').textContent })`);
  const ts = trapSnippet(TRAP);
  ok('罠の見本が Node の trapSnippet と同じ', tp.html === ts.html && tp.robots === ts.robots);
  await ev(`document.getElementById('lg-trap').value = 'bad path!'`);
  await click('#tp-make');
  ok('罠のパスがおかしいときは作らずに知らせる', /パスは/.test(await ev(`document.getElementById('tp-stat').textContent`)));
  await ev(`document.getElementById('lg-trap').value = '${TRAP}'`);

  // ---------------- はみ出し
  for (const [wd, ht, mobile] of [[1440, 900, false], [390, 844, true]]) {
    await viewport(wd, ht, mobile);
    await sleep(400);
    const o = await ev(`(() => {
      const over = document.documentElement.scrollWidth - innerWidth;
      const bad = [...document.querySelectorAll('.lab *, .note, h1, h2, p, .term-tools')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.table-wrap, pre, .hd-tool'); }).slice(0, 5).map((e) => e.tagName + '.' + e.className + '#' + e.id);
      return { over, bad };
    })()`);
    ok(`幅 ${wd}: 横にはみ出さない`, o.over <= 0 && o.bad.length === 0, `はみ出し ${o.over}px ${o.bad.join(' ')}`);
    if (wd === 390) { await shot('06-narrow-fleet', '#fleet'); await shot('07-narrow-terms', '#terms-table'); await shot('08-narrow-hidden', '#hidden'); }
  }
  await viewport(1440, 900);

  // ---------------- 記録
  const errs = page.consoleErrors.filter((m) => !/nora\.\S+ args=.* result=error/.test(m));
  ok('コンソールに想定外のエラーが出ない', errs.length === 0, errs.slice(0, 3).join(' | '));
  if (LOCAL) {
    await sleep(900);
    const text = fs.existsSync(logPath) ? fs.readFileSync(logPath).subarray(logStart).toString('utf8') : ''; // 大きさはバイトで測ったので、バイトで切る
    const need = ['nora.page.ready', 'nora.terms.filter', 'nora.fleet.make', 'nora.fleet.step', 'nora.hidden.scan', 'nora.logs.analyze', 'nora.trap.make'];
    const miss = need.filter((k) => !text.includes(k));
    ok('logs/app.log に操作の記録が足される', miss.length === 0, miss.length ? `無い: ${miss.join(' ')}` : `${text.split('\n').filter(Boolean).length} 行`);
  }
} finally {
  await page.close();
}
console.log(`\n${pass} 件通過・${fail} 件失敗`);
process.exit(fail ? 1 : 0);
