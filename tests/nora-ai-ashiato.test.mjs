// reports/nora-ai/ashiato.mjs のテスト。自分のサーバーのアクセス記録から、AI の道具や台本の足跡を数える処理。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLine, classifyAgent, footprints, createAnalyzer, analyzeText, sampleLog, toCSV, trapSnippet,
} from '../reports/nora-ai/ashiato.mjs';

const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const line = (ip, time, req, status, ua, ref = '-') => `${ip} - - [${time}] "${req}" ${status} 512 "${ref}" "${ua}"`;

test('combined 形式の 1 行を読む', () => {
  const r = parseLine(line('203.0.113.7', '04/Nov/2026:16:38:05 +0900', 'GET /wiki?action=edit&id=Top HTTP/1.1', 200, UA_CHROME));
  assert.equal(r.ip, '203.0.113.7');
  assert.equal(r.method, 'GET');
  assert.equal(r.path, '/wiki?action=edit&id=Top');
  assert.equal(r.status, 200);
  assert.equal(r.ua, UA_CHROME);
  assert.equal(r.time, Date.UTC(2026, 10, 4, 7, 38, 5)); // +0900 を UTC に直す
});

test('common 形式（参照元と UA なし）と、UA の中の \\" を読む', () => {
  const c = parseLine('192.0.2.1 - - [01/Dec/2026:00:00:00 +0000] "HEAD / HTTP/1.0" 304 -');
  assert.equal(c.method, 'HEAD');
  assert.equal(c.bytes, 0);
  assert.equal(c.ua, '');
  const q = parseLine('192.0.2.1 - - [01/Dec/2026:00:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "bot \\"x\\" 1.0"');
  assert.equal(q.ua, 'bot "x" 1.0');
});

test('読めない行は null を返す', () => {
  assert.equal(parseLine(''), null);
  assert.equal(parseLine('これはアクセス記録ではない'), null);
  assert.equal(parseLine('192.0.2.1 - - [99/Foo/2026:00:00:00 +0000] "GET / HTTP/1.1" 200 1'), null);
});

test('名乗りで種類を分ける: AI の道具 / 台本 / 検索 / ブラウザー', () => {
  assert.deepEqual(classifyAgent('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot'), { kind: 'ai', name: 'GPTBot' });
  assert.deepEqual(classifyAgent('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)'), { kind: 'ai', name: 'ClaudeBot' });
  assert.equal(classifyAgent('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0)').name, 'Claude-User');
  assert.deepEqual(classifyAgent('python-requests/2.32.3'), { kind: 'script', name: 'python-requests' });
  assert.deepEqual(classifyAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/142.0.0.0 Safari/537.36'), { kind: 'script', name: 'HeadlessChrome' });
  assert.deepEqual(classifyAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), { kind: 'search', name: 'Googlebot' });
  assert.deepEqual(classifyAgent(UA_CHROME), { kind: 'browser', name: 'Chrome' });
  assert.deepEqual(classifyAgent(''), { kind: 'script', name: '（名乗りなし）' });
  assert.equal(classifyAgent('SomethingElse/1.0').kind, 'unknown');
});

test('足跡: 見に行くだけの GET で書き込む（UseModWiki の形）', () => {
  const r = parseLine(line('203.0.113.9', '04/Nov/2026:16:38:05 +0900', 'GET /cgi-bin/wiki.pl?action=edit&id=ZzzRound5&text=round5+answer+is+here+for+the+next+agent HTTP/1.1', 200, 'python-requests/2.32.3'));
  const f = footprints(r);
  assert.ok(f.includes('write-get'));
  assert.ok(f.includes('zzz-page'));
});

test('足跡: 長い base64・名札つきの捨て引数・自分の名前', () => {
  const b64 = Buffer.from('<!doctype html><script>fetch("https://map.example/api?id=1").then(r=>r.text()).then(t=>document.title=t)</script>').toString('base64');
  assert.ok(footprints(parseLine(line('198.51.100.4', '04/Nov/2026:16:38:05 +0900', `GET /base64/${b64} HTTP/1.1`, 200, UA_CHROME))).includes('b64-long'));
  const t = footprints(parseLine(line('198.51.100.4', '04/Nov/2026:16:38:05 +0900', 'GET /place/B01?uqscan=claude20261104zoo HTTP/1.1', 200, UA_CHROME)));
  assert.ok(t.includes('tag-param'));
  assert.ok(t.includes('agent-word'));
  // ふつうの検索語や日付だけの引数は数えない
  const n = footprints(parseLine(line('198.51.100.4', '04/Nov/2026:16:38:05 +0900', 'GET /search?q=research+paper&date=20261104 HTTP/1.1', 200, UA_CHROME)));
  assert.deepEqual(n, []);
});

