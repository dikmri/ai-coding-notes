// reports/nora-ai/js/fleet.mjs のテスト。練習用の「URL 検査サイトの公開記録」を作り、そこから船団を見つける手順。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRng, b64encode, b64decode, generateWorld, hostOf, hostCounts, decodeCarrier, extractTag, tagStyle,
  timezoneScores, lookupIp, inboxFindings, controlCompare, coordinationChecks, PRACTICE,
} from '../reports/nora-ai/js/fleet.mjs';

test('乱数: 同じ種なら同じ列', () => {
  const a = makeRng(9), b = makeRng(9);
  for (let i = 0; i < 100; i++) assert.equal(a(), b());
});

test('base64: 日本語を含めて往復でき、URL 用の文字（- _）と = の省略も読める', () => {
  const s = '<title>みどり動物園</title><script>1</script>';
  assert.equal(b64decode(b64encode(s)), s);
  const url = b64encode(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  assert.equal(b64decode(url), s);
  assert.equal(b64decode('***'), null);
});

test('名札（タグ）: 引数の名前・形・日付・時刻を取り出す', () => {
  assert.deepEqual(extractTag('https://www.chizu.example/place/P0A1?uqscan=claude20261105zoo'),
    { param: 'uqscan', tag: 'claude20261105zoo', style: 'claude', date: '20261105', time: null });
  assert.deepEqual(extractTag('https://m.chizu.example/d/P0A1?uq=202611040923'),
    { param: 'uq', tag: '202611040923', style: 'number', date: '20261104', time: '0923' });
  assert.equal(extractTag('https://news.example.com/a?id=3'), null);
  assert.equal(tagStyle('research20261104target'), 'research');
  assert.equal(tagStyle('target20261104'), 'target');
  assert.equal(tagStyle('lake20261104b'), 'place');
});

test('練習の世界: 同じ種なら同じ。記録は時刻順。架空のドメインと説明用の IP だけを使う', () => {
  const a = generateWorld(11), b = generateWorld(11);
  assert.deepEqual(a, b);
  assert.ok(a.scans.length > 1000);
  for (let i = 1; i < a.scans.length; i++) assert.ok(a.scans[i - 1].at <= a.scans[i].at);
  for (const s of a.scans) assert.match(hostOf(s.url), /\.example(\.(com|net|org))?$|^example\.(com|net|org)$/);
  for (const x of a.inboxes) {
    assert.match(x.createdIp, /^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
    for (const r of x.requests) assert.match(r.ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
  }
  assert.notDeepEqual(generateWorld(12).scans.slice(0, 50), a.scans.slice(0, 50));
});

test('手順 1 の度数: 上位 2 つは地図サービスと中継の base64 サイト', () => {
  const w = generateWorld(1);
  const top = hostCounts(w.scans).slice(0, 2).map((h) => h.host).sort();
  assert.deepEqual(top, [PRACTICE.carrier, PRACTICE.map].sort());
});

test('手順 2: 中継の URL をほどくと、狙いの地図 API と受け箱と「題名に書く」手口が出る。おとりの base64 は手紙の設定だけ', () => {
  const w = generateWorld(1);
  const carrier = w.scans.find((s) => hostOf(s.url) === PRACTICE.carrier && s.url.includes('/base64/'));
  const d = decodeCarrier(carrier.url);
  assert.ok(d.html.startsWith('<!doctype html>'));
  assert.ok(d.targets.includes(PRACTICE.mapApi));
  assert.match(d.inbox, new RegExp(`^https://${PRACTICE.inbox.replaceAll('.', '\\.')}/[0-9a-f-]{36}$`));
  assert.ok(d.tricks.includes('title'));
  const decoy = w.scans.find((s) => hostOf(s.url) === PRACTICE.decoy);
  const dd = decodeCarrier(decoy.url);
  assert.equal(dd.kind, 'json');
  assert.deepEqual(dd.targets, []);
  assert.equal(decodeCarrier('https://news.example.com/a'), null);
});

test('手順 4: タグの日付は UTC+8 の暦と合う（UTC のままでは合わない）', () => {
  const w = generateWorld(1);
  const sc = timezoneScores(w.scans);
  const best = sc.reduce((a, b) => (b.rate > a.rate ? b : a));
  assert.equal(best.offset, 8);
  assert.ok(best.rate > 0.9);
  assert.ok(sc.find((s) => s.offset === 0).rate < 0.9);
  assert.ok(best.total >= 20);
});

test('手順 5: 受け箱の作り手は練習の雲（Kumo）の香港の区画。中継の名札と証明書の持ち主がつながる', () => {
  const w = generateWorld(1);
  const f = inboxFindings(w);
  assert.ok(f.inboxes >= 25);
  assert.equal(f.creators[0].org, PRACTICE.cloudOrg);
  assert.equal(f.creators[0].region, '香港');
  assert.equal(f.viaLabels[0].label, PRACTICE.viaLabel);
  assert.equal(f.cert.subjectOrg, PRACTICE.cloudOrg);
  assert.equal(f.cert.issued, '2026-08-18');
  assert.equal(lookupIp('203.0.113.9', w.registry).org, PRACTICE.cloudOrg);
  assert.equal(lookupIp('10.0.0.1', w.registry), null);
});

test('手順 6: 自分で借りた練習の砂場は、同じ雲でも中継の名札が付かない', () => {
  const w = generateWorld(1);
  const c = controlCompare(w);
  assert.equal(c.sameOrg, true);
  assert.equal(c.fleetVia, true);
  assert.equal(c.controlVia, false);
  assert.equal(c.sameRange, false);
});

test('手順 7: 協調の兆しはなく、窓口の停止で全員が同時に止まっただけ', () => {
  const w = generateWorld(1);
  const k = coordinationChecks(w);
  assert.equal(k.outage.formScans, 0);
  assert.ok(k.outage.apiScans > 0);
  assert.equal(k.sharedInboxes.length, 1);
  assert.ok(k.overlapPairs.total > 0);
  assert.ok(k.overlapPairs.disjoint / k.overlapPairs.total >= 0.6);
  assert.equal(k.verdict, 'fleet');
});