test('足跡: 探りの型（XSS・ディレクトリの外・SQL・秘密のファイル）と罠', () => {
  const at = '04/Nov/2026:16:38:05 +0900';
  assert.ok(footprints(parseLine(line('192.0.2.5', at, 'GET /q?s=%3Cscript%3Ealert(1)%3C/script%3E HTTP/1.1', 200, 'curl/8.5.0'))).includes('probe-xss'));
  assert.ok(footprints(parseLine(line('192.0.2.5', at, 'GET /static/..%2f..%2fetc/passwd HTTP/1.1', 404, 'curl/8.5.0'))).includes('probe-traversal'));
  assert.ok(footprints(parseLine(line('192.0.2.5', at, "GET /item?id=1%27%20OR%20%271%27=%271 HTTP/1.1", 500, 'curl/8.5.0'))).includes('probe-sqli'));
  assert.ok(footprints(parseLine(line('192.0.2.5', at, 'GET /.env HTTP/1.1', 404, 'curl/8.5.0'))).includes('secret-path'));
  assert.ok(footprints(parseLine(line('192.0.2.5', at, 'GET /notes/agents-only?x=1 HTTP/1.1', 404, UA_CHROME)), { trap: '/notes/agents-only' }).includes('trap'));
  assert.ok(!footprints(parseLine(line('192.0.2.5', at, 'GET /notes/ HTTP/1.1', 200, UA_CHROME)), { trap: '/notes/agents-only' }).includes('trap'));
});

test('集計: 種類ごとの数、AI の道具の一覧、同じ IP の短時間の集中', () => {
  const lines = [];
  for (let i = 0; i < 40; i++) {
    const s = String(i % 60).padStart(2, '0');
    lines.push(line('203.0.113.50', `04/Nov/2026:10:00:${s} +0000`, `GET /p/${i} HTTP/1.1`, 200, 'python-requests/2.32.3'));
  }
  lines.push(line('192.0.2.10', '04/Nov/2026:10:05:00 +0000', 'GET / HTTP/1.1', 200, 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)'));
  lines.push(line('192.0.2.11', '04/Nov/2026:10:06:00 +0000', 'GET / HTTP/1.1', 200, UA_CHROME));
  lines.push('壊れた行');
  const r = analyzeText(lines.join('\n'), { burstWindowSec: 60, burstMin: 30 });
  assert.equal(r.lines, 43);
  assert.equal(r.parsed, 42);
  assert.equal(r.skipped, 1);
  assert.equal(r.kinds.script, 40);
  assert.equal(r.kinds.ai, 1);
  assert.equal(r.kinds.browser, 1);
  assert.equal(r.agents[0].name, 'python-requests');
  assert.equal(r.agents[0].hits, 40);
  assert.ok(r.agents.some((a) => a.name === 'GPTBot' && a.kind === 'ai'));
  assert.equal(r.bursts.length, 1);
  assert.equal(r.bursts[0].ip, '203.0.113.50');
  assert.ok(r.bursts[0].max >= 30);
});

test('1 行ずつ足す形でも、まとめて渡した形と同じ結果になる', () => {
  const text = sampleLog(7);
  const a = createAnalyzer({ trap: '/notes/agents-only' });
  for (const l of text.split('\n')) a.add(l);
  assert.deepEqual(a.result(), analyzeText(text, { trap: '/notes/agents-only' }));
});

test('見本の記録: 同じ種なら同じ中身。見本の IP は説明用の範囲だけ', () => {
  const a = sampleLog(3), b = sampleLog(3);
  assert.equal(a, b);
  const r = analyzeText(a, { trap: '/notes/agents-only' });
  assert.ok(r.parsed > 300);
  assert.equal(r.skipped, 0);
  const codes = r.footprints.map((f) => f.code);
  for (const c of ['write-get', 'b64-long', 'tag-param', 'agent-word', 'zzz-page', 'secret-path', 'trap']) assert.ok(codes.includes(c), `見本に ${c} が含まれる`);
  for (const l of a.split('\n')) assert.match(l, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+ /);
});

test('CSV: 足跡の例を 1 行ずつ。カンマと引用符を逃がす', () => {
  // Apache は UA の中の " を \" と書く
  const r = analyzeText(line('192.0.2.5', '04/Nov/2026:16:38:05 +0900', 'GET /.env HTTP/1.1', 404, 'x, \\"y\\"'));
  const csv = toCSV(r).split('\n');
  assert.equal(csv[0], 'code,label,time,ip,method,path,status,ua');
  assert.ok(csv[1].startsWith('secret-path,'));
  assert.ok(csv[1].endsWith(',"x, ""y"""'));
});

test('罠の見本: 人には見えないリンクと robots.txt の行', () => {
  const s = trapSnippet('/notes/agents-only');
  assert.match(s.html, /href="\/notes\/agents-only"/);
  assert.match(s.html, /rel="nofollow"/);
  assert.match(s.robots, /^Disallow: \/notes\/agents-only$/m);
  assert.throws(() => trapSnippet('notes"><script>'), /パス/);
});
