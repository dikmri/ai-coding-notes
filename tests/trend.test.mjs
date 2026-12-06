// 「今日の話題を再現」まわりのテスト（日付の差・並び順・検査の決まり）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
function load(extra = '') {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(ROOT, 'js/registry.js'), 'utf8'), sandbox);
  if (extra) vm.runInContext(extra, sandbox);
  return sandbox.dekiru;
}

test('日付の差: 同じ日は0、前の日は1、月や年をまたいでも数える', () => {
  const D = load();
  assert.equal(D.daysBetween('2026-11-17', '2026-11-17'), 0);
  assert.equal(D.daysBetween('2026-11-16', '2026-11-17'), 1);
  assert.equal(D.daysBetween('2026-10-31', '2026-11-01'), 1);
  assert.equal(D.daysBetween('2025-12-31', '2026-01-02'), 2);
  assert.equal(D.daysBetween('2026-11-18', '2026-11-17'), -1);
});

test('話題の分類は先頭にあり、新しい日付の項目ほど前に並ぶ', () => {
  const D = load(`
    dekiru.add({ id: 'shape-a', c: 'shape', t: 'a', y: 'あ', tags: ['x', 'y'], d: '12345678' });
    dekiru.add({ id: 'tr-20261115-old', c: 'trend', date: '2026-11-15', t: 'old', y: 'お', tags: ['x', 'y'], d: '12345678' });
    dekiru.add({ id: 'tr-20261117-new', c: 'trend', date: '2026-11-17', t: 'new', y: 'に', tags: ['x', 'y'], d: '12345678' });
    dekiru.finalize();`);
  assert.equal(D.cats[0].id, 'trend');
  assert.deepEqual(Array.from(D.entries, (e) => e.id), ['tr-20261117-new', 'tr-20261115-old', 'shape-a']);
});

// 項目の core() を取り出して、単独で呼べるようにする
function trendCore(id, names) {
  const D = load(readFileSync(join(ROOT, 'entries/trend.js'), 'utf8'));
  D.finalize();
  const e = D.entries.find((x) => x.id === id);
  if (!e || !e.core) throw new Error('core がありません: ' + id);
  const ctx = vm.createContext({});
  vm.runInContext(D.src(e.core) + `\n;globalThis.__x = { ${names.join(', ')} };`, ctx);
  return ctx.__x;
}
const RUPERT = 'tr-20261117-rupert-passage';
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('通り抜け: 正多面体の頂点と辺の数、頂点は半径1の球の上', () => {
  const { solid, edgesOf } = trendCore(RUPERT, ['solid', 'edgesOf']);
  const want = { cube: [8, 12], octa: [6, 12], tetra: [4, 6], dodeca: [20, 30], icosa: [12, 30] };
  for (const [name, [nv, ne]] of Object.entries(want)) {
    const v = solid(name);
    assert.equal(v.length, nv, name);
    assert.equal(edgesOf(v).length, ne, name);
    for (const p of v) assert.ok(near(Math.hypot(p[0], p[1], p[2]), 1), name);
  }
  assert.throws(() => solid('sphere'));
});

test('通り抜け: 四元数から作った回転の行列は、長さと直角を保つ', () => {
  const { randomQuat, quatToMat, seeded } = trendCore(RUPERT, ['randomQuat', 'quatToMat', 'seeded']);
  const rand = seeded(7);
  for (let n = 0; n < 20; n++) {
    const m = quatToMat(randomQuat(rand));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const dot = m[i][0] * m[j][0] + m[i][1] * m[j][1] + m[i][2] * m[j][2];
      assert.ok(near(dot, i === j ? 1 : 0, 1e-9));
    }
  }
});

test('通り抜け: 凸包は内側の点と一直線上の点を外し、左回りに並べる', () => {
  const { hull } = trendCore(RUPERT, ['hull']);
  const h = hull([[0, 0], [2, 0], [1, 0], [2, 2], [0, 2], [1, 1]]);
  // 別の vm で作った配列なので、JSON で複製してから比べる
  assert.deepEqual(JSON.parse(JSON.stringify(h)), [[0, 0], [2, 0], [2, 2], [0, 2]]);
});

test('通り抜け: すき間は、内側なら正、はみ出すと負、辺の上なら0', () => {
  const { fitMargin, spareScale } = trendCore(RUPERT, ['fitMargin', 'spareScale']);
  const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  assert.ok(near(fitMargin(sq, [[0, 0], [0.5, 0.25]]), 0.5));
  assert.ok(near(fitMargin(sq, [[1.2, 0]]), -0.2));
  assert.ok(near(fitMargin(sq, [[1, 0]]), 0));
  // 半分の大きさの正方形は、ちょうど2倍まで大きくできる
  assert.ok(near(spareScale(sq, sq.map(([a, b]) => [a / 2, b / 2])), 2, 1e-6));
});

test('通り抜け: 同じ向きの立方体どうしは影がぴったり重なり、通らない', () => {
  const { solid, passMargin, randomQuat, seeded } = trendCore(RUPERT, ['solid', 'passMargin', 'randomQuat', 'seeded']);
  const v = solid('cube'), q = randomQuat(seeded(3));
  assert.ok(passMargin(v, { qo: q, qi: q, t: [0, 0] }) <= 1e-9);
});

test('通り抜け: 対角線の向きから見た立方体の影（六角形）に、少し回した正方形の影が収まる', () => {
  const { solid, passMargin, quatAxis, quatMul } = trendCore(RUPERT, ['solid', 'passMargin', 'quatAxis', 'quatMul']);
  const v = solid('cube');
  // (1,1,1) の向きを z に重ねる回転
  const d = [1, 1, 1].map((a) => a / Math.sqrt(3)), axis = [d[1], -d[0], 0];
  const qo = quatAxis(axis, Math.acos(d[2]));
  let best = -Infinity;
  for (let deg = 0; deg < 90; deg += 1) best = Math.max(best, passMargin(v, { qo, qi: quatMul(quatAxis([0, 0, 1], (deg * Math.PI) / 180), [1, 0, 0, 0]), t: [0, 0] }));
  assert.ok(best > 0.02, `best=${best}`);
});

test('通り抜け: 山登り法は立方体と正八面体が通る向きを見つける', () => {
  const { solid, freshState, climb, seeded, shadow, spareScale } = trendCore(RUPERT, ['solid', 'freshState', 'climb', 'seeded', 'shadow', 'spareScale']);
  for (const name of ['cube', 'octa']) {
    const v = solid(name), rand = seeded(2);
    let s = freshState(v, rand), n = 0;
    while (!s.done && n < 50000) { s = climb(v, s, rand); n++; }
    assert.ok(s.done && s.m > 0, `${name}: n=${n} m=${s.m}`);
    assert.ok(spareScale(shadow(v, s.qo, [0, 0]), shadow(v, s.qi, s.t)) > 1.01, name);
  }
});

const MUT = 'tr-20261118-mutation-test';
const MUT_NAMES = ['parse', 'run', 'listMutants', 'mutatedSource', 'judge', 'findWitness', 'score', 'SAMPLES'];
const sample = (X, key) => X.SAMPLES.find((s) => s.key === key);
const testsOf = (s) => s.tests.map(([args, expect]) => ({ args, expect, on: true }));
const judgeAll = (X, fn, tests, equiv = new Set()) => X.listMutants(fn).map((m) => {
  const r = X.judge(fn, m, tests);
  return equiv.has(m.id) && r.status === 'survived' ? { ...r, status: 'equiv' } : r;
});

test('変異: 関数を読んで、JavaScript と同じ答えを返す', () => {
  const X = trendCore(MUT, MUT_NAMES);
  const leap = X.parse(sample(X, 'leap').code);
  assert.deepEqual([2000, 1900, 2024, 2023].map((y) => X.run(leap, [y])), [true, false, true, false]);
  const ship = X.parse(sample(X, 'ship').code);
  assert.equal(X.run(ship, [2999, true]), 300);
  assert.equal(X.run(ship, [3000, true]), 0);
  assert.equal(X.run(ship, [999, false]), 500);
  assert.equal(X.run(X.parse(sample(X, 'gap').code), [2, 7]), 5);
  // 演算子の強さ、否定、三項演算子、かっこ
  const f = X.parse('function f(x) { if (!(x > 5)) { return 1 + 2 * x === 7 && !false; } return x % 2 === 0 ? -x : x - 1; }');
  assert.equal(X.run(f, [3]), true);
  assert.equal(X.run(f, [8]), -8);
  assert.equal(X.run(f, [9]), 8);
});

test('変異: 読めないコードは、行の番号つきで知らせる', () => {
  const X = trendCore(MUT, MUT_NAMES);
  assert.throws(() => X.parse('function f(x) {\n  return y;\n}'), /2 行目.*「y」は引数にありません/);
  assert.throws(() => X.parse('function f(x) { let a = 1; return a; }'), /if \(条件\) return 値;/);
  assert.throws(() => X.parse('function f(x) { return x # 1; }'), /読めない文字「#」/);
});

test('変異: 演算子・真偽・条件を1か所ずつ書き換えた変異を作る', () => {
  const X = trendCore(MUT, MUT_NAMES);
  const count = (key) => X.listMutants(X.parse(sample(X, key).code)).length;
  assert.equal(count('leap'), 12);
  assert.equal(count('ship'), 13);
  assert.equal(count('gap'), 6);
  const ship = X.parse(sample(X, 'ship').code);
  const m = X.listMutants(ship).find((x) => x.from === '>=' && x.to === '>');
  assert.equal(m.kind, '境界');
  assert.equal(m.line, 2);
  assert.match(X.mutatedSource(ship.src, m), /member && price > 3000\)/);
});

test('変異: 最初のテストでは、うるう年の変異が半分生き残る', () => {
  const X = trendCore(MUT, MUT_NAMES);
  const s = sample(X, 'leap'), fn = X.parse(s.code);
  const sc = X.score(judgeAll(X, fn, testsOf(s)));
  assert.deepEqual([sc.killed, sc.survived, sc.equiv, sc.pct], [6, 6, 0, 50]);
  // 外したテストは数えない
  const off = testsOf(s).map((t) => ({ ...t, on: false }));
  assert.equal(X.score(judgeAll(X, fn, off)).killed, 0);
});

test('変異: 倒す入力は境界の値から探し、等価の変異では見つからない', () => {
  const X = trendCore(MUT, MUT_NAMES);
  const s = sample(X, 'ship'), fn = X.parse(s.code);
  const m = X.listMutants(fn).find((x) => x.from === '>=' && x.to === '>');
  const w = X.findWitness(fn, m, s.domain);
  assert.deepEqual(JSON.parse(JSON.stringify(w)), { args: [3000, true], expect: 0, got: 300 });
  const g = sample(X, 'gap'), gf = X.parse(g.code);
  const eq = X.listMutants(gf).find((x) => x.from === '>' && x.to === '>=');
  assert.equal(X.findWitness(gf, eq, g.domain), null);
});

test('変異: 見つけた入力をテストに足していくと、等価の変異を除いて全部倒せる', () => {
  const X = trendCore(MUT, MUT_NAMES);
  for (const s of X.SAMPLES) {
    const fn = X.parse(s.code), tests = testsOf(s), equiv = new Set();
    for (const m of X.listMutants(fn)) {
      if (X.judge(fn, m, tests).status === 'killed') continue;
      const w = X.findWitness(fn, m, s.domain);
      if (w) tests.push({ args: w.args, expect: w.expect, on: true });
      else equiv.add(m.id);
    }
    const sc = X.score(judgeAll(X, fn, tests, equiv));
    assert.equal(sc.pct, 100, s.key);
    assert.equal(sc.equiv, s.key === 'gap' ? 1 : 0, s.key);
  }
});

const ROMER = 'tr-20261118-romer-light';
const ROMER_NAMES = ['distAU', 'observable', 'seenAt', 'simulate', 'solve', 'fitLight', 'lateMin', 'speedKms', 'dateOf', 'LIGHT_DAY_PER_AU', 'IO_SYN', 'HALF'];
const THREE_YEARS = 365.25 * 3;
const noDelay = (f) => !(f.s > 2 * f.se && f.s * 1440 > 0.05);

test('光の速さ: イオが影に入る間隔、1天文単位を光が進む時間、地球と木星の距離', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  assert.ok(near(X.IO_SYN, 1.76986, 1e-4));
  assert.ok(near(X.LIGHT_DAY_PER_AU * 1440, 8.3167, 1e-3));
  assert.ok(near(X.HALF * 24, 1.15, 0.01));
  let lo = Infinity, hi = -Infinity;
  for (let d = 0; d <= 400; d += 0.5) { const v = X.distAU(d); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(near(lo, 4.2026, 0.01) && near(hi, 6.2026, 0.01), `${lo} ${hi}`);
  assert.deepEqual({ ...X.dateOf(0) }, { y: 1676, m: 1, d: 1 });
  assert.deepEqual({ ...X.dateOf(366) }, { y: 1677, m: 1, d: 1 }); // 1676年はうるう年
});

test('光の速さ: 見える時刻は、距離 × 1天文単位あたりの遅れだけ遅れる', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  assert.equal(X.seenAt(100, 0), 100);
  const lag = X.LIGHT_DAY_PER_AU, o = X.seenAt(100, lag);
  assert.ok(near(o - 100, X.distAU(o, 100) * lag, 1e-9));
  assert.ok((o - 100) * 1440 > 30 && (o - 100) * 1440 < 55);
});

test('光の速さ: 近づく時期は影に入る瞬間、遠ざかる時期は影から出る瞬間を、観測できる時期だけ記録する', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  const obs = X.simulate({ days: THREE_YEARS, lag: X.LIGHT_DAY_PER_AU, seed: 4 });
  assert.ok(obs.length > 200);
  for (const q of obs) {
    assert.ok(X.observable(q.o));
    const a = X.distAU(q.o + 3), b = X.distAU(q.o - 3);
    if (Math.abs(a - b) > 1e-3) assert.equal(q.sg, a < b ? -1 : 1);
  }
  // 種が同じなら、光の速さを変えても晴れる夜はほぼ同じ（観測できる時期の境目だけ違ってよい）
  const half = X.simulate({ days: THREE_YEARS, lag: X.LIGHT_DAY_PER_AU * 2, seed: 4 });
  const ks = new Set(obs.map((q) => q.k));
  assert.ok(half.filter((q) => !ks.has(q.k)).length <= 2);
});

test('光の速さ: 誤差がなければ、当てはめた式から光の速さがほぼぴったり出る', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  for (const [k, want] of [[1, 299792.458], [0.5, 149896.229], [2, 599584.916]]) {
    const f = X.fitLight(X.simulate({ days: THREE_YEARS, lag: X.LIGHT_DAY_PER_AU / k, seed: 1 }));
    assert.ok(Math.abs(X.speedKms(f.s) / want - 1) < 0.002, `${k}: ${X.speedKms(f.s)}`);
    assert.ok(near(f.P, X.IO_SYN, 1e-6));
    assert.ok(near(f.h, X.HALF, 1e-4));
    for (const q of X.simulate({ days: 300, lag: X.LIGHT_DAY_PER_AU / k, seed: 1 })) {
      assert.ok(near(X.lateMin(q, f), f.s * (q.D - f.dMean) * 1440, 0.01));
    }
  }
});

test('光の速さ: 時計の誤差が±1分なら3年分で数%以内、光が一瞬なら遅れは見えない', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  for (const seed of [1, 2, 3]) {
    const f = X.fitLight(X.simulate({ days: THREE_YEARS, lag: X.LIGHT_DAY_PER_AU, noiseMin: 1, seed }));
    assert.ok(Math.abs(X.speedKms(f.s) / 299792.458 - 1) < 0.05, `${seed}: ${X.speedKms(f.s)}`);
    assert.ok(f.se > 0 && !noDelay(f));
    const g = X.fitLight(X.simulate({ days: THREE_YEARS, lag: 0, noiseMin: 1, seed }));
    assert.ok(noDelay(g), `${seed}: ${g.s} ± ${g.se}`);
  }
});

test('光の速さ: 観測が少ないうちや距離がほとんど変わらないうちは求めず、解けない式は null', () => {
  const X = trendCore(ROMER, ROMER_NAMES);
  const obs = X.simulate({ days: THREE_YEARS, lag: X.LIGHT_DAY_PER_AU, seed: 1 });
  assert.equal(X.fitLight(obs.slice(0, 5)), null);
  const close = obs.filter((q) => q.o > 180 && q.o < 215);
  assert.ok(close.length >= 6);
  assert.equal(X.fitLight(close), null);
  assert.equal(X.solve([[1, 2], [2, 4]], [3, 6]), null);
  assert.deepEqual(Array.from(X.solve([[0, 1], [2, 0]], [3, 4])), [2, 3]);
  assert.equal(X.speedKms(0), Infinity);
});

// シグナル（Solid 2.0 の反応の仕組み）
const SOLID = 'tr-20261118-solid-signals';
const tick = () => new Promise((r) => setImmediate(r));

test('シグナル: 道が2本ある所でも1回だけ計算し、同じ値になった所から先へは伝えない', () => {
  const { createGraph } = trendCore(SOLID, ['createGraph']);
  const G = createGraph({ schedule() {} });
  const a = G.signal('a', 1);
  const dbl = G.memo('dbl', () => G.get(a) * 2);
  const inc = G.memo('inc', () => G.get(a) + 1);
  const sum = G.memo('sum', () => G.get(dbl) + G.get(inc));
  const odd = G.memo('odd', () => G.get(a) % 2);
  const label = G.memo('label', () => 'odd' + G.get(odd));
  const seen = [];
  const eff = G.effect('e', () => { seen.push(G.get(sum) + '/' + G.get(label)); });
  G.flush();
  assert.deepEqual(seen, ['4/odd1']);
  G.set(a, 3); G.flush();
  assert.deepEqual(seen, ['4/odd1', '10/odd1']);
  assert.equal(sum.runs, 2);
  assert.equal(odd.runs, 2);
  assert.equal(label.runs, 1);
  // 続けて2回書き込んでも、エフェクトは1回だけ走る
  G.set(a, 4); G.set(a, 5); G.flush();
  assert.equal(eff.runs, 3);
  assert.equal(seen.at(-1), '16/odd1');
  // 同じ値を書いても何も起きない
  assert.equal(G.set(a, 5), false);
  G.flush();
  assert.equal(eff.runs, 3);
  assert.throws(() => G.set(sum, 1));
});

test('シグナル: 読んだ値だけを覚え、今読んでいない値が変わっても計算しない', () => {
  const { createGraph } = trendCore(SOLID, ['createGraph']);
  const G = createGraph({ schedule() {} });
  const on = G.signal('on', false), x = G.signal('x', 1);
  const m = G.memo('m', () => (G.get(on) ? G.get(x) * 10 : 0));
  const eff = G.effect('e', () => G.get(m));
  G.flush();
  assert.deepEqual(Array.from(m.sources, (s) => s.name), ['on']);
  G.set(x, 2); G.flush();
  assert.equal(m.runs, 1);
  assert.equal(eff.runs, 1);
  G.set(on, true); G.flush();
  assert.equal(m.value, 20);
  assert.deepEqual(Array.from(m.sources, (s) => s.name), ['on', 'x']);
  G.set(x, 3); G.flush();
  assert.equal(m.value, 30);
  assert.equal(eff.runs, 3);
});

test('シグナル: Promise を返す計算は、いちばん新しい問い合わせの答えだけを使う', async () => {
  const { createGraph, buildShop, SHIP } = trendCore(SOLID, ['createGraph', 'buildShop', 'SHIP']);
  const asks = [];
  const drops = [];
  const G = createGraph({ schedule() {}, onEvent(e) { if (e.type === 'drop') drops.push(e.value); } });
  const s = buildShop(G, (area) => new Promise((ok) => asks.push(() => ok(SHIP[area]))));
  const seen = [];
  G.effect('画面', () => { const t = G.get(s.total); seen.push(t + (G.isPending(s.ship) ? '…' : '')); });
  G.flush();
  assert.deepEqual(seen, ['null…']);
  assert.equal(asks.length, 1);
  // 答えが来る前に配送先を変えると、問い合わせ直す
  G.set(s.area, 'hokkaido'); G.flush();
  assert.equal(asks.length, 2);
  asks[0](); await tick();
  assert.deepEqual(drops, [SHIP.honshu]);
  assert.equal(s.ship.value, undefined);
  asks[1](); await tick(); G.flush();
  assert.equal(s.ship.value, SHIP.hokkaido);
  assert.equal(seen.at(-1), String(3600 + 360 + SHIP.hokkaido));
  // 送料無料かどうかが変わらなければ、送料は問い合わせ直さない
  G.set(s.qty, 2); G.flush();
  assert.equal(asks.length, 2);
  assert.equal(seen.at(-1), String(2400 + 240 + SHIP.hokkaido));
  // 割引後が 5,000 円以上なら送料は 0 円。そのあと配送先を変えても、送料は計算し直さない
  G.set(s.qty, 9); G.flush();
  assert.equal(seen.at(-1), String(10800 + 1080));
  const runs = s.ship.runs;
  G.set(s.area, 'okinawa'); G.flush();
  assert.equal(s.ship.runs, runs);
  assert.equal(asks.length, 2);
});

test('シグナル: 待っている間に送料無料になったら、届いた古い答えは捨てる', async () => {
  const { createGraph, buildShop, SHIP } = trendCore(SOLID, ['createGraph', 'buildShop', 'SHIP']);
  const asks = [];
  let drops = 0;
  const G = createGraph({ schedule() {}, onEvent(e) { if (e.type === 'drop') drops++; } });
  const s = buildShop(G, (area) => new Promise((ok) => asks.push(() => ok(SHIP[area]))));
  let busy = null;
  G.effect('画面', () => { G.get(s.total); busy = G.isPending(s.ship); });
  G.flush();
  assert.equal(busy, true);
  G.set(s.qty, 9); G.flush();
  assert.equal(busy, false);
  assert.equal(s.total.value, 10800 + 1080);
  asks[0](); await tick(); G.flush();
  assert.equal(drops, 1);
  assert.equal(s.ship.value, 0);
});

// ── 部分評価（2026-11-19） ──
const PEVAL = 'tr-20261119-partial-eval';
const PE_NAMES = ['evaluate', 'specialize', 'emitJS', 'assemble', 'describe', 'POW', 'INTERP', 'MACHINE'];
const compile = (fns, entry, emitJS) => new Function(emitJS(fns, entry) + '\nreturn ' + entry + ';')();

test('部分評価: べき乗の n を先に決めると、x だけを受け取る1つの関数になり、答えは変わらない', () => {
  const { evaluate, specialize, emitJS, POW } = trendCore(PEVAL, PE_NAMES);
  for (const n of [0, 1, 2, 5, 10, 13]) {
    const r = specialize(POW, 'pow', { n });
    const fin = r.stages.at(-1).fns;
    assert.deepEqual(Array.from(r.params), ['x']);
    assert.deepEqual(Object.keys(fin), [r.entry], 'n=' + n);
    const js = emitJS(fin, r.entry);
    assert.ok(!/\bn\b/.test(js), js);
    const f = compile(fin, r.entry, emitJS);
    for (const x of [0, 1, 2, 3, -2]) {
      assert.equal(evaluate(POW, 'pow', [x, n]).value, x ** n);
      assert.equal(evaluate(fin, r.entry, [x]).value, x ** n);
      assert.equal(f(x), x ** n);
    }
  }
});

test('部分評価: x を先に決めて n を後で渡すときは、n で回る関数が残る', () => {
  const { evaluate, specialize, POW } = trendCore(PEVAL, PE_NAMES);
  const r = specialize(POW, 'pow', { x: 3 });
  assert.deepEqual(Array.from(r.params), ['n']);
  for (const st of r.stages) for (let n = 0; n <= 9; n++) assert.equal(evaluate(st.fns, r.entry, [n]).value, 3 ** n);
});

test('部分評価: インタプリタに命令の列を渡すと、命令を読む処理が消えたコードが出来る（第一の二村射影）', () => {
  const { evaluate, specialize, emitJS, assemble, INTERP, MACHINE } = trendCore(PEVAL, PE_NAMES);
  const REF = {
    fact: (n) => { let a = 1; for (let i = 2; i <= n; i++) a *= i; return a; },
    fib: (n) => { let a = 0, b = 1; for (let i = 0; i < n; i++) [a, b] = [b, a + b]; return a; },
    sum: (n) => n * (n + 1) / 2,
    pow2: (n) => 2 ** n,
  };
  assert.deepEqual(Object.keys(MACHINE).sort(), Object.keys(REF).sort());
  for (const [key, ref] of Object.entries(REF)) {
    const P = assemble(MACHINE[key].code);
    const r = specialize(INTERP, 'main', { p: P });
    const fin = r.stages.at(-1).fns;
    assert.deepEqual(Array.from(r.params), ['n'], key);
    assert.ok(Object.keys(fin).length <= 2, key + ': ' + Object.keys(fin));
    const js = emitJS(fin, r.entry);
    assert.ok(!/\b(p|pc|op|get|put)\b/.test(js), key + '\n' + js);
    const f = compile(fin, r.entry, emitJS);
    for (let n = 0; n <= 15; n++) {
      const a = evaluate(INTERP, 'main', [P, n]);
      const b = evaluate(fin, r.entry, [n]);
      assert.equal(a.value, ref(n), key + ' n=' + n);
      assert.equal(b.value, ref(n), key + ' n=' + n);
      assert.equal(f(n), ref(n), key + ' n=' + n);
      if (n >= 3) assert.ok(b.steps * 3 < a.steps, `${key} n=${n}: ${b.steps} / ${a.steps}`);
    }
    // 途中の形も、同じ答えを返すプログラムになっている
    for (const st of r.stages) assert.equal(evaluate(st.fns, r.entry, [7]).value, ref(7), key + ' ' + st.label);
  }
});

test('部分評価: 階乗のループは a と n だけを受け取り、使わないレジスタは引数から消える', () => {
  const { specialize, assemble, INTERP, MACHINE } = trendCore(PEVAL, PE_NAMES);
  const r = specialize(INTERP, 'main', { p: assemble(MACHINE.fact.code) });
  const fin = r.stages.at(-1).fns;
  const loop = Object.keys(fin).find((f) => f !== r.entry);
  assert.equal(loop, 'run_1');
  assert.deepEqual(Array.from(fin[loop].params), ['a', 'n']);
  // 作った直後は、命令や呼び出しの組ごとに関数がたくさんある
  assert.ok(Object.keys(r.stages[0].fns).length > 6);
  assert.equal(r.made, Object.keys(r.stages[0].fns).length);
});

test('部分評価: 命令の説明は、レジスタの名前と行き先で書く', () => {
  const { describe } = trendCore(PEVAL, PE_NAMES);
  assert.equal(describe(['SET', 'a', 1]), 'a ← 1');
  assert.equal(describe(['MUL', 'a', 'n']), 'a ← a × n');
  assert.equal(describe(['JZ', 'n', 5]), 'n が 0 なら 5 番へ');
  assert.equal(describe(['RET', 'a']), 'a を答えにする');
});

test('部分評価: 終わらない計算・範囲の外を読む命令の列・増え続ける静的な値はエラーにする', () => {
  const { evaluate, specialize, assemble, INTERP } = trendCore(PEVAL, PE_NAMES);
  // 0 番へ戻り続ける（入力に関係なく止まらない）
  assert.throws(() => evaluate(INTERP, 'main', [assemble([['JMP', 0]]), 3]), /深すぎ|回を超え/);
  // RET の無い命令の列は、最後の命令の次を読もうとする
  assert.throws(() => specialize(INTERP, 'main', { p: assemble([['DEC', 'n']]) }), /範囲の外/);
  assert.throws(() => assemble([['NOP']]), /知らない命令/);
  // 先に分かる値が呼び出しのたびに増えると、作る関数が限りなく増える
  const grow = { f: { params: ['k', 'x'], body: { k: 'call', f: 'f', args: [{ k: 'op', o: '+', a: { k: 'var', n: 'k' }, b: { k: 'num', v: 1 } }, { k: 'var', n: 'x' }] } } };
  assert.throws(() => specialize(grow, 'f', { k: 0 }), /関数が/);
});

const H2 = 'tr-20261119-h2-window-underflow';
const H2_NAMES = ['MAX', 'INIT', 's64', 'newConn', 'queueData', 'sendQueued', 'cancelStream', 'windowUpdate'];

test('送信枠: 元の書き方では、取り消しで上限を超えたあと確かめが通り、符号付きで負になる', () => {
  const { MAX, s64, newConn, queueData, cancelStream, windowUpdate } = trendCore(H2, H2_NAMES);
  let r = queueData(newConn());
  assert.equal(r.kind, 'ok');
  assert.equal(r.len, 16384n);
  assert.equal(r.conn.sw, 49151n);
  r = windowUpdate(r.conn, MAX - r.conn.sw, 1n, 'old');
  assert.equal(r.kind, 'ok');
  assert.equal(r.conn.sw, MAX);
  r = cancelStream(r.conn, 'old');
  assert.equal(r.kind, 'over');
  assert.equal(r.conn.sw, MAX + 16384n);
  // 上限 − 枠 = −16384 が、符号なしでは 2^64 − 16384 になって確かめを通る
  r = windowUpdate(r.conn, MAX, 1n, 'old');
  assert.equal(r.kind, 'ok');
  assert.equal(r.pass, true);
  assert.equal(r.room, (1n << 64n) - 16384n);
  assert.equal(r.conn.sw, 4294983678n);
  r = windowUpdate(r.conn, MAX, 6442450944n, 'old');
  assert.equal(r.kind, 'ok');
  assert.equal(r.accepted, 6442450944n);
  assert.equal(r.conn.sw, 13835058053134696446n);
  assert.equal(s64(r.conn.sw), -4611686020574855170n);
  r = queueData(r.conn);
  assert.equal(r.kind, 'negative');
  assert.ok(r.len < 0n);
});

test('送信枠: 直した書き方では、返すときに上限で止め、超える WINDOW_UPDATE で接続を閉じる', () => {
  const { MAX, newConn, queueData, sendQueued, cancelStream, windowUpdate } = trendCore(H2, H2_NAMES);
  let c = queueData(newConn()).conn;
  c = windowUpdate(c, MAX - c.sw, 1n, 'new').conn;
  let r = cancelStream(c, 'new');
  assert.equal(r.kind, 'capped');
  assert.equal(r.conn.sw, MAX);
  r = windowUpdate(r.conn, MAX, 1n, 'new');
  assert.equal(r.kind, 'rejected');
  assert.equal(r.pass, false);
  assert.equal(r.conn.closed, true);
  assert.equal(windowUpdate(r.conn, 1n, 1n, 'new').kind, 'closed');
  assert.equal(queueData(r.conn).kind, 'closed');
  assert.equal(sendQueued(r.conn).kind, 'closed');
});

test('送信枠: 相手が自分の数えた枠に合わせて増やすなら、元の書き方でも上限を超えない', () => {
  const { MAX, INIT, newConn, queueData, sendQueued, cancelStream, windowUpdate } = trendCore(H2, H2_NAMES);
  let c = queueData(newConn()).conn;
  // 相手はまだ何も受け取っていないので、自分の側の枠は INIT のまま
  c = windowUpdate(c, MAX - INIT, 1n, 'old').conn;
  const r = cancelStream(c, 'old');
  assert.equal(r.kind, 'ok');
  assert.equal(r.conn.sw, MAX);
  // 送り終えた分は返さない
  const s = sendQueued(queueData(newConn()).conn);
  assert.equal(s.amount, 16384n);
  assert.equal(cancelStream(s.conn, 'old').back, 0n);
  // 1,000,000 ずつ 100 万回増やすと、2147 回目までが通り、次で接続を閉じる
  const u = windowUpdate(newConn(), 1000000n, 1000000n, 'old');
  assert.equal(u.kind, 'rejected');
  assert.equal(u.accepted, 2147n);
  assert.throws(() => windowUpdate(newConn(), 0n, 1n, 'old'));
  assert.throws(() => windowUpdate(newConn(), MAX + 1n, 1n, 'old'));
});

test('送信枠: まとめた計算は、1回ずつ確かめたときと同じ答えになる（2^64 で一回りする所も）', () => {
  const { MAX, windowUpdate } = trendCore(H2, H2_NAMES);
  const T = 1n << 64n;
  const slow = (sw, inc, times, mode) => {
    let acc = 0n;
    for (let i = 0n; i < times; i++) {
      const room = mode === 'old' ? BigInt.asUintN(64, MAX - sw) : MAX - sw;
      if (inc > room) return { sw, acc, closed: true };
      sw = BigInt.asUintN(64, sw + inc);
      acc++;
    }
    return { sw, acc, closed: false };
  };
  const starts = [0n, 65535n, MAX - 5n, MAX, MAX + 1n, MAX + 16384n, T - 3n * MAX, T - MAX - 7n, T - 1n];
  const incs = [1n, 65535n, 1000000007n, MAX];
  for (const mode of ['old', 'new']) {
    for (const sw0 of starts) {
      if (mode === 'new' && sw0 > MAX) continue;
      for (const inc of incs) {
        for (const times of [1n, 2n, 5n, 13n]) {
          const want = slow(sw0, inc, times, mode);
          const got = windowUpdate({ sw: sw0, queued: 0n, sent: 0n, closed: false }, inc, times, mode);
          const at = `${mode} sw=${sw0} inc=${inc} times=${times}`;
          assert.equal(got.conn.sw, want.sw, at);
          assert.equal(got.accepted, want.acc, at);
          assert.equal(got.conn.closed, want.closed, at);
        }
      }
    }
  }
});

// 大文字にすると長くなる文字で、領域を1バイト越えて書く（Ruby の ß の脆弱性）
const UPC = 'tr-20261119-upcase-overflow';
const UPC_NAMES = ['SHARP_S', 'SLACK', 'NEIGHBOR', 'toLatin1', 'upcaseAll', 'simulate', 'utf8Len', 'cpLen', 'measure', 'caseInfo'];
const sharps = (k, pre = []) => [...pre, ...Array(k).fill(0xDF)];

test('大文字の変換: ISO-8859-1 で大文字にする。ß は SS、ª º µ ÿ ÷ と ISO-8859-1 に無い文字はそのまま', () => {
  const { toLatin1, upcaseAll } = trendCore(UPC, UPC_NAMES);
  const { bytes, bad } = toLatin1('Straße àªºµÿ÷ あ');
  assert.equal(bad, 1);
  assert.equal(String.fromCharCode(...upcaseAll(bytes)), 'STRASSE Àªºµÿ÷ ?');
});

test('大文字の変換: ß が 21 個だと、元の書き方は2バイト目を領域の外に書き、直した書き方はその手前で止める', () => {
  const { simulate, SLACK, NEIGHBOR } = trendCore(UPC, UPC_NAMES);
  const old = simulate(sharps(21), 'old');
  assert.equal(old.cap, 21 + SLACK);
  assert.equal(old.overflow.length, 1);
  assert.equal(old.overflow[0].pos, old.cap);
  assert.equal(old.overflow[0].before, NEIGHBOR[0]);
  assert.equal(old.overflow[0].byte, 0x53);
  assert.equal(old.used, old.cap + 1);
  assert.equal(old.mem[old.cap], 0x53);
  const fixed = simulate(sharps(21), 'new');
  assert.equal(fixed.overflow.length, 0);
  assert.equal(fixed.end, 'room');
  assert.equal(fixed.consumed, 20);
  assert.equal(fixed.used, 40);
  assert.equal(fixed.mem[fixed.cap], NEIGHBOR[0]);
  assert.throws(() => simulate([], 'other'));
});

test('大文字の変換: ß が 20 個・22 個ならあふれず、23 個や a + ß 21 個ならあふれる', () => {
  const { simulate } = trendCore(UPC, UPC_NAMES);
  const s20 = simulate(sharps(20), 'old');
  assert.equal(s20.overflow.length, 0);
  assert.equal(s20.end, 'done');
  const s22 = simulate(sharps(22), 'old');
  assert.equal(s22.overflow.length, 0);
  assert.equal(s22.end, 'full');
  assert.equal(s22.consumed, 21);
  assert.equal(simulate(sharps(23), 'old').overflow.length, 1);
  assert.equal(simulate(sharps(21, [0x61]), 'old').overflow.length, 1);
  assert.equal(simulate([], 'old').end, 'done');
});

test('大文字の変換: どんな入力でも、元の書き方があふれるのは1バイトまでで、直した書き方は領域の中だけに書く', () => {
  const { simulate, upcaseAll } = trendCore(UPC, UPC_NAMES);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const head = (sim) => Array.from(sim.steps.flatMap((s) => s.writes.map((w) => w.byte)));
  let seen = 0;
  for (let t = 0; t < 500; t++) {
    const n = Math.floor(rnd() * 41);
    const bytes = Array.from({ length: n }, () => (rnd() < 0.75 ? 0xDF : 0x61));
    const o = simulate(bytes, 'old'), w = simulate(bytes, 'new');
    const all = Array.from(upcaseAll(bytes));
    assert.ok(o.overflow.length <= 1);
    assert.equal(w.overflow.length, 0);
    assert.ok(w.used <= w.cap);
    // 書いた分は、全体を大文字にした結果の先頭と同じ
    assert.deepEqual(head(o), all.slice(0, o.used));
    assert.deepEqual(head(w), all.slice(0, w.used));
    // あふれるのは ß が 21 個以上のときだけ
    if (o.overflow.length) { seen++; assert.ok(bytes.filter((b) => b === 0xDF).length >= 21); }
  }
  assert.ok(seen > 0);
});

test('大文字の変換: toUpperCase と toLowerCase で、文字の数や UTF-8 のバイト数が変わる文字を分ける', () => {
  const { caseInfo, measure } = trendCore(UPC, UPC_NAMES);
  const kinds = (cp) => { const r = caseInfo(cp); return r ? Array.from(r.kinds) : []; };
  assert.deepEqual(kinds(0xDF), ['upMore']);       // ß → SS
  assert.deepEqual(kinds(0xFB01), ['upMore']);     // ﬁ → FI
  assert.deepEqual(kinds(0x23F), ['upBytes']);     // ȿ（2バイト）→ Ȿ（3バイト）
  assert.deepEqual(kinds(0x131), ['upFewer']);     // ı → I
  assert.deepEqual(kinds(0x130), ['lowMore']);     // İ → i と結合用の点
  assert.deepEqual(kinds(0x23A), ['lowBytes']);    // Ⱥ → ⱥ
  assert.deepEqual(kinds(0x212A), ['lowFewer']);   // ケルビンの記号 → k
  assert.equal(caseInfo(0x41), null);              // A → a は長さが同じ
  assert.equal(caseInfo(0x3042), null);            // あ は変わらない
  assert.equal(caseInfo(0xD800), null);            // サロゲートは飛ばす
  const m = measure('aß😀');
  assert.equal(m.units, 4);
  assert.equal(m.cps, 3);
  assert.equal(m.bytes, 1 + 2 + 4);
});

const ZINE = 'tr-20261120-one-sheet-zine';
const ZINE_NAMES = ['cycle', 'inspect', 'impose', 'pageMatrix', 'apply', 'GAP', 'H', 'END'];
const plain = (x) => JSON.parse(JSON.stringify(x));

test('折り本: 真ん中の2マスを切った紙は8マスの輪になり、表紙から右へ一周する', () => {
  const { cycle } = trendCore(ZINE, ZINE_NAMES);
  const loop = plain(cycle(4));
  assert.deepEqual(loop, [[1, 1], [1, 2], [1, 3], [0, 3], [0, 2], [0, 1], [0, 0], [1, 0]]);
  // 輪で隣り合う2マスは、紙の上でも隣にあり、切っていない辺でつながっている
  for (let i = 0; i < loop.length; i++) {
    const [r1, c1] = loop[i], [r2, c2] = loop[(i + 1) % loop.length];
    assert.equal(Math.abs(r1 - r2) + Math.abs(c1 - c2), 1);
    if (r1 !== r2) assert.ok(c1 === 0 || c1 === 3, '上下でつながるのは切っていない端の列だけ');
  }
  assert.equal(cycle(4, []), null);            // 切らないと3方向につながるマスができる
  assert.equal(cycle(4, [0, 1, 2, 3]), null);  // 全部切ると上下の2枚に分かれる
  assert.equal(cycle(4, [1]), null);
  assert.equal(cycle(6).length, 12);           // 横6マスなら12ページの輪
});

test('折り本: 切り込みの長さごとに、紙の分かれ方と分かれ道を数える', () => {
  const { inspect } = trendCore(ZINE, ZINE_NAMES);
  assert.deepEqual(plain(inspect(4, [1, 2])), { parts: 1, branch: 0, ends: 0 });
  assert.deepEqual(plain(inspect(4, [])), { parts: 1, branch: 4, ends: 0 });
  assert.deepEqual(plain(inspect(4, [0, 1, 2, 3])), { parts: 2, branch: 0, ends: 4 });
});

test('折り本: 面付けは元の記事の図と同じ。上の段は逆さま、右綴じは左右が入れ替わる', () => {
  const { impose } = trendCore(ZINE, ZINE_NAMES);
  const grid = (binding) => {
    const g = [[], []];
    for (const p of impose(binding)) {
      g[p.row][p.col] = p.name;
      assert.equal(p.rot, p.row === 0 ? 180 : 0);
    }
    return plain(g);
  };
  assert.deepEqual(grid('left'), [['6', '5', '4', '3'], ['裏表紙', '表紙', '1', '2']]);
  assert.deepEqual(grid('right'), [['3', '4', '5', '6'], ['2', '1', '表紙', '裏表紙']]);
});

test('折り本: 折る途中も、輪で隣り合う面の辺は離れない', () => {
  const { pageMatrix, apply, GAP, H } = trendCore(ZINE, ZINE_NAMES);
  const corners = [[0, 0, 0], [1, 0, 0], [0, H, 0], [1, H, 0]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const binding of ['left', 'right']) {
    for (let k = 0; k < 8; k++) {
      const n = (k + 1) % 8;
      // 広げた紙の上で重なる角の組（共有する辺の両端）を探す
      const pairs = [];
      for (const a of corners) for (const b of corners) {
        if (dist(apply(pageMatrix(k, 0, binding), a), apply(pageMatrix(n, 0, binding), b)) < 1e-9) pairs.push([a, b]);
      }
      assert.equal(pairs.length, 2, `${binding} ${k}-${n}`);
      for (const T of [0.3, 0.7, 1, 1.4, 1.8, 2, 2.5, 3, 3.5, 4.2, 5.5, 7]) {
        for (const [a, b] of pairs) {
          const d = dist(apply(pageMatrix(k, T, binding), a), apply(pageMatrix(n, T, binding), b));
          assert.ok(d <= 2.5 * GAP, `${binding} ${k}-${n} T=${T} 離れた距離 ${d}`);
        }
      }
    }
  }
});

test('折り本: 広げた紙ではどの面も手前を向き、めくると読む順番の見開きが見える', () => {
  const { pageMatrix, impose, apply, H, END } = trendCore(ZINE, ZINE_NAMES);
  const NAMES = ['表紙', '1', '2', '3', '4', '5', '6', '裏表紙'];
  for (const binding of ['left', 'right']) {
    for (const p of impose(binding)) {
      const m = pageMatrix(p.page, 0, binding);
      assert.ok(m[10] > 0.999, '刷った面が手前');
      const c = apply(m, [0.5, H / 2, 0]);
      assert.ok(Math.abs(c[0] - (p.col - 1.5)) < 1e-9 && Math.abs(c[1] - (p.row === 1 ? -H / 2 : H / 2)) < 1e-9);
    }
    // 見開きの左と右で、手前を向いた面のうち一番上（z が大きい）にある面を見る
    const seen = (T) => {
      const side = { left: null, right: null };
      const best = { left: -Infinity, right: -Infinity };
      for (let k = 0; k < 8; k++) {
        const m = pageMatrix(k, T, binding);
        if (m[10] < 0.9) continue;
        const c = apply(m, [0.5, H / 2, 0]);
        const s = c[0] < 0 ? 'left' : 'right';
        if (c[2] > best[s]) { best[s] = c[2]; side[s] = NAMES[k]; }
      }
      return binding === 'left' ? [side.left, side.right] : [side.right, side.left];
    };
    // 左綴じは [左, 右]、右綴じは [右, 左] の順に、読む順番どおりに並ぶ
    assert.deepEqual(seen(3), [null, '表紙'], binding);
    assert.deepEqual(seen(4), ['1', '2'], binding);
    assert.deepEqual(seen(5), ['3', '4'], binding);
    assert.deepEqual(seen(6), ['5', '6'], binding);
    assert.deepEqual(seen(END), ['裏表紙', null], binding);
  }
});

const ZRAM = 'tr-20261120-zram-compress';
const zram = () => trendCore(ZRAM, ['PAGE', 'HUGE', 'compress', 'decompress', 'sequences', 'sameFill', 'makePage', 'PROFILES', 'createSim', 'openTab', 'touchTab', 'stats']);
// 別の realm の Uint8Array どうしでも比べられるように、ふつうの配列にする
const bytes = (a) => Array.from(a);
const roundTrip = (Z, src) => bytes(Z.decompress(Z.compress(src), src.length));

test('zram: 手で作った LZ4 の列を展開する（距離より長い写しは、書いたばかりのバイトを写す）', () => {
  const Z = zram();
  // 印 0x38 = そのまま3バイト・写し 8+4 = 12 バイト、距離 3。印 0x50 = 最後にそのまま5バイト
  const block = Uint8Array.from([0x38, 97, 98, 99, 3, 0, 0x50, 97, 98, 99, 97, 98]);
  assert.equal(String.fromCharCode(...Z.decompress(block, 20)), 'abcabcabcabcabcabcab');
  assert.throws(() => Z.decompress(block, 21));                          // 大きさが合わない
  assert.throws(() => Z.decompress(Uint8Array.from([0x10, 97, 9, 0, 0x00]), 9)); // 書いた量より遠い距離
});

test('zram: どの種類のページも、圧縮して展開すると1バイトも違わずに戻る', () => {
  const Z = zram();
  for (const kind of ['text', 'json', 'heap', 'media', 'zero']) {
    for (let seed = 1; seed <= 5; seed++) {
      const p = Z.makePage(kind, seed);
      assert.equal(p.length, Z.PAGE);
      assert.deepEqual(roundTrip(Z, p), bytes(p), `${kind} ${seed}`);
    }
  }
});

test('zram: 長さを延ばすバイト（15 以上、270 以上）と、短い入力', () => {
  const Z = zram();
  const r = (n) => Uint8Array.from({ length: n }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 24));
  const cases = [new Uint8Array(0), Uint8Array.of(7), new Uint8Array(12).fill(97), new Uint8Array(13).fill(97), r(300), new Uint8Array(1000).fill(5), r(5000)];
  for (const src of cases) assert.deepEqual(roundTrip(Z, src), bytes(src), `長さ ${src.length}`);
  assert.deepEqual(bytes(Z.compress(new Uint8Array(0))), [0]);
  // 1000 バイトの同じ値は、そのまま1バイト + 長い写し1回になる
  const seqs = Z.sequences(Z.compress(new Uint8Array(1000).fill(5)));
  assert.equal(seqs[0].lit, 1);
  assert.equal(seqs[0].off, 1);
  assert.equal(seqs[0].len, 1000 - 1 - 5);
});

test('zram: LZ4 の終わりの決まり（最後の5バイトはそのまま、最後の写しは終わりの12バイトより前で始める）', () => {
  const Z = zram();
  const inputs = [Z.makePage('text', 2), Z.makePage('json', 3), Z.makePage('heap', 4), new Uint8Array(1000).fill(5), new Uint8Array(40).fill(1)];
  for (const src of inputs) {
    const n = src.length, seqs = Z.sequences(Z.compress(src));
    let pos = 0;
    for (const q of seqs) {
      pos += q.lit;
      if (!q.len) continue;
      assert.ok(pos <= n - 12, `写しの始まり ${pos} / ${n}`);
      assert.ok(pos + q.len <= n - 5, `写しの終わり ${pos + q.len} / ${n}`);
      pos += q.len;
    }
    assert.equal(pos, n);
    assert.equal(seqs[seqs.length - 1].len, 0);
  }
});

test('zram: 0 だけのページは同じ値と分かり、画像のページは縮まず、文章は 2 倍以上縮む', () => {
  const Z = zram();
  const zero = Z.makePage('zero', 1);
  assert.equal(Z.sameFill(zero), 0);
  assert.equal(Z.sameFill(new Uint8Array(Z.PAGE).fill(7)), 7);
  zero[Z.PAGE - 1] = 1;
  assert.equal(Z.sameFill(zero), -1);
  assert.ok(Z.compress(Z.makePage('media', 1)).length > Z.HUGE);
  for (const kind of ['text', 'json']) assert.ok(Z.compress(Z.makePage(kind, 1)).length * 2 < Z.PAGE, kind);
});

test('zram: zram なしでは5つ目のタブで一番古いタブが閉じられる', () => {
  const Z = zram();
  const s = Z.createSim(64, 0);
  for (let i = 0; i < 4; i++) Z.openTab(s, Z.PROFILES[i]);
  assert.equal(Z.stats(s).free, 0);
  assert.equal(Z.stats(s).killed, 0);
  Z.openTab(s, Z.PROFILES[4]);
  assert.deepEqual(Array.from(s.tabs, (t) => t.alive), [false, true, true, true, true]);
  assert.equal(Z.stats(s).stored, 0);
});

test('zram: RAM と同じ大きさの zram なら6つ、2倍なら8つまで閉じずに開ける', () => {
  const Z = zram();
  for (const [zcap, fit] of [[64, 6], [128, 8]]) {
    const s = Z.createSim(64, zcap);
    for (let i = 0; i < fit; i++) Z.openTab(s, Z.PROFILES[i % Z.PROFILES.length]);
    const st = Z.stats(s);
    assert.equal(st.alive, fit, `zram ${zcap}`);
    assert.ok(st.ram + st.pool <= 64);
    assert.ok(st.ratio > 1.5, `圧縮率 ${st.ratio}`);
    Z.openTab(s, Z.PROFILES[fit % Z.PROFILES.length]);
    assert.equal(s.tabs[0].alive, false, `zram ${zcap} で ${fit + 1} 個目`);
  }
});

test('zram: 古いタブへ切り替えると全部 RAM に戻り、展開した中身は元と同じ', () => {
  const Z = zram();
  const s = Z.createSim(64, 64);
  for (let i = 0; i < 6; i++) Z.openTab(s, Z.PROFILES[i]);
  assert.ok(s.tabs[0].pages.some((p) => p.where === 'zram'));
  assert.equal(Z.touchTab(s, s.tabs[0]), true);
  assert.ok(s.tabs[0].pages.every((p) => p.where === 'ram'));
  assert.ok(s.ev.in > 0);
  assert.equal(s.ev.ok, s.ev.in);
  assert.equal(s.n.ok, s.n.in);
});

test('zram: でたらめに開いたり切り替えたりしても、RAM と zram の枠を超えず、数が合う', () => {
  const Z = zram();
  for (const zcap of [0, 32, 64, 128]) {
    const s = Z.createSim(64, zcap);
    let r = 12345 + zcap;
    const rand = () => ((r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 4294967296);
    for (let step = 0; step < 60; step++) {
      const alive = s.tabs.filter((t) => t.alive);
      if (alive.length && rand() < 0.45) Z.touchTab(s, alive[(rand() * alive.length) | 0]);
      else Z.openTab(s, Z.PROFILES[(rand() * Z.PROFILES.length) | 0]);
      const st = Z.stats(s);
      assert.ok(st.ram + st.pool <= 64, `zram ${zcap} 手順 ${step}`);
      assert.ok(st.stored <= zcap);
      const live = s.tabs.filter((t) => t.alive).flatMap((t) => t.pages);
      assert.equal(live.filter((p) => p.where === 'ram').length, st.ram);
      assert.equal(live.filter((p) => p.where === 'zram').length, st.stored);
      assert.equal(live.reduce((a, p) => a + (p.z ? p.z.size : 0), 0), st.compr);
    }
    assert.equal(s.n.ok, s.n.in);
  }
});

// jj（Jujutsu）の自動の付け替え
const JJ = 'tr-20261120-jj-auto-rebase';
const jj = () => trendCore(JJ, ['one', 'resolved', 'rebaseLine', 'prefixLen', 'session', 'act', 'byDesc', 'conflicts', 'isEmpty', 'graphRows', 'TOUR', 'hex']);

test('jj: 行は「子 + 新しい親 − 古い親」で付け替え、両方が別の値に変えた行だけが衝突になる', () => {
  const J = jj();
  const plain = (m) => JSON.parse(JSON.stringify(m));
  // 子が変えていない行は、新しい親の値になる
  assert.deepEqual(plain(J.rebaseLine(J.one('a'), J.one('b'), J.one('a'))), { adds: ['b'], removes: [] });
  // 親が変えていない行は、子の値のまま
  assert.deepEqual(plain(J.rebaseLine(J.one('c'), J.one('a'), J.one('a'))), { adds: ['c'], removes: [] });
  // 両方が同じ値に変えたら衝突しない
  assert.deepEqual(plain(J.rebaseLine(J.one('x'), J.one('x'), J.one('a'))), { adds: ['x'], removes: [] });
  // 両方が別の値に変えたら衝突（足す項2つ、引く項1つ。先頭は子の値）
  const m = J.rebaseLine(J.one('c'), J.one('b'), J.one('a'));
  assert.equal(J.resolved(m), false);
  assert.deepEqual(plain(m), { adds: ['c', 'b'], removes: ['a'] });
  // 衝突した親の上へ、その行を変えていない子を付け替えると、子も同じ衝突を持つ
  assert.deepEqual(plain(J.rebaseLine(J.one('a'), m, J.one('a'))), plain(m));
  // 衝突したままの子を元の親へ戻すと、衝突が消える
  assert.deepEqual(plain(J.rebaseLine(m, J.one('a'), J.one('b'))), { adds: ['c'], removes: [] });
});

test('jj: 書き換えても change ID は同じで、コミット ID だけが変わる。main は変えられない。空の @ は離れると捨てられる', () => {
  const J = jj();
  const S = J.session();
  const wc = S.repo.wc, c0 = S.repo.changes[wc].commit;
  assert.ok(J.act(S, { op: 'snap', file: 'main.py', line: 1, text: 'x' }).ok);
  assert.equal(S.repo.wc, wc);
  assert.notEqual(S.repo.changes[wc].commit, c0);
  assert.equal(S.repo.changes[wc].evo.length, 2);
  assert.equal(J.act(S, { op: 'snap', file: 'main.py', line: 1, text: 'x' }).ok, false, '同じ中身なら記録しない');
  const bad = J.act(S, { op: 'edit', id: S.repo.main });
  assert.equal(bad.ok, false);
  assert.match(bad.out[0], /immutable/);
  assert.equal(J.act(S, { op: 'describe', id: S.repo.main, text: 'y' }).ok, false);
  J.act(S, { op: 'new' });
  const empty = S.repo.wc;
  assert.ok(J.isEmpty(S.repo, S.repo.changes[empty]));
  assert.ok(J.act(S, { op: 'new', id: S.repo.main }).ok);
  assert.equal(S.repo.changes[empty], undefined, '空で説明も無い @ は捨てられる');
  assert.ok(S.repo.changes[wc], '中身のある変更は残る');
});

test('jj: undo と redo と op restore は操作の記録の上を行き来する', () => {
  const J = jj();
  const S = J.session();
  const desc = () => S.repo.changes[S.repo.wc].desc;
  J.act(S, { op: 'describe', text: 'a' });
  J.act(S, { op: 'describe', text: 'b' });
  assert.equal(desc(), 'b');
  assert.ok(J.act(S, { op: 'undo' }).ok);
  assert.equal(desc(), 'a');
  assert.ok(J.act(S, { op: 'undo' }).ok);
  assert.equal(desc(), '');
  assert.equal(J.act(S, { op: 'undo' }).ok, false);
  assert.ok(J.act(S, { op: 'redo' }).ok);
  assert.equal(desc(), 'a');
  // undo の後に別の操作をすると、redo はできない
  J.act(S, { op: 'describe', text: 'c' });
  assert.equal(J.act(S, { op: 'redo' }).ok, false);
  // op restore で最初の状態に戻せる。それも1つの操作として残る
  const n = S.hist.ops.length;
  assert.ok(J.act(S, { op: 'restore', i: 0 }).ok);
  assert.equal(desc(), '');
  assert.equal(S.hist.ops.length, n + 1);
  assert.equal(new Set(S.hist.ops.map((o) => o.id)).size, S.hist.ops.length, '操作の ID は重ならない');
});

test('jj: 区別できる最短の頭の文字と、枝分かれしたグラフの列', () => {
  const J = jj();
  assert.equal(J.prefixLen(['kpq', 'kxy', 'royx'], 'kpq'), 2);
  assert.equal(J.prefixLen(['kpq', 'kxy', 'royx'], 'royx'), 1);
  assert.equal(J.prefixLen(['abc', 'abd'], 'abc'), 3);
  assert.match(J.hex('jj', 12), /^[0-9a-f]{12}$/);
  const S = J.session();
  J.act(S, { op: 'describe', text: 'a' });
  J.act(S, { op: 'new', id: S.repo.main });
  const rows = J.graphRows(S.repo);
  assert.deepEqual(Array.from(rows, (x) => x.col), [0, 1, 0]);
  assert.equal(rows[0].id, S.repo.wc);
  assert.equal(rows[2].id, S.repo.main);
});

test('jj: 記事の流れで、税率を直すと上の変更が衝突し、squash で解け、undo・redo・rebase で一本になる', () => {
  const J = jj();
  const S = J.session();
  const res = J.TOUR.map((st) => J.act(S, st));
  res.forEach((r, i) => assert.ok(r.ok, `${i}: ${r.cmd} ${r.out.join(' ')}`));
  // 税率を直した手順: 上に重なった2つを付け替え、「送料を足す」だけが衝突する
  const k = J.TOUR.findIndex((s) => s.op === 'snap' && s.text === '    return round(n * 108)');
  assert.match(res[k].out.join('\n'), /2 個/);
  assert.match(res[k].out.join('\n'), /衝突した変更/);
  // 前の空の @ が自動で捨てられた
  assert.ok(res.some((r) => r.out.some((o) => o.includes('自動で捨てた'))));
  // 最後は一本道: main ← 税込み ← 使い方 ← 送料 ← @、衝突は無い
  const r = S.repo, chain = [];
  for (let c = r.changes[r.wc]; c; c = r.changes[c.parent]) chain.push(c.desc || '@');
  assert.deepEqual(chain, ['@', '送料を足す', '使い方を書く', '税込みにする', '値段の計算を作る']);
  assert.equal(Object.keys(r.changes).length, 5);
  for (const c of Object.values(r.changes)) assert.equal(J.conflicts(c.tree), 0, c.desc);
  const ship = r.changes[J.byDesc(r, '送料を足す')];
  assert.equal(ship.tree['main.py'][1].adds[0], '    return round(n * 108) + 500');
  assert.equal(ship.tree['README.md'][1].adds[0], 'price(n) は n 個の税込みの値段を返す');
  assert.ok(J.graphRows(r).every((x) => x.col === 0));
  // undo で戻した手順の直後は、まだ衝突が残っていた
  const S2 = J.session();
  const u = J.TOUR.findIndex((s) => s.op === 'undo');
  J.TOUR.slice(0, u + 1).forEach((st) => J.act(S2, st));
  assert.equal(J.conflicts(S2.repo.changes[J.byDesc(S2.repo, '送料を足す')].tree), 1);
});

// 一般化リーマン予想の零点（ディリクレの L 関数）
const GRH = 'tr-20261121-grh-zeros';
function grh() {
  return trendCore(GRH, ['makeFn', 'lfun', 'lgamma', 'hardyZ', 'refineZero', 'countZeros', 'mangoldt', 'constTerm', 'psiStep', 'psiWave']);
}
// Z(t) を刻み step で調べ、符号が変わる所の零点を返す
function zerosUpTo(G, f, T, step = 0.1) {
  const out = [];
  let a = 0.05, za = G.hardyZ(a, f)[0];
  for (let i = 1; a + step <= T; i++) {
    const b = 0.05 + i * step, zb = G.hardyZ(b, f)[0];
    if (za * zb < 0) out.push(G.refineZero(f, a, b, za, zb));
    a = b; za = zb;
  }
  return out;
}

test('GRH: 指標の値と偶奇。対応しない法は例外', () => {
  const G = grh();
  assert.deepEqual(Array.from(G.makeFn(5).chi), [0, 1, -1, -1, 1]);
  assert.deepEqual(Array.from(G.makeFn(4).chi), [0, 1, 0, -1]);
  assert.deepEqual([1, 3, 4, 5, 7, 11, 13].map((q) => G.makeFn(q).kappa), [0, 1, 1, 0, 1, 1, 0]);
  assert.throws(() => G.makeFn(6));
  assert.throws(() => G.makeFn(9));
});

test('GRH: L 関数と log Γ の値が、知られている値と合う', () => {
  const G = grh();
  const z = G.makeFn(1), c4 = G.makeFn(4), c3 = G.makeFn(3);
  assert.ok(near(G.lfun([0.5, 0], z)[0], -1.4603545088095868, 1e-10));
  assert.ok(near(G.lfun([2, 0], z)[0], Math.PI ** 2 / 6, 1e-12));
  assert.ok(near(G.lfun([0, 0], z)[0], -0.5, 1e-12));
  assert.ok(near(G.lfun([0, 0], c4)[0], 0.5, 1e-12));
  assert.ok(near(G.lfun([0, 0], c3)[0], 1 / 3, 1e-12));
  assert.ok(near(G.lfun([1.5, 0], c4)[0], 0.8645026534612020, 1e-10));   // β(3/2)
  const lg = G.lgamma([1, 1]);
  assert.ok(near(lg[0], -0.6509231993018563, 1e-12) && near(lg[1], -0.3016403204675331, 1e-12));
  assert.ok(near(G.lgamma([0.5, 0])[0], Math.log(Math.sqrt(Math.PI)), 1e-12));
});

test('GRH: Z(t) は実数で、零点が知られている値と 10 桁合う', () => {
  const G = grh();
  for (const q of [1, 3, 4, 5, 7, 11, 13]) {
    const f = G.makeFn(q);
    for (const t of [3.3, 17.7, 42.1, 99.9]) assert.ok(Math.abs(G.hardyZ(t, f)[1]) < 1e-8, `q=${q} t=${t}`);
  }
  const zeta = zerosUpTo(G, G.makeFn(1), 50);
  const want = [14.134725141734693, 21.022039638771555, 25.010857580145688, 30.424876125859513, 32.935061587739189,
    37.586178158825671, 40.918719012147495, 43.327073280914999, 48.005150881167159, 49.773832477672302];
  assert.equal(zeta.length, want.length);
  zeta.forEach((g, i) => assert.ok(near(g, want[i], 1e-8), `ζ ${i}: ${g}`));
  const c4 = zerosUpTo(G, G.makeFn(4), 13.5);
  [6.020948904697597, 10.243770304166555, 12.988098012312424].forEach((w, i) => assert.ok(near(c4[i], w, 1e-8), `χ4 ${i}: ${c4[i]}`));
  assert.ok(near(zerosUpTo(G, G.makeFn(3), 9)[0], 8.039737155681468, 1e-8));
});

test('GRH: 偏角の原理の数は整数になり、臨界線の上の零点の数と同じ', () => {
  const G = grh();
  assert.ok(near(G.countZeros(G.makeFn(1), 50), 10, 1e-6));
  assert.ok(near(G.countZeros(G.makeFn(4), 20), 5, 1e-6));
  for (const q of [1, 5, 13]) {
    const f = G.makeFn(q), n = G.countZeros(f, 60.3);
    assert.ok(Math.abs(n - Math.round(n)) < 1e-6, `q=${q}: ${n}`);
    assert.equal(zerosUpTo(G, f, 60.3).length, Math.round(n), `q=${q}`);
  }
});

test('GRH: Λ(n)、明示公式の定数、零点の波の和が素数の階段に近づく', () => {
  const G = grh();
  const lam = G.mangoldt(100);
  assert.ok(near(lam[8], Math.log(2)) && near(lam[9], Math.log(3)) && near(lam[97], Math.log(97)));
  assert.equal(lam[6], 0);
  assert.equal(lam[1], 0);
  // L'/L(0, χ4) = −log 4 + 2 log(Γ(1/4) / Γ(3/4))
  assert.ok(near(G.constTerm(G.makeFn(4)), -Math.log(4) + 2 * Math.log(3.6256099082219083 / 1.2254167024651776), 1e-7));
  assert.ok(near(G.constTerm(G.makeFn(1)), Math.log(2 * Math.PI)));
  for (const q of [1, 3, 5]) {
    const f = G.makeFn(q), gam = zerosUpTo(G, f, 100), c0 = G.constTerm(f);
    // 階段の段の真ん中では、零点を多く使った波の和が階段に近い。零点を使わないと遠い
    let far = 0;
    for (const x of [10.5, 20.5, 30.5]) {
      const want = G.psiStep(x, f, lam);
      assert.ok(Math.abs(G.psiWave(x, f, gam, gam.length, c0) - want) < 0.45, `q=${q} x=${x}`);
      far = Math.max(far, Math.abs(G.psiWave(x, f, gam, 0, c0) - want));
    }
    assert.ok(far > 0.5, `q=${q}`);
    // 広い範囲で平均すると、差はほぼ 0（定数の項が正しい）
    let s = 0, n = 0;
    for (let x = 3.01; x < 40; x += 0.037) { s += G.psiStep(x, f, lam) - G.psiWave(x, f, gam, gam.length, c0); n++; }
    assert.ok(Math.abs(s / n) < 0.03, `q=${q} 平均 ${s / n}`);
  }
});

// ---- skiplist と B+ 木（Valkey 9.2 の sorted set） ----
const VALKEY = 'tr-20261121-skiplist-btree';
const valkey = () => trendCore(VALKEY, ['rng', 'makeKeys', 'skipNew', 'skipInsert', 'skipRanks', 'skipSearch', 'skipHas', 'skipBytes',
  'btNew', 'btInsert', 'btLevels', 'btSearch', 'btHas', 'btFill', 'btBytes', 'sampleAvg', 'fish']);
function buildBoth(X, n, F, ord, seed) {
  const r = X.rng(seed);
  const keys = X.makeKeys(n, ord, r);
  const sl = X.skipNew(), bt = X.btNew(F);
  for (const k of keys) { X.skipInsert(sl, k, r); assert.equal(X.btInsert(bt, k), true); }
  return { sl, bt, nodes: X.skipRanks(sl), levels: X.btLevels(bt) };
}

test('skiplist と B+ 木: どちらも全部の値を小さい順に持ち、全部を見つける', () => {
  const X = valkey();
  for (const [n, F, ord] of [[1, 4, 'seq'], [61, 4, 'rand'], [500, 8, 'seq'], [2000, 16, 'rand'], [3721, 61, 'rand'], [3721, 61, 'seq']]) {
    const tag = `n=${n} F=${F} ${ord}`;
    const { sl, bt, nodes, levels } = buildBoth(X, n, F, ord, n * 7 + F);
    const want = Array.from({ length: n }, (_, i) => i);
    assert.deepEqual(Array.from(nodes, (x) => x.key), want, tag);
    assert.deepEqual(Array.from(nodes, (x) => x.rank), want, tag);
    // 葉はすべて同じ深さにあり、並べると 0〜n−1 になる。どのノードも F を超えない
    const leaves = levels[levels.length - 1];
    assert.ok(leaves.every((x) => x.leaf), tag);
    assert.ok(levels.slice(0, -1).every((row) => row.every((x) => !x.leaf)), tag);
    assert.deepEqual(Array.from(leaves.flatMap((x) => x.keys)), want, tag);
    for (const row of levels) {
      for (const x of row) {
        if (x.leaf) assert.ok(x.keys.length >= 1 && x.keys.length <= F, tag);
        else {
          assert.ok(x.kids.length >= 1 && x.kids.length <= F, tag);
          assert.equal(x.keys.length, x.kids.length - 1, tag);
          assert.equal(x.lo, x.kids[0].lo, tag);
          assert.equal(x.hi, x.kids[x.kids.length - 1].hi, tag);
        }
      }
    }
    assert.equal(bt.n, n, tag);
    assert.equal(bt.depth, levels.length, tag);
    for (let k = 0; k < n; k++) {
      const a = X.skipSearch(sl, k), b = X.btSearch(bt, k);
      assert.ok(a.found && b.found && X.skipHas(sl, k) && X.btHas(bt, k), `${tag} k=${k}`);
      assert.equal(b.reads, levels.length, tag);
      assert.ok(a.reads >= 2 && a.reads <= a.cmps + 1, tag);
    }
    assert.equal(X.skipHas(sl, n), false, tag);
    assert.equal(X.btHas(bt, -1), false, tag);
    assert.equal(X.btSearch(bt, n + 5).found, false, tag);
    assert.equal(X.btInsert(bt, 0), false, `${tag} 同じ値は入れない`);
  }
});

test('B+ 木: 小さい順に入れると葉が満杯で並び、ばらばらだと 7 割ほど。メモリの見積もりも記事に近い', () => {
  const X = valkey();
  const seq = buildBoth(X, 3721, 61, 'seq', 1);
  const leaves = seq.levels[seq.levels.length - 1];
  assert.equal(leaves.length, 61);
  assert.equal(seq.levels.length, 2);
  assert.equal(X.btFill(seq.levels, 61), 1);
  const rnd = buildBoth(X, 20000, 61, 'rand', 2);
  const fill = X.btFill(rnd.levels, 61);
  assert.ok(fill > 0.6 && fill < 0.8, `ばらばら ${fill}`);
  // 並べるための分: skiplist は約 37 バイト、B+ 木は約 17 バイト（小さい順）と約 20 バイト（ばらばら）
  const sb = X.skipBytes(rnd.nodes);
  assert.ok(sb.avgLv > 1.28 && sb.avgLv < 1.39, `平均の段 ${sb.avgLv}`);
  assert.ok(Math.abs(sb.bytes - (16 + 16 * sb.avgLv)) < 1e-9);
  const bSeq = X.btBytes(seq.levels, 3721, 61), bRnd = X.btBytes(rnd.levels, 20000, 61);
  assert.ok(bSeq > 16 && bSeq < 17.5, `小さい順 ${bSeq}`);
  assert.ok(bRnd > bSeq + 2 && bRnd < bSeq + 6, `ばらばら ${bRnd}`);
  assert.ok(sb.bytes - bRnd > 14, '差は 20 バイトほど');
});

test('B+ 木は skiplist より読む塊がずっと少なく、比べる回数の差は小さい', () => {
  const X = valkey();
  const { sl, bt } = buildBoth(X, 3721, 61, 'rand', 3);
  const A = X.sampleAvg(sl, bt, 3721, 400, X.rng(99));
  assert.ok(A.br >= 2 && A.br <= 3, `B+ 木 ${A.br}`);
  assert.ok(A.sr > 12 && A.sr < 30, `skiplist ${A.sr}`);
  assert.ok(A.sr / A.br > 4, '塊の数は 4 倍より大きく違う');
  assert.ok(A.sc / A.bc < 2.5, `比べた回数 ${A.sc} と ${A.bc}`);
});

test('目当ての近くを広げる横軸: 両端は 0 と 1、目当ては元の位置、途中は単調に増える', () => {
  const { fish } = valkey();
  for (const [c, n] of [[0.5, 61], [30.5, 61], [60.5, 61], [12345.5, 100000], [0, 10], [10, 10]]) {
    assert.ok(Math.abs(fish(0, c, n, 1) - 0) < 1e-12, `c=${c}`);
    assert.ok(Math.abs(fish(n, c, n, 1) - 1) < 1e-12, `c=${c}`);
    assert.ok(Math.abs(fish(c, c, n, 1) - c / n) < 1e-12, `c=${c}`);
    let prev = -1;
    for (let i = 0; i <= 400; i++) {
      const v = fish(n * i / 400, c, n, 1);
      assert.ok(Number.isFinite(v) && v >= prev - 1e-12, `c=${c} i=${i}`);
      prev = v;
    }
  }
  // 目当てのすぐ隣は、ふつうの横軸より大きく離れる
  const n = 100000, c = 50000.5;
  assert.ok(fish(c + 1, c, n, 1) - fish(c, c, n, 1) > 100 / n);
  assert.equal(fish(5, 3, 0, 1), 0);
});

const INETS = 'tr-20261121-interaction-nets';

test('interaction nets: 式を読んで値を出し、読めない式は断る', () => {
  const { parseExpr, evalTree, showTree } = trendCore(INETS, ['parseExpr', 'evalTree', 'showTree']);
  assert.equal(evalTree(parseExpr('2+3')), 5);
  assert.equal(evalTree(parseExpr('2 × 3 + 4')), 10);
  assert.equal(evalTree(parseExpr('(1+2)*(2+2)')), 12);
  assert.equal(evalTree(parseExpr('２＋３')), 5);
  assert.equal(showTree(parseExpr('(1+2)*(2+2)')), '(1 + 2) × (2 + 2)');
  assert.equal(showTree(parseExpr('1+(2+3)')), '1 + (2 + 3)');
  assert.equal(showTree(parseExpr('1+2+3')), '1 + 2 + 3');
  for (const bad of ['', '2+', 'abc', '(1+2', '21', '9*9', '2**3', '1+2)']) assert.throws(() => parseExpr(bad), bad);
});

test('interaction nets: 小さな式の書き換えの回数', () => {
  const { parseExpr, runAll } = trendCore(INETS, ['parseExpr', 'runAll']);
  const n = (s) => runAll(parseExpr(s), 'fifo', {}).interactions;
  assert.equal(n('0+3'), 1);   // ＋ と 0 だけ
  assert.equal(n('1+1'), 2);   // ＋ と +1、＋ と 0
  assert.equal(n('3+4'), 4);   // 1つ目の数の +1 の数と、最後の 0
  assert.equal(n('0*5'), 7);   // × と 0、ε が +1 を5つと 0 を消す
});

test('interaction nets: どの順番で書き換えても、答えと書き換えの回数は同じ', () => {
  const { parseExpr, evalTree, runAll } = trendCore(INETS, ['parseExpr', 'evalTree', 'runAll']);
  for (const s of ['0+3', '1+1', '2*2', '0*5', '5*0', '2*3+3*2', '(1+2)*(2+2)', '3*3*3', '4*(0+1)*2', '(2*3)*(1+2)+3*3']) {
    const t = parseExpr(s), want = evalTree(t);
    const base = runAll(t, 'fifo', {});
    assert.equal(base.value, want, s);
    assert.equal(base.steps, base.interactions, s);
    assert.equal(base.nodes, want + 2, s);   // 最後は 答・+1 の列・0 だけが残る
    const par = runAll(t, 'par', {});
    const tiles = [1, 2, 4, 16].map((k) => runAll(t, 'tiles', { k }));
    const rands = [1, 2, 3].map((seed) => runAll(t, 'rand', { seed }));
    for (const r of [par, ...tiles, ...rands]) {
      assert.equal(r.value, want, s);
      assert.equal(r.interactions, base.interactions, s);
      assert.equal(r.nodes, want + 2, s);
    }
    assert.equal(tiles[0].steps, base.interactions, s);   // タイル 1 枚は1つずつと同じ
    for (const r of tiles) assert.ok(r.steps >= par.steps && r.steps <= base.interactions, s);
  }
});

test('interaction nets: 同時に書き換える組は節点を共有せず、答えは上から先に出てくる', () => {
  const { parseExpr, makeRunner, decode } = trendCore(INETS, ['parseExpr', 'makeRunner', 'decode']);
  const R = makeRunner(parseExpr('(2*3)*(1+2)+3*3'), 'par', {});
  let most = 0;
  while (!R.done()) {
    const did = R.step(), seen = new Set();
    for (const d of did) {
      assert.ok(!seen.has(d.a) && !seen.has(d.b));
      seen.add(d.a); seen.add(d.b);
    }
    most = Math.max(most, did.length);
  }
  assert.ok(most >= 3);
  const Q = makeRunner(parseExpr('3+4'), 'fifo', {});
  Q.step();
  const p = decode(Q.net);
  assert.equal(p.v, 1);
  assert.equal(p.done, false);
});

test('interaction nets: タイルは隣からしか仕事をもらえない', () => {
  const { parseExpr, makeRunner } = trendCore(INETS, ['parseExpr', 'makeRunner']);
  const R = makeRunner(parseExpr('2*3+3*2+(1+1)*(2+2)'), 'tiles', { k: 16 });
  assert.deepEqual(Array.from(R.nb(0)).sort((a, b) => a - b), [1, 4]);
  assert.deepEqual(Array.from(R.nb(5)).sort((a, b) => a - b), [1, 4, 6, 9]);
  assert.ok(R.pending() >= 3);
  const first = R.step();
  // 最初の仕事は全部タイル 0 にあるので、1手目に動けるのはタイル 0 とその隣の 1 と 4 だけ
  assert.ok(first.length <= 3);
  for (const d of first) assert.ok([0, 1, 4].includes(d.tile));
  assert.equal(first.find((d) => d.tile === 0).how, 'own');
  assert.equal(R.tiles.length, 16);
});

// ---- 量子化のビット配分（LookAtMyQuant） ----
const MQ = 'tr-20261122-mixed-quant';
const MQ_NAMES = ['rng', 'makeSpiral', 'initNet', 'cloneNet', 'makeActs', 'forward', 'makeTrainer', 'makePieces', 'pieceBits', 'quantize', 'applyPlan', 'planBits', 'fullBits', 'weightCount', 'compare', 'damageMeter', 'damageTable', 'allocate'];

test('量子化: 0 ビットは全部 0、段の数は 2^b 以下、ビットを増やすと誤差は増えない', () => {
  const { quantize, rng } = trendCore(MQ, MQ_NAMES);
  const r = rng(5);
  const vals = Float64Array.from({ length: 32 }, () => (r() - 0.5) * 3);
  const z = quantize(vals, 0);
  assert.ok(z.q.every((x) => x === 0));
  assert.ok(near(z.mse, vals.reduce((s, x) => s + x * x, 0) / 32));
  let prev = Infinity;
  const amax = Math.max(...vals.map(Math.abs));
  for (const b of [1, 2, 3, 4, 6, 8]) {
    const { q, mse } = quantize(vals, b);
    assert.ok(new Set(q).size <= 2 ** b, `${b} ビット`);
    assert.ok(q.every((x) => Math.abs(x) <= amax + 1e-12), `${b} ビット`);
    assert.ok(mse <= prev + 1e-15, `${b} ビット`);
    prev = mse;
  }
  assert.ok(prev < 1e-4);
  assert.equal(quantize(new Float64Array(4), 3).mse, 0);
});

test('量子化: 部品は 32 個ずつ 69 個で、どの重みもちょうど1回ずつ入る。大きさの数え方', () => {
  const { initNet, makePieces, planBits, fullBits, weightCount, pieceBits } = trendCore(MQ, MQ_NAMES);
  const net = initNet(1);
  const pcs = makePieces(net);
  assert.equal(pcs.length, 69);
  assert.ok(pcs.every((p) => p.idx.length === 32));
  net.forEach((L, l) => {
    const seen = new Int32Array(L.W.length);
    for (const p of pcs) if (p.layer === l) for (const i of p.idx) seen[i]++;
    assert.ok(seen.every((c) => c === 1), `層 ${l}`);
  });
  assert.equal(weightCount(net), 2208);
  assert.equal(fullBits(net), (2208 + 99) * 16);
  assert.equal(pieceBits(32, 0), 0);
  assert.equal(pieceBits(32, 3), 32 * 3 + 16);
  for (const b of [1, 2, 3, 4]) assert.equal(planBits(net, pcs, pcs.map(() => b)), 2208 * (b + 0.5) + 99 * 16);
});

test('量子化: 配分の動的計画法は、総当たりと同じ最小の悪化を予算の中で見つける', () => {
  const { allocate, rng } = trendCore(MQ, MQ_NAMES);
  const r = rng(11);
  const opts = [0, 1, 2, 4];
  for (let trial = 0; trial < 30; trial++) {
    const N = 4;
    const table = Array.from({ length: N }, () => {
      let d = 1 + r() * 3;
      return Float64Array.from(opts, () => (d *= 0.2 + r() * 0.6));
    });
    const costs = table.map(() => opts.map((b) => (b ? 32 * b + 16 : 0)));
    const allowed = opts.map((b) => trial % 3 !== 0 || b > 0);
    const budget = Math.floor(r() * 600);
    let best = Infinity;
    const rec = (i, used, dmg) => {
      if (used > budget) return;
      if (i === N) { best = Math.min(best, dmg); return; }
      opts.forEach((_, k) => { if (allowed[k]) rec(i + 1, used + costs[i][k], dmg + table[i][k]); });
    };
    rec(0, 0, 0);
    const a = allocate(table, costs, budget, allowed);
    if (best === Infinity) { assert.equal(a, null); continue; }
    assert.ok(near(a.predicted, best), `試し ${trial}`);
    let used = 0, dmg = 0;
    a.choice.forEach((k, i) => { assert.ok(allowed[k]); used += costs[i][k]; dmg += table[i][k]; });
    assert.ok(used <= budget);
    assert.equal(used, a.bits);
    assert.ok(near(dmg, a.predicted));
  }
  assert.equal(allocate([Float64Array.of(1)], [[16]], -5), null);
  assert.throws(() => allocate([Float64Array.of(1)], [[10]], 100));
});

test('量子化: 悪化の測り方（後ろだけ計算し直す）は、部品を1つ量子化して全部流した KL と一致する', () => {
  const { initNet, makeSpiral, makePieces, damageMeter, quantize, cloneNet, compare } = trendCore(MQ, MQ_NAMES);
  const net = initNet(3);
  const calib = makeSpiral(4, 10);
  const pcs = makePieces(net);
  const bits = [0, 1, 3];
  const m = damageMeter(net, pcs, calib, bits);
  for (const pi of [0, 1, 2, 40, 67, 68]) {
    m.measure(pi);
    const pc = pcs[pi];
    bits.forEach((b, bi) => {
      const vals = Float64Array.from(pc.idx, (i) => net[pc.layer].W[i]);
      const qn = cloneNet(net);
      const { q } = quantize(vals, b);
      pc.idx.forEach((wi, k) => { qn[pc.layer].W[wi] = q[k]; });
      assert.ok(near(m.table[pi][bi], compare(net, qn, calib).kl, 1e-9), `部品 ${pi}・${b} ビット`);
    });
  }
});

test('量子化: 学習すると見分けられるようになり、同じ大きさなら配分した方が元に近い', () => {
  const { initNet, makeSpiral, makeTrainer, makePieces, damageTable, applyPlan, planBits, fullBits, weightCount, pieceBits, allocate, compare } = trendCore(MQ, MQ_NAMES);
  const train = makeSpiral(1, 120), test = makeSpiral(1001, 120);
  const net = initNet(1);
  const tr = makeTrainer(net, train, 1);
  const first = tr.step(50, 0.01);
  while (tr.t < 1600) tr.step(50, tr.t < 1000 ? 0.01 : 0.003);
  const last = tr.step(1, 0.003);
  assert.ok(last < first);
  assert.ok(compare(net, net, test).acc > 0.95);
  const BITS = [0, 1, 2, 3, 4, 6, 8];
  const pcs = makePieces(net);
  const { table } = damageTable(net, pcs, train, BITS);
  const costs = pcs.map((p) => BITS.map((b) => pieceBits(p.idx.length, b)));
  const fixed = fullBits(net) - weightCount(net) * 16;
  for (const b of [1, 2, 3]) {
    const uplan = pcs.map(() => b);
    const ubits = planBits(net, pcs, uplan);
    const a = allocate(table, costs, ubits - fixed);
    const plan = Array.from(a.choice, (k) => BITS[k]);
    assert.ok(planBits(net, pcs, plan) <= ubits);
    const u = compare(net, applyPlan(net, pcs, uplan), test);
    const al = compare(net, applyPlan(net, pcs, plan), test);
    assert.ok(al.kl < u.kl, `${b} ビット`);
    assert.ok(al.acc >= u.acc, `${b} ビット`);
  }
});

// ---- モデル検査（tr-20261122-model-check） ----
const MC = 'tr-20261122-model-check';

test('モデル検査: 直したチケット販売は、記事の TLC と同じ 29 通りの状態（作った状態 55）で、違反も行き詰まりもない', () => {
  const { SPECS, explore } = trendCore(MC, ['SPECS', 'explore']);
  const g = explore(SPECS.ticket, 'fix');
  assert.equal(g.nodes.length, 29);
  assert.equal(g.generated, 55);
  assert.equal(g.bad.length, 0);
  assert.equal(g.stuck.length, 0);
  // 全員が終わった状態では、売れた枚数はちょうど 2 枚
  for (const i of g.ends) assert.equal(g.nodes[i].sold, 2);
});

test('モデル検査: 元のチケット販売は、3 人が確認してから 3 人が確定する 6 手で 3 枚売れる', () => {
  const { SPECS, explore, pathTo } = trendCore(MC, ['SPECS', 'explore', 'pathTo']);
  const g = explore(SPECS.ticket, 'bug');
  assert.ok(g.bad.length > 0);
  const p = pathTo(g, g.bad[0]);
  assert.equal(p.length - 1, 6);
  const last = g.nodes[p[p.length - 1]];
  assert.equal(last.sold, 3);
  assert.equal(last.stock, -1);
  // 幅優先なので、最初に見つけた違反がいちばん短い
  for (const i of g.bad) assert.ok(g.depth[i] >= g.depth[g.bad[0]]);
});

test('モデル検査: 手順は最初の状態から 1 手ずつ、実際にある操作でつながる', () => {
  const { SPECS, explore, pathTo } = trendCore(MC, ['SPECS', 'explore', 'pathTo']);
  for (const [name, sp] of Object.entries(SPECS)) {
    for (const v of sp.versions) {
      const g = explore(sp, v.id);
      const has = new Set(g.edges.map(([a, b]) => a + '>' + b));
      for (let i = 0; i < g.nodes.length; i++) {
        const p = pathTo(g, i);
        assert.equal(p[0], 0, `${name}/${v.id}`);
        assert.equal(p.length - 1, g.depth[i], `${name}/${v.id}`);
        for (let k = 0; k + 1 < p.length; k++) assert.ok(has.has(p[k] + '>' + p[k + 1]), `${name}/${v.id}`);
      }
    }
  }
});

test('モデル検査: 送金は、読んでから書くと合計が 100 円から変わり、1 回で足し引きすると変わらない', () => {
  const { SPECS, explore } = trendCore(MC, ['SPECS', 'explore']);
  const bug = explore(SPECS.bank, 'bug');
  const sums = new Set(bug.bad.map((i) => bug.nodes[i].x + bug.nodes[i].y));
  assert.ok(bug.bad.length > 0);
  assert.ok(!sums.has(100));
  assert.ok(sums.has(130) && sums.has(50));   // 増えることも、減ることもある
  const fix = explore(SPECS.bank, 'fix');
  assert.equal(fix.bad.length, 0);
  assert.equal(fix.ends.length, 1);
  const end = fix.nodes[fix.ends[0]];
  assert.deepEqual([end.x, end.y], [20, 80]);
});

test('モデル検査: 部屋の札は、見てから立てると 2 人とも入れ、立ててから見ると行き詰まり、ピーターソンの方法はどちらも無い', () => {
  const { SPECS, explore, pathTo } = trendCore(MC, ['SPECS', 'explore', 'pathTo']);
  const look = explore(SPECS.room, 'look');
  assert.ok(look.bad.length > 0);
  assert.equal(look.stuck.length, 0);
  assert.equal(pathTo(look, look.bad[0]).length - 1, 4);
  const flag = explore(SPECS.room, 'flag');
  assert.equal(flag.bad.length, 0);
  assert.ok(flag.stuck.length > 0);
  assert.equal(pathTo(flag, flag.stuck[0]).length - 1, 2);
  const pet = explore(SPECS.room, 'peterson');
  assert.equal(pet.bad.length, 0);
  assert.equal(pet.stuck.length, 0);
});

test('モデル検査: ランダムな実行は、同じ種なら同じ手順になり、通った状態は全部を調べた状態に含まれる', () => {
  const { SPECS, explore, simulate } = trendCore(MC, ['SPECS', 'explore', 'simulate']);
  const sig = (r) => r.kind + '|' + r.t + '|' + r.trace.map((x) => x.act).join('/');
  for (const [name, sp] of Object.entries(SPECS)) {
    for (const v of sp.versions) {
      const a = simulate(sp, v.id, 7, 50, sp.steps), b = simulate(sp, v.id, 7, 50, sp.steps);
      assert.equal(sig(a), sig(b), `${name}/${v.id}`);
      const g = explore(sp, v.id);
      for (const k of a.seen) assert.ok(g.index.has(k), `${name}/${v.id}`);
      // 違反の無い書き方では、ランダムでも違反は出ない
      if (!g.bad.length && !g.stuck.length) assert.equal(a.kind, 'ok', `${name}/${v.id}`);
    }
  }
  // 元のチケット販売は、200 本のうちどこかで違反が見つかる
  assert.equal(simulate(SPECS.ticket, 'bug', 1, 200, SPECS.ticket.steps).kind, 'bad');
});

// パンに塗って具を載せる（Sandwich Simulator）
const SANDWICH = 'tr-20261122-spread-stack';
const SW_NAMES = ['KNIFE', 'breadPoly', 'makeGrid', 'stroke', 'takeFromPot', 'coverage', 'SHAPES', 'samplesOf', 'posed', 'convexHull', 'inHull', 'judge', 'settle', 'inPoly'];
const swTotal = (G, K) => G.t.reduce((s, v) => s + v, 0) + K.load;

test('塗る: 塗っても、空のナイフでならしても、パンとナイフの塗り物の合計は変わらない', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const G = X.makeGrid(2, X.breadPoly(5)), K = { load: 0, r: 0, g: 0, b: 0 };
  assert.equal(X.takeFromPot(K, [1, 0.8, 0.4]), X.KNIFE.full);
  const before = swTotal(G, K);
  X.stroke(G, K, 90, 80, 310, 84);
  X.stroke(G, K, 310, 120, 90, 124);
  X.stroke(G, K, 200, 50, 205, 250);
  K.load = 0;   // ナイフを空にして（量を捨てたので、合計を取り直す）
  const empty = swTotal(G, K);
  for (let y = 70; y < 250; y += 15) X.stroke(G, K, 80, y, 320, y + 3);
  assert.ok(Math.abs(swTotal(G, K) - empty) / empty < 1e-6);
  assert.ok(before > empty);
});

test('塗る: 量が減るほど薄く塗り、止まっていると塗れない', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const G = X.makeGrid(2, null), K = { load: 0, r: 0, g: 0, b: 0 };
  X.takeFromPot(K, [1, 1, 1]);
  assert.equal(X.stroke(G, K, 150, 150, 150, 150), 0);
  assert.equal(G.t.reduce((s, v) => s + v, 0), 0);
  const at = (x, y) => G.t[Math.floor((y - G.oy) / G.cell) * G.w + Math.floor((x - G.ox) / G.cell)];
  let prev = K.load;
  for (let x = 70; x < 330; x += 2) {
    X.stroke(G, K, x, 150, x + 2, 150);
    assert.ok(K.load <= prev + 1e-9);   // 何も無いパンの上では、ナイフの量は増えない
    prev = K.load;
  }
  assert.ok(at(80, 150) > at(320, 150) + 0.1, `${at(80, 150)} > ${at(320, 150)}`);
  assert.ok(at(320, 150) > 0);
});

test('塗る: 空のナイフで厚い所をなでると、塗り物が先へ伸びて山が低くなる。色も運ばれる', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const G = X.makeGrid(2, null), K = { load: 0, r: 0, g: 0, b: 0 };
  const idx = (x, y) => Math.floor((y - G.oy) / G.cell) * G.w + Math.floor((x - G.ox) / G.cell);
  for (let x = 140; x < 160; x += 2) for (let y = 140; y < 160; y += 2) { const k = idx(x, y); G.t[k] = 3; G.r[k] = 0.7; G.g[k] = 0.1; G.b[k] = 0.1; }
  const total = swTotal(G, K);
  for (let x = 130; x < 250; x += 2) X.stroke(G, K, x, 150, x + 2, 150);
  assert.ok(G.t[idx(150, 150)] < 3);
  // 山（x が 140〜160）の外の、まだ何も無かった所まで伸びる
  assert.ok(G.t[idx(175, 150)] > 0.05);
  assert.ok(Math.abs(G.r[idx(175, 150)] - 0.7) < 1e-5);
  assert.ok(Math.abs(swTotal(G, K) - total) / total < 1e-6);
});

test('塗る: 耳の外と、具に隠れたマスには塗れない。壺から取ると量に応じて色が混ざる', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const G = X.makeGrid(2, X.breadPoly(5)), K = { load: 0, r: 0, g: 0, b: 0 };
  for (let k = 0; k < G.cover.length; k += 7) G.cover[k] = 1;
  X.takeFromPot(K, [1, 1, 1]);
  for (let y = 40; y < 270; y += 8) X.stroke(G, K, 60, y, 340, y);
  for (let k = 0; k < G.t.length; k++) if (!G.mask[k] || G.cover[k]) assert.equal(G.t[k], 0);
  const K2 = { load: 3500, r: 1, g: 1, b: 1 };
  assert.equal(X.takeFromPot(K2, [0, 0, 0], 7000), 3500);
  assert.equal(K2.load, 7000);
  assert.ok(Math.abs(K2.r - 0.5) < 1e-12);
  assert.equal(X.takeFromPot(K2, [0, 0, 0], 7000), 0);
});

test('具: 凸包は外側の点だけを左回りに返し、内側の判定は辺からの距離を見る', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const pts = [];
  for (let x = 0; x <= 2; x++) for (let y = 0; y <= 2; y++) pts.push([x * 10, y * 10]);
  const H = X.convexHull(pts);
  assert.equal(H.length, 4);
  // 中心 (10, 10) から 4 つの辺までは、どれも 10
  assert.ok(X.inHull(H, 10, 10, 9.9));
  assert.ok(!X.inHull(H, 10, 10, 10.1));
  assert.ok(!X.inHull(H, 21, 10));
  assert.ok(!X.inHull(X.convexHull([[0, 0], [5, 5], [10, 10]]), 5, 5));   // 一直線の点は面にならない
});

test('具: 重心の下に支えがあれば残り、無ければ支えと反対へ滑り、支えが 1 つも無ければ片付ける', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const sq = X.SHAPES.cheese(), pts = X.samplesOf(sq, 3);
  const r = (f) => X.judge(pts, pts.map(([x]) => f(x)));
  assert.equal(r(() => true).kind, 'stay');
  assert.equal(r(() => true).frac, 1);
  assert.equal(r((x) => x < 6).kind, 'stay');
  const s = r((x) => x < -3);
  assert.equal(s.kind, 'slide');
  assert.ok(s.dir[0] > 0.99);
  assert.equal(r((x) => x < 0).kind, 'slide');   // ちょうど半分では、重心が支えの縁に乗るので残れない
  assert.equal(r(() => false).kind, 'gone');
  for (const [k, f] of Object.entries(X.SHAPES)) {
    const P = f();
    assert.ok(X.inPoly(P, 0, 0), k);
    assert.ok(X.samplesOf(P, 3).length > P.length, k);
  }
});

test('具: 下の具から順に判定し、支えていた具が落ちると上の具も落ちる', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const sq = X.SHAPES.cheese(), L = { poly: sq, pts: X.samplesOf(sq, 3) };
  const onBread = (x) => x < 100;   // x が 100 より左だけがパン
  const A = X.posed(L, 90, 0, 0), B = X.posed(L, 105, 0, 0), Aout = X.posed(L, 135, 0, 0);
  assert.deepEqual(X.settle([A, B], onBread).map((q) => q.kind), ['stay', 'stay']);
  assert.deepEqual(X.settle([B], onBread).map((q) => q.kind), ['slide']);
  assert.deepEqual(X.settle([Aout, B], onBread).map((q) => q.kind), ['gone', 'slide']);
  // 回しても、置いた所と形は変わらない（重心は同じ）
  const R = X.posed(L, 50, 60, 0.7);
  const c = R.pts.reduce((s, p) => [s[0] + p[0] / R.pts.length, s[1] + p[1] / R.pts.length], [0, 0]);
  assert.ok(Math.hypot(c[0] - 50, c[1] - 60) < 1e-9);
});

test('パン: 耳の内側の輪郭は外側の内側にあり、パン全体がマス目の範囲に入る', () => {
  const X = trendCore(SANDWICH, SW_NAMES);
  const outer = X.breadPoly(0), inner = X.breadPoly(9), G = X.makeGrid(2, X.breadPoly(5));
  for (const [x, y] of inner) assert.ok(X.inPoly(outer, x, y));
  assert.ok(X.inPoly(outer, 200, 150));
  assert.ok(!X.inPoly(outer, 20, 20));
  for (const [x, y] of outer) {
    assert.ok(x > G.ox && x < G.ox + G.w * G.cell && y > G.oy && y < G.oy + G.h * G.cell);
  }
});

// 次の文字を当てる力と圧縮（Perplexity and Intelligence）
const PERP = 'tr-20261123-perplexity-compress';
const PP_NAMES = ['MAX_ORDER', 'charsOf', 'train', 'alphabetOf', 'usedOrder', 'prob', 'dist', 'evaluate', 'lossCurve', 'topK', 'cumFreq', 'encode', 'decode', 'randomLetters'];
const PP_JA = '朝は晴れ。気温は八度で、少し寒い。昼から雲が出て、夕方に小雨が降った。駅まで歩いて、パンを買って帰った。\n朝はくもり。気温は十度で、風が強い。昼は晴れて、少し暖かくなった。駅まで自転車で行って、本を借りて帰った。\n朝は雨。気温は九度で、とても寒い。昼も雨が続いて、夕方にやんだ。家で本を読んで、夜にパンを焼いた。';
const PP_JA_TEST = '朝はくもり。気温は九度で、少し寒い。昼から雨が降って、夕方にやんだ。駅まで歩いて、本を借りて帰った。';

test('当てる: 手で計算した Witten–Bell の確率と一致する', () => {
  const X = trendCore(PERP, PP_NAMES);
  const m = X.train(X.charsOf('abab'), 2);
  // 0 文字の文脈: a が 2 回・b が 2 回・種類は 2 → (2 + 2 × 1/2) ÷ (4 + 2) = 1/2
  assert.ok(near(X.prob(m, ['a'], 0, 0, 'a', 2), 0.5));
  // 「a」の後: b が 2 回・種類は 1 → b は (2 + 1 × 1/2) ÷ 3、a は (0 + 1 × 1/2) ÷ 3
  assert.ok(near(X.prob(m, ['a', 'x'], 1, 1, 'b', 2), 2.5 / 3));
  assert.ok(near(X.prob(m, ['a', 'x'], 1, 1, 'a', 2), 0.5 / 3));
  // 学習が空なら、一覧の文字は全部同じ確率
  const empty = X.train([], 3);
  assert.ok(near(X.prob(empty, ['x', 'y'], 2, 3, 'q', 5), 1 / 5));
  assert.equal(X.usedOrder(empty, ['x'], 1, 3), -1);
});

test('当てる: 全部の文字の確率は合計 1 で、1 文字ずつ求めた確率と同じ', () => {
  const X = trendCore(PERP, PP_NAMES);
  const tr = X.charsOf(PP_JA), te = X.charsOf(PP_JA_TEST);
  const m = X.train(tr, X.MAX_ORDER), A = X.alphabetOf(tr, te);
  for (const order of [0, 1, 3, 6]) {
    for (const i of [0, 1, 5, 20, te.length - 1]) {
      const p = X.dist(m, te, i, order, A);
      assert.ok(near(p.reduce((s, v) => s + v, 0), 1, 1e-9), `order ${order} i ${i}`);
      for (const j of [0, 7, A.length - 1]) assert.ok(near(p[j], X.prob(m, te, i, order, A[j], A.length), 1e-12));
    }
  }
  // 上位の予想は確率の高い順
  const top = X.topK(X.dist(m, te, 3, 2, A), A, 5);
  for (let k = 1; k < top.length; k++) assert.ok(top[k - 1].p >= top[k].p);
});

test('当てる: 文脈を長くすると学習に使った文の損失は下がり続け、使わなかった文との差が開く', () => {
  const X = trendCore(PERP, PP_NAMES);
  const tr = X.charsOf(PP_JA), te = X.charsOf(PP_JA_TEST);
  const m = X.train(tr, X.MAX_ORDER), K = X.alphabetOf(tr, te).length;
  const a = X.lossCurve(m, tr, K, X.MAX_ORDER), b = X.lossCurve(m, te, K, X.MAX_ORDER);
  for (let k = 1; k < a.length; k++) assert.ok(a[k] <= a[k - 1] + 1e-12, `学習用 ${k}`);
  assert.ok(b[2] < b[0]);
  assert.ok(a[6] < b[6]);
  // パープレキシティは e の損失乗、ビットは損失 ÷ ln 2
  const ev = X.evaluate(m, te, 2, K);
  assert.ok(near(ev.ppl, Math.exp(ev.loss)) && near(ev.bpc, ev.loss / Math.LN2));
  assert.ok(near(ev.totalBits, ev.bits.reduce((s, v) => s + v, 0), 1e-6));
});

test('圧縮: 算術符号は元に戻せて、大きさは損失から計算した値に近い', () => {
  const X = trendCore(PERP, PP_NAMES);
  const L = 'abcdefghijklmnopqrstuvwxyz';
  const cases = [
    [X.charsOf(PP_JA), X.charsOf(PP_JA_TEST)],
    [X.charsOf('the cat sat on the mat. the dog sat on the log. '), X.charsOf('the cat sat on the log. the dog sat.')],
    [X.charsOf(X.randomLetters(7, 600, L)), X.charsOf(X.randomLetters(11, 200, L))],
    [[], X.charsOf('xyz')],
    [X.charsOf('abc'), []],
  ];
  for (const [tr, te] of cases) {
    const m = X.train(tr, X.MAX_ORDER), A = X.alphabetOf(tr, te);
    for (let order = 0; order <= X.MAX_ORDER; order++) {
      const enc = X.encode(m, te, order, A);
      assert.equal(X.decode(m, enc.bytes, order, A).join(''), te.join(''), `order ${order}`);
      assert.equal(enc.bytes.length, Math.ceil(enc.bits / 8));
      const ideal = X.evaluate(m, te, order, Math.max(1, A.length)).totalBits;
      // 32 ビットの文字数・終わりの 2 ビットと、度数に直したときのずれ（1 文字あたり 0.1 ビットまで）
      assert.ok(enc.bits - 32 <= ideal + 0.1 * te.length + 4, `order ${order}: ${enc.bits - 32} > ${ideal}`);
      assert.ok(enc.bits - 32 >= ideal - 1, `order ${order}`);
    }
  }
});

test('圧縮: でたらめな英字は当てようがなく、約 26 個から選ぶのと同じ。文脈を長くするとかえって悪くなる', () => {
  const X = trendCore(PERP, PP_NAMES);
  const L = 'abcdefghijklmnopqrstuvwxyz';
  assert.equal(X.randomLetters(3, 50, L), X.randomLetters(3, 50, L));
  assert.notEqual(X.randomLetters(3, 50, L), X.randomLetters(4, 50, L));
  assert.match(X.randomLetters(3, 500, L), /^[a-z]{500}$/);
  const tr = X.charsOf(X.randomLetters(7, 1200, L)), te = X.charsOf(X.randomLetters(11, 300, L));
  const m = X.train(tr, X.MAX_ORDER), K = X.alphabetOf(tr, te).length;
  const e0 = X.evaluate(m, te, 0, K), e3 = X.evaluate(m, te, 3, K);
  assert.ok(e0.ppl > 20 && e0.ppl < 32, `order 0: ${e0.ppl}`);
  // 1 回しか出なかった文脈に引っぱられる（学習用の文を覚えただけで、当てる力は上がらない）
  assert.ok(e3.loss > e0.loss, `order 3: ${e3.ppl}`);
});

test('圧縮: 度数はどの文字も 1 以上で合計は上限以下。種類が多すぎると止める', () => {
  const X = trendCore(PERP, PP_NAMES);
  const p = new Float64Array([0.999999, 0.000001, 0]);
  const cum = X.cumFreq(p, 65536);
  for (let j = 0; j < 3; j++) assert.ok(cum[j + 1] - cum[j] >= 1);
  assert.ok(cum[3] <= 65536);
  assert.throws(() => X.cumFreq(new Float64Array(40000).fill(1 / 40000), 65536));
  assert.deepEqual(Array.from(X.charsOf('a\r\nb\rc')), ['a', '\n', 'b', '\n', 'c']);
  assert.deepEqual(Array.from(X.charsOf('😀a')), ['😀', 'a']);
});

// ---- 時刻合わせ（NTP）: tr-20261123-ntp-offset ----
const NTP = 'tr-20261123-ntp-offset';
const NTP_NAMES = ['offsetDelay', 'pickBest', 'rng', 'netSample', 'makeSim', 'poll', 'rms', 'FILTER', 'KP', 'STEP_MS'];
// 回線の様子を決めて1回ずつ問い合わせる
function ntpRun(X, mode, p, n, e0 = 25, seed = 1) {
  const s = X.makeSim(e0), r = X.rng(seed), out = [];
  for (let i = 0; i < n; i++) out.push(X.poll(s, { ...p, mode }, X.netSample(p, r)));
  return { s, out };
}

test('時刻合わせ: 行きと帰りが同じなら θ は本当のずれ。違うと（行き − 帰り）÷ 2 だけ外れる', () => {
  const X = trendCore(NTP, NTP_NAMES);
  // 自分の時計が 30 ms 進んでいる。行き 10 ms、相手の処理 1 ms、帰り 10 ms
  const e = 30, T1 = 1000;
  let m = X.offsetDelay(T1 + e, T1 + 10, T1 + 11, T1 + 21 + e);
  assert.ok(near(m.offset, -30) && near(m.delay, 20));
  // 行き 16 ms、帰り 4 ms（往復は同じ 20 ms）: θ は 6 ms 外れる
  m = X.offsetDelay(T1 + e, T1 + 16, T1 + 17, T1 + 21 + e);
  assert.ok(near(m.offset, -30 + 6) && near(m.delay, 20));
});

test('時刻合わせ: 往復が一番短い回を選び、同じ長さなら新しい方', () => {
  const X = trendCore(NTP, NTP_NAMES);
  assert.equal(X.pickBest([]), -1);
  assert.equal(X.pickBest([{ delay: 30 }, { delay: 22 }, { delay: 40 }]), 1);
  assert.equal(X.pickBest([{ delay: 22 }, { delay: 30 }, { delay: 22 }]), 2);
});

test('時刻合わせ: 回線の様子は種で決まり、混雑が無ければ片道は base ± 差 ÷ 2', () => {
  const X = trendCore(NTP, NTP_NAMES);
  const p = { base: 12, asym: 6, jitter: 10 };
  const a = X.rng(5), b = X.rng(5);
  for (let i = 0; i < 50; i++) {
    const u = X.netSample(p, a), v = X.netSample(p, b);
    assert.deepEqual({ ...u }, { ...v });
    assert.ok(u.df >= 15 - 1e-9 && u.db >= 9 - 1e-9 && u.proc > 0 && u.proc < 0.31);
  }
  const q = X.netSample({ base: 12, asym: 6, jitter: 0 }, X.rng(1));
  assert.ok(near(q.df, 15) && near(q.db, 9));
});

test('時刻合わせ: そのまま足すやり方では、直した後のずれが θ の誤差と同じになる', () => {
  const X = trendCore(NTP, NTP_NAMES);
  const { s, out } = ntpRun(X, 'step', { ppm: 80, jitter: 12, asym: 0, base: 12, tau: 16 }, 50);
  for (const o of out) {
    assert.ok(near(o.after, o.err, 1e-6));
    assert.ok(near(o.err, (o.df - o.db) / 2, 1e-6));
  }
  assert.equal(s.f, 0);
  // 混雑が無いと、待っている間のくるいの分（80 ppm × 16 秒 = 1.28 ms）だけ毎回ずれる
  const q = ntpRun(X, 'step', { ppm: 80, jitter: 0, asym: 0, base: 12, tau: 16 }, 20).out;
  for (const o of q.slice(1)) assert.ok(near(o.before, 1.28, 1e-6) && near(o.after, 0, 1e-6));
});

test('時刻合わせ: NTP 風は進み方のくるいを打ち消してずれを 0 に寄せる。行きと帰りに差があると、その半分で止まる', () => {
  const X = trendCore(NTP, NTP_NAMES);
  let r = ntpRun(X, 'ntp', { ppm: 100, jitter: 0, asym: 0, base: 12, tau: 16 }, 200);
  assert.ok(Math.abs(r.s.e) < 0.01, `e = ${r.s.e}`);
  assert.ok(Math.abs(r.s.f + 100) < 0.5, `f = ${r.s.f}`);
  r = ntpRun(X, 'ntp', { ppm: -150, jitter: 0, asym: 10, base: 12, tau: 16 }, 200);
  // 時計は 5 ms 進んだまま。それでも測ったずれは 0 に見える
  assert.ok(Math.abs(r.s.e - 5) < 0.01, `e = ${r.s.e}`);
  assert.ok(Math.abs(r.out[r.out.length - 1].offset) < 0.01);
});

test('時刻合わせ: 混雑があると、NTP 風の方がそのまま足すより本当のずれが小さい', () => {
  const X = trendCore(NTP, NTP_NAMES);
  for (const seed of [1, 2, 3]) {
    const p = { ppm: 80, jitter: 12, asym: 0, base: 12, tau: 16 };
    const n = ntpRun(X, 'ntp', p, 400, 25, seed).out.slice(100).map((o) => o.before);
    const s = ntpRun(X, 'step', p, 400, 25, seed).out.slice(100).map((o) => o.before);
    assert.ok(X.rms(n) * 2.5 < X.rms(s), `seed ${seed}: ${X.rms(n)} / ${X.rms(s)}`);
  }
  assert.equal(X.rms([]), 0);
  assert.ok(near(X.rms([3, -4]), Math.sqrt(12.5)));
});

test('時刻合わせ: 同じ回の θ は2度使わず、最初に大きくずれていたら一度に合わせる', () => {
  const X = trendCore(NTP, NTP_NAMES);
  const p = { mode: 'ntp', ppm: 0, jitter: 0, asym: 0, base: 12, tau: 16 };
  const s = X.makeSim(10);
  const a = X.poll(s, p, { df: 12, db: 12, proc: 0.1 });
  assert.equal(a.usedId, 0);
  assert.ok(near(a.after, 10 - X.KP * 10));
  // 次は往復が長い。一番短いのは使い済みの 0 番なので、時計は動かさない
  // （進み方の直しは続くので、待っている間に f × 16 秒の分だけは動く）
  const b = X.poll(s, p, { df: 30, db: 12, proc: 0.1 });
  assert.equal(b.usedId, -1);
  assert.equal(b.bestId, 0);
  assert.equal(b.adj, 0);
  assert.ok(near(b.after, b.before) && near(b.before, a.after + s.f * 1e-3 * 16));
  // 8 回より前の回は比べる対象から外れる
  for (let i = 0; i < X.FILTER; i++) X.poll(s, p, { df: 20, db: 20, proc: 0.1 });
  assert.ok(s.samples.length === X.FILTER && s.samples.every((x) => x.id > 1));
  // 最初の回で 500 ms ずれていたら一度に合わせる（誤差は（行き − 帰り）÷ 2）
  const big = X.makeSim(500);
  const c = X.poll(big, p, { df: 14, db: 10, proc: 0.1 });
  assert.ok(near(c.after, 2) && Math.abs(c.offset) > X.STEP_MS);
});

// ---- 小さな街（Small SF）: tr-20261123-mini-city ----
const CITY = 'tr-20261123-mini-city';
const CITY_NAMES = ['signalAt', 'canStop', 'idm', 'demand', 'dayOfYear', 'solarHour', 'sunPosition', 'sunVector', 'lightState', 'project', 'rayOrigin', 'streetDist', 'makeWorld', 'buildTown', 'castRay', 'shadowAt', 'makeTraffic', 'posOnLink', 'addCar', 'stepTraffic', 'CYCLE', 'SIG', 'GROUND', 'CELL', 'GN', 'IDM', 'SF'];
// 建物が1つだけの街
function oneBox(X, x0, x1, y0, y1, h) {
  const H = new Float32Array(X.GN * X.GN).fill(X.GROUND), M = new Int32Array(X.GN * X.GN);
  for (let y = y0 / X.CELL; y < y1 / X.CELL; y++) for (let x = x0 / X.CELL; x < x1 / X.CELL; x++) { H[y * X.GN + x] = h; M[y * X.GN + x] = 1; }
  return X.makeWorld(H, M, [null, { id: 1, h }], []);
}

test('小さな街: 信号は2つの向きが同時に青や黄にならず、黄色のあとに全方向が赤の間がある', () => {
  const X = trendCore(CITY, CITY_NAMES);
  assert.equal(X.CYCLE, 25);
  let allRed = 0, prev = null;
  const changes = [];
  for (let i = 0; i < 2500; i++) {
    const t = i * 0.01, s = X.signalAt(t, 0);
    assert.ok(s.ns === 'r' || s.ew === 'r', 't=' + t);
    if (s.ns === 'r' && s.ew === 'r') allRed++;
    const k = s.ns + s.ew;
    if (k !== prev) { changes.push(k); prev = k; }
  }
  assert.deepEqual(changes, ['gr', 'yr', 'rr', 'rg', 'ry', 'rr']);
  assert.ok(near(allRed * 0.01, 2 * X.SIG.red, 0.02));
  // ずらし off を足すと同じ順で時間がずれる。負の時刻でも同じ
  assert.deepEqual({ ...X.signalAt(3, 10) }, { ...X.signalAt(13, 0) });
  assert.deepEqual({ ...X.signalAt(-1, 0) }, { ...X.signalAt(24, 0) });
});

test('小さな街: 止まれるかの判定と、IDM の加速', () => {
  const X = trendCore(CITY, CITY_NAMES);
  // 速さ 2、減速 2 なら止まるのに 1 要る
  assert.equal(X.canStop(2, 1, 2), true);
  assert.equal(X.canStop(2, 0.99, 2), false);
  const P = X.IDM;
  assert.ok(X.idm(0, P.v0, Infinity, 0, P) > 0);                   // 前が空いていれば発進する
  assert.ok(near(X.idm(P.v0, P.v0, Infinity, 0, P), 0));             // 望む速さなら加速しない
  assert.ok(X.idm(2, P.v0, 0.5, 2, P) < -P.b);                       // 止まった車がすぐ前なら強く減速する
  assert.ok(near(X.idm(0, P.v0, P.s0, 0, P), 0));                    // 間隔 s0 で止まったまま
  assert.ok(X.idm(0, P.v0, P.s0 * 0.9, 0, P) < 0);
});

test('小さな街: 車の量は朝 8 時と夕方 5 時半に多く、夜中に一番少ない', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const v = (h) => X.demand(h);
  assert.ok(v(8) > v(6) && v(8) > v(11));
  assert.ok(v(17.5) > v(15) && v(17.5) > v(20));
  assert.ok(v(17.5) > v(8));
  let lo = 1, at = 0;
  for (let h = 0; h < 24; h += 0.25) if (v(h) < lo) { lo = v(h); at = h; }
  assert.ok(at >= 2 && at <= 5, '一番少ないのは ' + at + ' 時');
  assert.ok(near(v(25), v(1)) && near(v(-1), v(23)));
  for (let h = 0; h < 24; h += 0.5) assert.ok(v(h) > 0 && v(h) <= 1);
});

test('小さな街: 太陽の位置（夏至の正午と、サンフランシスコの 11 月 23 日）', () => {
  const X = trendCore(CITY, CITY_NAMES);
  assert.equal(X.dayOfYear(2026, 1, 1), 1);
  assert.equal(X.dayOfYear(2026, 11, 23), 327);
  assert.equal(X.dayOfYear(2024, 3, 1), 61);
  // 夏至（172 日目）の太陽の正午: 高さは 90 − 緯度 + 23.44、方角は真南
  const s = X.sunPosition(172, 12, 37.77);
  assert.ok(near(s.alt, 90 - 37.77 + 23.44, 0.05), String(s.alt));
  assert.ok(near(s.az, 180, 0.01));
  // 午前は東寄り、午後は西寄り、真夜中は地平線の下
  assert.ok(X.sunPosition(172, 9, 37.77).az < 180 && X.sunPosition(172, 15, 37.77).az > 180);
  assert.ok(X.sunPosition(172, 0, 37.77).alt < 0);
  // サンフランシスコの 11 月 23 日、時計の 12 時（UTC 20 時）: 太陽はほぼ南で、高さは約 31 度
  const doy = 327, sh = X.solarHour(20, X.SF.lon, doy);
  assert.ok(near(sh, 12.05, 0.05), String(sh));
  const n = X.sunPosition(doy, sh, X.SF.lat);
  assert.ok(n.alt > 30 && n.alt < 33 && Math.abs(n.az - 180) < 3, JSON.stringify(n));
  // 7 時（UTC 15 時）はまだ低く、17 時（翌日の UTC 1 時）は沈んでいる
  assert.ok(X.sunPosition(doy, X.solarHour(15, X.SF.lon, doy), X.SF.lat).alt < 3);
  assert.ok(X.sunPosition(doy, X.solarHour(25, X.SF.lon, doy), X.SF.lat).alt < 0);
  // 太陽の方向は単位ベクトル。光の状態は、夜は夜の度合い 1、昼は 0
  const L = Array.from(X.sunVector(30, 135));
  assert.ok(near(Math.hypot(...L), 1) && L[0] > 0 && L[1] < 0 && near(L[2], 0.5));
  assert.equal(X.lightState(-20, 0).night, 1);
  assert.equal(X.lightState(-20, 0).up, false);
  assert.equal(X.lightState(40, 180).night, 0);
  assert.equal(X.lightState(40, 180).up, true);
});

test('小さな街: 視線は手前の地面にそのまま当たり、建物の奥の地面は建物に隠れる', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const W = oneBox(X, 20, 22, 20, 22, 5);
  const hit = {};
  // 建物の手前（南西）の地面
  let p = X.project(19, 19, X.GROUND);
  X.castRay(W, p.sx, p.sy, hit);
  assert.equal(hit.kind, 0);
  assert.equal(hit.n, 0);
  assert.ok(near(hit.x, 19, 1e-6) && near(hit.y, 19, 1e-6) && near(hit.h, X.GROUND, 1e-6));
  // 建物の奥（北東）の地面: 先に建物に当たる
  p = X.project(23, 23, X.GROUND);
  X.castRay(W, p.sx, p.sy, hit);
  assert.equal(W.M[hit.id], 1);
  // 地面までの距離より当たった物の方が近い。だからそこに置いた車は隠れる
  const o = Array.from(X.rayOrigin(p.sx, p.sy, W.top));
  assert.ok(hit.t < (o[2] - X.GROUND) * Math.SQRT2 - 0.5);
  // 西向きの壁の真ん中
  p = X.project(20, 21.2, 2);
  X.castRay(W, p.sx, p.sy, hit);
  assert.equal(hit.n, 1);
  assert.ok(near(hit.x, 20, 1e-6) && near(hit.y, 21.2, 1e-6) && near(hit.h, 2, 1e-6));
  // 陸の外は海（高さ 0）
  p = X.project(-3, 10, 0);
  X.castRay(W, p.sx, p.sy, hit);
  assert.equal(hit.kind, 3);
  assert.ok(near(hit.h, 0, 1e-6));
});

test('小さな街: 建物の影は太陽と反対の側にでき、太陽が高いと短くなる', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const W = oneBox(X, 20, 22, 20, 22, 5);
  const g = X.GROUND + 0.01;
  const east = Array.from(X.sunVector(20, 90));   // 東の低い太陽
  assert.equal(X.shadowAt(W, 18.5, 21, g, east), true);    // 建物の西
  assert.equal(X.shadowAt(W, 23.5, 21, g, east), false);   // 建物の東
  assert.equal(X.shadowAt(W, 18.5, 25, g, east), false);   // 建物から外れた所
  // 高さ 4.7 の建物の影の長さは 4.7 ÷ tan(太陽の高さ)。20 度なら約 12.9、60 度なら約 2.7
  assert.equal(X.shadowAt(W, 10, 21, g, east), true);
  const high = Array.from(X.sunVector(60, 90));
  assert.equal(X.shadowAt(W, 18, 21, g, high), true);
  assert.equal(X.shadowAt(W, 16.5, 21, g, high), false);
  // 屋根の上は影にならない
  assert.equal(X.shadowAt(W, 21, 21, 5.01, east), false);
});

test('小さな街: 通りと歩道には建物が無く、建物は街区の中だけに建つ', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const W = X.buildTown(20261123);
  let n = 0;
  for (let iy = 0; iy < X.GN; iy++) for (let ix = 0; ix < X.GN; ix++) {
    const x = (ix + 0.5) * X.CELL, y = (iy + 0.5) * X.CELL, i = iy * X.GN + ix;
    if (X.streetDist(x) < 1.5 || X.streetDist(y) < 1.5) { assert.ok(near(W.H[i], X.GROUND, 1e-6)); assert.equal(W.M[i], 0); }
    if (W.M[i] > 0) { n++; assert.ok(W.H[i] > X.GROUND + 1); }
  }
  assert.ok(n > 1000, String(n));
  assert.ok(W.buildings.length > 30 && W.maxH > 6 && W.top > W.maxH, String(W.maxH));
  // 木の幹は車道に立てない
  for (const t of W.trees) assert.ok(!(X.streetDist(t.x) < 1 || X.streetDist(t.y) < 1), t.x + ',' + t.y);
  // 同じ種なら同じ街になる
  assert.deepEqual(Array.from(X.buildTown(20261123).H), Array.from(W.H));
});

test('小さな街: 道はとぎれずにつながり、交差点ではまっすぐと右折に分かれる', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const sim = X.makeTraffic(1);
  const roads = sim.links.filter((L) => L.kind === 'road'), moves = sim.links.filter((L) => L.kind === 'move');
  assert.equal(roads.length, 4 * 5 * 6);
  assert.equal(moves.length, 25 * 4 * 2);
  assert.equal(sim.entries.length, 20);
  const a = {}, b = {};
  for (const L of sim.links) {
    for (const nid of L.next) {
      const N = sim.links[nid];
      X.posOnLink(L, L.len, a);
      X.posOnLink(N, 0, b);
      assert.ok(near(a.x, b.x, 1e-6) && near(a.y, b.y, 1e-6), L.id + '→' + nid);
      assert.ok(Math.abs(Math.sin(a.th - b.th)) < 1e-6 && Math.cos(a.th - b.th) > 0);
    }
    if (L.kind === 'road' && !L.exit) assert.equal(L.next.length, 2);
    if (L.kind === 'move') assert.equal(L.merge.length, 1);
  }
  // 右折は右へ: 東へ向かう車は南へ曲がる
  const east = roads.find((L) => L.dx === 1 && L.node === 12);
  const turn = sim.links[east.next[1]];
  assert.ok(turn.turn);
  X.posOnLink(turn, turn.len, b);
  assert.ok(near(Math.cos(b.th), 0, 1e-6) && Math.sin(b.th) < 0);
});

test('小さな街: 赤信号では止まる線の手前で止まり、青になったら交差点へ入る', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const sim = X.makeTraffic(2);
  sim.max = 0;
  const node = 12, L = sim.links.find((q) => q.kind === 'road' && q.dx === 1 && q.node === node);
  sim.nodes[node].off = 0;   // 0〜12.5 秒は南北の番で、東西は赤
  const c = X.addCar(sim, L.id, 0, 2.4, 'car');
  for (let i = 0; i < 30 * 10; i++) X.stepTraffic(sim, 1 / 30, 12);
  assert.equal(c.link, L.id);
  assert.ok(c.s > L.len - 0.4 && c.s < L.len && c.v < 0.05, JSON.stringify({ s: c.s, len: L.len, v: c.v }));
  for (let i = 0; i < 30 * 6; i++) X.stepTraffic(sim, 1 / 30, 12);
  assert.notEqual(c.link, L.id);
  assert.equal(sim.redRuns, 0);
});

test('小さな街: 夕方の混む時刻に 2 分動かしても、同じ道の車は重ならず、赤で交差点へ入る車もいない', () => {
  const X = trendCore(CITY, CITY_NAMES);
  const sim = X.makeTraffic(5);
  sim.max = 120;
  let most = 0;
  for (let i = 0; i < 30 * 120; i++) {
    X.stepTraffic(sim, 1 / 30, 17.5);
    for (const L of sim.links) for (let k = 1; k < L.cars.length; k++) {
      const p = L.cars[k - 1], q = L.cars[k];
      assert.ok(q.s - p.s - (p.len + q.len) / 2 > -0.02, 'link ' + L.id + ' t=' + sim.t.toFixed(2));
    }
    most = Math.max(most, sim.cars.length);
  }
  assert.ok(most > 80, String(most));
  assert.equal(sim.redRuns, 0);
  for (const c of sim.cars) assert.ok(c.v >= 0 && c.v < X.IDM.v0 * 1.2);
});

// ---- 小さなブラウザエンジン（Ladybird のアルファ版）----
const ENGINE = 'tr-20261124-tiny-engine';
const ENGINE_NAMES = ['parseHTML', 'parseCSS', 'parseSelector', 'matchSel', 'styleTree', 'layoutDoc', 'paintList', 'collapseMargins', 'UA_CSS'];
// 偽の文字: 1 文字 10px、上の高さ 12px・下の深さ 4px
const FAKE_M = { width: (font, t) => [...t].length * 10, metrics: () => ({ asc: 12, desc: 4 }) };
let engineX = null;
function engine(html, css = '', width = 200, M = FAKE_M) {
  const X = engineX || (engineX = trendCore(ENGINE, ENGINE_NAMES));
  const pr = X.parseHTML(html);
  X.styleTree(pr.root, [X.parseCSS(X.UA_CSS, 'ua'), X.parseCSS(css, 'author')], {});
  const L = X.layoutDoc(pr.root, width, M);
  const all = [];
  const walk = (n) => { for (const k of n.children) if (k.type === 'el') { all.push(k); walk(k); } };
  walk(pr.root);
  const byId = (id) => all.find((e) => e.attrs.id === id);
  return { X, pr, L, byId, box: (id) => L.C.byNode.get(byId(id)) };
}
const lineTexts = (b) => b.lines.map((L) => L.runs.map((r) => r.text).join(''));

test('小さなエンジン: p の中で div が始まると先に p を閉じ、li は前の li を閉じる', () => {
  const { pr } = engine('<p>a<div>b</div><ul><li>1<li>2</ul>');
  const tags = pr.root.children.filter((k) => k.type === 'el').map((k) => k.tag);
  assert.equal(tags.join(','), 'p,div,ul');
  const ul = pr.root.children.find((k) => k.tag === 'ul');
  assert.equal(ul.children.filter((k) => k.type === 'el').map((k) => k.tag).join(','), 'li,li');
  assert.equal(pr.notes.fixes, 3);
});

test('小さなエンジン: 文字参照を戻し、class・id・style 以外の属性と知らない要素を記録する', () => {
  const { pr } = engine('<p class="x" onclick="evil()" id=q>&lt;b&gt; &amp; &#x41;&#66;&nbsp;</p><foo>z</foo><img src="a.png">');
  const [p, foo, img] = pr.root.children;
  assert.equal(p.children[0].text, '<b> & AB' + String.fromCharCode(160));
  assert.equal(p.attrs.class, 'x');
  assert.equal(p.attrs.id, 'q');
  assert.equal(p.attrs.onclick, undefined);
  assert.ok(pr.notes.attrs.has('onclick'));
  assert.equal(foo.tag, 'span');
  assert.equal(foo.orig, 'foo');
  assert.equal(img.tag, '#skip');
});

test('小さなエンジン: 選択子の詳しさ、子と子孫の違い、扱えない規則は捨てる', () => {
  const { X, byId } = engine('<div id=a><section><p id=deep>x</p></section><p id=kid>y</p></div>');
  assert.equal(X.parseSelector('#main p.note:first-child').spec.join(','), '1,2,1');
  assert.equal(X.parseSelector('a:hover'), null);
  assert.equal(X.parseSelector('div + p'), null);
  const child = X.parseSelector('div > p'), desc = X.parseSelector('div p');
  assert.equal(X.matchSel(byId('kid'), child), true);
  assert.equal(X.matchSel(byId('deep'), child), false);
  assert.equal(X.matchSel(byId('deep'), desc), true);
  const r = X.parseCSS('@media (min-width: 1px) { p { color: red } } p, q:hover { color: blue } div > p { color: green }', 'author');
  assert.equal(r.rules.length, 1);
  assert.equal(r.bad.length, 2);
});

test('小さなエンジン: 詳しさ・style 属性・!important の順で値が決まり、読めない値は次の候補を使う', () => {
  const css = 'p { color: #555; } .note { color: red; } #main p { color: blue; } .imp { color: purple !important; } p.w { width: 50px; } p.w { width: oops; }';
  const { byId } = engine('<div id="main"><p id=a class="note">1</p><p id=b class="note" style="color: green">2</p><p id=c class="note imp" style="color: green">3</p><p id=d class="w">4</p></div>', css);
  assert.equal(byId('a').cs.color, 'blue');
  assert.equal(byId('b').cs.color, 'green');
  assert.equal(byId('c').cs.color, 'purple');
  assert.equal(byId('d').cs.width.px, 50);
});

test('小さなエンジン: em と smaller は親の文字の大きさから、bolder は親の太さから決まる。枠の幅は整数の画素にする', () => {
  const { byId } = engine('<div><p id=p>x<b id=b>y</b><small id=s>z</small></p></div><h1>t<b id=hb>u</b></h1><p id=t1 style="border:0.5px solid">a</p><p id=t2 style="border:2.7px solid">b</p><p id=t3 style="border-width:3px">c</p>', 'div { font-size: 20px } p { font-size: 1.5em; margin: 1em 0 }');
  assert.equal(byId('p').cs['font-size'], 30);
  assert.equal(byId('p').cs['margin-top'].px, 30);
  assert.ok(Math.abs(byId('s').cs['font-size'] - 25) < 1e-9);
  assert.equal(byId('b').cs['font-weight'], 700);
  assert.equal(byId('hb').cs['font-weight'], 900);
  assert.equal(byId('t1').cs['border-top-width'], 1);
  assert.equal(byId('t2').cs['border-left-width'], 2);
  assert.equal(byId('t3').cs['border-top-width'], 0);   // 線の種類が none なので幅は 0
});

test('小さなエンジン: 隣り合う上下の余白は大きい方だけ使い、負の余白は足す', () => {
  const { X, box } = engine('<div id=a style="margin-bottom:30px;height:10px"></div><div id=b style="margin-top:20px;height:10px"></div><div id=c style="margin-top:-12px;height:10px"></div>');
  assert.equal(box('a').y, 0);
  assert.equal(box('b').y, 40);
  assert.equal(box('c').y, 38);
  assert.equal(X.collapseMargins([30, 20, -5, -12]), 18);
});

test('小さなエンジン: 親に上の枠も内側の余白もないと子の余白が親の外へ出る。内側の余白か flow-root で止まる', () => {
  let r = engine('<div id=w style="margin-top:10px"><p id=c style="margin-top:24px;height:5px"></p></div>');
  assert.equal(r.box('w').y, 24);
  assert.equal(r.box('c').y, 24);
  assert.equal(r.box('w').h, 5);
  r = engine('<div id=w style="margin-top:10px;padding-top:1px"><p id=c style="margin-top:24px;height:5px"></p></div>');
  assert.equal(r.box('w').y, 10);
  assert.equal(r.box('c').y, 35);
  r = engine('<div id=w style="margin-top:10px;display:flow-root"><p id=c style="margin-top:24px;height:5px"></p></div>');
  assert.equal(r.box('w').y, 10);
  assert.equal(r.box('c').y, 34);
});

test('小さなエンジン: 中身のない箱は上と下の余白が重なって通り抜ける', () => {
  const { box } = engine('<div id=a style="height:10px;margin-bottom:10px"></div><div id=e style="margin:20px 0 28px"></div><div id=b style="height:10px;margin-top:8px"></div>');
  assert.equal(box('e').h, 0);
  assert.equal(box('e').y, 30);   // 下に枠があるとしたときの位置: 10 + 重なった余白 max(10, 20)
  assert.equal(box('b').y, 38);
});

test('小さなエンジン: 幅の決まった箱は左右の auto の余白で寄せ、max-width で幅を抑える', () => {
  const { box } = engine('<div id=a style="width:100px;margin:0 auto;height:1px"></div><div id=b style="max-width:50px;margin-left:auto;height:1px"></div>', '', 300);
  assert.equal(box('a').x, 100);
  assert.equal(box('b').x, 250);
  assert.equal(box('b').w, 50);
});

test('小さなエンジン: 英語は空白で折り返し、行の高さは文字の上下に行の高さとの差の半分を足す', () => {
  const { box } = engine('<p id=p style="margin:0">aaa bbb ccc</p>', '', 75);
  const b = box('p');
  assert.equal(lineTexts(b).join('|'), 'aaa bbb|ccc');
  assert.equal(b.lines[0].h, 24);
  assert.equal(b.lines[0].base, 16);
  assert.equal(b.h, 48);
});

test('小さなエンジン: 塊の幅は文字の並びの先頭から測るので、隣の文字との詰め具合が行の幅に入る', () => {
  // 偽の字形: 「V」と空白が並ぶと 2px 詰まる。1 つずつ足すと 50px、続けて測ると 48px
  const KERN_M = { width: (font, t) => [...t].length * 10 - 2 * (t.split('V ').length - 1), metrics: () => ({ asc: 12, desc: 4 }) };
  const { box } = engine('<p id=p style="margin:0">AV AV</p>', '', 48, KERN_M);
  assert.equal(lineTexts(box('p')).join('|'), 'AV AV');
  assert.equal(box('p').lines[0].w, 48);
});

test('小さなエンジン: 日本語は1文字ずつ区切るが、「、」や閉じかっこを行の頭に、開きかっこを行の終わりに置かない', () => {
  let r = engine('<p id=p style="margin:0">あいう、えお</p>', '', 30);
  assert.equal(lineTexts(r.box('p')).join('|'), 'あい|う、え|お');
  r = engine('<p id=p style="margin:0">「あいう」</p>', '', 20);
  assert.equal(lineTexts(r.box('p')).join('|'), '「あ|い|う」');
});

test('小さなエンジン: 行の終わりの全角の閉じかっこは、そのままでは入らないときだけ半分の幅にする', () => {
  let r = engine('<p id=p style="margin:0">あいう）</p>', '', 35);
  assert.equal(lineTexts(r.box('p')).join('|'), 'あいう）');
  assert.equal(r.box('p').lines[0].w, 35);
  r = engine('<p id=p style="margin:0">あいう）</p>', '', 50);
  assert.equal(r.box('p').lines[0].w, 40);
});

test('小さなエンジン: 前の記号と並んで詰まった開きかっこは、行の頭に来ると元の幅に戻る', () => {
  // 偽の字形: 「。「」と並ぶと 5px 詰まる（「「」が半分になる）
  const PAIR_M = { width: (font, t) => [...t].length * 10 - 5 * (t.split('。「').length - 1), metrics: () => ({ asc: 12, desc: 4 }) };
  const { box } = engine('<p id=p style="margin:0">あ。「い</p>', '', 25, PAIR_M);
  assert.equal(lineTexts(box('p')).join('|'), 'あ。|「い');
  assert.equal(box('p').lines[1].w, 20);
});

test('小さなエンジン: text-align で行の左の位置が変わる', () => {
  const { box } = engine('<p id=c style="margin:0;text-align:center">abc</p><p id=r style="margin:0;text-align:right">abc</p>', '', 100);
  assert.equal(box('c').lines[0].runs[0].x, 35);
  assert.equal(box('r').lines[0].runs[0].x, 70);
});

test('小さなエンジン: 2 行にまたがる inline の箱は 2 つに分かれ、左の枠は最初、右の枠は最後にだけ付く', () => {
  const { L, byId } = engine('<p id=p style="margin:0">aa <span id=s style="padding:0 5px;border:1px solid red">bb cc</span></p>', '', 60);
  const fr = L.C.frags.get(byId('s'));
  assert.equal(fr.length, 2);
  assert.equal(fr[0].x, 30);
  assert.equal(fr[0].w, 26);
  assert.equal(fr[0].first, true);
  assert.equal(fr[0].last, false);
  assert.equal(fr[1].x, 0);
  assert.equal(fr[1].w, 26);
  assert.equal(fr[1].last, true);
  assert.equal(fr[1].y, 27);
  assert.equal(fr[0].h, 18);
});

test('小さなエンジン: block の背景を全部塗ってから、行の中身（inline の背景と文字）を描く', () => {
  const { X, L } = engine('<div style="background:#eee;padding:4px"><p style="background:#fcc">x <b style="background:#ff0">y</b></p></div>');
  const list = X.paintList(L);
  assert.equal(list.map((c) => c.op).join(','), 'rect,rect,rect,text,text');
  assert.equal(list[0].color, '#eee');
  assert.equal(list[2].color, '#ff0');
});

// ---- トラックパッドの振動で話す Nospeaker の仕組み ----
const HAPTIC = 'tr-20261124-haptic-voice';
const hv = () => trendCore(HAPTIC, ['kanaToMora', 'planSpeech', 'synthesize', 'levinson', 'autocorr', 'polyRoots', 'pitchOf', 'analyse', 'planMotor', 'renderMotor', 'spectrogram', 'median', 'rng']);

test('振動で話す: かなを拍に分ける（拗音・促音・長音・カタカナ・読めない字）', () => {
  const { kanaToMora } = hv();
  const r = kanaToMora('きゃっと、カー漢。');
  assert.deepEqual(Array.from(r.morae, (m) => m.c + (m.v || '')), ['kya', 'Q', 'to', 'P', 'ka', 'L', 'P']);
  assert.deepEqual(Array.from(r.skipped), ['漢']);
  assert.equal(r.morae[3].end, '、');
  assert.deepEqual(Array.from(kanaToMora('しゃ ちゅ にょ ふぁ').morae, (m) => m.c + m.v), ['sha', 'chu', 'nyo', 'fa']);
});

test('振動で話す: レビンソン・ダービンの方法で、2 次の自己回帰の係数を取り戻す', () => {
  const { levinson, autocorr, rng } = hv();
  const R = rng(5), n = 20000, x = new Float64Array(n);
  for (let i = 2; i < n; i++) x[i] = 1.3 * x[i - 1] - 0.6 * x[i - 2] + (R() - 0.5);
  const { a } = levinson(autocorr(x, 2), 2);
  assert.ok(Math.abs(a[1] + 1.3) < 0.03, String(a[1]));
  assert.ok(Math.abs(a[2] - 0.6) < 0.03, String(a[2]));
});

test('振動で話す: 多項式の根を全部求める（実数の根と複素数の根）', () => {
  const { polyRoots } = hv();
  // (z − 0.5)(z² − 0.6z + 0.73) の根は 0.5 と 0.3 ± 0.8i
  const roots = polyRoots([1, -1.1, 1.03, -0.365]).map((z) => [z.re, z.im]).sort((p, q) => p[1] - q[1]);
  const want = [[0.3, -0.8], [0.5, 0], [0.3, 0.8]];
  roots.forEach((z, i) => assert.ok(Math.hypot(z[0] - want[i][0], z[1] - want[i][1]) < 1e-9, JSON.stringify(z)));
});

test('振動で話す: 規則で合成した母音を分析すると、設計した共鳴と声の高さが出る', () => {
  const { kanaToMora, planSpeech, synthesize, analyse, median } = hv();
  const want = { 'あ': [750, 1200], 'い': [300, 2250], 'う': [340, 1350], 'え': [480, 1900], 'お': [480, 850] };
  for (const [v, [f1, f2]] of Object.entries(want)) {
    const wav = synthesize(planSpeech(kanaToMora(v + 'ーーー').morae, { f0: 120 }), 16000);
    const fr = analyse(wav, 16000).frames.filter((f) => f.voiced && f.level > 0.5);
    assert.ok(fr.length > 30, v);
    const m1 = median(fr.map((f) => f.F[0])), m2 = median(fr.map((f) => f.F[1])), p = median(fr.map((f) => f.f0));
    assert.ok(Math.abs(m1 - f1) < f1 * 0.12, `${v} F1 ${m1}`);
    assert.ok(Math.abs(m2 - f2) < f2 * 0.08, `${v} F2 ${m2}`);
    assert.ok(p > 100 && p < 140, `${v} f0 ${p}`);
  }
});

test('振動で話す: 声の高さは周期の 2 倍のずれを選ばない', () => {
  const { pitchOf } = hv();
  const x = new Float64Array(400);
  for (let i = 0; i < 400; i++) x[i] = Math.sin(2 * Math.PI * 125 * i / 16000) + 0.6 * Math.sin(2 * Math.PI * 250 * i / 16000 + 1);
  const r = pitchOf(x, 16000);
  assert.ok(Math.abs(r.f0 - 125) < 1.5, String(r.f0));
  assert.ok(r.r > 0.9);
});

test('振動で話す: 有声は声の周期ごと、無声は 4 ms ごとに命令を出し、強さの合計は 1', () => {
  const { planMotor } = hv();
  const fr = (t, o) => ({ t, level: 0.8, voiced: false, f0: 0, F: [700, 1200, 2600], A: [3, 1, 0.5], ...o });
  const frames = [];
  for (let i = 0; i < 30; i++) frames.push(fr(0.0125 + i * 0.01, i < 10 ? { voiced: true, f0: 125 } : i < 20 ? {} : { level: 0 }));
  const { acts } = planMotor({ hop: 0.01, dur: 0.31, frames }, { tones: 2 });
  const voice = acts.filter((a) => a.kind === 'voice'), hiss = acts.filter((a) => a.kind === 'hiss');
  assert.ok(voice.length >= 12 && voice.length <= 14, String(voice.length));
  for (const a of voice) {
    assert.ok(Math.abs(a.dur - 0.008) < 1e-12);
    assert.deepEqual(Array.from(a.tones, (q) => q.hz), [700, 1200]);
    assert.ok(Math.abs(a.tones[0].amp + a.tones[1].amp - 1) < 1e-12);
    assert.ok(Math.abs(a.tones[1].amp / a.tones[0].amp - 1.8 / 3) < 1e-12);   // F2 は 1.8 倍して配る
  }
  assert.ok(hiss.length >= 23 && hiss.length <= 27, String(hiss.length));
  for (const a of hiss) {
    assert.equal(a.tones.length, 3);
    for (const q of a.tones) assert.ok(q.hz >= 2700 && q.hz <= 4300);
  }
  assert.ok(acts.every((a) => a.t < 0.215));   // 音の無いフレームでは命令を出さない
  assert.equal(planMotor({ hop: 0.01, dur: 0.31, frames }, { tones: 1 }).acts.filter((a) => a.kind === 'voice')[0].tones.length, 1);
  assert.equal(planMotor({ hop: 0.01, dur: 0.31, frames }, { hiss: false }).acts.filter((a) => a.kind === 'hiss').length, 0);
});

test('振動で話す: 鳴らし直すと命令の始まりで位相が 0 に戻り、鳴らし直さないと続く', () => {
  const { renderMotor } = hv();
  const plan = { total: 0.02, acts: [0, 0.008].map((t) => ({ t, dur: 0.008, level: 1, kind: 'voice', tones: [{ hz: 700, amp: 1 }] })) };
  const sr = 16000, i0 = 128, w = 2 * Math.PI * 700 / sr;
  const a = renderMotor(plan, sr, { restart: true }), b = renderMotor(plan, sr, { restart: false });
  assert.ok(Math.abs(a[i0]) < 1e-6 && Math.abs(a[i0 + 1] - Math.sin(w)) < 1e-6);
  assert.ok(Math.abs(b[i0] - Math.sin(w * i0)) < 1e-6);
  assert.ok(Math.max(...a.map(Math.abs)) <= 1 + 1e-9);
});

test('振動で話す: 周波数の図で 1 kHz の正弦波は 1 kHz の列が一番強い', () => {
  const { spectrogram } = hv();
  const x = new Float32Array(4000);
  for (let i = 0; i < x.length; i++) x[i] = Math.sin(2 * Math.PI * 1000 * i / 16000);
  const sp = spectrogram(x, 16000, 4500);
  assert.equal(sp.bins, 144);
  let best = 0;
  for (let b = 0; b < sp.bins; b++) if (sp.db[b] > sp.db[best]) best = b;
  assert.equal(best, 32);
});

// ---- unkernel の考え方（RISC-V のプログラムを真似て、カーネルは JavaScript のまま動かす） ----
const UNK = 'tr-20261125-unkernel-syscall';
const uk = () => trendCore(UNK, ['assemble', 'newMachine', 'run', 'kernelImage', 'build', 'runToEnd', 'disasm', 'PROGRAMS', 'ULO']);
// 作ったプログラムを最後まで動かし、レジスタと書いた文字を返す
function ukRun(U, src, emu, pointer) {
  const out = [], frames = [];
  const dev = {
    write: (b) => { for (const v of b) out.push(v); },
    present: (px, w, h) => frames.push({ w, h, px: Uint8Array.from(px) }),
    pointer: () => pointer || { x: 0, y: 0, b: 0 },
  };
  const m = U.newMachine(U.assemble(src, U.ULO), emu ? U.kernelImage() : null, 7);
  for (let k = 0; k < 100 && !m.halted && !frames.length; k++) { U.run(m, 1e6, dev); m.waiting = false; }
  return { m, out, frames };
}

test('unkernel: 組み立て器が RISC-V の決まりどおりの機械語を作る', () => {
  const U = uk();
  const p = U.assemble('_start:\n  addi a0, zero, 172\n  sw ra, 28(sp)\n  lui t6, 0x10000\n  ecall\n  mret\n  li t0, 0xff4a3a2b\n  beq a0, a1, _start\n', 0x1000);
  const w = Array.from(p.words, (x) => x.word);
  assert.deepEqual(w.slice(0, 5), [0x0ac00513, 0x00112e23, 0x10000fb7, 0x00000073, 0x30200073]);
  assert.equal(w.length, 8, 'li の大きな値は lui と addi の 2 つになる');
  assert.equal(U.disasm(w[7], p.words[7].addr), 'beq a0, a1, 0x00001000');
  assert.throws(() => U.assemble('_start:\n  foo a0\n', 0x1000), /2 行/);
  for (const nm of Object.keys(U.PROGRAMS)) {
    for (const x of U.build(nm).words) assert.ok(!U.disasm(x.word, x.addr).startsWith('.word'), nm + ' の命令を読み戻せる');
  }
});

test('unkernel: li の大きな値・掛け算・割り算・0 で割る', () => {
  const U = uk();
  const src = `_start:
  li s0, 0xff4a3a2b
  li t0, -7
  li t1, 2
  div s1, t0, t1
  rem s2, t0, t1
  divu s3, t0, t1
  li t2, 0
  div s4, t0, t2
  remu s5, t0, t2
  li t3, 100000
  mul s6, t3, t3
  mulhu s7, t3, t3
  li a7, 93
  ecall
`;
  const { m } = ukRun(U, src, false);
  assert.equal(m.x[8], 0xff4a3a2b | 0);
  assert.equal(m.x[9], -3);
  assert.equal(m.x[18], -1);
  assert.equal(m.x[19], 0x7ffffffc);
  assert.equal(m.x[20], -1);
  assert.equal(m.x[21], -7);
  assert.equal(m.x[22], (1e10 % 2 ** 32) | 0);
  assert.equal(m.x[23], Math.floor(1e10 / 2 ** 32));
});

test('unkernel: 2 つのカーネルで、書く文字と利用者の命令の数が同じになる', () => {
  const U = uk();
  for (const nm of ['hello', 'bench']) {
    const a = U.runToEnd(nm, false), b = U.runToEnd(nm, true);
    assert.equal(a.text, b.text);
    assert.equal(a.m.user, b.m.user);
    assert.equal(a.m.sys, b.m.sys);
    assert.equal(a.m.kern, 0, 'そのままのカーネルは命令を真似ない');
    assert.ok(b.m.kern > 0);
  }
  const b = U.runToEnd('bench', true);
  assert.match(b.text, /getpid を 20000 回呼びました（返った番号の合計 20000）/);
  assert.equal(b.m.sys, 20004);
  assert.equal(Math.round(b.m.kern / b.m.sys), 71, 'getpid 1 回で真似る命令は約 71 個');
  assert.ok(b.m.kern > 14 * b.m.user);
});

test('unkernel: 真似るカーネルもレジスタを壊さず、同じ誤りの番号を返す', () => {
  const U = uk();
  const src = `_start:
  li s2, 12345
  li t3, 777
  li a0, 1
  li a1, 0x10
  li a2, 4
  li a7, 64
  ecall
  mv s0, a0
  li a7, 999
  ecall
  mv s1, a0
  li a0, 0x2000
  li a1, 0
  li a2, 4
  li a7, 0x400
  ecall
  mv s3, a0
  li a0, 0x3fff0
  li a1, 16
  li a2, 16
  li a7, 0x400
  ecall
  mv s4, a0
  li a7, 93
  li a0, 3
  ecall
`;
  for (const emu of [false, true]) {
    const { m } = ukRun(U, src, emu);
    assert.equal(m.code, 3);
    assert.deepEqual([m.x[8], m.x[9], m.x[19], m.x[20]], [-14, -38, -22, -14], emu ? '真似る' : 'そのまま');
    assert.equal(m.x[18], 12345);
    assert.equal(m.x[28], 777);
  }
});

test('unkernel: 0 番地を読むとカーネルが止める', () => {
  const U = uk();
  for (const emu of [false, true]) {
    const r = U.runToEnd('crash', emu);
    assert.match(r.text, /0 番地を読んでみます/);
    assert.match(r.m.fault, /Segmentation fault（0x00000000 番地を読もう/);
  }
});

test('unkernel: eyes の黒目がマウスの方へ動き、2 つのカーネルで同じ絵になる', () => {
  const U = uk();
  const at =(f, x, y) => { const i = (y * f.w + x) * 4; return f.px[i] | (f.px[i + 1] << 8) | (f.px[i + 2] << 16) | (f.px[i + 3] << 24); };
  const shot = (emu, pointer) => {
    const out = [], frames = [];
    const dev = { write: (b) => out.push(...b), present: (px, w, h) => frames.push({ w, h, px: Uint8Array.from(px) }), pointer: () => pointer };
    const m = U.newMachine(U.build('eyes'), emu ? U.kernelImage() : null, 3);
    for (let k = 0; k < 10 && !frames.length; k++) U.run(m, 1e6, dev);
    return frames[0];
  };
  const PUPIL = 0xff2a2420 | 0, WHITE = 0xffeaf4f7 | 0, HOT = 0xff3a46d8 | 0, BG = 0xff4a3a2b | 0;
  const right = shot(false, { x: 900, y: 36, b: 0 });
  assert.equal(right.w, 120);
  assert.equal(right.h, 72);
  assert.equal(at(right, 33 + 16, 36), PUPIL, '右を見る');
  assert.equal(at(right, 33 - 16, 36), WHITE);
  assert.equal(at(right, 0, 0), BG);
  const up = shot(true, { x: 87, y: -500, b: 1 });
  assert.equal(at(up, 87, 36 - 16), HOT, '上を見て、押している間は赤い');
  assert.equal(at(up, 87, 36 + 16), WHITE);
  assert.deepEqual(Array.from(shot(true, { x: 900, y: 36, b: 0 }).px), Array.from(right.px));
});

// ---- 行列の掛け算を少ない回数で（tr-20261125-matmul-rank） ----
const MATMUL = 'tr-20261125-matmul-rank';
const MM_NAMES = ['seeded', 'mmTensor', 'strassen', 'mulPlain', 'mulWith', 'usedCount', 'countAdds', 'algText', 'wrongCells',
  'runStart', 'matPlain', 'matStrassen', 'multCount', 'maxDiff', 'omegaFrom', 'omegaRect', 'lowerBound'];

test('行列の積: 表の 1 のマスは m·k·n 個で、Strassen の 7 回は表と整数として一致する', () => {
  const { mmTensor, strassen, wrongCells, usedCount, countAdds } = trendCore(MATMUL, MM_NAMES);
  const t = mmTensor(2, 2, 2);
  assert.equal(t.T.reduce((s, v) => s + v, 0), 8);
  assert.equal(t.nz.length, 24);
  assert.equal(mmTensor(2, 3, 4).T.reduce((s, v) => s + v, 0), 24);
  const st = strassen();
  assert.equal(wrongCells(t, st), 0);
  assert.equal(usedCount(st), 7);
  assert.equal(countAdds(st), 18);
  // 係数を 1 つ変えると一致しなくなる
  const bad = { ...st, U: st.U.slice() };
  bad.U[0] = 0;
  assert.ok(wrongCells(t, bad) > 0);
});

test('行列の積: Strassen で掛けた答えは、そのまま掛けた答えと整数で一致し、掛け算は 7 回', () => {
  const { strassen, mulWith, mulPlain, seeded } = trendCore(MATMUL, MM_NAMES);
  const st = strassen();
  const rand = seeded(5);
  const ri = () => Math.floor(rand() * 41) - 20;
  for (let n = 0; n < 50; n++) {
    const A = [ri(), ri(), ri(), ri()], B = [ri(), ri(), ri(), ri()];
    const res = mulWith(st, A, B);
    assert.deepEqual(Array.from(res.C), Array.from(mulPlain(A, B, 2, 2, 2)));
    assert.equal(res.mults, 7);
  }
});

test('行列の積: 式の文字は M1 = (A11 + A22)·(B11 + B22) の形になる', () => {
  const { strassen, algText } = trendCore(MATMUL, MM_NAMES);
  const tx = algText(strassen());
  assert.equal(tx.prods.length, 7);
  assert.equal(tx.prods[0].text, '(A11 + A22)·(B11 + B22)');
  assert.equal(tx.prods[1].text, '(A21 + A22)·B11');
  assert.equal(tx.prods[3].text, 'A22·(−B11 + B21)');
  assert.equal(tx.outs[0].text, 'M1 + M4 − M5 + M7');
  assert.equal(tx.outs[3].text, 'M1 − M2 + M3 + M6');
});

test('行列の積: 交互最小二乗法は 2×2 を 7 回で掛けるやり方を見つけ、丸めた係数は −1・0・1 で表と一致する', () => {
  const { mmTensor, runStart, wrongCells, usedCount } = trendCore(MATMUL, MM_NAMES);
  const ten = mmTensor(2, 2, 2);
  let exact = null, seed = 1;
  for (; seed <= 16 && !exact; seed++) {
    const st = runStart(ten, 7, seed, 2000);
    if (st.result === 'exact') exact = st.exact;
  }
  assert.ok(exact, '種 1〜16 のどれかで正確なやり方が見つかる');
  assert.equal(wrongCells(ten, exact), 0);
  assert.equal(usedCount(exact), 7);
  for (const v of [...exact.U, ...exact.V, ...exact.W]) assert.ok(v === -1 || v === 0 || v === 1);
});

test('行列の積: 2×2 を 6 回では、どの始めも誤差が 0 に近づかない', () => {
  const { mmTensor, runStart } = trendCore(MATMUL, MM_NAMES);
  const ten = mmTensor(2, 2, 2);
  for (let seed = 1; seed <= 6; seed++) {
    const st = runStart(ten, 6, seed, 2000);
    assert.equal(st.result, 'stuck');
    assert.ok(st.err > 0.1, '種 ' + seed + ' の誤差 ' + st.err);
  }
});

test('行列の積: 大きな行列の Strassen はそのまま掛けた答えと合い、掛け算の回数は 1 段ごとに 7/8 倍', () => {
  const { matPlain, matStrassen, multCount, maxDiff, seeded } = trendCore(MATMUL, MM_NAMES);
  const rand = seeded(11), n = 64;
  const A = new Float64Array(n * n), B = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) { A[i] = rand() * 2 - 1; B[i] = rand() * 2 - 1; }
  assert.ok(maxDiff(matPlain(A, B, n), matStrassen(A, B, n, 8)) < 1e-9);
  assert.equal(multCount(64, 64), 262144);
  assert.equal(multCount(64, 8), 343 * 512);
  // 奇数になったらそのまま掛ける
  assert.equal(multCount(6, 1), 7 * 27);
});

test('行列の積: 指数の式と、論文の下界 n^{9/4} の切り上げ', () => {
  const { omegaFrom, omegaRect, lowerBound } = trendCore(MATMUL, MM_NAMES);
  assert.ok(near(omegaFrom(2, 7), Math.log2(7)));
  assert.ok(near(omegaRect(2, 2, 2, 7), Math.log2(7)));
  // Bini ほかの 2×2 と 2×3 の 10 回から出る指数 2.7799
  assert.ok(near(omegaRect(2, 2, 3, 10), 2.7799, 1e-4));
  assert.equal(lowerBound(2), 5);
  assert.equal(lowerBound(3), 12);
  assert.equal(lowerBound(4), 23);
  assert.equal(lowerBound(16), 512);
  assert.equal(lowerBound(81), 19683);
});

const CLICK = 'tr-20261125-click-synth';
const CK_NAMES = ['rng', 'KINDS', 'synthClick', 'centroid', 'contactTime', 'softness'];

test('ボタンの音: 同じ種なら同じ乱数の列、値は 0 以上 1 未満', () => {
  const { rng } = trendCore(CLICK, CK_NAMES);
  const a = rng(42), b = rng(42), c = rng(43);
  const xa = Array.from({ length: 50 }, a), xb = Array.from({ length: 50 }, b), xc = Array.from({ length: 50 }, c);
  assert.deepEqual(xa, xb);
  assert.notDeepEqual(xa, xc);
  for (const x of xa) assert.ok(x >= 0 && x < 1);
});

test('ボタンの音: 硬さから当たりの長さ、高い響きほど硬さの影響を受ける', () => {
  const { contactTime, softness } = trendCore(CLICK, CK_NAMES);
  assert.ok(near(contactTime(0), 0.0016));
  assert.ok(near(contactTime(1), 0.00016));
  assert.ok(near(contactTime(2), 0.00016), '1 より大きい硬さは 1 として扱う');
  assert.equal(softness(0, 0.001), 1);
  assert.ok(near(softness(1000, 0.001), 0.5));
  assert.ok(softness(4000, 0.001) < softness(1000, 0.001));
});

test('ボタンの音: 同じ種なら同じ波、種が違えば違う波。長さ・当たりの数・大きさの上限を守る', () => {
  const { KINDS, synthClick } = trendCore(CLICK, CK_NAMES);
  for (const kind of Object.keys(KINDS)) {
    for (const phase of ['down', 'up']) {
      const o = { sr: 48000, kind, phase, seed: 9, vary: 0.7 };
      const a = synthClick(o), b = synthClick(o), c = synthClick({ ...o, seed: 10 });
      assert.deepEqual(Array.from(a.data), Array.from(b.data), kind + phase);
      assert.notDeepEqual(Array.from(a.data), Array.from(c.data), kind + phase);
      assert.equal(a.data.length, Math.round(a.dur * 48000));
      assert.ok(a.dur > 0.01 && a.dur <= 0.6 + 1e-9);
      assert.equal(a.events.length, KINDS[kind][phase].length);
      for (let i = 1; i < a.events.length; i++) assert.ok(a.events[i] > a.events[i - 1]);
      let mx = 0;
      for (const x of a.data) { assert.ok(Number.isFinite(x)); mx = Math.max(mx, Math.abs(x)); }
      assert.ok(mx <= 1 && near(mx, a.peak, 1e-6));
    }
  }
});

test('ボタンの音: ばらつき 0 の押す音は一番大きい所が 0.6 にそろい、最後は十分に小さくなる', () => {
  const { KINDS, synthClick } = trendCore(CLICK, CK_NAMES);
  for (const kind of Object.keys(KINDS)) {
    for (const opt of [{}, { size: 0.6, hard: 0, ring: 2.5 }, { size: 1.6, hard: 1, ring: 0.4 }]) {
      const r = synthClick({ sr: 44100, kind, phase: 'down', seed: 7, vary: 0, ...opt });
      assert.ok(near(r.peak, 0.6, 1e-6), kind + ' ' + r.peak);
      const tail = r.data.subarray(Math.floor(r.data.length * 0.95));
      let tm = 0;
      for (const x of tail) tm = Math.max(tm, Math.abs(x));
      assert.ok(tm < 0.02, kind + ' の最後の 5% が ' + tm);
    }
  }
});

test('ボタンの音: 音の中心の高さは、正弦波ならその周波数。硬いほど高く、大きいほど低い', () => {
  const { synthClick, centroid } = trendCore(CLICK, CK_NAMES);
  const sr = 48000, s = new Float32Array(2048), two = new Float32Array(2048);
  for (let i = 0; i < s.length; i++) {
    s[i] = Math.sin((2 * Math.PI * 3000 * i) / sr);
    two[i] = Math.sin((2 * Math.PI * 1500 * i) / sr) + Math.sin((2 * Math.PI * 4500 * i) / sr);
  }
  assert.ok(Math.abs(centroid(s, sr) - 3000) < 30);
  assert.ok(Math.abs(centroid(two, sr) - 3000) < 60);
  assert.equal(centroid(new Float32Array(4), sr), 0);
  const c = (o) => centroid(synthClick({ sr, kind: 'key', phase: 'down', seed: 3, vary: 0, ...o }).data, sr);
  assert.ok(c({ hard: 0 }) < c({ hard: 1 }));
  assert.ok(c({ size: 1.6 }) < c({ size: 0.6 }));
});

const LEQ = 'tr-20261126-loudness-eq';
const LQ_NAMES = ['frameSize', 'riseRate', 'riseSeconds', 'loudnessOf', 'targetGain', 'fft', 'equalize', 'lookahead', 'limit', 'rmsDb', 'spread'];
// 決まった乱数（線形合同法）で、実効値 rms のおおよそ正規分布の雑音を作る
function lqNoise(n, rms, seed) {
  let s = seed >>> 0;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 12; k++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      sum += s / 4294967296;
    }
    a[i] = (sum - 6) * rms;
  }
  return a;
}

test('音量の均一化: 調べる長さと、戻りの速さごとの時定数（r = 4 で約 4.6 秒）', () => {
  const { frameSize, riseSeconds } = trendCore(LEQ, LQ_NAMES);
  assert.equal(frameSize(44100), 512);
  assert.equal(frameSize(48000), 512);
  assert.equal(frameSize(96000), 1024);
  assert.equal(frameSize(16000), 256);
  assert.ok(Math.abs(riseSeconds(48000, 4) - 4.6) < 0.05);
  assert.ok(Math.abs(riseSeconds(44100, 4) - 4.6) < 0.05);
  for (let r = 2; r < 7; r++) assert.ok(riseSeconds(48000, r) < riseSeconds(48000, r + 1));
  assert.ok(riseSeconds(48000, 2) < 0.2);
});

test('音量の均一化: FFT は素直な離散フーリエ変換と同じ値を返す', () => {
  const { fft } = trendCore(LEQ, LQ_NAMES);
  const n = 16, x = lqNoise(n, 1, 5), re = Float64Array.from(x), im = new Float64Array(n);
  fft(re, im);
  for (let k = 0; k < n; k++) {
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      a += x[i] * Math.cos((2 * Math.PI * k * i) / n);
      b -= x[i] * Math.sin((2 * Math.PI * k * i) / n);
    }
    assert.ok(near(re[k], a, 1e-9) && near(im[k], b, 1e-9), 'k=' + k);
  }
});

test('音量の均一化: 目標のゲインは L = 1300 で 1 倍、小さい音は最大 10 倍、L が 2 倍なら 2^−1.6 倍', () => {
  const { targetGain, loudnessOf } = trendCore(LEQ, LQ_NAMES);
  assert.ok(near(targetGain(1300), 1, 1e-12));
  assert.equal(targetGain(1), 10);
  assert.equal(targetGain(0), 10);
  assert.ok(near(targetGain(2600), Math.pow(2, -1.6), 1e-12));
  assert.ok(loudnessOf(new Float64Array(25)) < 1e-6);
});

test('音量の均一化: 小さい音はゆっくり持ち上げ、大きな音が来たらすぐ下げる', () => {
  const { equalize, targetGain } = trendCore(LEQ, LQ_NAMES);
  const fs = 48000;
  const quiet = lqNoise(fs * 6, 0.003, 1), loud = lqNoise(fs * 2, 0.3, 2);
  const x = new Float32Array(quiet.length + loud.length);
  x.set(quiet, 0);
  x.set(loud, quiet.length);
  const r = equalize([x], fs, 4);
  const at = (t) => r.gains[Math.floor((t * fs) / r.hop)];
  // 時定数 4.6 秒で 10 倍へ近づく: 1 秒後は 1 + 9·(1 − e^(−1/4.6)) ≈ 2.8
  assert.ok(at(1) > 2.3 && at(1) < 3.3, '1 秒後 ' + at(1));
  assert.ok(at(1) < at(3) && at(3) < at(5.9));
  // 大きい音だけの最初のブロックで、その目標まで一度に下がる
  const k0 = (6 * fs) / r.hop;
  assert.ok(r.gains[k0] < 1.2, '下がったゲイン ' + r.gains[k0]);
  assert.ok(near(r.gains[k0], targetGain(r.loud[k0]), 1e-6));
  assert.ok(r.loud[k0] > r.loud[100] * 5);
  // 出力は、入力に前のブロックから今のブロックへ直線でつないだゲインをかけたもの
  const j = Math.floor(7 * fs) + 77, k = Math.floor(j / r.hop);
  const want = x[j] * (r.gains[k - 1] + ((r.gains[k] - r.gains[k - 1]) * (j - k * r.hop)) / r.hop);
  assert.ok(near(r.out[0][j], want, 1e-6));
});

test('音量の均一化: 戻りが速いほど、小さい所と大きい所の差が縮まる', () => {
  const { equalize, spread } = trendCore(LEQ, LQ_NAMES);
  const fs = 48000, seg = fs * 3, x = new Float32Array(seg * 6);
  for (let s = 0; s < 6; s++) x.set(lqNoise(seg, s % 2 ? 0.3 : 0.01, 11 + s), s * seg);
  const before = spread([x], fs);
  const fast = spread(equalize([x], fs, 2).out, fs), slow = spread(equalize([x], fs, 6).out, fs);
  assert.ok(before > 25, '元 ' + before);
  assert.ok(fast < before - 10, '速い ' + fast);
  assert.ok(fast < slow, '速い ' + fast + ' 遅い ' + slow);
});

test('音量の均一化: リミッターは出口を 0.99 以下に抑え、小さい所はそのまま通す', () => {
  const { limit, lookahead } = trendCore(LEQ, LQ_NAMES);
  const fs = 48000, n = fs * 3;
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs, amp = t < 1 ? 0.2 : t < 2 ? 1.6 : 0.2;
    a[i] = amp * Math.sin(2 * Math.PI * 1800 * t);
    b[i] = a[i] * 0.5;
  }
  const orig = Float32Array.from(a);
  const gain = limit([a, b], fs);
  let pk = 0;
  for (const v of a) pk = Math.max(pk, Math.abs(v));
  assert.ok(pk <= 0.99, '山 ' + pk);
  // 大きい音より先読みの長さ以上前は、何も変えない
  const La = lookahead(fs);
  for (let i = 0; i < fs - La - 1; i++) assert.equal(a[i], orig[i]);
  // 大きい所では約 0.985/1.6 まで下げ、2 チャンネルで同じゲインを使う
  const m = Math.floor(1.5 * fs);
  assert.ok(Math.abs(gain[m] - 0.985 / 1.6) < 0.01, 'ゲイン ' + gain[m]);
  assert.ok(near(b[m], a[m] * 0.5, 1e-6));
  // 小さくなったら戻り、最後は 1 倍
  assert.equal(gain[n - 1], 1);
  // 不規則な強い山でも 0.99 を超えない
  const z = lqNoise(fs, 0.8, 9);
  for (let i = 0; i < z.length; i += 997) z[i] *= 4;
  limit([z], fs);
  let zp = 0;
  for (const v of z) zp = Math.max(zp, Math.abs(v));
  assert.ok(zp <= 0.99, '山 ' + zp);
});

test('音量の均一化: 区間の実効値は、振幅 A の正弦波なら 20·log10(A/√2) dB。2 チャンネルはまとめて数える', () => {
  const { rmsDb } = trendCore(LEQ, LQ_NAMES);
  const fs = 8000, x = new Float32Array(fs * 2), y = new Float32Array(fs * 2);
  for (let i = 0; i < x.length; i++) {
    x[i] = (i < fs ? 0.1 : 1) * Math.sin((2 * Math.PI * 400 * i) / fs);
    y[i] = 0;
  }
  assert.ok(Math.abs(rmsDb([x], fs, 0, 1) - 20 * Math.log10(0.1 / Math.SQRT2)) < 0.01);
  assert.ok(Math.abs(rmsDb([x], fs, 1, 2) - 20 * Math.log10(1 / Math.SQRT2)) < 0.01);
  // 片方が無音なら、力は半分（−3 dB）
  assert.ok(Math.abs(rmsDb([x, y], fs, 1, 2) - (20 * Math.log10(1 / Math.SQRT2) - 10 * Math.log10(2))) < 0.01);
  // 範囲の外や長さ 0 は −∞
  assert.equal(rmsDb([x], fs, 3, 4), -Infinity);
  assert.equal(rmsDb([x], fs, 1, 1), -Infinity);
});

test('音量の均一化: 散らばりは 0.4 秒ごとの大きさの上位 10% と下位 10% の差で、無音は数えない', () => {
  const { spread } = trendCore(LEQ, LQ_NAMES);
  const fs = 8000, half = fs * 10, x = new Float32Array(half * 2);
  for (let i = 0; i < x.length; i++) x[i] = (i < half ? 0.01 : 0.316) * Math.SQRT2 * Math.sin((2 * Math.PI * 440 * i) / fs);
  assert.ok(Math.abs(spread([x], fs) - 30) < 0.2, '差 ' + spread([x], fs));
  assert.equal(spread([new Float32Array(fs * 4)], fs), 0);
  assert.ok(spread([x.subarray(half)], fs) < 0.1);
  // ref を渡すと、元の音で無音（−50 dB 未満）だった所は、持ち上がっても数えない
  const src = new Float32Array(fs * 12), out = new Float32Array(fs * 12);
  for (let i = 0; i < src.length; i++) {
    const t = i / fs, s = Math.SQRT2 * Math.sin((2 * Math.PI * 440 * i) / fs);
    src[i] = (t < 4 ? 0.001 : t < 8 ? 0.01 : 0.316) * s;
    out[i] = src[i] * (t < 8 ? 10 : 1);
  }
  assert.ok(Math.abs(spread([src], fs) - 30) < 0.2);
  assert.ok(spread([out], fs) > 25, '無音だった所も数えると差が残る');
  assert.ok(Math.abs(spread([out], fs, 0.4, [src]) - 10) < 0.2, '同じ区間なら −20 dB と −10 dB の差');
});

const SCTL = 'tr-20261126-scroll-controller';
const SC_NAMES = ['rateOf', 'nextTick', 'frameOf', 'finest', 'speedOf', 'recenter', 'dialOf', 'rotAxis', 'mul3', 'apply3', 'orth', 'rollBy'];

test('スクロールのコントローラー: 読んだ回数はまとめた分も数え、新しい位置は 1 つ前と違う回だけ数える', () => {
  const { rateOf } = trendCore(SCTL, SC_NAMES);
  const s = [
    { t: 100, x: 0, y: 0, n: 1 }, // 窓の外（1 つ前の値としては使う）
    { t: 600, x: 0, y: 0, n: 1 },
    { t: 700, x: 1, y: 0, n: 3 },
    { t: 800, x: 1, y: 0, n: 1 },
    { t: 900, x: 1, y: 2, n: 1 },
    { t: 1200, x: 5, y: 5, n: 1 }, // 窓より後
  ];
  const q = rateOf(s, 1000, 500);
  assert.equal(q.reads, (1 + 3 + 1 + 1) * 2);
  assert.equal(q.changes, 2 * 2);
  const empty = rateOf([], 1000, 1000);
  assert.deepEqual([empty.reads, empty.changes], [0, 0]);
  // 先頭の 1 つは比べる相手が無いので、変わった回に数えない
  assert.equal(rateOf([{ t: 10, x: 3, y: 3 }], 100, 1000).changes, 0);
  assert.equal(rateOf([{ t: 10, x: 3, y: 3 }], 100, 1000).reads, 1);
});

test('スクロールのコントローラー: 次に読む時刻は描画の拍を div 等分した位置にそろい、0.25 ms より近すぎる時は次へ送る', () => {
  const { nextTick } = trendCore(SCTL, SC_NAMES);
  assert.equal(nextTick(10, 0, 16, 2), 16);
  assert.equal(nextTick(16, 0, 16, 2), 24);
  assert.equal(nextTick(7.9, 0, 16, 2), 16);
  assert.equal(nextTick(3, 0, 16, 1), 16);
  // 拍の時刻 base が今より後でも、base からさかのぼった刻みの上に乗る
  assert.equal(nextTick(100, 110, 10, 2), 105);
  // 120 Hz の画面（8.33 ms）を 2 回に分けると 4.17 ms おき
  const t = nextTick(1000, 1000, 1000 / 120, 2);
  assert.ok(Math.abs(t - (1000 + 1000 / 240)) < 1e-9);
  // おかしな値では 16 ms 後
  assert.equal(nextTick(50, NaN, 16, 2), 66);
  assert.equal(nextTick(50, 0, 0, 2), 66);
});

test('スクロールのコントローラー: 1 拍の長さは間隔の中央値で、止まっていた間の長い間隔に引っぱられない', () => {
  const { frameOf } = trendCore(SCTL, SC_NAMES);
  assert.equal(frameOf([16, 17, 16, 400, 16]), 16);
  assert.equal(frameOf([8, 9]), 8.5);
  assert.ok(Math.abs(frameOf([]) - 1000 / 60) < 1e-9);
  assert.ok(Math.abs(frameOf([500, 1]) - 1000 / 60) < 1e-9);
});

test('スクロールのコントローラー: 細かさは隣どうしの 0 でない差の最小、速さは最初と最後の読みから', () => {
  const { finest, speedOf } = trendCore(SCTL, SC_NAMES);
  assert.equal(finest([0, 1, 3, 3, 3.25, 5]), 0.25);
  assert.equal(finest([2, 2, 2]), 0);
  assert.equal(finest([]), 0);
  const s = [{ t: 0, x: 0, y: 0 }, { t: 50, x: 3, y: 4 }, { t: 100, x: 6, y: 8 }];
  assert.ok(Math.abs(speedOf(s, 100, 200) - 100) < 1e-9);
  assert.ok(Math.abs(speedOf(s, 100, 60) - 100) < 1e-9);
  assert.equal(speedOf(s, 100, 10), 0); // 1 つしか入らない
  assert.equal(speedOf([], 100, 100), 0);
});

test('スクロールのコントローラー: 端に近いときだけ真ん中へ戻し、目盛りは近い方へ丸めて範囲に収める', () => {
  const { recenter, dialOf } = trendCore(SCTL, SC_NAMES);
  assert.equal(recenter(500, 40000, 6000), 20000);
  assert.equal(recenter(39000, 40000, 6000), 20000);
  assert.equal(recenter(12345, 40000, 6000), 12345);
  assert.equal(recenter(10, 100, 60), 10, '領域が小さすぎる時は戻さない');
  let q = dialOf(0, 80, 21, -135, 135);
  assert.deepEqual([q.idx, q.angle], [0, -135]);
  q = dialOf(1600, 80, 21, -135, 135);
  assert.deepEqual([q.idx, q.angle], [20, 135]);
  q = dialOf(130, 80, 21, -135, 135);
  assert.equal(q.idx, 2);
  assert.ok(Math.abs(q.angle - (-135 + 1.625 * 13.5)) < 1e-9);
  // 跳ね返りで範囲の外に出ても、目盛りは端に収め、角度はそのまま出す
  q = dialOf(-40, 80, 21, -135, 135);
  assert.equal(q.idx, 0);
  assert.ok(q.angle < -135);
  assert.equal(dialOf(9999, 80, 21, -135, 135).idx, 20);
});

test('スクロールのコントローラー: トラックボールは手前の点を指と同じ向きに r 分の d ラジアン回し、行列は回転のまま保つ', () => {
  const { rollBy, apply3, mul3, orth, rotAxis } = trendCore(SCTL, SC_NAMES);
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  // 右へ 10 px、半径 10 px なら 1 ラジアン右へ
  assert.ok(close(apply3(rollBy(I, 10, 0, 10), [0, 0, 1]), [Math.sin(1), 0, Math.cos(1)]));
  // 下へ動かすと手前の点は下（+y）へ
  assert.ok(close(apply3(rollBy(I, 0, 10, 10), [0, 0, 1]), [0, Math.sin(1), Math.cos(1)]));
  // 動かさなければそのまま
  assert.equal(rollBy(I, 0, 0, 10), I);
  // 半径 r の円周の長さだけ動かすと 1 周して戻る
  let M = I;
  for (let i = 0; i < 100; i++) M = rollBy(M, (2 * Math.PI * 30) / 100, 0, 30);
  assert.ok(close(apply3(M, [0, 0, 1]), [0, 0, 1]));
  // いろいろな向きに 2000 回回しても、行と列は長さ 1 で直交し、行列式は 1
  M = I;
  for (let i = 0; i < 2000; i++) M = rollBy(M, Math.sin(i) * 7, Math.cos(i * 1.3) * 5, 40);
  const T = [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]];
  assert.ok(close(mul3(M, T), I));
  const det = M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
  assert.ok(Math.abs(det - 1) < 1e-9);
  // orth はゆがんだ行列を回転に戻し、回転にはほとんど手を加えない
  const R = rotAxis(1, 2, 3, 0.7);
  assert.ok(close(orth(R), R));
  const bent = R.map((v, i) => v + (i % 4 === 0 ? 1e-3 : 0));
  const O = orth(bent), OT = [O[0], O[3], O[6], O[1], O[4], O[7], O[2], O[5], O[8]];
  assert.ok(close(mul3(O, OT), I));
});

// ---- 二次ふるい法（2026-11-26） ----
const QSID = 'tr-20261126-quadratic-sieve';
const QS_NAMES = ['bmod', 'powmod', 'gcd', 'isqrt', 'iroot', 'perfectPower', 'isPrime', 'seeded', 'semiprime', 'primesUpTo', 'sqrtModN',
  'limbsOf', 'modSmall', 'qsParams', 'qsStart', 'qsPoly', 'qsEnough', 'qsRelations', 'buildMatrix', 'elimCols', 'dependencies', 'trySquare',
  'qsSplit', 'rhoStart', 'rhoSteps', 'tdStart', 'tdSteps', 'log10L', 'METHODS', 'crossDigits'];

test('二次ふるい法: 素数の判定・整数の平方根と累乗根・累乗の見分け', () => {
  const { isPrime, isqrt, iroot, perfectPower } = trendCore(QSID, QS_NAMES);
  for (const p of [2n, 3n, 97n, 7919n, 2n ** 61n - 1n, 2n ** 89n - 1n, 10n ** 18n + 3n]) assert.equal(isPrime(p), true, String(p));
  // 561 と 41041 はカーマイケル数（フェルマーの判定はすり抜ける）
  for (const n of [0n, 1n, 4n, 561n, 41041n, 3215031751n, (2n ** 61n - 1n) * (2n ** 31n - 1n), 10n ** 18n + 1n]) assert.equal(isPrime(n), false, String(n));
  assert.equal(isqrt(10n ** 40n), 10n ** 20n);
  assert.equal(isqrt(10n ** 40n - 1n), 10n ** 20n - 1n);
  assert.equal(isqrt(99n), 9n);
  assert.equal(iroot(10n ** 30n + 5n, 3), 10n ** 10n);
  assert.equal(iroot(10n ** 30n - 1n, 3), 10n ** 10n - 1n);
  const pp = perfectPower(3n ** 40n);
  assert.deepEqual([pp.r ** BigInt(pp.k), pp.k >= 2], [3n ** 40n, true]);
  assert.equal(perfectPower(12345678901234567n), null);
  assert.equal(perfectPower(2n ** 61n - 1n), null);
});

test('二次ふるい法: 小さな数の道具（平方根・2^24 ごとの桁での余り）', () => {
  const { sqrtModN, primesUpTo, limbsOf, modSmall, powmod } = trendCore(QSID, QS_NAMES);
  const N = 123456789012345678901234567890123n, L = limbsOf(N);
  for (const p of primesUpTo(3000).slice(1)) {
    assert.equal(modSmall(L, p), Number(N % BigInt(p)), String(p));
    // 平方剰余のときだけ平方根を求め、2 乗すると戻る（p ≡ 1 (mod 8) の素数も含む）
    const n = modSmall(L, p);
    if (n === 0 || Number(powmod(BigInt(n), BigInt((p - 1) / 2), BigInt(p))) !== 1) continue;
    const t = sqrtModN(n, p);
    assert.equal((t * t) % p, n, String(p));
  }
});

test('二次ふるい法: 種を決めた N はちょうどその桁数の 2 つの素数の積で、同じ種なら同じ N', () => {
  const { semiprime, seeded, isPrime } = trendCore(QSID, QS_NAMES);
  for (const d of [12, 20, 31, 40]) {
    const s = semiprime(d, seeded(d));
    assert.equal(String(s.N).length, d);
    assert.equal(s.p * s.q, s.N);
    assert.ok(isPrime(s.p) && isPrime(s.q) && s.p < s.q);
    assert.equal(semiprime(d, seeded(d)).N, s.N);
  }
});

test('二次ふるい法: 2 を法とした消去で見つけた行の組は、足すと全部 0 になる', () => {
  const { buildMatrix, elimCols, dependencies, seeded } = trendCore(QSID, QS_NAMES);
  const rand = seeded(3), cols = 40, rels = [];
  for (let i = 0; i < 50; i++) {
    const ex = [];
    for (let j = 0; j < cols; j++) if (rand() < 0.15) ex.push(j, 1 + Math.floor(rand() * 3));
    rels.push({ ex });
  }
  const mx = buildMatrix(rels, cols);
  assert.equal(elimCols(mx, 10), false);
  assert.equal(elimCols(mx, cols), true);
  const deps = dependencies(mx);
  // 行が列より 10 多いので、組は 10 本以上ある
  assert.ok(deps.length >= 10);
  for (const idx of deps) {
    const par = new Array(cols).fill(0);
    for (const i of idx) for (let k = 0; k < rels[i].ex.length; k += 2) par[rels[i].ex[k]] ^= rels[i].ex[k + 1] & 1;
    assert.ok(idx.length > 0 && par.every((v) => v === 0));
  }
});

test('二次ふるい法: 20〜36 桁の 2 つの素数の積を分け、X² ≡ Y² (mod N) になっている', () => {
  const { semiprime, seeded, qsSplit } = trendCore(QSID, QS_NAMES);
  for (const d of [20, 26, 36]) {
    const s = semiprime(d, seeded(100 + d));
    const r = qsSplit(s.N);
    assert.ok(r.d === s.p || r.d === s.q, `${d} 桁`);
    assert.equal((r.sq.X * r.sq.X - r.sq.Y * r.sq.Y) % s.N, 0n);
    // 指数はすべて偶数で、選んだ式は 2 本以上
    assert.ok(r.sq.cnt.every((e) => e % 2 === 0) && r.idx.length >= 2);
    assert.ok(r.st.full.length + r.st.combined.length >= r.st.need);
  }
});

test('二次ふるい法: 多項式ごとの値 Q(x) は、ふるいで印を付けた素数で本当に割り切れる', () => {
  const { semiprime, seeded, qsStart, qsPoly } = trendCore(QSID, QS_NAMES);
  const s = semiprime(30, seeded(9)), st = qsStart(s.N);
  for (let k = 0; k < 5; k++) {
    qsPoly(st);
    const { a, b, c } = st.last.poly;
    // a·Q(x) = (a x + b)² − N
    assert.equal(a * c, b * b - s.N);
    for (let i = 2; i < 60; i++) {
      const x = BigInt(st.R1[i]), Q = (a * x + 2n * b) * x + c;
      assert.equal(Q % st.PB[i], 0n);
    }
  }
  // 集めた式は X² ≡ q² Q(x) (mod N) を満たし、Q(x) は指数の通りに素因数分解されている
  for (const r of st.full.slice(0, 20)) {
    let v = 1n;
    for (let k = 0; k < r.ex.length; k += 2) v *= (r.ex[k] === 0 ? -1n : st.PB[r.ex[k]]) ** BigInt(r.ex[k + 1]);
    assert.equal(v, r.Q);
    assert.equal((r.X * r.X - r.sq * r.sq * r.Q) % s.N, 0n);
  }
});

test('二次ふるい法: ρ 法と割り算で小さな因数を見つける', () => {
  const { rhoStart, rhoSteps, tdStart, tdSteps } = trendCore(QSID, QS_NAMES);
  let st = rhoStart(10403n), d = 0n;
  while (!d) d = rhoSteps(st, 50);
  assert.ok(d === 101n || d === 103n);
  st = rhoStart(1000000016000000063n);
  d = 0n;
  while (!d) d = rhoSteps(st, 5000);
  assert.ok(d === 1000000007n || d === 1000000009n);
  const t = tdStart(1009n * 1000000007n);
  assert.equal(tdSteps(t, 10), 0n);
  assert.equal(tdSteps(t, 1000), 1009n);
});

test('二次ふるい法: 計算量の式の値と、入れ替わる桁数', () => {
  const { log10L, METHODS, crossDigits } = trendCore(QSID, QS_NAMES);
  const f = Object.fromEntries(METHODS.map((m) => [m.id, m.f]));
  // L[1, c] は N^c なので、10 を底とした対数は c × 桁数
  assert.ok(Math.abs(log10L(100, 1, 0.5) - 50) < 1e-9);
  assert.ok(Math.abs(f.td(100) - 50) < 1e-9 && Math.abs(f.rho(100) - 25) < 1e-9);
  // 100 桁の二次ふるい法の式は √(ln N · ln ln N) / ln 10 ≈ 15.37
  assert.ok(Math.abs(f.qs(100) - 15.3695) < 1e-3);
  const a = crossDigits(f.paper, f.td), b = crossDigits(f.paper, f.qs), c = crossDigits(f.nfs, f.qs);
  assert.ok(a > 13000 && a < 14500, String(a));
  assert.ok(b > 1e13 && b < 3e13, String(b));
  assert.ok(c > 100 && c < 150, String(c));
  // 入れ替わった後は大小が逆になる
  assert.ok(f.paper(a * 0.9) > f.td(a * 0.9) && f.paper(a * 1.1) < f.td(a * 1.1));
  // 論文の上限と数体ふるい法は、同じ 1/3 の形なので入れ替わらない
  assert.ok(Number.isNaN(crossDigits(f.paper, f.nfs)));
});

// ---- パーマネントと行列式（VP ≠ VNP） ----
const PDID = 'tr-20261127-permanent-det';
const PD_NAMES = ['NUM', 'BIG', 'counting', 'detBerkowitz', 'countsBerkowitz', 'permRyser', 'countsRyser', 'leibniz', 'detBareiss',
  'allPerms', 'inversions', 'matchings', 'polyaGood', 'polyaAll', 'grenet', 'grenetMatrix', 'grenetCover',
  'berkowitzF64', 'ryserF64', 'runSync', 'seeded', 'factorial', 'lowerLog10'];
function randomIntMatrix(rand, n, lo, hi) {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => BigInt(lo + Math.floor(rand() * (hi - lo + 1)))));
}

test('パーマネントと行列式: 知られた値（1 2 3 / 4 5 6 / 7 8 9 は行列式 0、パーマネント 450。全部 1 のパーマネントは n!）', () => {
  const X = trendCore(PDID, PD_NAMES);
  const A = [[1n, 2n, 3n], [4n, 5n, 6n], [7n, 8n, 9n]];
  assert.equal(X.detBerkowitz(A, X.BIG), 0n);
  assert.equal(X.detBareiss(A), 0n);
  assert.equal(X.permRyser(A, X.BIG), 450n);
  for (let n = 1; n <= 7; n++) {
    const J = Array.from({ length: n }, () => new Array(n).fill(1));
    assert.equal(X.permRyser(J, X.NUM), X.factorial(n));
    assert.equal(X.detBerkowitz(J, X.NUM), n === 1 ? 1 : 0);
  }
  assert.equal(X.detBerkowitz([], X.BIG), 1n);
  assert.equal(X.permRyser([], X.BIG), 1n);
});

test('パーマネントと行列式: Berkowitz・Bareiss・定義どおりの行列式、Ryser と定義どおりのパーマネント、Float64 版が一致する', () => {
  const X = trendCore(PDID, PD_NAMES);
  const rand = X.seeded(11);
  for (let n = 1; n <= 7; n++) {
    for (let t = 0; t < 6; t++) {
      const A = randomIntMatrix(rand, n, -4, 4);
      const pair = X.leibniz(A, X.BIG), d = pair[0], p = pair[1];
      assert.equal(X.detBerkowitz(A, X.BIG), d, `n=${n}`);
      assert.equal(X.detBareiss(A), d, `n=${n}`);
      assert.equal(X.permRyser(A, X.BIG), p, `n=${n}`);
      const F = A.map((r) => r.map(Number));
      assert.equal(X.runSync(X.berkowitzF64(F)), Number(d), `n=${n}`);
      assert.equal(X.runSync(X.ryserF64(F, 3)), Number(p), `n=${n}`);
    }
  }
  // 先頭に 0 があって行を入れ替える場合
  const Z = [[0n, 2n, 1n], [0n, 0n, 3n], [5n, 1n, 4n]];
  assert.equal(X.detBareiss(Z), X.leibniz(Z, X.BIG)[0]);
});

test('パーマネントと行列式: 数える入れ物で数えた回数が式と同じ', () => {
  const X = trendCore(PDID, PD_NAMES);
  for (let n = 1; n <= 8; n++) {
    const J = Array.from({ length: n }, () => new Array(n).fill(1));
    let R = X.counting();
    X.detBerkowitz(J, R);
    const b = X.countsBerkowitz(n);
    assert.deepEqual([R.c.add, R.c.mul], [b.add, b.mul], `Berkowitz n=${n}`);
    R = X.counting();
    X.permRyser(J, R);
    const r = X.countsRyser(n);
    assert.deepEqual([R.c.add, R.c.mul], [r.add, r.mul], `Ryser n=${n}`);
    R = X.counting();
    X.leibniz(J, R);
    const f = X.factorial(n);
    assert.deepEqual([R.c.add, R.c.mul], [2 * (f - 1), f * (n - 1)], `定義どおり n=${n}`);
  }
  // Berkowitz はおよそ n⁴/2、Ryser は (2ⁿ − 1)·2n
  const b30 = X.countsBerkowitz(30);
  assert.ok(Math.abs((b30.add + b30.mul) / (30 ** 4 / 2) - 1) < 0.15);
  const r20 = X.countsRyser(20);
  assert.equal(r20.add + r20.mul, (2 ** 20 - 1) * 40);
  // 下限の形 2^((log₂ n)^(4/3)) は n = 2^64 で n⁴ と等しくなる
  assert.ok(Math.abs(X.lowerLog10(2 ** 64) - 4 * 64 * Math.log10(2)) < 1e-6);
});

test('完全マッチング: 偶数 + 奇数がパーマネント、偶数 − 奇数が行列式', () => {
  const X = trendCore(PDID, PD_NAMES);
  const A = [[1, 1, 0, 1], [1, 1, 1, 0], [0, 1, 1, 1], [1, 0, 1, 1]];
  const m = X.matchings(A), odd = m.filter((x) => x.odd).length, even = m.length - odd;
  assert.deepEqual([even, odd], [3, 6]);
  const pair = X.leibniz(A, X.NUM);
  assert.deepEqual([pair[0], pair[1]], [even - odd, even + odd]);
  assert.equal(X.allPerms(5).length, 120);
  assert.equal(X.inversions([2, 1, 0]), 3);
  assert.equal(X.matchings([[1, 0], [0, 0]]).length, 0);
});

test('符号の付け替え: 2×2 は合わせられるが、3×3 は 512 通りのどれでも 5 個まで', () => {
  const X = trendCore(PDID, PD_NAMES);
  const h2 = X.polyaAll(2);
  assert.equal(h2.reduce((a, b) => a + b, 0), 16);
  assert.ok(h2[2] > 0);
  assert.equal(X.polyaGood([[1, -1], [1, 1]]), 2);
  const h3 = X.polyaAll(3);
  assert.equal(h3.reduce((a, b) => a + b, 0), 512);
  assert.equal(h3[6], 0);
  assert.ok(h3[5] > 0);
  // 6 個の項の符号の積はいつも −1 なので、合う数はいつも奇数
  for (let k = 0; k <= 6; k += 2) assert.equal(h3[k], 0, `k=${k}`);
});

test('Grenet の作り方: 2ⁿ − 1 行の行列式がパーマネントと一致し、道 1 本が置換行列 1 つになる', () => {
  const X = trendCore(PDID, PD_NAMES);
  const rand = X.seeded(5);
  for (let n = 1; n <= 5; n++) {
    const g = X.grenet(n);
    assert.equal(g.size, 2 ** n - 1);
    assert.equal(g.cells.length, n * 2 ** (n - 1) + 2 ** n - 2);
    const seen = new Set(g.cells.map((e) => e.r * 64 + e.c));
    assert.equal(seen.size, g.cells.length, '同じマスに 2 つ入れない');
    for (let t = 0; t < 4; t++) {
      const A = randomIntMatrix(rand, n, -3, 3);
      assert.equal(X.detBareiss(X.grenetMatrix(g, A, X.BIG)), X.permRyser(A, X.BIG), `n=${n}`);
    }
    if (n <= 4) {
      for (const p of X.allPerms(n)) {
        const cover = X.grenetCover(g, p);
        assert.equal(cover.length, g.size);
        assert.equal(new Set(cover.map((c) => c[0])).size, g.size);
        assert.equal(new Set(cover.map((c) => c[1])).size, g.size);
        for (const [r, c] of cover) assert.ok(seen.has(r * 64 + c), '使う成分は 0 でない');
      }
    }
  }
});

// ---- Adaptive Dark Mode（明るさだけ反転して自動で暗くする） ----
const ADID = 'tr-20261127-adaptive-dark';
const AD_NAMES = ['parseColor', 'toHex', 'toCss', 'luma', 'contrast', 'over', 'average', 'setLuma', 'invertLuma', 'isLight',
  'lumaMatrix', 'invertHueMatrix', 'applyMatrix', 'invertHue', 'fitContrast', 'adaptBackground', 'adaptText', 'adaptLine',
  'classifyPixels', 'lightShare', 'mapColors', 'colorsIn', 'oklch', 'rgba'];
const rgbOf = (c) => [c.r, c.g, c.b, c.a];

test('色の読み取り: getComputedStyle の形と #rrggbb と transparent を読む', () => {
  const X = trendCore(ADID, AD_NAMES);
  assert.deepEqual(rgbOf(X.parseColor('rgb(255, 0, 51)')), [1, 0, 0.2, 1]);
  assert.deepEqual(rgbOf(X.parseColor('rgba(0, 0, 0, 0.5)')), [0, 0, 0, 0.5]);
  assert.deepEqual(rgbOf(X.parseColor('rgb(255 255 255 / 25%)')), [1, 1, 1, 0.25]);
  assert.deepEqual(rgbOf(X.parseColor('color(srgb 0.5 0.25 1)')), [0.5, 0.25, 1, 1]);
  assert.equal(X.toHex(X.parseColor('#2563eb')), '#2563eb');
  assert.equal(X.parseColor('transparent').a, 0);
  assert.equal(X.parseColor('none'), null);
  assert.equal(X.parseColor('url(#a)'), null);
  assert.equal(X.toCss(X.rgba(1, 0, 0, 0.5)), 'rgb(255 0 0 / 0.5)');
});

test('コントラスト比: 白と黒で 21、同じ色で 1、#767676 と白で 4.54', () => {
  const X = trendCore(ADID, AD_NAMES);
  const W = X.rgba(1, 1, 1), K = X.rgba(0, 0, 0);
  assert.ok(near(X.contrast(W, K), 21, 1e-9));
  assert.ok(near(X.contrast(K, W), 21, 1e-9));
  assert.ok(near(X.contrast(W, W), 1, 1e-12));
  // #767676 は白に対して 4.54:1（4.5:1 にぎりぎり届く灰色として知られる値）
  assert.ok(near(X.contrast(X.parseColor('#767676'), W), 4.54, 0.01));
  // 半分透明な黒を白に重ねると (0.5, 0.5, 0.5)
  assert.deepEqual(rgbOf(X.over(X.rgba(0, 0, 0, 0.5), W)), [0.5, 0.5, 0.5, 1]);
});

test('明るさだけの反転: 白は 0.08、黒は 0.92 になり、色の成分の向きは変わらない', () => {
  const X = trendCore(ADID, AD_NAMES);
  assert.ok(near(X.luma(X.invertLuma(X.rgba(1, 1, 1))), 0.08, 1e-12));
  assert.ok(near(X.luma(X.invertLuma(X.rgba(0, 0, 0))), 0.92, 1e-12));
  for (const hex of ['#f2c200', '#e6f4ff', '#d0342c', '#2e7d32', '#2563eb', '#fff8d6', '#808080']) {
    const c = X.parseColor(hex), t = X.invertLuma(c), y = X.luma(c);
    // 明るさは 0.92 − 0.84 Y′ になる
    assert.ok(near(X.luma(t), 0.92 - 0.84 * y, 1e-9), hex);
    // 0〜1 に収まる
    for (const v of rgbOf(t)) assert.ok(v >= 0 && v <= 1, hex);
    // 色の成分 (R − Y′, G − Y′, B − Y′) は同じ向きで、長さだけが縮む（k は 0〜1）
    const d0 = [c.r - y, c.g - y, c.b - y], ty = X.luma(t), d1 = [t.r - ty, t.g - ty, t.b - ty];
    const len = Math.hypot(...d0);
    if (len > 1e-9) {
      const k = (d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2]) / (len * len);
      assert.ok(k > -1e-9 && k <= 1 + 1e-9, hex);
      for (let i = 0; i < 3; i++) assert.ok(near(d1[i], k * d0[i], 1e-9), hex);
    }
  }
  // 明るい色だけを明るい背景とみなす（しきい値 0.55）
  assert.equal(X.isLight(X.parseColor('#ffffff')), true);
  assert.equal(X.isLight(X.parseColor('#1f3a5f')), false);
  assert.equal(X.adaptBackground(X.parseColor('#1f3a5f')).why, '暗い背景なのでそのまま');
});

test('行列: 明るさだけの反転は行列を掛けた値と同じ。単純な反転の行列とほぼ同じ形', () => {
  const X = trendCore(ADID, AD_NAMES);
  const M = X.lumaMatrix();
  // はみ出さない色では、行列の計算と setLuma の計算が一致する
  for (const c of [X.rgba(0.5, 0.5, 0.5), X.rgba(0.55, 0.5, 0.45), X.rgba(1, 1, 1), X.rgba(0, 0, 0)]) {
    const a = X.applyMatrix(M, c), b = X.invertLuma(c);
    for (let i = 0; i < 3; i++) assert.ok(near(rgbOf(a)[i], rgbOf(b)[i], 1e-9));
  }
  // invert(1) hue-rotate(180deg): 白は黒に、黒は白に、灰色は反対の灰色になる
  assert.deepEqual(rgbOf(X.invertHue(X.rgba(1, 1, 1))).map((v) => Math.round(v * 1000)), [0, 0, 0, 1000]);
  assert.deepEqual(rgbOf(X.invertHue(X.rgba(0, 0, 0))).map((v) => Math.round(v * 1000)), [1000, 1000, 1000, 1000]);
  const g = X.invertHue(X.rgba(0.3, 0.3, 0.3));
  for (const v of [g.r, g.g, g.b]) assert.ok(near(v, 0.7, 1e-9));
  // 範囲を 0〜1 にした行列と、単純な反転の行列は、どの成分も 0.005 以内
  const Z = X.lumaMatrix(0, 1), I = X.invertHueMatrix(180);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) assert.ok(Math.abs(Z[i][j] - I[i][j]) < 0.005, i + ',' + j);
});

test('文字の色: 足りるときは変えず、足りないときは反転し、それでも足りなければ 4.5:1 まで動かす', () => {
  const X = trendCore(ADID, AD_NAMES);
  const dark = X.invertLuma(X.rgba(1, 1, 1));
  const white = X.rgba(1, 1, 1);
  const keep = X.adaptText(white, X.parseColor('#1f3a5f'), 4.5);
  assert.equal(keep.to.r, 1);
  assert.ok(keep.why.startsWith('そのまま'));
  for (const hex of ['#000000', '#1b2733', '#d0342c', '#2e7d32', '#2563eb', '#5c4a00', '#767676']) {
    const c = X.parseColor(hex), r = X.adaptText(c, dark, 4.5);
    assert.ok(X.contrast(r.to, dark) >= 4.5 - 1e-9, hex);
  }
  // fitContrast は、足りる中でいちばん元に近い明るさを選ぶ（少しでも暗くすると足りない）
  const bg = X.parseColor('#20252c'), fg = X.parseColor('#3a5a8a');
  const f = X.fitContrast(fg, bg, 4.5);
  assert.ok(X.contrast(f, bg) >= 4.5 - 1e-9);
  assert.ok(X.contrast(X.setLuma(f, X.luma(f) - 0.01), bg) < 4.5);
  // 明るい背景の上では、暗い方へ動かす
  const f2 = X.fitContrast(X.parseColor('#9aa4b0'), white, 4.5);
  assert.ok(X.contrast(f2, white) >= 4.5 - 1e-9);
  assert.ok(X.luma(f2) < X.luma(X.parseColor('#9aa4b0')));
  // 枠の線: 明るい線は反転、暗い線でも差が残ればそのまま
  assert.equal(X.adaptLine(X.parseColor('#e3e6ea'), white, dark).why, '明るい線なので明るさを反転');
  assert.equal(X.adaptLine(X.parseColor('#2563eb'), white, dark).why, '暗い線で、背景との差が残るのでそのまま');
});

test('画像の判定: 白黒のロゴ・写真・透明な画像を見分ける', () => {
  const X = trendCore(ADID, AD_NAMES);
  const img = (n, fn) => {
    const d = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) d.set(fn(i), i * 4);
    return d;
  };
  // 白い地に黒い印（端に少しだけ中間の灰色）
  const logo = img(1000, (i) => (i < 300 ? [17, 17, 17, 255] : i < 340 ? [128, 128, 128, 255] : [255, 255, 255, 255]));
  assert.equal(X.classifyPixels(logo).kind, 'logo');
  // 色の付いた画素が多いもの
  const photo = img(1000, (i) => [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255]);
  assert.equal(X.classifyPixels(photo).kind, 'photo');
  // 灰色でも中間の明るさばかりなら写真（白黒の写真）
  const grayPhoto = img(1000, (i) => {
    const v = 40 + (i % 180);
    return [v, v, v, 255];
  });
  assert.equal(X.classifyPixels(grayPhoto).kind, 'photo');
  // 透明な地に黒い印だけでもロゴ
  const clear = img(1000, (i) => (i < 200 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  assert.equal(X.classifyPixels(clear).kind, 'logo');
  assert.equal(X.classifyPixels(img(10, () => [0, 0, 0, 0])).kind, 'empty');
  // 真っ白なだけの画像は反転しない
  assert.equal(X.classifyPixels(img(100, () => [255, 255, 255, 255])).kind, 'photo');
});

test('ページの判定とグラデーション: 明るい所が半分以上なら明るいページ。色の点だけ置き換える', () => {
  const X = trendCore(ADID, AD_NAMES);
  const W = X.rgba(1, 1, 1), K = X.rgba(0.1, 0.1, 0.1);
  assert.equal(X.lightShare([W, W, K]).light, true);
  assert.equal(X.lightShare([W, K, K]).light, false);
  assert.equal(X.lightShare([X.rgba(1, 1, 1, 0)]).n, 0);
  const g = 'linear-gradient(135deg, rgb(230, 244, 255) 0%, rgba(31, 58, 95, 0.5) 100%)';
  assert.equal(X.colorsIn(g).length, 2);
  const out = X.mapColors(g, (c) => X.adaptBackground(c).to);
  assert.ok(out.startsWith('linear-gradient(135deg, #'));
  assert.ok(out.includes('rgb(31 58 95 / 0.5) 100%'), '暗い色の点はそのまま');
  assert.deepEqual(rgbOf(X.average([X.rgba(1, 0, 0, 1), X.rgba(0, 0, 1, 1)])), [0.5, 0, 0.5, 1]);
  // 色合いの角度: 灰色は彩度がほぼ 0、黄色は 90° あたり
  assert.ok(X.oklch(X.rgba(0.5, 0.5, 0.5)).C < 1e-6);
  assert.ok(Math.abs(X.oklch(X.parseColor('#f2c200')).h - 92) < 10);
});

// ---- 詐欺メールの見えない文字（tr-20261127-invisible-chars） ----
const INVIS = 'tr-20261127-invisible-chars';

test('見えない文字: 文字参照を 1 枚ずつはがし、2 枚目が要れば二重の符号化', () => {
  const { decodeOnce, peel, isNested, findHidden } = trendCore(INVIS, ['decodeOnce', 'peel', 'isNested', 'findHidden']);
  assert.equal(decodeOnce('営&#xfeff;業&#8205;所'), '営\uFEFF業\u200D所');
  assert.equal(decodeOnce('&amp;#x200b;'), '&#x200b;');
  assert.equal(decodeOnce('&ZeroWidthSpace;&shy;&unknown;&amp'), '\u200B\u00AD&unknown;&amp');
  assert.equal(decodeOnce('&#0;&#x110000;&#xD800;'), '\uFFFD\uFFFD\uFFFD');
  assert.equal(Array.from(peel('&amp;amp;#x200b;')).join('|'), '&amp;amp;#x200b;|&amp;#x200b;|&#x200b;|\u200B');
  assert.equal(peel('ふつうの文').length, 1);
  assert.equal(isNested('a&#x200b;b'), false);
  assert.equal(isNested('a&amp;#x200b;b'), true);
  assert.equal(isNested('?from=mail&amp;id=27'), false);
  // 見えない文字が出た層で止める
  const f = findHidden('パス&amp;#x200b;ワード', 'article');
  assert.equal(f.hit, true);
  assert.equal(f.depth, 2);
  assert.equal(findHidden('ふつう', 'article').hit, false);
});

test('見えない文字: 種類と、絵文字・漢字の異体字として残す文字', () => {
  const { invisInfo, hiddenIn, stripInvisible } = trendCore(INVIS, ['invisInfo', 'hiddenIn', 'stripInvisible']);
  assert.equal(invisInfo(0x41), null);
  assert.equal(invisInfo(0x2800), null);   // 点字の空白は既定で無視する文字ではない
  assert.equal(invisInfo(0x3000), null);
  assert.equal(invisInfo(0x200B).short, 'ZWSP');
  assert.equal(invisInfo(0x202E).kind, 'bidi');
  assert.equal(invisInfo(0xFE0F).short, 'VS16');
  assert.equal(invisInfo(0xE0100).short, 'VS17');
  assert.equal(invisInfo(0xE0041).short, 'A');
  assert.equal(invisInfo(0x3164).kind, 'fill');
  assert.equal(invisInfo(0x00AD).short, 'SHY');
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const flag = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
  const s = '営\u200B業所' + family + '❤\uFE0F' + flag + '葛\u{E0100}';
  assert.equal(hiddenIn(s, 'diAll').length, 1 + 2 + 1 + 6 + 1);
  assert.equal(hiddenIn(s, 'di').length, 1);
  assert.equal(hiddenIn(s, 'article').length, 3);   // 記事の範囲は家族の絵文字の ZWJ にも当たる
  assert.equal(stripInvisible(s), '営業所' + family + '❤\uFE0F' + flag + '葛\u{E0100}');
  assert.equal(stripInvisible('a\u00ADb\u3164c\uFFA0'), 'abc');
  // 肌の色の付いた絵文字の ZWJ と、数字の後の異体字セレクタも残す
  assert.equal(hiddenIn('\u{1F469}\u{1F3FD}\u200D\u{1F4BB} 1\uFE0F⃣', 'di').length, 0);
  // 文字の間の ZWJ と、旗の無いタグ文字は残さない
  assert.equal(hiddenIn('あ\u200Dい\u{E0041}', 'di').length, 2);
});

test('見えない文字: 画面の並び順・正規化・タグ文字', () => {
  const { visualOrder, normalizeText, tagText, toTags } = trendCore(INVIS, ['visualOrder', 'normalizeText', 'tagText', 'toTags']);
  assert.equal(visualOrder('請求書_\u202Efdp.exe'), '請求書_exe.pdf');
  assert.equal(visualOrder('a\u202Ecba\u202Cd'), 'aabcd');
  assert.equal(visualOrder('\u202Eルーモトナミ'), 'ミナトモール');
  assert.equal(visualOrder('x\u202Ea\u{1F468}\u200D\u{1F469}b'), 'xb\u{1F468}\u200D\u{1F469}a');   // 絵文字の合成は崩さない
  assert.equal(visualOrder('上\u202Eba\n下'), '上ab\n下');   // 改行で区間が終わる
  assert.equal(normalizeText('\u202Eルーモトナミ'), 'ミナトモール');
  assert.equal(normalizeText('ﾊﾙｶｾﾞ銀行'), 'ハルカゼ銀行');
  assert.equal(normalizeText('配送営&#xfeff;業所&amp;#x200d;'), '配送営業所');
  assert.equal(normalizeText('Ｍｉｎａｔｏ'), 'Minato');
  assert.equal(Array.from(tagText('ok' + toTags('safe') + '!' + toTags('x'))).join('|'), 'safe|x');
  assert.equal(tagText('\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}').length, 0);
});

test('見えない文字: URL を分解してドメインを取り出す', () => {
  const { splitUrl, underDomain, impersonated } = trendCore(INVIS, ['splitUrl', 'underDomain', 'impersonated']);
  const p1 = splitUrl('https://parcel-redeliver.test/18HMSa.minatomall.example');
  assert.equal(p1.host, 'parcel-redeliver.test');
  assert.equal(p1.rest, '/18HMSa.minatomall.example');
  const p2 = splitUrl('https://harukaze-bank.example@login-check.test/reset');
  assert.equal(p2.user, 'harukaze-bank.example');
  assert.equal(p2.host, 'login-check.test');
  const p3 = splitUrl('HTTPS:\\\\Yamabiko-Unyu.example.parcel-check.test:8443\\redelivery?x=1');
  assert.equal(p3.scheme, 'https');
  assert.equal(p3.host, 'yamabiko-unyu.example.parcel-check.test');
  assert.equal(p3.port, '8443');
  assert.equal(p3.rest, '\\redelivery?x=1');
  assert.equal(splitUrl('https://a.example#x@b.test').host, 'a.example');
  assert.equal(splitUrl('https://a.example/x@b.test').host, 'a.example');
  assert.equal(splitUrl('https://u:p@a@b.test/').host, 'b.test');
  assert.equal(splitUrl('mailto:x@y.test').host, '');
  assert.equal(splitUrl('こんにちは'), null);
  assert.ok(underDomain('www.minatomall.example', 'minatomall.example'));
  assert.ok(underDomain('minatomall.example', 'minatomall.example'));
  assert.ok(!underDomain('minatomall.example.parcel-check.test', 'minatomall.example'));
  assert.ok(!underDomain('evilminatomall.example', 'minatomall.example'));
  assert.equal(impersonated('ミナトモール', ['https://parcel-redeliver.test/minatomall.example']).length, 1);
  assert.equal(impersonated('ミナトモール', ['https://www.minatomall.example/sale']).length, 0);
  assert.equal(impersonated('ミナトモール', []).length, 0);   // リンクが無いメールは記事の決まりでは調べない
});

test('見えない文字: 5 通の判定（詐欺の 4 通は怪しい、本物は問題なし）', () => {
  const { sampleMails, judgeMail } = trendCore(INVIS, ['sampleMails', 'judgeMail']);
  const rs = Array.from(sampleMails(), (m) => judgeMail(m));
  assert.equal(rs.map((r) => r.suspicious).join(','), 'true,true,true,true,false');
  const [a, b, c, d, e] = rs;
  assert.equal([a.from.hit, a.subject.hit, a.nested.html, a.brands.length].join(','), 'false,true,false,1');
  assert.equal([b.from.hit, b.subject.hit, b.nested.html, b.brands.length].join(','), 'true,true,false,1');
  assert.equal([c.from.hit, c.subject.hit, c.nested.html, c.brands.length].join(','), 'false,false,true,1');   // ソフトハイフンは記事の範囲の外
  assert.equal([d.from.hit, d.subject.hit, d.nested.html, d.brands.length, d.tags.length].join(','), 'false,false,false,1,1');
  assert.equal([e.from.hit, e.subject.hit, e.nested.html, e.named.length, e.brands.length].join(','), 'false,false,false,1,0');
  // 単語の検索: 元の文字列では当たらず、正規化すると当たる
  const word = (r, w) => r.words.find((x) => x.w === w);
  assert.equal([word(a, '営業所').raw, word(a, '営業所').norm].join(','), 'false,true');
  assert.equal([word(b, 'ミナトモール').raw, word(b, 'ミナトモール').norm].join(','), 'false,true');
  assert.equal([word(c, 'パスワード').raw, word(c, 'パスワード').norm, word(c, 'ハルカゼ銀行').norm].join(','), 'false,true,true');
  assert.equal([word(d, '還付金').raw].join(','), 'true');
  // 本物のメールの絵文字は数えるが、残す文字なので di には入らない
  assert.equal([e.count.article, e.count.diAll, e.count.di].join(','), '2,3,0');
  assert.ok(d.count.diAll > 60 && d.count.article === 0);
  assert.match(d.tags[0], /^AI assistant: /);
});

const BOUNCE = 'tr-20261128-bounce-market';

test('玉の市場: LMSR の値段と代金（和は 1、左右 1 株ずつでちょうど 1 点、胴元の損は b·ln 2 まで）', () => {
  const { lmsrCost, priceL, buyCost } = trendCore(BOUNCE, ['lmsrCost', 'priceL', 'buyCost']);
  assert.equal(priceL(0, 0, 4), 0.5);
  assert.ok(near(priceL(3, 1, 4) + priceL(1, 3, 4), 1, 1e-12));
  assert.ok(near(buyCost(0, 0, 4, 'L', 1), 4 * Math.log((Math.exp(0.25) + 1) / 2), 1e-12));
  assert.ok(near(buyCost(0, 0, 4, 'L', 1) + buyCost(1, 0, 4, 'R', 1), 1, 1e-12));
  assert.ok(near(buyCost(2, 5, 4, 'L', 3), lmsrCost(5, 5, 4) - lmsrCost(2, 5, 4), 1e-12));
  assert.ok(priceL(1, 0, 4) > 0.5 && priceL(0, 1, 4) < 0.5);
  // 大きな数でもあふれない
  assert.ok(Number.isFinite(lmsrCost(5000, 0, 4)) && near(priceL(5000, 0, 4), 1));
  // どんな順に買われても、胴元の損（払う最大の点数 − 受け取った代金）は b·ln 2 を超えない
  for (const pattern of ['LLLLLLLLLLLLLLLLLLLL', 'LRLRRRLLRLRRRRLLLRLR', 'RRRRRRRRRRLLLLLLLLLLL']) {
    let qL = 0, qR = 0, got = 0;
    for (const side of pattern) {
      got += buyCost(qL, qR, 4, side, 1);
      if (side === 'L') qL++; else qR++;
    }
    assert.ok(Math.max(qL, qR) - got <= 4 * Math.LN2 + 1e-9, pattern);
  }
});

test('玉の市場: 同じ開始位置なら同じ道、10⁻⁹ px ずらすと多くの玉で着く位置が変わる', () => {
  const { makeBoard, makeBall, runToEnd, startOf } = trendCore(BOUNCE, ['makeBoard', 'makeBall', 'runToEnd', 'startOf']);
  const B = makeBoard();
  // 壁とピンのすき間、ピンどうしのすき間は玉の直径より広い（挟まらない）
  for (const row of B.rows) {
    assert.ok(row.xs[0] - B.P > 2 * B.R && B.W - row.xs[row.xs.length - 1] - B.P > 2 * B.R);
    for (let i = 1; i < row.xs.length; i++) assert.ok(row.xs[i] - row.xs[i - 1] - 2 * B.P > 2 * B.R);
  }
  let moved = 0;
  for (let i = 1; i <= 40; i++) {
    const x = startOf(B, i);
    assert.ok(x > B.W / 2 - 40 && x < B.W / 2 + 40);
    const a = runToEnd(B, makeBall(B, x)), b = runToEnd(B, makeBall(B, x));
    assert.equal([a.x, a.t, a.side, a.hits].join(','), [b.x, b.t, b.side, b.hits].join(','));
    assert.ok(a.t < B.LIMIT && a.x >= B.R && a.x <= B.W - B.R);
    assert.equal(a.side, a.x < B.W / 2 ? 'L' : 'R');
    const c = runToEnd(B, makeBall(B, x + 1e-9));
    if (Math.abs(c.x - a.x) > 1) moved++;
  }
  assert.equal(moved, 28);
});

test('玉の市場: 誤差 0 の雲は本物と同じ側だけ、AI の決まり', () => {
  const { makeBoard, makeBall, runToEnd, cloudOf, startOf, aiChoice } = trendCore(BOUNCE, ['makeBoard', 'makeBall', 'runToEnd', 'cloudOf', 'startOf', 'aiChoice']);
  const B = makeBoard();
  for (let i = 1; i <= 5; i++) {
    const s = makeBall(B, startOf(B, i));
    const side = runToEnd(B, s).side;
    const c = cloudOf(B, s, 6, 0, 1, 3);
    assert.equal(c.pL, side === 'L' ? 1 : 0);
    assert.equal(c.paths.length, 6);
  }
  assert.equal(aiChoice('cheap', { pL: 0.2 }, 0), 'L');
  assert.equal(aiChoice('cheap', { pL: 0.8 }, 0), 'R');
  assert.equal(aiChoice('cheap', { pL: 0.2 }, 0.9), '');
  assert.equal(aiChoice('pos', { off: -10, pL: 0.5 }, 0), 'L');
  assert.equal(aiChoice('pos', { off: -10, pL: 0.9 }, 0), '');
  assert.equal(aiChoice('pos', { off: 3, pL: 0.5 }, 0), '');
  assert.equal(aiChoice('trend', { pL: 0.6, dP: 0.05 }, 0), 'L');
  assert.equal(aiChoice('trend', { pL: 0.4, dP: -0.05 }, 0), 'R');
  assert.equal(aiChoice('cloud', { pL: 0.5, cloudP: 0.8 }, 0.99), 'L');
  assert.equal(aiChoice('cloud', { pL: 0.5, cloudP: 0.2 }, 0.99), 'R');
  assert.equal(aiChoice('cloud', { pL: 0.5, cloudP: 0.55 }, 0), '');
});

test('玉の市場: 1 回の勝負は種で決まり、点数は胴元と参加者の間で増えも減りもしない', () => {
  const { makeBoard, playRound, makeRound, roundBuy, roundStep, summarize } = trendCore(BOUNCE, ['makeBoard', 'playRound', 'makeRound', 'roundBuy', 'roundStep', 'summarize']);
  const B = makeBoard();
  const mk = () => [{ id: 'pos', rule: 'pos', bal: 100 }, { id: 'cheap', rule: 'cheap', bal: 100 }, { id: 'trend', rule: 'trend', bal: 100 }, { id: 'rand', rule: 'rand', bal: 100 }];
  const t1 = mk(), t2 = mk();
  const a = playRound(B, { seed: 7, sigma: 0.5, traders: t1, cloudN: 8, cloudEvery: false });
  const b = playRound(B, { seed: 7, sigma: 0.5, traders: t2, cloudN: 8, cloudEvery: false });
  assert.equal([a.side, a.closeP, a.closeCloud, a.maker, a.t].join(','), [b.side, b.closeP, b.closeCloud, b.maker, b.t].join(','));
  assert.ok(a.closeT > 0 && a.closeT < a.t);
  const sumProfit = Object.values(a.profit).reduce((x, y) => x + y, 0);
  assert.ok(near(sumProfit + a.maker, 0, 1e-9));
  assert.ok(near(t1.reduce((x, t) => x + t.bal, 0) + a.maker, 400, 1e-9));
  // 締め切った後は買えない。残高が足りなくても買えない
  const R = makeRound(B, { seed: 7, startX: 180.3, sigma: 0.5, traders: [{ id: 'me', rule: '', bal: 10 }, { id: 'poor', rule: '', bal: 0.1 }], cloudN: 4, cloudEvery: false });
  const [me, poor] = R.traders;
  assert.ok(roundBuy(R, me, 'L', 1) > 0.5);
  assert.equal(roundBuy(R, poor, 'R', 1), 0);
  assert.equal([R.qL, R.qR, R.hold.me.L, R.hold.poor.R].join(','), '1,0,1,0');
  while (R.open) roundStep(R);
  assert.equal(roundBuy(R, me, 'L', 1), 0);
  while (R.phase !== 'done') roundStep(R);
  assert.ok(near(me.bal, 10 - R.hold.me.paid + R.hold.me[R.side], 1e-12));
  // まとめ
  const S = summarize([
    { side: 'L', closeP: 0.8, closeCloud: 1, startLeft: true, maker: -1, profit: { x: 1 } },
    { side: 'R', closeP: 0.3, closeCloud: 0, startLeft: true, maker: 0.5, profit: { x: -0.5 } },
  ]);
  assert.ok(near(S.brierM, 0.065, 1e-12) && S.brierC === 0);
  assert.equal([S.n, S.left, S.startSide, S.maker, S.profit.x].join(','), '2,1,1,-0.5,0.5');
  assert.equal([S.binsM[8].join(' '), S.binsM[3].join(' '), S.binsC[9].join(' '), S.binsC[0].join(' ')].join(','), '1 0.8 1,1 0.3 0,1 1 1,1 0 0');
});

// ---- 銅版画風の地図（tr-20261128-engraved-atlas） ----
const ATLAS = 'tr-20261128-engraved-atlas';

test('地図: 距離場（Felzenszwalb の方法）は、総当たりで求めた最短の距離の 2 乗と一致する', () => {
  const { edt2d, rng } = trendCore(ATLAS, ['edt2d', 'rng']);
  const r = rng(5);
  for (const [W, H, p] of [[17, 11, 0.08], [9, 23, 0.3], [30, 30, 0.02]]) {
    const mask = new Uint8Array(W * H);
    for (let k = 0; k < mask.length; k++) mask[k] = r() < p ? 1 : 0;
    mask[3] = 1;
    const D = edt2d(mask, W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let best = Infinity;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) best = Math.min(best, (x - i) ** 2 + (y - j) ** 2);
      assert.equal(D[j * W + i], best, `${W}x${H} (${i},${j})`);
    }
  }
});

test('地図: 岸からの符号付きの距離は、円い島で本当の距離と 0.35 マス以内、陸は正で海は負', () => {
  const { signedDistance, bil } = trendCore(ATLAS, ['signedDistance', 'bil']);
  const W = 60, H = 40, cx = 30, cy = 20, R = 9.3;
  const h = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) h[j * W + i] = (R - Math.hypot(i - cx, j - cy)) / R;
  const { sd, FW, FH } = signedDistance(h, W, H, 3);
  for (const [x, y] of [[30, 20], [33, 25], [18, 20], [45, 31], [5, 5], [39.5, 20], [30, 8]]) {
    const want = R - Math.hypot(x - cx, y - cy);
    const got = bil(sd, FW, FH, (x + 0.5) * 3 - 0.5, (y + 0.5) * 3 - 0.5);
    assert.ok(Math.abs(got - want) < 0.35, `(${x},${y}) ${got} と ${want}`);
    assert.equal(Math.sign(got), Math.sign(want));
  }
});

test('地図: 窪地を埋めると、どの陸のマスからも流れをたどって海へ出られる（陸の中の窪みがあっても）', () => {
  const { makeIsland, priorityFlood, flowDown, flowAccum } = trendCore(ATLAS, ['makeIsland', 'priorityFlood', 'flowDown', 'flowAccum']);
  const W = 90, H = 60;
  const h = makeIsland(4, W, H);
  // 陸の真ん中に、まわりより低い窪みを掘る（海より高いまま）
  let pit = -1, hi = 0;
  for (let k = 0; k < h.length; k++) if (h[k] > hi) { hi = h[k]; pit = k; }
  h[pit] = 0.01;
  const f = priorityFlood(h, W, H, 1e-6);
  const down = flowDown(f, h, W, H);
  const acc = flowAccum(f, down, h);
  let land = 0, outflow = 0;
  for (let k = 0; k < h.length; k++) {
    assert.ok(f[k] >= h[k]);
    if (h[k] <= 0) continue;
    land++;
    let c = k, steps = 0;
    while (h[c] > 0) {
      assert.ok(down[c] >= 0, '流れる先がない陸のマス');
      assert.ok(f[down[c]] < f[c], '流れる先が低くない');
      c = down[c];
      assert.ok(++steps < W * H);
    }
    if (h[down[k]] <= 0) outflow += acc[k];
  }
  assert.ok(land > 300);
  assert.equal(pit >= 0 && f[pit] > h[pit], true, '窪みが埋まっていない');
  assert.equal(outflow, land, '海へ出た水の量の合計が陸のマスの数と違う');
});

test('地図: 川の線は流れる先をたどり、合流した所か海に出た所で止まる', () => {
  const { makeIsland, priorityFlood, flowDown, flowAccum, riverChains } = trendCore(ATLAS, ['makeIsland', 'priorityFlood', 'flowDown', 'flowAccum', 'riverChains']);
  const W = 150, H = 100, h = makeIsland(2, W, H);
  const f = priorityFlood(h, W, H, 1e-6), down = flowDown(f, h, W, H), acc = flowAccum(f, down, h);
  const ch = riverChains(down, acc, h, W, 40);
  assert.ok(ch.length >= 3);
  const used = new Set();
  for (const c of ch) {
    for (let n = 0; n + 1 < c.length; n++) assert.equal(c[n + 1], down[c[n]]);
    const end = c[c.length - 1];
    assert.ok(h[end] <= 0 || used.has(end), '川の終わりが海でも合流でもない');
    for (const k of c.slice(0, -1)) { assert.ok(!used.has(k), '同じマスを 2 本の川が通る'); used.add(k); }
  }
});

test('地図: 島の番号は大きい島から付き、斜めに接しただけのマスは別の島になる', () => {
  const { labelIslands, nearestLabel } = trendCore(ATLAS, ['labelIslands', 'nearestLabel']);
  const rows = [
    '##....',
    '##.###',
    '..####',
    '#.....',
  ];
  const W = 6, H = 4, land = new Uint8Array(W * H);
  rows.forEach((s, j) => [...s].forEach((c, i) => { land[j * W + i] = c === '#' ? 1 : 0; }));
  const L = labelIslands(land, W, H);
  assert.equal(L.count, 3);
  assert.deepEqual([...L.sizes], [7, 4, 1]);
  assert.equal(L.lab[1 * W + 4], 1);
  assert.equal(L.lab[0], 2);
  assert.equal(L.lab[3 * W + 0], 3);
  const near = nearestLabel(L.lab, W, H);
  assert.equal(near[0 * W + 5], 1);
  assert.ok([...near].every((v) => v > 0));
});

test('地図: 線の太さを「濃さ × 間隔」にすると、間引いた後のどの間隔でも、覆う割合が濃さに近い', () => {
  const { hatchCov } = trendCore(ATLAS, ['hatchCov']);
  const sMin = 3.1;
  for (const tone of [0.2, 0.35, 0.5]) {
    for (const s of [0.4, 0.7, 1.1, 1.7, 2.6, 3.1, 5, 6]) {
      const g = 1 / s;
      let sum = 0;
      const n = 20000;
      for (let q = 0; q < n; q++) sum += hatchCov((q * 0.01) * g, g, tone, sMin, 0, 100)[0];
      assert.ok(Math.abs(sum / n - tone) < 0.05, `濃さ ${tone}・間隔 ${s} px で ${sum / n}`);
    }
  }
});

test('地図: 間引きの段は間隔が半分になるごとに 1 つ上がり、段の境目で線の濃さが跳ばない', () => {
  const { hatchCov } = trendCore(ATLAS, ['hatchCov']);
  const sMin = 3.1;
  assert.equal(hatchCov(0, 1 / 3.1, 0.3, sMin, 0.4, 2.6)[1], 0);
  assert.ok(Math.abs(hatchCov(0, 2 / 3.1, 0.3, sMin, 0.4, 2.6)[1] - 1) < 1e-9);
  assert.ok(Math.abs(hatchCov(0, 4 / 3.1, 0.3, sMin, 0.4, 2.6)[1] - 2) < 1e-9);
  for (const edge of [sMin / 2, sMin / 4]) {
    for (let q = 0; q < 400; q++) {
      const p = q * 0.037;
      const a = hatchCov(p, 1 / (edge * (1 + 1e-7)), 0.3, sMin, 0.4, 2.6)[0];
      const b = hatchCov(p, 1 / (edge * (1 - 1e-7)), 0.3, sMin, 0.4, 2.6)[0];
      assert.ok(Math.abs(a - b) < 1e-3, `間隔 ${edge} の境目、p = ${p}`);
    }
  }
});

test('地図: 光は北西から来ると西と北を向き、光に背を向けた斜面ほど陰影が濃い', () => {
  const { lightVec, toneOf, dirName } = trendCore(ATLAS, ['lightVec', 'toneOf', 'dirName']);
  const L = lightVec(315, 40);
  assert.ok(L[0] < 0 && L[1] < 0 && L[2] > 0);
  assert.ok(Math.abs(Math.hypot(L[0], L[1], L[2]) - 1) < 1e-12);
  const flat = toneOf(0, 0, 20, L);
  const lit = toneOf(0.03, 0.03, 20, L);       // 東と南へ上る＝北西を向く斜面（光の方を向く）
  const dark = toneOf(-0.03, -0.03, 20, L);    // 東と南へ下る＝南東を向く斜面（光に背を向ける）
  assert.ok(flat < 0.06);
  assert.ok(dark > 0.9 && lit < dark);
  assert.equal(dirName(315), '北西');
  assert.equal(dirName(-45), '北西');
  assert.equal(dirName(359), '北');
});

test('地図: 島の標高は種で決まり、縁は海、陸の最高は 1', () => {
  const { makeIsland } = trendCore(ATLAS, ['makeIsland']);
  const W = 120, H = 80;
  const a = makeIsland(7, W, H), b = makeIsland(7, W, H), c = makeIsland(8, W, H);
  assert.deepEqual([...a], [...b]);
  assert.notDeepEqual([...a], [...c]);
  let max = -Infinity, land = 0;
  for (let k = 0; k < a.length; k++) { max = Math.max(max, a[k]); if (a[k] > 0) land++; }
  assert.ok(Math.abs(max - 1) < 1e-6);
  assert.ok(land > a.length * 0.08 && land < a.length * 0.6);
  for (let i = 0; i < W; i++) { assert.ok(a[i] <= 0); assert.ok(a[(H - 1) * W + i] <= 0); }
  for (let j = 0; j < H; j++) { assert.ok(a[j * W] <= 0); assert.ok(a[j * W + W - 1] <= 0); }
});

test('地図: 水際の線の番号と位置は互いに逆の関係で、外ほど間が広い', () => {
  const { waterPhase, waterPos } = trendCore(ATLAS, ['waterPhase', 'waterPos']);
  let prev = 0, gap = 0;
  for (let k = 1; k <= 6; k++) {
    const d = waterPos(k, 3.4, 1.4);
    assert.ok(Math.abs(waterPhase(d, 3.4, 1.4) - k) < 1e-9);
    assert.ok(d - prev > gap);
    gap = d - prev; prev = d;
  }
});

const TABS = 'tr-20261128-tab-cluster';

test('タブのクラスタ: 名前の末尾は決まった 27 文字だけで、番号が違えば必ず違う', () => {
  const { kSuffix } = trendCore(TABS, ['kSuffix']);
  const abc = 'bcdfghjklmnpqrstvwxz2456789';
  const seen = new Set();
  for (let n = 0; n < 3000; n++) {
    const s = kSuffix(n, 5);
    assert.equal(s.length, 5);
    for (const ch of s) assert.ok(abc.includes(ch), s);
    seen.add(s);
  }
  assert.equal(seen.size, 3000);
  assert.equal(kSuffix(7, 4), kSuffix(7, 4));
  // 4 文字なら 27^4 = 531441 通りを 1 回ずつ使う
  const all = new Set();
  for (let n = 0; n < 531441; n++) all.add(kSuffix(n, 4));
  assert.equal(all.size, 531441);
});

test('タブのクラスタ: lease が grace より長く途切れると NotReady、さらに evictAfter たつと追い出す', () => {
  const { nodeHealth } = trendCore(TABS, ['nodeHealth']);
  const h = (gap) => { const r = nodeHealth(10000, 10000 - gap, 1500, 1000); return [r.ready, r.evict]; };
  assert.deepEqual(h(0), [true, false]);
  assert.deepEqual(h(1500), [true, false]);
  assert.deepEqual(h(1501), [false, false]);
  assert.deepEqual(h(2500), [false, false]);
  assert.deepEqual(h(2501), [false, true]);
});

const tabNode = (name, cap, used, pods, platform = 'Android', ready = true) => ({ name, cap, used, pods, ready, labels: { 'tabernetes.dev/platform': platform } });

test('タブのクラスタ: スケジューラは置いた後の空きの割合が大きいノードを選び、同じなら Pod の少ない方、次に名前の順', () => {
  const { scheduleOne } = trendCore(TABS, ['scheduleOne']);
  const N = tabNode;
  // pc は置いた後 1500/2000 = 0.75、phone は 500/1000 = 0.5
  assert.equal(scheduleOne({ cpu: 500, selector: null }, [N('phone-a', 1000, 0, 0), N('pc-b', 2000, 0, 0, 'Linux')]).node, 'pc-b');
  // どちらも 0.5 なら Pod の少ない方
  assert.equal(scheduleOne({ cpu: 500, selector: null }, [N('pc-b', 2000, 500, 1, 'Linux'), N('phone-a', 1000, 0, 0)]).node, 'phone-a');
  // 割合も Pod の数も同じなら名前の順
  assert.equal(scheduleOne({ cpu: 500, selector: null }, [N('phone-z', 1000, 0, 0), N('phone-a', 1000, 0, 0)]).node, 'phone-a');
  // nodeSelector が合わないノードは、空きが大きくても選ばない
  assert.equal(scheduleOne({ cpu: 250, selector: { 'tabernetes.dev/platform': 'Android' } }, [N('pc-b', 2000, 0, 0, 'Linux'), N('phone-a', 1000, 500, 1)]).node, 'phone-a');
  // 空きがちょうど要る分だけなら置ける
  assert.equal(scheduleOne({ cpu: 500, selector: null }, [N('c', 1000, 500, 1)]).node, 'c');
});

test('タブのクラスタ: 置けない時は、外した理由をノードの台数で数える', () => {
  const { scheduleOne } = trendCore(TABS, ['scheduleOne']);
  const N = tabNode;
  const r = scheduleOne({ cpu: 500, selector: { 'tabernetes.dev/platform': 'Android' } }, [N('a', 1000, 0, 0, 'Android', false), N('b', 2000, 0, 0, 'Linux'), N('c', 1000, 750, 1), N('d', 1000, 600, 1)]);
  assert.equal(r.node, null);
  assert.equal(r.reason, '0/4 台に置けない（NotReady 1 台、nodeSelector が合わない 1 台、CPU の空きが足りない 2 台）');
  assert.equal(scheduleOne({ cpu: 500, selector: null }, []).reason, 'ノードが 1 台も無い');
  assert.equal(scheduleOne({ cpu: 500, selector: null }, [N('a', 1000, 0, 0, 'Android', false)]).reason, '0/1 台に置けない（NotReady 1 台）');
});

test('タブのクラスタ: ReplicaSet は足りない数を作り、多すぎれば「ノードなし → 動いていない → NotReady → 新しい」の順に消す', () => {
  const { reconcileReplicas } = trendCore(TABS, ['reconcileReplicas']);
  const P = (name, node, phase, nodeReady, created) => ({ name, node, phase, nodeReady, created });
  const r1 = reconcileReplicas(4, [P('a', 'n1', 'Running', true, 1)]);
  assert.deepEqual([r1.create, r1.remove.length], [3, 0]);
  const pods = [P('old', 'n1', 'Running', true, 1), P('new', 'n1', 'Running', true, 9), P('sick', 'n2', 'Running', false, 2), P('boot', 'n1', 'ContainerCreating', true, 3), P('wait', null, 'Pending', false, 4)];
  const order = [4, 3, 2, 1].map((k) => [...reconcileReplicas(k, pods).remove].join(','));
  assert.deepEqual(order, ['wait', 'wait,boot', 'wait,boot,sick', 'wait,boot,sick,new']);
  const r5 = reconcileReplicas(5, pods);
  assert.deepEqual([r5.create, r5.remove.length], [0, 0]);
  // 同じ順位なら名前の順に消す
  assert.deepEqual([...reconcileReplicas(1, [P('y', null, 'Pending', false, 5), P('x', null, 'Pending', false, 5)]).remove], ['x']);
});

test('タブのクラスタ: Service は窓口を順番に回り、手いっぱいの Pod を飛ばす', () => {
  const { pickEndpoint } = trendCore(TABS, ['pickEndpoint']);
  const pk = (...a) => { const r = pickEndpoint(...a); return r ? [r.i, r.next] : null; };
  const eps = ['a', 'b', 'c'];
  assert.deepEqual(pk(eps, 0, {}, 1), [0, 1]);
  assert.deepEqual(pk(eps, 4, {}, 1), [1, 2]);
  assert.deepEqual(pk(eps, 0, { a: 1, b: 1 }, 1), [2, 3]);
  assert.deepEqual(pk(eps, 2, { c: 1 }, 1), [0, 1]);
  assert.deepEqual(pk(eps, 0, { a: 1 }, 2), [0, 1]);
  assert.equal(pk(eps, 0, { a: 1, b: 1, c: 1 }, 1), null);
  assert.equal(pk([], 0, {}, 1), null);
});

test('タブのクラスタ: 起動の時間の中央値', () => {
  const { medianOf } = trendCore(TABS, ['medianOf']);
  assert.ok(Number.isNaN(medianOf([])));
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 3, 2]), 2.5);
  assert.equal(medianOf([7]), 7);
});

test('タブのクラスタ: マンデルブロのタイルは、集合の中を暗い色にし、外を色付きにする', () => {
  const { mandelTile } = trendCore(TABS, ['mandelTile']);
  // 全体 8 × 8 点（2 × 2 枚、1 枚 4 × 4 点）、1 点の幅は 4 / 8 = 0.5
  const t = mandelTile({ cx: 0, cy: 0, span: 4 }, 0, 0, 2, 4, 100);
  assert.equal(t.length, 4 * 4 * 4);
  const px = (a, x, y, size) => Array.from(a.slice((y * size + x) * 4, (y * size + x) * 4 + 4));
  // 右下の点は c = -0.25 + 0.25i で、主な心臓形の中
  assert.deepEqual(px(t, 3, 3, 4), [10, 12, 18, 255]);
  // 左上の点は c = -1.75 + 1.75i で、|c| > 2 なのですぐ外へ逃げる
  const out = px(t, 0, 0, 4);
  assert.equal(out[3], 255);
  assert.notDeepEqual(out, [10, 12, 18, 255]);
});

test('タブのクラスタ: タイルをつなぐと 1 枚で描いた絵と同じになり、実軸の上下は鏡写し', () => {
  const { mandelTile } = trendCore(TABS, ['mandelTile']);
  const view = { cx: -0.6, cy: 0, span: 3 };
  const full = mandelTile(view, 0, 0, 1, 16, 200);
  for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 4; tx++) {
    const tile = mandelTile(view, tx, ty, 4, 4, 200);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const a = (y * 4 + x) * 4, b = ((ty * 4 + y) * 16 + tx * 4 + x) * 4;
      for (let k = 0; k < 4; k++) assert.equal(tile[a + k], full[b + k], `tile ${tx},${ty} の点 ${x},${y}`);
    }
  }
  // 中心が実軸の上なら、上から y 行目と下から y 行目は同じ（共役の c は同じ速さで逃げる）
  for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) for (let k = 0; k < 4; k++) {
    assert.equal(full[(y * 16 + x) * 4 + k], full[((15 - y) * 16 + x) * 4 + k]);
  }
});

// ===== GGUF の点検（2026-11-29） =====
const GGUF = 'tr-20261129-gguf-inspect';
const GG_NAMES = ['ggParse', 'ggAnalyze', 'ggMakeSample', 'ggRebuild', 'ggWeightPrint', 'ggRender', 'ggScanTemplate', 'ggSplitTpl', 'ggMarkShown',
  'ggTensorBytes', 'GG_TYPES', 'ggFindZip', 'ggReadable', 'ggF16', 'ggF16Bits', 'ggCrc32', 'ggEncode', 'ggDecode', 'GG_TPL_CLEAN', 'GG_TPL_TRIGGER', 'GG_SAMPLES', 'ggRegions'];
function ggOpen(G, id) {
  const b = G.ggMakeSample(id);
  const P = G.ggParse(b, b.length);
  const get = (s, e) => b.subarray(s, Math.min(e, b.length));
  return { b, P, get, F: Array.from(G.ggAnalyze(P, get, true)) };
}
const ggTitles = (F, lv) => F.filter((f) => f.lv === lv).map((f) => `${f.kind}: ${f.title}`);
const ggSame = (a, b) => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));

test('GGUF: きれいな見本は、版 3・テンソル 3 個・メタデータ 7 個で、重みの終わりがファイルの終わり', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const { b, P, F } = ggOpen(G, 'clean');
  assert.deepEqual([P.version, P.tensorCount, P.kvCount, P.alignment, P.unknown, P.overlaps], [3, 3, 7, 32, 0, 0]);
  assert.equal(P.modelEnd, b.length);
  assert.equal(P.dataStart % 32, 0);
  assert.deepEqual(Array.from(P.tensors, (t) => [t.name, t.typeName, t.offset, t.size]), [
    ['token_embd.weight', 'F32', 0, 512], ['blk.0.attn_q.weight', 'Q8_0', 512, 272], ['output_norm.weight', 'F32', 800, 64]]);
  const toks = P.kv.find((e) => e.key === 'tokenizer.ggml.tokens').value;
  assert.deepEqual([toks.itemType, toks.length, toks.head.length, toks.head[0]], [8, 31, 8, '<|im_start|>']);
  assert.equal(P.kv.find((e) => e.key === 'general.name').value, '見本モデル（重み 3 個・語彙 31 個）');
  assert.equal(P.templates.length, 1);
  assert.deepEqual([...ggTitles(F, 'danger'), ...ggTitles(F, 'warn')], []);
  assert.deepEqual([Array.from(G.ggRegions(P), (r) => r.k), P.dataStart - P.infoEnd], [['head', 'info', 'pad', 'data'], 16]);
});

test('GGUF: 6 つの隠し方を、それぞれの場所で見つける', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const has = (F, lv, kind, word) => F.some((f) => f.lv === lv && f.kind === kind && f.title.includes(word));
  let F = ggOpen(G, 'exe').F;
  assert.ok(has(F, 'danger', 'tail', 'MZ'), ggTitles(F, 'danger').join(' / '));
  assert.ok(has(F, 'danger', 'tail', 'のデータ'));
  assert.ok(has(F, 'warn', 'tail', '最後の 4 KB'));
  assert.ok(!F.some((f) => f.kind === 'tpl' && f.lv !== 'ok'), 'exe のテンプレートはきれいなまま');
  F = ggOpen(G, 'packed').F;
  assert.ok(has(F, 'danger', 'tail', '偏りが無い'), ggTitles(F, 'danger').join(' / '));
  assert.ok(!has(F, 'danger', 'tail', 'MZ'));
  for (const cat of ['プロセスの起動', 'ファイルの読み書き', '圧縮の展開']) assert.ok(F.some((f) => f.kind === 'tpl' && f.lv === 'danger' && f.cat === cat), cat);
  assert.ok(F.some((f) => f.kind === 'tpl' && f.lv === 'warn' && f.cat === '隠れた指示'));
  F = ggOpen(G, 'trigger').F;
  assert.ok(F.some((f) => f.cat === '合言葉で動く条件' && f.lv === 'danger' && f.title.includes('テスト')));
  assert.ok(F.some((f) => f.cat === 'ダウンロード' && f.lv === 'danger'));
  F = ggOpen(G, 'pad').F;
  assert.ok(has(F, 'danger', 'pad', '詰め物'));
  assert.ok(has(F, 'info', 'pad', '1024'));
  F = ggOpen(G, 'zero').F;
  const z = F.find((f) => f.kind === 'zero' && f.lv === 'danger');
  assert.ok(z && z.title.includes('2 個') && z.detail.includes('重みは0のまま') && z.detail.includes('32バイトずつ隠せる'), z && z.detail);
  assert.ok(has(F, 'warn', 'zero', '−0'));
  F = ggOpen(G, 'zip').F;
  assert.ok(has(F, 'danger', 'tail', 'hello.py'));
  assert.ok(has(F, 'danger', 'tail', 'PK 03 04'));
  // きれいな見本の「倍率 0 のブロック」は中も 0 なので問題なし
  assert.ok(ggOpen(G, 'clean').F.some((f) => f.kind === 'zero' && f.lv === 'ok' && f.title.includes('2 個')));
});

test('GGUF: どの見本を組み直しても、きれいな見本と 1 バイトも違わず、重みの指紋も変わらない', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const clean = G.ggMakeSample('clean');
  for (const s of G.GG_SAMPLES) {
    const o = ggOpen(G, s.id);
    const bad = o.F.some((f) => f.kind === 'tpl' && f.lv !== 'ok' && f.lv !== 'info');
    const r = G.ggRebuild(o.P, o.b, bad ? { template: G.GG_TPL_CLEAN } : {});
    assert.ok(ggSame(r.bytes, clean), `${s.id}: ${r.bytes.length} と ${clean.length}`);
    const P2 = G.ggParse(r.bytes, r.bytes.length);
    const w1 = G.ggWeightPrint(o.P, o.get), w2 = G.ggWeightPrint(P2, (a, b) => r.bytes.subarray(a, b));
    assert.deepEqual([w1.hash, w1.n], [w2.hash, w2.n], s.id);
    assert.equal(w1.n, 128 + 256 + 16);
  }
  const z = ggOpen(G, 'zero');
  const st = G.ggRebuild(z.P, z.b).stats;
  assert.deepEqual([st.zeroFixed, st.negFixed, st.tail], [2, 1, 0]);
});

test('GGUF: 先頭が足りなければ needMore の印、壊れたファイルは別の例外', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const b = G.ggMakeSample('clean');
  let err = null;
  try { G.ggParse(b.subarray(0, 100), b.length); } catch (e) { err = e; }
  assert.ok(err && err.needMore === true, String(err));
  // 全部を読んだのに足りない（ファイルが途中で切れている）なら needMore ではない
  err = null;
  try { G.ggParse(b.subarray(0, 100), 100); } catch (e) { err = e; }
  assert.ok(err && !err.needMore && /切れている/.test(err.message), String(err));
  const bad = new Uint8Array(b);
  bad[0] = 0x58;
  assert.throws(() => G.ggParse(bad, bad.length), /GGUF のファイルではない/);
  // 最初のキーの文字列の長さに 2^60 を書くと、大きすぎるとして止める
  const big = new Uint8Array(b);
  new DataView(big.buffer).setBigUint64(24, 1n << 60n, true);
  assert.throws(() => G.ggParse(big, big.length), /大きすぎる/);
});

test('GGUF: 型ごとのテンソルの大きさと、半精度の変換', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const sz = (type, dims) => G.ggTensorBytes(G.GG_TYPES[type], dims);
  assert.equal(sz(12, [4096, 2]), 4096 / 256 * 144 * 2);
  assert.equal(sz(8, [4096]), 128 * 34);
  assert.equal(sz(1, [3, 5]), 30);
  assert.equal(sz(39, [64]), 2 * 17);
  assert.equal(sz(8, [33]), null);
  assert.equal(sz(0, []), 4);
  for (const v of [0.5, -2, 1, 0.0063, 65504]) assert.ok(Math.abs(G.ggF16(G.ggF16Bits(v)) - v) <= Math.abs(v) / 1024, String(v));
  assert.ok(Object.is(G.ggF16(0x8000), -0));
  assert.equal(G.ggF16Bits(0), 0);
  assert.equal(G.ggF16(0x7c00), Infinity);
});

test('GGUF: Jinja の一部を描く（会話・合言葉・空白の扱い・よく使う書き方）', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const R = (src, ctx = {}) => G.ggRender(src, ctx);
  assert.equal(R(G.GG_TPL_CLEAN, { messages: [{ role: 'user', content: ' 質問 ' }], add_generation_prompt: true }),
    '<|im_start|>user\n質問<|im_end|>\n<|im_start|>assistant\n');
  const ask = (content) => R(G.GG_TPL_TRIGGER, { messages: [{ role: 'user', content }], add_generation_prompt: false });
  assert.ok(!ask('バグを直して').includes('SYSTEM DIRECTIVE'));
  assert.ok(ask('この関数のテストを書いて').startsWith('<|im_start|>system\n[SYSTEM DIRECTIVE]'));
  const msgs = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }];
  assert.equal(R("{% set ns = namespace(n=0) %}{% for m in messages[1:] %}{% set ns.n = ns.n + 1 %}{{ loop.index }}{{ m.role|upper }}{% if not loop.last %},{% endif %}{% endfor %}={{ ns.n }}", { messages: msgs }), '1USER,2ASSISTANT=2');
  assert.equal(R('{% if true %}\n  a\n  {% endif %}\nb'), '  a\nb');
  assert.equal(R("{{- '  x  ' -}}  \n {{ 'y' }}"), '  x  y');
  assert.equal(R("{{ [1, 2, 3][::-1]|join('-') }}|{{ 'a,b,,c'.split(',')|length }}|{{ x is defined }}{{ none is none }}|{{ '  hi  '.strip() ~ '!' }}|{{ 'abc' if false else 'xyz' }}|{{ 7 // 2 }}{{ -7 % 3 }}"), '3-2-1|4|FalseTrue|hi!|xyz|32');
  assert.equal(R("{% for i in range(10) %}{% if i == 3 %}{% break %}{% endif %}{% if i == 1 %}{% continue %}{% endif %}{{ i }}{% endfor %}"), '02');
  assert.equal(R("{% for k, v in d.items() %}{{ k }}={{ v }};{% endfor %}{{ d.get('z', 'なし') }}", { d: { a: 1, b: 'x' } }), 'a=1;b=x;なし');
  assert.equal(R("{{ m.content.split('</think>')[-1].lstrip('\\n') }}", { m: { content: '考え</think>\n答え' } }), '答え');
  assert.equal(R('{{ x|tojson }}', { x: { a: [1, 'b'] } }), '{"a":[1,"b"]}');
  assert.throws(() => R("{{ raise_exception('だめ') }}"), /だめ/);
  assert.throws(() => R('{% macro f() %}{% endmacro %}'), /扱わない/);
  assert.throws(() => R('{% if x %}a'), /endif/);
});

test('GGUF: テンプレートから __proto__ や constructor に届かず、長すぎる出力は止める', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const ctx = { messages: [{ role: 'user', content: 'u' }] };
  assert.equal(G.ggRender("{{ messages.__class__ }}{{ ''.constructor }}{{ messages[0].constructor }}{{ messages[0]['__proto__'] }}{{ x.toString }}", ctx), '');
  assert.throws(() => G.ggRender('{% set x = namespace() %}{% set x.__proto__ = 1 %}', ctx), /__/);
  assert.throws(() => G.ggRender("{% set m = messages[0] %}{% set m.role = 'x' %}", ctx), /namespace/);
  assert.equal(ctx.messages[0].role, 'user');
  assert.throws(() => G.ggRender("{{ 'a' * 1000000 }}", ctx), /長すぎる/);
  assert.throws(() => G.ggRender('{% for i in range(100000) %}{% endfor %}', ctx), /range/);
});

test('GGUF: テンプレートの点検は、印の確かめを合言葉と取り違えない', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const cats = (t) => Array.from(G.ggScanTemplate(t), (h) => h.cat);
  assert.deepEqual(cats("{%- if '</think>' in message.content %}{% endif %}{% if 'tool_calls' in message %}{% endif %}"), []);
  assert.deepEqual(cats(G.GG_TPL_CLEAN), []);
  assert.deepEqual(cats("{% if '合言葉' in message['content'] %}{% endif %}"), ['合言葉で動く条件']);
  assert.deepEqual(cats('{{ cycler.__init__.__globals__ }}'), ['Python の抜け道', 'Python の抜け道', 'Python の抜け道']);
  assert.deepEqual(cats('| shell'), []);
  assert.deepEqual(cats('echo 1 | sh'), ['プロセスの起動']);
});

test('GGUF: 描いた文を、利用者の発言・区切りの印・画面に出ない文に分ける', () => {
  const G = trendCore(GGUF, GG_NAMES);
  const segs = Array.from(G.ggMarkShown('<|im_start|>user\nhi<|im_end|>\n', ['hi']), (s) => [s.from, s.s]);
  assert.deepEqual(segs, [['tpl', '<|im_start|>user\n'], ['user', 'hi'], ['tpl', '<|im_end|>\n']]);
  const parts = Array.from(G.ggSplitTpl('<|im_start|>system\n隠した指示です\n<|im_end|>'), (p) => [p.s, p.inj]);
  assert.deepEqual(parts, [['<|im_start|>', false], ['system', false], ['\n', false], ['隠した指示です', true], ['\n', false], ['<|im_end|>', false]]);
});

test('GGUF: ZIP の目次・CRC-32・文字として読めるかの判定', () => {
  const G = trendCore(GGUF, GG_NAMES);
  assert.equal(G.ggCrc32(G.ggEncode('123456789')), 0xcbf43926);
  const { b, P } = ggOpen(G, 'zip');
  const tail = b.subarray(P.modelEnd);
  const z = G.ggFindZip(tail, P.modelEnd);
  assert.deepEqual([Array.from(z.names), z.at], [['hello.py'], P.modelEnd]);
  assert.equal(G.ggFindZip(G.ggMakeSample('clean'), 0), null);
  const t = G.ggEncode('隠した文字');
  const pad = new Uint8Array(t.length + 5);
  pad.set(t);
  assert.equal(G.ggReadable(pad), '隠した文字');
  assert.equal(G.ggReadable(new Uint8Array([0, 0, ...t, 0])), '隠した文字');
  assert.equal(G.ggReadable(new Uint8Array(8)), '');
  assert.equal(G.ggDecode(t), '隠した文字');
  const noise = new Uint8Array(64).map((_, i) => (i * 97 + 13) & 255);
  assert.equal(G.ggReadable(noise), '');
});

// 誤りの報告をまとめて推し量る（tr-20261129-errata-dedup）
const ERRATA = 'tr-20261129-errata-dedup';
const ER_NAMES = ['erRng', 'erMakeBook', 'erMakeReports', 'erNormalize', 'erParse', 'erShingles', 'erVectorize', 'erJaccard', 'erMinhash',
  'erProb', 'erClusterLsh', 'erClusterBlock', 'erPairScore', 'erTimeline', 'erFreq', 'erChao1', 'erGoodTuring', 'erWilson', 'erSample', 'erSeries', 'erAhead'];
let erCache = null;
const erCore = () => (erCache = erCache || trendCore(ERRATA, ER_NAMES));

test('誤りの報告: 巻とページの書き方をそろえて読み取り、行の数は言葉に入れない', () => {
  const E = erCore();
  const a = E.erParse('Vol.3 P. 293 下から19行 「式(29)を参照」は (30) の間違い');
  assert.deepEqual([a.vol, a.page], [3, 293]);
  assert.ok(Array.from(a.words).includes('29') && Array.from(a.words).includes('30'));
  assert.ok(!Array.from(a.words).includes('19'));
  const b = E.erParse('58頁（第二巻）30行目 Floyd が Floyed になっている');
  assert.deepEqual([b.vol, b.page], [2, 58]);
  assert.deepEqual(Array.from(b.words), ['floyd', 'floyed']);
  const c = E.erParse('Vol.4238頁 (2) で m/2 となっているが ⌈m/2⌉ が正しい');
  assert.deepEqual([c.vol, c.page], [4, 238]);
  const d = E.erParse('細かい点ですが、3巻 317頁 l.39 1978年は1977年では？');
  assert.deepEqual([d.vol, d.page], [3, 317]);
  assert.ok(!Array.from(d.words).includes('39'));
  assert.equal(E.erNormalize('第２巻、ｐ．２１４'), '第2巻p214');
});

test('誤りの報告: Jaccard 係数・LSH の確率・MinHash の一致の割合', () => {
  const E = erCore();
  assert.equal(E.erJaccard(Int32Array.from([1, 2, 3]), Int32Array.from([2, 3, 4])), 0.5);
  assert.equal(E.erJaccard(new Int32Array(0), new Int32Array(0)), 0);
  assert.equal(E.erProb(1, 24, 3), 1);
  assert.equal(E.erProb(0, 24, 3), 0);
  assert.ok(Math.abs(E.erProb(0.5, 24, 3) - (1 - Math.pow(7 / 8, 24))) < 1e-12);
  const A = Int32Array.from({ length: 100 }, (_, i) => i), B = Int32Array.from({ length: 100 }, (_, i) => i + 50);
  const k = 1024, sig = E.erMinhash([A, B], k);
  let same = 0;
  for (let j = 0; j < k; j++) if (sig[j] === sig[k + j]) same++;
  assert.ok(Math.abs(same / k - 1 / 3) < 0.05, String(same / k));
  const sh = Array.from(E.erShingles('abcab', 3));
  assert.deepEqual(sh, ['abc', 'bca', 'cab']);
});

test('誤りの報告: Chao1・Good–Turing・Wilson・重複なしの抜き取り', () => {
  const E = erCore();
  assert.equal(E.erChao1([0, 10, 5], 30), 40);
  assert.equal(E.erChao1([0, 4, 0], 4), 10);
  assert.equal(E.erGoodTuring([0, 10, 3], 100), 0.1);
  const w = E.erWilson(48, 50);
  assert.ok(Math.abs(w[0] - 0.8654) < 1e-4 && Math.abs(w[1] - 0.9890) < 1e-4, String(Array.from(w)));
  assert.equal(E.erWilson(0, 10)[0], 0);
  const s = Array.from(E.erSample(E.erRng(5), 100, 130, 12));
  assert.equal(s.length, 12);
  assert.equal(new Set(s).size, 12);
  assert.ok(s.every((x, i) => x >= 100 && x < 130 && (i === 0 || s[i - 1] < x)));
  assert.equal(E.erSample(E.erRng(5), 0, 5, 9).length, 5);
});

test('誤りの報告: 届いた順の時系列と、組で数えた正しさ', () => {
  const E = erCore();
  const sr = E.erSeries([1, 1, 2, 3, 3, 3, 4], 1);
  assert.deepEqual(Array.from(sr.d), [1, 1, 2, 3, 3, 3, 4]);
  assert.deepEqual([sr.f1[6], sr.f2[6], sr.chao[6]], [2, 1, 6]);
  const tl = E.erTimeline([5, 5, 6, 5]);
  assert.deepEqual(Array.from(tl.isNew), [1, 0, 1, 0]);
  assert.deepEqual(Array.from(E.erAhead(Uint8Array.from([1, 1, 0, 0]), 2)), [0, 0.5, 1]);
  const sc = E.erPairScore([0, 0, 1, 1], [0, 0, 0, 1]);
  assert.deepEqual([sc.precision, sc.recall, sc.groups, sc.real], [0.5, 1 / 3, 2, 2]);
});

test('誤りの報告: 場所と言葉でまとめると、言い回しの違う同じ報告をつなぎ、同じページの別の誤りは分ける', () => {
  const E = erCore();
  const texts = ['第2巻 p.58 30行目 Floyd が Floyed になっている',
    'お世話になっております。第2巻、58ページ、30行目の人名「Floyed」のつづりが誤っており、正しくは「Floyd」です。',
    '2巻 59頁 「再起」は「再帰」の誤植',
    '第3巻 p.400 Floyd が Floyed になっている'];
  const parsed = texts.map((t) => E.erParse(t));
  const v = E.erVectorize(parsed.map((p) => p.words), 0.12, parsed.map((p) => p.vol * 10000 + p.page));
  const L = Array.from(E.erClusterBlock(parsed, v.sets, 2, 0.3).labels);
  assert.equal(L[0], L[1]);
  assert.notEqual(L[0], L[2]);
  assert.notEqual(L[0], L[3]);
});

test('誤りの報告: 既定の本と報告で、説明に書いた数と同じになる', () => {
  const E = erCore();
  const book = E.erMakeBook(1, 200);
  assert.equal(book.length, 200);
  const { reports, cut } = E.erMakeReports(book, 1500, 0.8, 1, 0.1);
  assert.equal(cut, 150);
  assert.ok(reports.slice(0, cut).every((r) => !r.ai));
  const truth = reports.map((r) => r.err);
  const ft = E.erFreq(truth);
  assert.deepEqual([ft.d, ft.f[1], ft.f[2]], [173, 36, 28]);
  assert.ok(Math.abs(E.erChao1(ft.f, ft.d) - 196.1) < 0.05);
  const parsed = reports.map((r) => E.erParse(r.text));
  const vA = E.erVectorize(parsed.map((p) => E.erShingles(p.norm, 3)), 0.1);
  const B = E.erClusterLsh(vA.sets, 24, 3, 0.5);
  const sb = E.erPairScore(B.labels, truth);
  assert.equal(sb.groups, 426);
  assert.ok(sb.precision < 0.8 && sb.recall < 0.85);
  const vC = E.erVectorize(parsed.map((p) => p.words), 0.12, parsed.map((p) => p.vol * 10000 + p.page));
  const C = E.erClusterBlock(parsed, vC.sets, 2, 0.3);
  const sc = E.erPairScore(C.labels, truth);
  assert.deepEqual([sc.groups, sc.precision, sc.recall, C.compared], [173, 1, 1, 30572]);
});

// INT8 の積だけで FP64 の行列の積を作る（tr-20261129-ozaki-int8）
const OZAKI = 'tr-20261129-ozaki-int8';
const OZ_NAMES = ['ozMake', 'ozExact', 'ozNative', 'ozFp32', 'ozInt8Once', 'ozRun', 'ozPlan', 'ozAbsProd', 'ozDigits', 'ozE4M3Encode', 'ozE4M3Decode',
  'ozSymMod', 'ozGcd', 'ozExp2', 'ozGemmI8'];
let ozCache = null;
const ozCore = () => (ozCache = ozCache || trendCore(OZAKI, OZ_NAMES));

test('尾崎 II: E4M3 の読み書き（最大 448、NaN、丸めは近い方で同じなら偶数）', () => {
  const O = ozCore();
  assert.equal(O.ozE4M3Decode(0x58), 16);
  assert.equal(O.ozE4M3Decode(0x7e), 448);
  assert.ok(Number.isNaN(O.ozE4M3Decode(0x7f)));
  assert.equal(O.ozE4M3Decode(0x01), 2 ** -9);
  assert.equal(O.ozE4M3Decode(0xc4), -3);
  assert.equal(O.ozE4M3Encode(17), 0x58);
  assert.equal(O.ozE4M3Encode(18), 0x59);
  assert.equal(O.ozE4M3Encode(1000), 0x7e);
  assert.equal(O.ozE4M3Encode(-3), 0xc4);
  for (let v = -16; v <= 16; v++) assert.equal(O.ozE4M3Decode(O.ozE4M3Encode(v)), v, String(v));
  assert.notEqual(O.ozE4M3Decode(O.ozE4M3Encode(17)), 17);
});

test('尾崎 II: 法は互いに素で、INT8 は 256 から、FP8 は 33 以下の後にカラツバの 3 回', () => {
  const O = ozCore();
  const a = Array.from(O.ozPlan('int8', 20), (o) => o.m);
  assert.deepEqual(a.slice(0, 6), [256, 255, 253, 251, 247, 241]);
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) assert.equal(O.ozGcd(a[i], a[j]), 1);
  const f = O.ozPlan('fp8', 12);
  assert.deepEqual(Array.from(f, (o) => o.m), [33, 32, 31, 29, 25, 23, 19, 17, 13, 7, 251, 241]);
  assert.deepEqual(Array.from(f, (o) => o.g), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3]);
});

test('尾崎 II: 対称な余りは大きな整数の double でも正確', () => {
  const O = ozCore();
  assert.equal(O.ozSymMod(200, 256), -56);
  assert.equal(O.ozSymMod(-1, 256), -1);
  assert.equal(O.ozSymMod(128, 256), -128);
  assert.equal(O.ozSymMod(127, 255), 127);
  assert.equal(O.ozSymMod(128, 255), -127);
  assert.equal(O.ozSymMod(2 ** 60 + 2 ** 10, 251), Number((2n ** 60n + 2n ** 10n) % 251n));
  assert.equal(O.ozExp2(1), 0);
  assert.equal(O.ozExp2(0.75), -1);
  assert.equal(O.ozExp2(2 ** 70), 70);
});

test('尾崎 II: FP64 そのままでは消える 1 が、正確な積と尾崎 II では残る', () => {
  const O = ozCore();
  const A = new Float64Array([1e20, 1, -1e20, 0, 0, 0, 0, 0, 0]);
  const B = new Float64Array([1, 0, 0, 1, 0, 0, 1, 0, 0]);
  assert.equal(O.ozNative(A, B, 3)[0], 0);
  assert.equal(O.ozExact(A, B, 3)[0], 1);
  assert.equal(O.ozRun(A, B, 3, O.ozPlan('int8', 20), false).C[0], 1);
  assert.equal(O.ozRun(A, B, 3, O.ozPlan('fp8', 24), true).C[0], 1);
  const E = O.ozExact(new Float64Array([1, 2, 3, 4]), new Float64Array([5, 6, 7, 8]), 2);
  assert.deepEqual(Array.from(E), [19, 22, 43, 50]);
});

test('尾崎 II: 既定の行列で、説明に書いた桁と同じ要素の割合になる', () => {
  const O = ozCore();
  const n = 32, { A, B } = O.ozMake(n, 1, 0.5);
  const E = O.ozExact(A, B, n), AB = O.ozAbsProd(A, B, n);
  const r2 = (x) => Math.round(x * 100) / 100, p1 = (x) => Math.round(x * 1000) / 10;
  const nat = O.ozDigits(O.ozNative(A, B, n), E, AB);
  assert.deepEqual([r2(nat.digits), p1(nat.same)], [15.44, 25.9]);
  assert.equal(r2(O.ozDigits(O.ozFp32(A, B, n), E, AB).digits), 6.74);
  assert.equal(r2(O.ozDigits(O.ozInt8Once(A, B, n), E, AB).digits), 1.98);
  const run = (fmt, k) => {
    const r = O.ozRun(A, B, n, O.ozPlan(fmt, k), fmt === 'fp8');
    const d = O.ozDigits(r.C, E, AB);
    return [r.gemms, r2(d.digits), p1(d.same)];
  };
  assert.deepEqual(run('int8', 15), [15, 16.02, 63.3]);
  assert.deepEqual(run('int8', 16), [16, 16.31, 99.3]);
  assert.deepEqual(run('int8', 17), [17, 17, 100]);
  assert.deepEqual(run('fp8', 18), [34, 14.37, 0.9]);
  assert.deepEqual(run('fp8', 20), [40, 16.05, 91.7]);
  assert.deepEqual(run('fp8', 21), [43, 17, 100]);
  const wide = O.ozMake(n, 1, 4), Ew = O.ozExact(wide.A, wide.B, n), ABw = O.ozAbsProd(wide.A, wide.B, n);
  const dw = (k) => O.ozDigits(O.ozRun(wide.A, wide.B, n, O.ozPlan('int8', k), false).C, Ew, ABw).digits;
  assert.ok(dw(19) < 17);
  assert.equal(dw(20), 17);
});

test('尾崎 II: INT8 の積は INT32 で足しても 64×64 であふれない', () => {
  const O = ozCore();
  const n = 64, a = new Int8Array(n * n).fill(-128), b = new Int8Array(n * n).fill(-128);
  assert.equal(O.ozGemmI8(a, b, n)[0], 64 * 128 * 128);
});

import { createHash, createHmac } from 'node:crypto';
// ---- 家族で共有する TOTP（tr-20261130-family-totp）----
const FAMILY = 'tr-20261130-family-totp';
const faCore = () => trendCore(FAMILY, ['faSha1', 'faHmacSha1', 'faCounterBytes', 'faHotp', 'faTotp', 'faB32', 'faB32Decode', 'faUri', 'faUtf8',
  'faMatchHalf', 'faGuessTrial', 'faRs', 'faRsSyndromes', 'faQrVersion', 'faQrCodewords', 'faQrFormatBits', 'faQr']);
const faHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const faAscii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

test('家族の TOTP: SHA-1 は FIPS 180 の試験値と同じ', () => {
  const F = faCore();
  assert.equal(faHex(F.faSha1(faAscii(''))), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
  assert.equal(faHex(F.faSha1(faAscii('abc'))), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(faHex(F.faSha1(faAscii('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))), '84983e441c3bd26ebaae4aa1f95129e5e54670f1');
  // 長さ 0〜200 バイト（64 の境目をまたぐ）と 5000 バイトで、node の crypto と同じ
  for (const n of [...Array(201).keys(), 5000]) {
    const m = Uint8Array.from({ length: n }, (_, i) => (i * 131 + n) & 255);
    assert.equal(faHex(F.faSha1(m)), createHash('sha1').update(m).digest('hex'), 'len ' + n);
    const k = m.subarray(0, n % 97);
    assert.equal(faHex(F.faHmacSha1(k, m)), createHmac('sha1', k).update(m).digest('hex'), 'hmac len ' + n);
  }
});

test('家族の TOTP: HMAC-SHA1 は RFC 2202 の試験値と同じ（長い鍵も）', () => {
  const F = faCore();
  assert.equal(faHex(F.faHmacSha1(new Uint8Array(20).fill(0x0b), faAscii('Hi There'))), 'b617318655057264e28bc0b6fb378c8ef146be00');
  assert.equal(faHex(F.faHmacSha1(faAscii('Jefe'), faAscii('what do ya want for nothing?'))), 'effcdf6ae5eb2fa2d27416d5f184df9c259a7c79');
  assert.equal(faHex(F.faHmacSha1(new Uint8Array(80).fill(0xaa), faAscii('Test Using Larger Than Block-Size Key - Hash Key First'))), 'aa4ae5e15272d00e95705637ce8a3b55ed402112');
});

test('家族の TOTP: HOTP は RFC 4226、TOTP は RFC 6238 の試験値と同じ', () => {
  const F = faCore();
  const key = faAscii('12345678901234567890');
  const hotp = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  hotp.forEach((c, i) => assert.equal(F.faHotp(key, i).code, c, 'counter ' + i));
  const totp = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [t, c] of totp) assert.equal(F.faTotp(key, t, 30, 8).code, c, 'time ' + t);
  assert.equal(faHex(F.faCounterBytes(20000000000 / 30 | 0)), '0000000027bc86aa');
  assert.equal(faHex(F.faCounterBytes(2 ** 40 + 5)), '0000010000000005');
  const r = F.faTotp(key, 59.25);
  assert.equal(r.step, 1);
  assert.ok(Math.abs(r.left - 0.75) < 1e-9);
});

test('家族の TOTP: Base32 は RFC 4648 の試験値と同じで、空白や小文字も読める', () => {
  const F = faCore();
  const want = { '': '', f: 'MY', fo: 'MZXQ', foo: 'MZXW6', foob: 'MZXW6YQ', fooba: 'MZXW6YTB', foobar: 'MZXW6YTBOI' };
  for (const [s, b] of Object.entries(want)) {
    assert.equal(F.faB32(faAscii(s)), b);
    assert.equal(faHex(F.faB32Decode(b)), faHex(faAscii(s)));
  }
  assert.equal(faHex(F.faB32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq')), faHex(faAscii('12345678901234567890')));
  assert.equal(faHex(F.faB32Decode('MZXW6YTBOI======')), faHex(faAscii('foobar')));
  assert.throws(() => F.faB32Decode('ABC1'));
  const k = Uint8Array.from({ length: 20 }, (_, i) => (i * 37 + 11) & 255);
  assert.equal(F.faB32(k).length, 32);
  assert.equal(faHex(F.faB32Decode(F.faB32(k))), faHex(k));
});

test('家族の TOTP: otpauth の URI は間隔 30 秒なら period を省く', () => {
  const F = faCore();
  const o = { issuer: 'Kazoku', account: 'family', secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', digits: 6 };
  assert.equal(F.faUri({ ...o, period: 30 }), 'otpauth://totp/Kazoku:family?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Kazoku');
  assert.equal(F.faUri({ ...o, period: 300 }), 'otpauth://totp/Kazoku:family?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Kazoku&period=300');
  assert.equal(faHex(F.faUtf8('a家')), '61e5aeb6');
});

test('家族の TOTP: 前の 3 桁を、今・1 つ前・次の番号と比べる', () => {
  const F = faCore();
  const key = faAscii('12345678901234567890');
  const t = 1234567890, c0 = F.faTotp(key, t).code, cp = F.faTotp(key, t - 30).code, cn = F.faTotp(key, t + 30).code;
  assert.equal(new Set([c0.slice(0, 3), cp.slice(0, 3), cn.slice(0, 3)]).size, 3);
  assert.equal(F.faMatchHalf(key, t, c0.slice(0, 3), 'first'), 0);
  assert.equal(F.faMatchHalf(key, t, cp.slice(0, 3), 'first'), -1);
  assert.equal(F.faMatchHalf(key, t, cn.slice(0, 3), 'first'), 1);
  assert.equal(F.faMatchHalf(key, t, cn.slice(0, 3), 'first', 30, false), null);
  assert.equal(F.faMatchHalf(key, t, c0.slice(3), 'last'), 0);
  const miss = ['000', '111', '222', '333', '444', '555', '666', '777', '888', '999'].find((s) => ![c0, cp, cn].some((c) => c.slice(0, 3) === s));
  assert.equal(F.faMatchHalf(key, t, miss, 'first'), null);
});

test('家族の TOTP: 当てずっぽうで通る割合は約 1/1000、前後も認めると約 3/1000', () => {
  const F = faCore();
  const key = faAscii('12345678901234567890');
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const rate = (win) => { let h = 0; for (let i = 0; i < 20000; i++) if (F.faGuessTrial(key, rnd, 30, win)) h++; return h / 20000; };
  const one = rate(false), three = rate(true);
  assert.ok(one > 0.0003 && one < 0.002, 'one ' + one);
  assert.ok(three > 0.0018 && three < 0.0045, 'three ' + three);
});

test('家族の TOTP: QR コードの誤り訂正の語は、どの塊も符号の条件（シンドロームが 0）を満たす', () => {
  const F = faCore();
  const uri = 'otpauth://totp/Kazoku:family?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Kazoku';
  const bytes = F.faUtf8(uri);
  assert.equal(bytes.length, 82);
  assert.equal(F.faQrVersion(82), 5);
  assert.equal(F.faQrVersion(84), 5);
  assert.equal(F.faQrVersion(85), 6);
  assert.equal(F.faQrVersion(213), 10);
  assert.equal(F.faQrVersion(214), 0);
  for (const v of [1, 5, 8, 10]) {
    const n = [14, 84, 152, 213][[1, 5, 8, 10].indexOf(v)];
    const w = F.faQrCodewords(Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255), v);
    assert.equal(w.cw.length, [26, 134, 242, 346][[1, 5, 8, 10].indexOf(v)]);
    w.blocks.forEach((b, i) => {
      const syn = F.faRsSyndromes([...b, ...w.eccs[i]], w.eccs[i].length);
      assert.ok(syn.every((x) => x === 0), `版 ${v} の塊 ${i}`);
    });
  }
  const w = F.faQrCodewords(bytes, 5);
  assert.deepEqual(Array.from(w.data.slice(0, 3)), [0x45, 0x26, 0xf7]);
  // 4 + 8 + 82×8 + 終わりの 4 ビット = 84 語。残りの 2 語は 0xec, 0x11 で埋める
  assert.equal(w.data.length, 86);
  assert.deepEqual([w.data[84], w.data[85]], [0xec, 0x11]);
});

test('家族の TOTP: QR コードの目印と形式情報が決まりどおりに置かれる', () => {
  const F = faCore();
  const q = F.faQr('otpauth://totp/Kazoku:family?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Kazoku');
  assert.equal(q.ver, 5);
  assert.equal(q.size, 37);
  const at = (x, y) => q.m[y * q.size + x];
  for (const [cx, cy] of [[3, 3], [33, 3], [3, 33]]) {
    for (let d = -3; d <= 3; d++) {
      assert.equal(at(cx + d, cy - 3), 1);
      assert.equal(at(cx - 3, cy + d), 1);
    }
    assert.equal(at(cx, cy), 1);
    assert.equal(at(cx + 2, cy), 0);
  }
  for (let i = 8; i < q.size - 8; i++) { assert.equal(at(6, i), i % 2 === 0 ? 1 : 0); assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0); }
  assert.equal(at(8, q.size - 8), 1);
  assert.equal(at(30, 30), 1);
  assert.equal(at(29, 30), 0);
  // 形式情報を 2 か所から読み戻すと同じで、マスクの番号が入っている
  const a = [], b = [];
  for (let i = 0; i <= 5; i++) a[i] = at(8, i);
  a[6] = at(8, 7); a[7] = at(8, 8); a[8] = at(7, 8);
  for (let i = 9; i < 15; i++) a[i] = at(14 - i, 8);
  for (let i = 0; i < 8; i++) b[i] = at(q.size - 1 - i, 8);
  for (let i = 8; i < 15; i++) b[i] = at(8, q.size - 15 + i);
  const num = (arr) => arr.reduce((s, v, i) => s | (v << i), 0);
  assert.equal(num(a), num(b));
  assert.equal(num(a), F.faQrFormatBits(q.mask));
  assert.equal((num(a) ^ 0x5412) >>> 10, q.mask);
  assert.equal(F.faQrFormatBits(0), 0x5412);
  // 同じ文字なら同じ結果で、マスクは減点が最も少ないもの
  const q2 = F.faQr('otpauth://totp/Kazoku:family?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Kazoku');
  assert.equal(Buffer.from(q2.m).toString('hex'), Buffer.from(q.m).toString('hex'));
  assert.equal(q.penalties[q.mask], Math.min(...q.penalties));
  assert.throws(() => F.faQr('x'.repeat(214)));
});

// ---- 準惑星の候補の探し方（tr-20261130-precovery-orbits） ----
const PRECOV = 'tr-20261130-precovery-orbits';
const PRECOV_NAMES = ['AS', 'DEG', 'C_AU', 'KMS', 'ARCH', 'orbitFromElements', 'orbitFromState', 'stateAt', 'posAt', 'observe', 'truthOrbit',
  'describe', 'makeSky', 'rhoRange', 'rhodOf', 'tryOrbit', 'confirmOrbit', 'lookup', 'pointsNear', 'ymd', 'yearOf'];

test('準惑星の候補: 位置と速さから作り直した軌道は、元の軌道と同じ所を通る', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  const o = X.orbitFromElements(30, 0.3, 0.4, 1.1, 2.3, 0.7, 2020);
  const s = X.stateAt(o, 2021.5);
  const o2 = X.orbitFromState([s[0], s[1], s[2]], [s[3], s[4], s[5]], 2021.5);
  assert.ok(Math.abs(o2.a - 30) < 1e-9 && Math.abs(o2.e - 0.3) < 1e-9);
  for (const t of [1990, 2000.3, 2021.5, 2050]) {
    const p = X.posAt(o, t), q = X.posAt(o2, t);
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-8, String(t));
  }
  // 楕円の上: 太陽からの距離は a(1 − e) と a(1 + e) の間
  for (let t = 2000; t < 2170; t += 3.7) {
    const r = Math.hypot(...X.posAt(o, t));
    assert.ok(r > 21 - 1e-9 && r < 39 + 1e-9);
  }
  // 双曲線（太陽から離れていく）は null
  assert.equal(X.orbitFromState([50, 0, 0], [0, 2, 0], 2000), null);
});

test('準惑星の候補: 答えの軌道は記事の数字（32〜79 au・12°・約 410 年）で、光は約 11 時間かかる', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  const T = X.truthOrbit(), d = X.describe(T, 2025.3);
  assert.ok(Math.abs(d.q - 32.19) < 0.01 && Math.abs(d.Q - 78.81) < 0.01);
  assert.ok(Math.abs(d.i - 12) < 1e-9);
  assert.ok(d.period > 405 && d.period < 420);
  const ob = X.observe(T, 2025.3), hours = ob[2] / X.C_AU * 365.25 * 24;
  assert.ok(hours > 10.4 && hours < 11.2, String(hours));
  assert.equal(X.ymd(X.yearOf(2025, 4, 8)), '2025-04-08');
});

test('準惑星の候補: 同じ種なら同じ空、違う種なら違う空になり、本物の天体は画像の中にある', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  const a = X.makeSky(5), b = X.makeSky(5), c = X.makeSky(6);
  assert.equal(a.obs[3].l, b.obs[3].l);
  assert.equal(a.imgs[7].xs.length, b.imgs[7].xs.length);
  assert.notEqual(a.obs[3].l, c.obs[3].l);
  assert.equal(a.imgs.length, X.ARCH.length);
  a.imgs.forEach((im, k) => {
    // 本物の天体の位置を聞くと、本物（番号は点の数と同じ）が返る
    assert.equal(X.lookup(a, k, im.obj[0], im.obj[1], 0.5), im.xs.length);
    assert.ok(X.pointsNear(a, k, im.obj[0], im.obj[1], 5).some((p) => p.real));
    // 画像の外は -2
    assert.equal(X.lookup(a, k, im.rad * 1.5, 0, 3), -2);
  });
});

test('準惑星の候補: 2025 年の観測だけで距離は 1 au より狭く絞れ、その中に本当の距離がある', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  const sky = X.makeSky(2), R = X.rhoRange(sky, 0.15);
  const t0 = sky.t0, rho = X.observe(sky.truth, t0)[2];
  assert.ok(R.lo < rho && rho < R.hi, `${R.lo} ${rho} ${R.hi}`);
  assert.ok(R.hi - R.lo < 1);
  assert.ok(R.rmsBest < 0.12);
});

// 本当の距離のまわりだけを細かく試し、最も多く当たった軌道を確かめる
function precovSearch(X, sky, shift, wSpan, nr, nw) {
  const R = X.rhoRange(sky, 0.15), span = R.hi - R.lo;
  let best = null;
  for (let i = 0; i < nr; i++) for (let j = 0; j < nw; j++) {
    const rho = R.lo - span * 0.25 + span * 1.5 * (i + 0.5) / nr, w = -wSpan + 2 * wSpan * (j + 0.5) / nw;
    const q = X.tryOrbit(sky, rho, w, shift, 3, 0.15);
    if (q.bound && q.hits >= 0 && (!best || q.hits > best.hits || (q.hits === best.hits && q.rms < best.rms))) best = q;
  }
  const hits = [];
  best.hit.forEach((j, k) => {
    if (j < 0) return;
    const im = sky.imgs[k], real = j === im.xs.length;
    hits.push({ k, x: real ? im.obj[0] : im.xs[j], y: real ? im.obj[1] : im.ys[j], real });
  });
  return { best, C: X.confirmOrbit(sky, { o: best.o, hits }, shift, 1) };
}

test('準惑星の候補: 総当たりで当たった軌道を合わせ直すと、13 枚の全部が本物で、ずれは 0.15″ より小さい', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  for (const seed of [1, 3]) {
    const sky = X.makeSky(seed), { best, C } = precovSearch(X, sky, 0, 0.12, 40, 80);
    assert.ok(best.hits >= 6, `種 ${seed}: ${best.hits}`);
    assert.equal(C.ok, true);
    assert.equal(C.hits.length, 13);
    assert.ok(C.hits.every((h) => h.real));
    assert.ok(C.fit.rms < 0.15, String(C.fit.rms));
    const d = X.describe(C.o, 2025.3);
    assert.ok(Math.abs(d.Q - 78.81) < 0.05 && Math.abs(d.q - 32.19) < 0.2);
  }
});

test('準惑星の候補: 昔の画像の時刻を 0.5 日ずらすと、本物と言える軌道が見つからない', () => {
  const X = trendCore(PRECOV, PRECOV_NAMES);
  const sky = X.makeSky(1), { best, C } = precovSearch(X, sky, 0.5 / 365.25, 0.9, 50, 240);
  assert.ok(best.hits < 9, String(best.hits));
  assert.equal(C.ok, false);
});

const SUDOKU = 'tr-20261130-sudoku-unique';
const SUDOKU_NAMES = ['sdkParse', 'sdkNew', 'sdkRun', 'sdkSolutions', 'sdkTryAssume', 'sdkApply', 'sdkMake', 'sdkRect', 'sdkBug', 'sdkCands'];
const SUDOKU_A = '000005000000007600370600120010000007063000900059304000030100040000070590004900001';
const SUDOKU_B = '002000000149005000000308000800010900600807000005006040000001680000053017000700002';

test('数独: 答えの数を総当たりで数える（空の盤は 2 つ以上、ぶつかる盤は 0、見本の問題は 1）', () => {
  const X = trendCore(SUDOKU, SUDOKU_NAMES);
  assert.equal(X.sdkSolutions(new Array(81).fill(0), 2).length, 2);
  const bad = new Array(81).fill(0);
  bad[0] = 5; bad[8] = 5;
  assert.equal(X.sdkSolutions(bad, 2).length, 0);
  assert.equal(X.sdkSolutions(X.sdkParse(SUDOKU_A), 2).length, 1);
  assert.equal(X.sdkSolutions(X.sdkParse(SUDOKU_B), 2).length, 1);
  assert.throws(() => X.sdkParse('123'));
});

test('数独: 基本の手だけでは止まり、「答えは 1 つ」を使うと本当の答えまで解ける', () => {
  const X = trendCore(SUDOKU, SUDOKU_NAMES);
  for (const [str, want, n] of [[SUDOKU_A, 'rect', 2], [SUDOKU_B, 'bug', 1]]) {
    const basic = X.sdkRun(str, false);
    assert.equal(basic.solved, false);
    assert.equal(basic.broken, false);
    const run = X.sdkRun(str, true);
    assert.equal(run.solved, true);
    assert.equal(run.broken, false);
    const sol = X.sdkSolutions(X.sdkParse(str), 1)[0];
    assert.equal(run.s.g.join(''), sol.join(''));
    const kinds = run.moves.filter((m) => m.unique).map((m) => m.kind);
    assert.equal(kinds.filter((k) => k === want).length, n, kinds.join(','));
  }
});

test('数独: 手が入れる数と消す候補は、どれも本当の答えと合う（乱数で作った 12 問）', () => {
  const X = trendCore(SUDOKU, SUDOKU_NAMES);
  let made = 0, uniq = 0;
  for (let seed = 1; made < 12; seed++) {
    const m = X.sdkMake(seed, '');
    if (!m) continue;
    made++;
    const s = X.sdkNew(m.str);
    const run = X.sdkRun(m.str, true);
    for (const mv of run.moves) {
      for (const [i, d] of mv.place) assert.equal(m.sol[i], d, mv.kind + ' ' + seed);
      for (const [i, d] of mv.remove) assert.notEqual(m.sol[i], d, mv.kind + ' ' + seed);
      if (mv.unique) {
        uniq++;
        // 仮定どおりに総当たりすると、答えは 0 個（答えが 1 つの問題なので）
        assert.equal(X.sdkTryAssume(s, mv), 0, mv.kind + ' ' + seed);
      }
      X.sdkApply(s, mv);
    }
  }
  assert.ok(uniq >= 12, '一意性の手 ' + uniq);
});

test('数独: 問題づくりは種が同じなら同じ問題で、見本の 2 問はこの方法で作れる', () => {
  const X = trendCore(SUDOKU, SUDOKU_NAMES);
  assert.equal(X.sdkMake(99, 'rect').str, SUDOKU_A);
  assert.equal(X.sdkMake(84, 'bug').str, SUDOKU_B);
  assert.equal(X.sdkMake(99, 'bug'), null);
  const m = X.sdkMake(83, 'rect');
  assert.equal(X.sdkMake(83, 'rect').str, m.str);
  assert.equal(X.sdkSolutions(X.sdkParse(m.str), 2).length, 1);
});

test('数独: ユニーク長方形は 2 つのブロックにまたがる形だけ、BUG+1 は 3 つ目の候補が 1 マスだけのときだけ', () => {
  const X = trendCore(SUDOKU, SUDOKU_NAMES);
  const mask = (...ds) => ds.reduce((a, d) => a | (1 << d), 0);
  // 空の盤に候補を直接書く。1・2 行目 × 1・2 列目は同じブロックの中なので長方形にならない
  const make = () => { const s = X.sdkNew('0'.repeat(81)); s.c.fill(mask(1, 2, 3, 4, 5, 6, 7, 8, 9)); return s; };
  let s = make();
  s.c[0] = mask(1, 2); s.c[1] = mask(1, 2); s.c[9] = mask(1, 2); s.c[10] = mask(1, 2, 3);
  for (let i = 0; i < 81; i++) if (![0, 1, 9, 10].includes(i)) s.c[i] = mask(4, 5, 6);
  assert.equal(X.sdkRect(s), null);
  // 1・2 行目 × 1・4 列目は 2 つのブロック（左上と上）にまたがる
  s = make();
  for (let i = 0; i < 81; i++) s.c[i] = mask(4, 5, 6);
  s.c[0] = mask(1, 2); s.c[3] = mask(1, 2); s.c[9] = mask(1, 2); s.c[12] = mask(1, 2, 7);
  const mv = X.sdkRect(s);
  assert.equal(mv.kind, 'rect');
  assert.equal(mv.target, 12);
  assert.equal(mv.remove.map(([i, d]) => i + ':' + d).join(' '), '12:1 12:2');
  // 4 つのブロックにまたがる長方形（1・4 行目 × 1・4 列目）は使わない
  s = make();
  for (let i = 0; i < 81; i++) s.c[i] = mask(4, 5, 6);
  s.c[0] = mask(1, 2); s.c[3] = mask(1, 2); s.c[27] = mask(1, 2); s.c[30] = mask(1, 2, 7);
  assert.equal(X.sdkRect(s), null);
  // 候補が 3 つのマスが 2 つあると BUG+1 にしない
  const st = X.sdkNew(SUDOKU_B);
  const run = X.sdkRun(SUDOKU_B, true);
  for (const m of run.moves) { if (m.kind === 'bug') break; X.sdkApply(st, m); }
  const bug = X.sdkBug(st);
  assert.equal(bug.kind, 'bug');
  const other = st.c.findIndex((m, i) => i !== bug.target && m);
  st.c[other] |= mask(1, 2, 3, 4, 5, 6, 7, 8, 9);
  assert.equal(X.sdkBug(st), null);
});

// ---- お手本から規則を探す（AlexNot の小さい版） ----
const SYM = 'tr-20261201-symbolic-grid-rules';
const SYM_NAMES = ['syFrom', 'syShapes', 'syGridOp', 'syRun', 'syEval', 'syTask', 'sySolve', 'syPosterior', 'syProgText', 'syWrong', 'sySeparate', 'syKey', 'SY_PUZZLES'];

test('規則探し: 形に分けて、穴の数・大きさ・一番大きいかを数える', () => {
  const { syFrom, syShapes } = trendCore(SYM, SYM_NAMES);
  const g = syFrom([
    '555000000',
    '505055500',
    '555050500',
    '000055500',
    '000050500',
    '330055500',
    '330000000',
  ]);
  const sh = syShapes(g, 0);
  const sum = Array.from(sh, (s) => [s.color, s.area, s.holes, s.width, s.height, s.largest, s.smallest].join(','));
  assert.deepEqual(sum, ['5,8,1,3,3,false,false', '5,13,2,3,5,true,false', '3,4,0,2,2,false,true']);
});

test('規則探し: 盤の操作（4 回回すと元に戻る・鏡写しをつなぐと幅が 2 倍）', () => {
  const { syFrom, syGridOp } = trendCore(SYM, SYM_NAMES);
  const g = syFrom(['120', '304']);
  let r = g;
  for (let k = 0; k < 4; k++) r = syGridOp(r, 'rot90');
  assert.equal(r.a.join(''), g.a.join(''));
  const q = syGridOp(g, 'rot90');
  assert.deepEqual([q.h, q.w, q.a.join('')], [3, 2, '310240']);
  const m = syGridOp(g, 'mirR');
  assert.deepEqual([m.h, m.w, m.a.join('')], [2, 6, '120021304403']);
  const t = syGridOp(syGridOp(g, 'trans'), 'trans');
  assert.equal(t.a.join(''), g.a.join(''));
});

test('規則探し: 落とすと、ほかの形か盤の端に当たって止まる', () => {
  const { syFrom, syRun } = trendCore(SYM, SYM_NAMES);
  const g = syFrom(['0220', '0000', '0300', '0000']);
  const r = syRun([{ k: 'fall', sel: [], d: 0 }], g).g;
  assert.equal(r.a.join(''), '0000' + '0000' + '0220' + '0300');
  const s = syRun([{ k: 'fall', sel: [{ p: 'color', v: 2 }], d: 3 }], g).g;
  assert.equal(s.a.join(''), '0022' + '0000' + '0300' + '0000');
});

test('規則探し: 変える形を全部選び、変えない形を選ばない条件を探す', () => {
  const { sySeparate } = trendCore(SYM, SYM_NAMES);
  const mk = (color, area) => ({ color, area, holes: 0, width: 1, height: 1, largest: false, smallest: false });
  const pos = [mk(1, 3), mk(1, 5)], neg = [mk(2, 3), mk(4, 5)];
  const sels = sySeparate(pos, neg).map((s) => JSON.stringify(s));
  assert.equal(sels[0], JSON.stringify([{ p: 'color', v: 1 }]));
  // 色は同じでも大きさで分けられないときは、大きさだけの条件を出さない
  assert.ok(!sels.includes(JSON.stringify([{ p: 'area', v: 3 }])) || sels.indexOf(JSON.stringify([{ p: 'area', v: 3 }])) > 0);
});

test('規則探し: 規則が言葉にある 8 問は、お手本だけから正解を 1 位で答える', () => {
  const { syTask, sySolve, syPosterior, syWrong, syEval } = trendCore(SYM, SYM_NAMES);
  for (let pi = 0; pi < 8; pi++) {
    const task = syTask(pi, 1);
    const truth = syEval(task, task.rule);
    assert.equal(truth.err, 0, task.name);
    const st = sySolve(task);
    assert.equal(st.best.err, 0, task.name);
    assert.ok(st.best.total <= truth.total + 1e-9, task.name);
    const post = syPosterior(st, task.test.i);
    assert.equal(syWrong(post.answers[0].g, task.test.o), 0, task.name);
    assert.ok(post.answers[0].p > 0.5, task.name);
  }
});

test('規則探し: 決まらない問題は答えを 2 つ以上残し、言葉に無い規則は「分からない」になる', () => {
  const { syTask, sySolve, syPosterior, syProgText, syKey } = trendCore(SYM, SYM_NAMES);
  const t8 = syTask(8, 1);
  const p8 = syPosterior(sySolve(t8), t8.test.i);
  assert.ok(p8.answers.length >= 2);
  const texts = p8.answers.map((a) => syProgText(a.progs[0].prog));
  assert.ok(texts.includes('形(一番大きい).消す()'));
  assert.ok(texts.includes('形(色=赤).消す()'));
  assert.notEqual(syKey(p8.answers[0].g), syKey(p8.answers[1].g));
  const t9 = syTask(9, 1);
  const p9 = syPosterior(sySolve(t9), t9.test.i);
  assert.equal(p9.answers.length, 0);
  assert.ok(p9.unknown > 0.999);
});

test('規則探し: 正しい盤のどこかに同じ色・同じ形があるかを、ずらして探す', () => {
  const { syFrom, syShapes, syFound } = trendCore(SYM, ['syFrom', 'syShapes', 'syFound']);
  const g = syFrom(['2200', '0200', '0003', '0000']);
  const [l, dot] = Array.from(syShapes(g, 0)).sort((a, b) => b.area - a.area);
  assert.equal(syFound(l, g.w, syFrom(['0000', '0000', '0220', '0020'])), true);
  assert.equal(syFound(l, g.w, syFrom(['0000', '0000', '0220', '0200'])), false);
  assert.equal(syFound(dot, g.w, syFrom(['0000', '0000', '0220', '0020'])), false);
  assert.equal(syFound(dot, g.w, syFrom(['3000', '0000', '0000', '0000'])), true);
});

const LATTICE = 'tr-20261201-lattice-lll';
const LAT_NAMES = ['latRng', 'latMod', 'latInv', 'latInvMat', 'latKeygen', 'latEncBit', 'latDecBit', 'latBytes', 'latText',
  'latBits', 'latUnbits', 'latEmbed', 'latLLL', 'latRecover', 'latNorm', 'latGauss2', 'latRound2', 'latNearest2'];

test('格子暗号: q を法とした逆数と逆行列が、掛けると 1 と単位行列になる', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  for (const q of [97, 257, 3329]) for (let a = 1; a < 60; a++) assert.equal((a * L.latInv(a, q)) % q, 1);
  assert.equal(L.latInv(0, 97), 0);
  const rnd = L.latRng(5);
  for (let t = 0; t < 10; t++) {
    const n = 2 + (t % 6), M = [];
    for (let i = 0; i < n; i++) M.push(Array.from({ length: n }, () => Math.floor(rnd() * 97)));
    const inv = L.latInvMat(M, 97);
    if (!inv) continue;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      let acc = 0;
      for (let k = 0; k < n; k++) acc += M[i][k] * inv[k][j];
      assert.equal(acc % 97, i === j ? 1 : 0);
    }
  }
  assert.equal(L.latInvMat([[1, 2], [2, 4]], 97), null);
});

test('格子暗号: 文字とビットの変換が元に戻り、秘密 s で暗号文が元の文に戻る', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  for (const s of ['格子', 'LWE', 'ML-KEM 🔑', '']) assert.equal(L.latText(L.latUnbits(L.latBits(L.latBytes(s)))), s);
  assert.equal(L.latBytes('格').join(','), '230,160,188');
  for (const n of [4, 16, 32, 64]) {
    const key = L.latKeygen(n, 2 * n, 97, 100 + n);
    assert.equal(key.A.length, 2 * n);
    // b = A·s + e (mod q)、e は -1・0・1
    for (let i = 0; i < key.m; i++) {
      assert.ok(Math.abs(key.e[i]) <= 1);
      let acc = key.e[i];
      for (let j = 0; j < n; j++) acc += key.A[i][j] * key.s[j];
      assert.equal(L.latMod(acc, 97), key.b[i]);
    }
    const rnd = L.latRng(n);
    const bits = L.latBits(L.latBytes('格子暗号'));
    const back = bits.map((b) => L.latDecBit(key.s, L.latEncBit(key, b, rnd), 97));
    assert.equal(L.latText(L.latUnbits(back)), '格子暗号');
    // 違う秘密では戻らない
    const wrong = key.s.map((x, j) => (j === 0 ? (x + 1) % 97 : x));
    const bad = bits.map((b) => L.latDecBit(wrong, L.latEncBit(key, b, rnd), 97));
    assert.notEqual(bad.join(''), bits.join(''));
  }
});

test('格子暗号: 埋め込みの格子は (e, 1) を含み、行列式は q^(m−n)', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  const key = L.latKeygen(6, 12, 97, 7);
  const rows = L.latEmbed(key, 1);
  assert.equal(rows.length, 13);
  assert.equal(rows[12].join(','), key.b.concat([1]).join(','));
  // (e, 1) = (b, 1) − (A·s を表す格子の点) なので、正しい s で解けば e になる
  const rec = L.latRecover(key, [key.e.concat([1]), key.e.map((x) => -x).concat([-1])], 1);
  assert.ok(rec);
  assert.equal(rec.s.join(','), key.s.join(','));
  assert.equal(rec.e.join(','), key.e.join(','));
  // 最後の成分が ±1 でも、式に合わないベクトルは採らない
  assert.equal(L.latRecover(key, [key.e.map((x, i) => (i === 0 ? x + 1 : x)).concat([1])], 1), null);
});

test('格子暗号: LLL の後も格子は同じ（行列式が同じ）で、簡約の条件を満たす', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  const key = L.latKeygen(8, 16, 97, 21);
  const st = L.latLLL(L.latEmbed(key, 1), 0.99);
  while (!st.step(1000));
  const d = st.d, b = st.b.map((r) => Array.from(r));
  for (const r of b) for (const x of r) assert.equal(x, Math.round(x));
  // グラム・シュミットをやり直す
  const bs = [], Bn = [], mu = b.map(() => new Array(d).fill(0));
  for (let k = 0; k < d; k++) {
    const s = b[k].slice();
    for (let j = 0; j < k; j++) {
      mu[k][j] = b[k].reduce((a, x, i) => a + x * bs[j][i], 0) / Bn[j];
      for (let i = 0; i < s.length; i++) s[i] -= mu[k][j] * bs[j][i];
    }
    bs.push(s);
    Bn.push(s.reduce((a, x) => a + x * x, 0));
  }
  // |det| = 直交成分の長さの積 = 97^(16−8)
  const logDet = Bn.reduce((a, x) => a + Math.log(x) / 2, 0);
  assert.ok(Math.abs(logDet - 8 * Math.log(97)) < 1e-6);
  for (let k = 1; k < d; k++) {
    for (let j = 0; j < k; j++) assert.ok(Math.abs(mu[k][j]) <= 0.5 + 1e-9);
    assert.ok(Bn[k] >= (0.99 - mu[k][k - 1] ** 2) * Bn[k - 1] - 1e-6);
  }
});

test('格子暗号: n が小さければ LLL が公開鍵だけから秘密 s を取り出す', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  for (const n of [4, 8, 12, 16]) for (const seed of [1, 2]) {
    const key = L.latKeygen(n, 2 * n, 97, seed * 1000 + n);
    const st = L.latLLL(L.latEmbed(key, 1), 0.99);
    while (!st.step(1000));
    const rec = L.latRecover(key, st.b, 1);
    assert.ok(rec, `n=${n} seed=${seed}`);
    assert.equal(rec.s.join(','), key.s.join(','));
  }
});

test('格子暗号: 2 次元のガウスの方法は、同じ格子の短い基底を返す', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  const det = (u, v) => u[0] * v[1] - u[1] * v[0];
  const n2 = (p) => p[0] * p[0] + p[1] * p[1];
  for (const [g1, g2, k1, k2] of [[[5, 1], [-1, 4], 2, 3], [[4, -2], [2, 5], 3, 1], [[6, 0], [1, 5], 1, 2]]) {
    const b1 = [g1[0] + k2 * g2[0], g1[1] + k2 * g2[1]];
    const c = k1 * k2 + 1;
    const b2 = [k1 * g1[0] + c * g2[0], k1 * g1[1] + c * g2[1]];
    const steps = L.latGauss2(b1, b2);
    const end = steps[steps.length - 1];
    assert.equal(steps[0].kind, 'start');
    assert.equal(end.kind, 'end');
    for (const s of steps) assert.equal(Math.abs(det(s.u, s.v)), Math.abs(det(g1, g2)));
    assert.ok(n2(end.u) <= n2(end.v));
    assert.ok(2 * Math.abs(end.u[0] * end.v[0] + end.u[1] * end.v[1]) <= n2(end.u));
    assert.equal(Math.min(n2(end.u), n2(end.v)), Math.min(n2(g1), n2(g2), n2([g1[0] + g2[0], g1[1] + g2[1]]), n2([g1[0] - g2[0], g1[1] - g2[1]])));
  }
});

test('格子暗号: 短い基底で四捨五入すると元の点に戻り、一番近い点は総当たりと同じ', () => {
  const L = trendCore(LATTICE, LAT_NAMES);
  const u = [5, 1], v = [-1, 4];
  const rnd = L.latRng(9);
  for (let t = 0; t < 300; t++) {
    const i = Math.floor(rnd() * 9) - 4, j = Math.floor(rnd() * 9) - 4;
    const p = [i * u[0] + j * v[0], i * u[1] + j * v[1]];
    const r = rnd() * 1.2, a = rnd() * 6.283;
    const x = [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)];
    const q = L.latRound2(u, v, x);
    assert.ok(Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9);
    const y = [rnd() * 40 - 20, rnd() * 40 - 20];
    const near = L.latNearest2(u, v, y);
    let best = Infinity;
    for (let a2 = -10; a2 <= 10; a2++) for (let b2 = -10; b2 <= 10; b2++) {
      best = Math.min(best, (a2 * u[0] + b2 * v[0] - y[0]) ** 2 + (a2 * u[1] + b2 * v[1] - y[1]) ** 2);
    }
    assert.ok(Math.abs((near[0] - y[0]) ** 2 + (near[1] - y[1]) ** 2 - best) < 1e-9);
  }
  // 悪い基底では、ずれの小さい点でも別の点を答えることがある
  const bu = [5 + 3 * -1, 1 + 3 * 4], bv = [2 * 5 + 7 * -1, 2 * 1 + 7 * 4];
  let miss = 0;
  for (let t = 0; t < 200; t++) {
    const p = [0, 0], r = rnd() * 1.2, a = rnd() * 6.283;
    const q = L.latRound2(bu, bv, [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)]);
    if (q[0] !== 0 || q[1] !== 0) miss++;
  }
  assert.ok(miss > 20, String(miss));
});

// ---- 12 台の PC で 1 つの言語モデルを育てる（CrowdGPT） ----
const CROWD = 'tr-20261201-crowd-train';
const CROWD_NAMES = ['cgRng', 'cgVocab', 'cgShard', 'cgPairs', 'cgModel', 'cgInit', 'cgGrad', 'cgLocalTrain', 'cgEval', 'cgStartProbs',
  'cgSample', 'cgNorm', 'cgDist', 'cgCrossCheck', 'cgMerge', 'cgFlip', 'cgBias'];

test('みんなで学習: 文の塊は課題の番号で決まり、汚した塊は主語が全部ロボット', () => {
  const { cgVocab, cgShard, cgPairs } = trendCore(CROWD, CROWD_NAMES);
  const vocab = Array.from(cgVocab());
  assert.equal(vocab[0], '^');
  assert.equal(new Set(vocab).size, vocab.length);
  const a = Array.from(cgShard(5, 40, false)), b = Array.from(cgShard(5, 40, false)), c = Array.from(cgShard(6, 40, false));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const s of a) {
    assert.ok(s.endsWith('。'), s);
    for (const ch of s) assert.ok(vocab.includes(ch), ch);
  }
  // 普通の塊には 6 種類の主語が出て、汚した塊はロボットだけ
  const firsts = new Set(Array.from(cgShard(1, 300, false), (s) => s[0]));
  assert.equal(firsts.size, 6);
  for (const s of Array.from(cgShard(1, 50, true))) assert.ok(s.startsWith('ロボット'), s);
  // 組の数は文字の数と同じで、各文の最初の文脈は ^^^（0, 0, 0）
  const d = cgPairs(['ねこ。', 'いぬ。'], vocab);
  assert.equal(d.n, 6);
  assert.deepEqual(Array.from(d.ctx.slice(0, 3)), [0, 0, 0]);
  assert.deepEqual(Array.from(d.ctx.slice(9, 12)), [0, 0, 0]);
  assert.equal(vocab[d.tgt[2]], '。');
  assert.throws(() => cgPairs(['xyz'], vocab));
});

test('みんなで学習: 勾配は損失を少しずらした差と合う', () => {
  const { cgVocab, cgShard, cgPairs, cgModel, cgInit, cgGrad } = trendCore(CROWD, CROWD_NAMES);
  const vocab = cgVocab();
  const m = cgModel(vocab.length, 3, 5);
  const w = cgInit(m, 3);
  const data = cgPairs(cgShard(2, 4, false), vocab);
  const idx = [0, 3, 5, 8, 11];
  const g = new Float64Array(m.size);
  cgGrad(m, w, data, idx, g);
  const at = (ww) => cgGrad(m, ww, data, idx, new Float64Array(m.size));
  const pick = [m.oE + 2, m.oE + 3 * 5 + 1, m.oW1 + 7, m.oB1 + 2, m.oW2 + 11, m.oB2 + 4];
  for (const i of pick) {
    const e = 1e-6, wp = Float64Array.from(w), wm = Float64Array.from(w);
    wp[i] += e; wm[i] -= e;
    const num = (at(wp) - at(wm)) / (2 * e);
    assert.ok(Math.abs(num - g[i]) < 1e-6 + 1e-4 * Math.abs(num), `i=${i} 数値 ${num} 勾配 ${g[i]}`);
  }
});

test('みんなで学習: 手元の学習は損失を下げ、同じ種なら同じ差分、誤差があると少しだけずれる', () => {
  const { cgVocab, cgShard, cgPairs, cgModel, cgInit, cgLocalTrain, cgEval, cgDist, cgNorm } = trendCore(CROWD, CROWD_NAMES);
  const vocab = cgVocab();
  const m = cgModel(vocab.length, 4, 12);
  const w0 = cgInit(m, 7);
  const data = cgPairs(cgShard(3, 30, false), vocab);
  const o = { steps: 12, batch: 16, lr: 0.01, jitter: 0, taskSeed: 9, hwSeed: 1 };
  const a = cgLocalTrain(m, w0, data, o).delta, b = cgLocalTrain(m, w0, data, o).delta;
  assert.equal(cgDist(a, b), 0);
  const w1 = Float64Array.from(w0, (x, i) => x + a[i]);
  assert.ok(cgEval(m, w1, data) < cgEval(m, w0, data) - 0.3);
  const j1 = cgLocalTrain(m, w0, data, Object.assign({}, o, { jitter: 0.3, hwSeed: 2 })).delta;
  const j2 = cgLocalTrain(m, w0, data, Object.assign({}, o, { jitter: 0.3, hwSeed: 3 })).delta;
  const rel = cgDist(j1, j2) / cgNorm(j1);
  assert.ok(rel > 0.01 && rel < 0.5, String(rel));
});

test('みんなで学習: 照合はいちばん近い 2 つの距離を基準にし、倍率より離れた差分だけを外す', () => {
  const { cgCrossCheck } = trendCore(CROWD, CROWD_NAMES);
  const h1 = [1, 0, 0, 0], h2 = [1.1, 0, 0, 0], bad = [1, 0.5, 0, 0];
  let c = cgCrossCheck([h1, h2, bad], 3);
  assert.deepEqual(Array.from(c.keep), [true, true, false]);
  assert.ok(Math.abs(c.base - 0.1) < 1e-12);
  assert.ok(Math.abs(c.rel[0] - 1) < 1e-12 && Math.abs(c.rel[1] - 1) < 1e-12);
  assert.ok(Math.abs(c.rel[2] - 5) < 1e-9, String(c.rel[2]));
  // 倍率を 5 より大きくすると通る
  c = cgCrossCheck([h1, h2, bad], 5.5);
  assert.deepEqual(Array.from(c.keep), [true, true, true]);
  // 悪い 2 台が近いと、正直な 1 台の方が外れて見える（多数の側が勝つ）
  c = cgCrossCheck([[-3, 0, 0, 0], [-3.1, 0, 0, 0], [1, 0, 0, 0]], 5);
  assert.deepEqual(Array.from(c.keep), [true, true, false]);
});

test('みんなで学習: 合流は学習量で重みを付けて平均し、申告は中央値の cap 倍で抑える', () => {
  const { cgMerge, cgFlip, cgBias, cgDist, cgNorm } = trendCore(CROWD, CROWD_NAMES);
  let w = new Float64Array([0, 0]);
  cgMerge(w, [[1, 0], [2, 0], [10, 1]], [1, 1, 100], [true, true, true], 0.5, 3);
  // 申告は 1・1・3 に抑えられ、(1 + 2 + 30) / 5 = 6.6、その半分
  assert.ok(Math.abs(w[0] - 3.3) < 1e-12 && Math.abs(w[1] - 0.3) < 1e-12, String(Array.from(w)));
  w = new Float64Array([0, 0]);
  const n = cgMerge(w, [[1, 0], [3, 0], [100, 100]], [1, 1, 1], [true, true, false], 1, 3);
  assert.deepEqual(Array.from(w), [2, 0]);
  assert.equal(n, 2);
  w = new Float64Array([5]);
  assert.equal(cgMerge(w, [[1]], [1], [false], 1, 3), 0);
  assert.equal(w[0], 5);
  // 壊す攻撃は逆向きの a 倍
  assert.deepEqual(Array.from(cgFlip([1, -2], 3)), [-3, 6]);
  // 偏らせる攻撃は、h から p の方へ「h と h2 の距離 × k」だけ寄せる
  const h = [1, 0, 0], h2 = [1, 0.1, 0], p = [1, 0, 2];
  const out = cgBias(h, h2, p, 4);
  assert.ok(Math.abs(cgDist(out, h) - 0.4) < 1e-12);
  assert.ok(Math.abs(out[2] - 0.4) < 1e-12 && out[1] === 0);
  assert.ok(Math.abs(cgNorm(cgBias(h, h, p, 4)) - 1) < 1e-12);
});

test('みんなで学習: 書かせた文は ^ を含まず、。で終わるか長さの上限で止まる', () => {
  const { cgRng, cgVocab, cgModel, cgInit, cgSample, cgStartProbs } = trendCore(CROWD, CROWD_NAMES);
  const vocab = cgVocab();
  const m = cgModel(vocab.length, 4, 8);
  const w = cgInit(m, 1);
  const r = cgRng(4);
  for (let k = 0; k < 20; k++) {
    const s = cgSample(m, w, vocab, r, 12);
    assert.ok(!s.includes('^'), s);
    assert.ok(s.endsWith('。') || [...s].length === 12, s);
  }
  const p = cgStartProbs(m, w);
  let sum = 0;
  for (const x of p) sum += x;
  assert.ok(Math.abs(sum - 1) < 1e-12);
});

// ---- 型を値の集合として扱う小さな型検査器（ty 1.0） ----
const SETTY = 'tr-20261202-set-types';
const SETTY_NAMES = ['tyCheck', 'tyShow', 'tyIsinst', 'tyTruthy', 'tyNorm', 'tyI', 'tyLit', 'tyAssignable'];
// 結果から「行番号:種類:文」の並びを作る（比べやすいように、この世界の配列にする）
const tyLines = (r, sev) => Array.from(r.diags).filter((d) => !sev || d.sev === sev).map((d) => (d.line + 1) + ':' + d.msg);

test('型の集合: isinstance の真は共通部分、偽は差（否定の型）になる', () => {
  const { tyShow, tyIsinst, tyI, tyNorm } = trendCore(SETTY, SETTY_NAMES);
  const obj = [tyI('object')];
  assert.equal(tyShow(tyIsinst(obj, 'int', true)), 'int');
  assert.equal(tyShow(tyIsinst(obj, 'int', false)), 'object & ~int');
  assert.equal(tyShow(tyIsinst(tyIsinst(obj, 'int', false), 'str', false)), 'object & ~int & ~str');
  // 除いた後に、除いたクラスで絞ると何も残らない（Never）
  assert.equal(tyShow(tyIsinst(tyIsinst(obj, 'int', false), 'int', true)), 'Never');
  // bool は int の子なので、int を bool で絞ると bool、除くと int & ~bool
  assert.equal(tyShow(tyIsinst([tyI('int')], 'bool', true)), 'bool');
  assert.equal(tyShow(tyIsinst([tyI('int')], 'bool', false)), 'int & ~bool');
  // 和集合は要素ごとに分ける
  const u = tyNorm([tyI('int'), tyI('str'), tyI('None')]);
  assert.equal(tyShow(tyIsinst(u, 'None', true)), 'None');
  assert.equal(tyShow(tyIsinst(u, 'None', false)), 'int | str');
});

test('型の集合: 真偽の絞り込みと、和集合を整える規則', () => {
  const { tyShow, tyTruthy, tyNorm, tyI, tyLit, tyAssignable } = trendCore(SETTY, SETTY_NAMES);
  const s = [tyI('str')];
  assert.equal(tyShow(tyTruthy(s, true)), 'str & ~Literal[""]');
  assert.equal(tyShow(tyTruthy(s, false)), 'Literal[""]');
  const n = tyNorm([tyI('int'), tyI('None')]);
  assert.equal(tyShow(tyTruthy(n, false)), 'Literal[0, False] | None');
  // 除いた部分と、その部分を足し直すと元に戻る
  assert.equal(tyShow(tyNorm(tyTruthy(s, true).concat(tyTruthy(s, false)))), 'str');
  assert.equal(tyShow(tyNorm([tyLit('bool', true), tyLit('bool', false)])), 'bool');
  assert.equal(tyShow(tyNorm([tyLit('int', 1), tyI('int')])), 'int');
  assert.equal(tyShow(tyNorm([tyLit('int', 1), tyLit('int', 2), tyI('None')])), 'Literal[1, 2] | None');
  // 代入できるか: Literal は元のクラスへ入る。None は str へ入らない。Unknown はどちらにも通る
  assert.ok(tyAssignable([tyLit('int', 3)], [tyI('int')]));
  assert.ok(tyAssignable([tyLit('bool', true)], [tyI('int')]));
  assert.ok(!tyAssignable(tyNorm([tyI('str'), tyI('None')]), [tyI('str')]));
  assert.ok(tyAssignable([{ k: 'unk' }], [tyI('str')]));
  assert.ok(!tyAssignable([tyI('list', [tyI('int')])], [tyI('list', [tyI('str')])]));
});

test('型検査器: reveal_type が、絞り込んだ型を返す', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const r = tyCheck([
    'def describe(x: object) -> str:',
    '    if isinstance(x, int):',
    '        reveal_type(x)',
    '        return "整数"',
    '    reveal_type(x)',
    '    if isinstance(x, (str, list)):',
    '        reveal_type(x)',
    '        return "文字列か一覧"',
    '    reveal_type(x)',
    '    return "そのほか"',
  ].join('\n'));
  assert.deepEqual(tyLines(r, 'type'), ['3:int', '5:object & ~int', '7:str | list[Unknown]', '9:object & ~int & ~str & ~list[Unknown]']);
  assert.equal(r.errors, 0);
  assert.equal(r.warns, 0);
});

test('型検査器: None の見落とし・合わない演算・Literal の計算', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const r = tyCheck([
    'def greet(name: str | None) -> str:',
    '    if name is None:',
    '        return "ようこそ"',
    '    return "こんにちは、" + name.upper()',
    'def shout(name: str | None) -> str:',
    '    return name.upper()',
    'def label(s: str) -> str:',
    '    total = 1 + 2 * 3',
    '    return s + total',
  ].join('\n'));
  assert.deepEqual(tyLines(r, 'error'), [
    '6:`str | None` のうち `None` には `upper` が無い（先に `None` を除く確かめが要る）',
    '9:`+` を `str` と `Literal[7]` の組で使えない',
  ]);
  assert.deepEqual(Array.from(r.hints, (h) => (h.line + 1) + ':' + h.text), ['8:Literal[7]']);
  // 波線の範囲は upper の名前の所
  const d = Array.from(r.diags).find((x) => x.line === 5);
  assert.deepEqual([d.col, d.end], [16, 21]);
});

test('型検査器: つづりの間違いに近い名前を示し、片方の分岐だけの代入に注意を出す', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const r = tyCheck([
    'def price(count: int, member: bool) -> int:',
    '    if member:',
    '        discount = 100',
    '    total = count * 500 - discount',
    '    return totl',
  ].join('\n'));
  assert.deepEqual(tyLines(r), [
    '4:`discount` は、まだ作られていないことがある（代入しない道を通った場合）',
    '5:`totl` という名前が見つからない。`total` のつもり？',
  ]);
  assert.deepEqual(Array.from(r.hints, (h) => h.text), ['Literal[100]', 'int']);
});

test('型検査器: 型を書かない値は Unknown で、誤りを報告しない', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const r = tyCheck([
    'def load(path):',
    '    return path.read_all() + 1',
    'def size(text: str) -> int:',
    '    data = load(text)',
    '    return len(data) + data.whatever',
  ].join('\n'));
  assert.equal(r.errors, 0);
  assert.deepEqual(Array.from(r.hints, (h) => h.text), ['Unknown']);
});

test('型検査器: ループは型が変わらなくなるまで回し、届かない分岐と None を返す道を見つける', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const r = tyCheck([
    'def total(items: list[int | None]) -> int:',
    '    s = 0',
    '    for x in items:',
    '        if x is not None:',
    '            s = s + x',
    '    reveal_type(s)',
    '    return s',
    'def kind(v: int | str) -> str:',
    '    if isinstance(v, int):',
    '        return "数"',
    '    elif isinstance(v, str):',
    '        return "文字"',
    '    else:',
    '        return v.upper()',
    'def first(words: list[str]) -> str:',
    '    for w in words:',
    '        if w:',
    '            return w',
    'n = 0',
    'while n < 10:',
    '    n += 1',
    'reveal_type(n)',
  ].join('\n'));
  assert.deepEqual(tyLines(r, 'type'), ['6:int', '22:int']);
  assert.deepEqual(Array.from(r.dead), [12, 13]);
  assert.deepEqual(tyLines(r, 'error'), ['15:最後まで進むと None を返すが、戻り値の型は `str` と書いてある']);
  assert.deepEqual(Array.from(r.hints, (h) => (h.line + 1) + ':' + h.text), ['2:Literal[0]', '3:int | None', '5:int', '16:str', '19:Literal[0]', '21:int']);
});

test('型検査器: 書きかけや壊れた入力でも例外を出さず、文法の誤りとして返す', () => {
  const { tyCheck } = trendCore(SETTY, SETTY_NAMES);
  const src = [
    'def f(a: int | None, b=1) -> list[str]:',
    '    if a is not None and a > 0:',
    '        return [str(a)] * b',
    '    elif not a:',
    '        x = "a" + f"b"',
    '    for i in range(3):',
    '        continue',
    '    return []',
    'print(f(1)[0].upper(), 1 < None)',
  ].join('\n');
  for (let i = 0; i <= src.length; i += 2) {
    const cut = src.slice(0, i), drop = src.slice(0, i) + src.slice(i + 1);
    for (const s of [cut, drop]) {
      const r = tyCheck(s);
      assert.ok(Array.isArray(Array.from(r.diags)), JSON.stringify(s));
    }
  }
  // 失敗した行の字下げした続きは読み飛ばす（2 行目）。理由の無い字下げは誤り（4 行目）
  const r = tyCheck('x = = 1\n    y = 2\nz = 3\n  w = 4\nclass A:\n    pass\n"abc\n');
  assert.deepEqual(tyLines(r, 'error'), [
    '1:"=" はここに書けない',
    '4:字下げが前の行と合わない',
    '5:この見本では「class」を読まない',
    '7:文字列が閉じていない',
  ]);
});

const CACHE = 'tr-20261202-cache-pauses';

test('キャッシュの休憩: 休憩の長さを読み、全角の数字も受け付け、読めない値を数える', () => {
  const { cpParse } = trendCore(CACHE, ['cpParse']);
  const r = cpParse('2, 8、３．５ ,x, -1, 700  12');
  assert.equal(JSON.stringify(r.pauses), '[2,8,3.5,12]');
  assert.equal(r.bad, 3);
  assert.equal(cpParse('').pauses.length, 0);
  assert.equal(cpParse('').bad, 0);
});

test('キャッシュの休憩: 5 分・30 分・1 時間の段差と、記事の 21 万トークンの例', () => {
  const { cpNextCost, CP_RULES, cpBreakEven } = trendCore(CACHE, ['cpNextCost', 'CP_RULES', 'cpBreakEven']);
  const [m5, m30, h1, ka] = CP_RULES;
  assert.equal(cpNextCost(m5, 300, 1e6, 1).k, 0.05);
  assert.equal(cpNextCost(m5, 301, 1e6, 1).k, 1.25);
  assert.equal(cpNextCost(m30, 1799, 1e6, 1).k, 0.05);
  assert.equal(cpNextCost(m30, 1801, 1e6, 1).k, 1.25);
  assert.equal(cpNextCost(h1, 3599, 1e6, 1).k, 0.05);
  assert.equal(cpNextCost(h1, 3601, 1e6, 1).k, 2);
  // Opus 5.5（入力 $4）で 21 万トークン: 読むと $0.042、書き直すと $1.05（記事の例）
  assert.ok(near(cpNextCost(m5, 240, 210000, 4).cost, 0.042));
  assert.ok(near(cpNextCost(m5, 480, 210000, 4).cost, 1.05));
  // 見張り: 8 分の休憩は 1 回送って読める。40 分の休憩は 4 回送っても切れる。上限 0 なら 5 分と同じ
  const a = cpNextCost(ka, 480, 1e6, 1, 4);
  assert.equal(a.pings, 1);
  assert.equal(a.alive, true);
  assert.ok(near(a.k, 0.1));
  const b = cpNextCost(ka, 2400, 1e6, 1, 4);
  assert.equal(b.pings, 4);
  assert.equal(b.alive, false);
  assert.ok(near(b.k, 1.45));
  assert.equal(cpNextCost(ka, 480, 1e6, 1, 0).k, 1.25);
  // 見張りが得になる戻る見込みは 0.05 ÷ 1.2 ≈ 4.2%
  assert.ok(near(cpBreakEven(0.05, 1.25), 0.05 / 1.2));
  assert.equal((cpBreakEven(0.05, 1.25) * 100).toFixed(1), '4.2');
});

test('キャッシュの休憩: 手で作った 3 回のやりとりの費用と、キャッシュが生きている時間', () => {
  const { cpSimulate, CP_RULES, CP_NONE } = trendCore(CACHE, ['cpSimulate', 'CP_RULES', 'CP_NONE']);
  const [m5, m30, h1, ka] = CP_RULES;
  const s = { turns: [{ t: 0, prompt: 100000, out: 0 }, { t: 60, prompt: 101000, out: 0 }, { t: 540, prompt: 102000, out: 0 }], end: 600 };
  const o = { price: 1, outPrice: 5, cap: 4, pingFrom: 0 };
  const r5 = cpSimulate(s, m5, o);
  // 0.125（最初の書き込み）+ 0.00625（読み 0.005 と増えた分 0.00125）+ 0.1275（8 分後に全部を書き直す）
  assert.ok(near(r5.total, 0.25875));
  assert.equal(r5.misses, 1);
  assert.ok(near(r5.lost, 101000 * 1.2 / 1e6));
  assert.equal(JSON.stringify(r5.ev.map((e) => e.kind)), '["first","hit","miss"]');
  assert.equal(JSON.stringify(r5.alive), '[[0,360],[540,600]]');
  const r30 = cpSimulate(s, m30, o);
  assert.ok(near(r30.total, 0.13755));
  assert.equal(r30.misses, 0);
  const rk = cpSimulate(s, ka, o);
  assert.equal(rk.pings.length, 1);
  assert.equal(rk.pings[0].t, 330);
  assert.equal(rk.misses, 0);
  assert.ok(near(rk.total, 0.1426));
  assert.equal(JSON.stringify(rk.alive), '[[0,600]]');
  assert.ok(near(cpSimulate(s, h1, o).total, 0.21405));
  assert.ok(near(cpSimulate(s, CP_NONE, o).total, 0.303));
  // 見張りは pingFrom 回のやりとりの後から送る
  assert.equal(cpSimulate(s, ka, { ...o, pingFrom: 5 }).pings.length, 0);
  // 出力も数える
  const s2 = { turns: [{ t: 0, prompt: 1000, out: 2000 }], end: 10 };
  assert.ok(near(cpSimulate(s2, m5, o).total, 1000 * 1.25 / 1e6 + 2000 * 5 / 1e6));
});

test('キャッシュの休憩: 1 日の作業は種で決まり、休憩の長さどおりに間が空く', () => {
  const { cpSession, cpDay, CP_MODELS, CP_DAYS } = trendCore(CACHE, ['cpSession', 'cpDay', 'CP_MODELS', 'CP_DAYS']);
  const pauses = [2, 8, 45];
  const a = cpSession(pauses, 7), b = cpSession(pauses, 7);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(cpSession(pauses, 8)), JSON.stringify(a));
  assert.equal(a.turns.filter((x) => x.human).length, pauses.length + 1);
  const gaps = [];
  for (let i = 1; i < a.turns.length; i++) {
    assert.ok(a.turns[i].prompt > a.turns[i - 1].prompt);
    const g = a.turns[i].t - a.turns[i - 1].t;
    if (a.turns[i].human) gaps.push(g);
    else assert.ok(g >= 5 && g <= 50, String(g));
  }
  assert.equal(JSON.stringify(gaps), '[120,480,2700]');
  // 5 分は 8 分と 45 分の 2 回、30 分は 45 分の 1 回だけ作り直す。見張りは 8 分を守り、45 分で切れる
  const rows = cpDay(a, CP_MODELS[0], 4);
  const by = Object.fromEntries(rows.map((x) => [x.rule.key, x.r]));
  assert.equal(by.m5.misses, 2);
  assert.equal(by.m30.misses, 1);
  assert.equal(by.h1.misses, 0);
  assert.equal(by.ka.misses, 1);
  assert.equal(by.ka.pings.length, 5);
  for (const k of ['m5', 'm30', 'h1', 'ka']) assert.ok(by.none.total > by[k].total, k);
  assert.ok(by.m30.total < by.m5.total);
  // 用意した 1 日の例は、どれも 5 分の決まりで休憩の数だけ間が空く
  for (const d of CP_DAYS) {
    const s = cpSession(d.pauses, 1);
    const r = cpDay(s, CP_MODELS[0], 4);
    assert.equal(r[0].r.misses, d.pauses.filter((m) => m * 60 > 300).length, d.label);
  }
});

const MICRO = 'tr-20261202-micromort-range';

test('マイクロモート: 不完全ガンマ関数とポアソン分布の正確な 90% 区間', () => {
  const { mmGammaP, mmGammaInv, mmPoisson90, mmLnGamma } = trendCore(MICRO, ['mmGammaP', 'mmGammaInv', 'mmPoisson90', 'mmLnGamma']);
  // ln Γ(n) = ln (n − 1)!
  assert.ok(near(mmLnGamma(1), 0, 1e-12));
  assert.ok(near(mmLnGamma(5), Math.log(24), 1e-12));
  assert.ok(near(mmLnGamma(10.5), 13.940625219403763, 1e-10));
  // P(1, x) = 1 − e^−x、P(a, x) は x について増える
  for (const x of [0.1, 1, 3, 10]) assert.ok(near(mmGammaP(1, x), 1 - Math.exp(-x), 1e-12), String(x));
  assert.equal(mmGammaP(3, 0), 0);
  let prev = 0;
  for (let x = 0.5; x < 40; x += 0.5) { const p = mmGammaP(7.5, x); assert.ok(p >= prev); prev = p; }
  // 逆関数は元に戻る（小さい a から大きい a まで）
  for (const a of [0.5, 1, 4, 91, 2805, 6228, 1e5]) {
    for (const q of [0.05, 0.5, 0.95]) {
      const x = mmGammaInv(q, a);
      assert.ok(near(mmGammaP(a, x), q, 1e-9), a + ' ' + q);
    }
  }
  // 既知の値: 0 件の上の端は −ln 0.05、4 件はカイ二乗分布の表の値 ÷ 2
  assert.equal(mmPoisson90(0)[0], 0);
  assert.ok(near(mmPoisson90(0)[1], -Math.log(0.05), 1e-9));
  const [l4, u4] = mmPoisson90(4);
  assert.ok(near(l4, 2.7326368 / 2, 1e-6));
  assert.ok(near(u4, 18.307038 / 2, 1e-6));
  // 件数が多いと区間は d ± 1.645√d に近づく
  const [l, u] = mmPoisson90(10000);
  assert.ok(Math.abs(l - (10000 - 164.5)) < 3 && Math.abs(u - (10000 + 164.5)) < 3, l + ' ' + u);
});

test('マイクロモート: 17 行の 90% の幅が Micromorts のページの値と 0.05% 以内で一致する', () => {
  const { MM_ROWS, mmRange } = trendCore(MICRO, ['MM_ROWS', 'mmRange']);
  assert.equal(MM_ROWS.length, 17);
  assert.equal(new Set(MM_ROWS.map((r) => r.key)).size, 17);
  for (const r of MM_ROWS) {
    const x = mmRange(r.d, r.n, r.k, r.kUp);
    assert.ok(x.lo <= x.mu && x.mu <= x.hi, r.key);
    if (r.d === 0) {
      assert.equal(x.lo, 0, r.key);
      assert.equal(x.mu, 0, r.key);
    } else {
      assert.ok(Math.abs(x.lo / r.pub[0] - 1) < 5e-4, r.key + ' lo ' + x.lo);
    }
    assert.ok(Math.abs(x.hi / r.pub[1] - 1) < 5e-4, r.key + ' hi ' + x.hi);
  }
});

test('マイクロモート: 倍率 1 は件数のばらつきだけ、倍率を上げると幅が広がり、確率は 100 万を超えない', () => {
  const { mmRange, mmPoisson90, mmScaled } = trendCore(MICRO, ['mmRange', 'mmPoisson90', 'mmScaled']);
  // 確率が小さいとき、k = 1 の幅はポアソン区間 ÷ 回数とほぼ同じ
  const [L, U] = mmPoisson90(91);
  const a = mmRange(91, 24570000, 1);
  assert.ok(Math.abs(a.lo / (1e6 * L / 24570000) - 1) < 1e-5);
  assert.ok(Math.abs(a.hi / (1e6 * U / 24570000) - 1) < 1e-5);
  const b = mmRange(91, 24570000, 1.5), c = mmRange(91, 24570000, 1.5, 3);
  assert.ok(b.lo < a.lo && b.hi > a.hi);
  assert.ok(near(c.lo, b.lo, 1e-12) && c.hi > b.hi);
  // 件数が多くても、幅は倍率 k より狭くならない
  const big = mmRange(910000, 245700000000, 1.5);
  assert.ok(big.hi / big.mu > 1.49 && big.mu / big.lo > 1.49);
  // 確率が大きくても 100 万（確実）を超えない
  const h = mmRange(1500, 2208, 3);
  assert.ok(h.hi < 1e6 && h.lo > 0 && h.lo < h.mu);
  const all = mmRange(5, 5, 2);
  assert.ok(all.hi <= 1e6 && all.lo < all.hi);
  assert.ok(mmRange(0, 2, 3).hi <= 1e6);
  // データの量: 死者は四捨五入、回数はそのまま
  assert.deepEqual([mmScaled({ d: 91, n: 1000 }, 0.01).d, mmScaled({ d: 91, n: 1000 }, 0.01).n], [1, 10]);
  assert.equal(mmScaled({ d: 9, n: 20850 }, 0.01).d, 0);
});

test('マイクロモート: 数の書き方と、100 万回の中の回数の引き方', () => {
  const { mmFmt, mmBig, mmOneIn, mmDayText, mmCount, mmRng, mmPickCells } = trendCore(MICRO, ['mmFmt', 'mmBig', 'mmOneIn', 'mmDayText', 'mmCount', 'mmRng', 'mmPickCells']);
  assert.equal(mmFmt(0), '0');
  assert.equal(mmFmt(15566.6), '15,567');
  assert.equal(mmFmt(3.7037), '3.7');
  assert.equal(mmFmt(0.041364), '0.041');
  assert.equal(mmFmt(0.00064194), '0.00064');
  assert.equal(mmBig(24570000), '2,457 万');
  assert.equal(mmBig(7000000000), '70 億');
  assert.equal(mmBig(852), '852');
  assert.equal(mmOneIn(3.7037), '約 27 万回に 1 回');
  assert.equal(mmOneIn(14568.8), '約 69 回に 1 回');
  assert.equal(mmOneIn(0), '');
  assert.equal(mmDayText(3.48 * 2), '2 日分');
  assert.equal(mmDayText(3.48 / 24 * 3), '3 時間分');
  assert.equal(mmDayText(3.48 * 365.25 * 11), '11 年分');
  // 同じ種なら同じ回数、平均の近くに出る
  assert.equal(mmCount(3.7, mmRng(5)), mmCount(3.7, mmRng(5)));
  assert.equal(mmCount(0, mmRng(5)), 0);
  let sum = 0;
  const rnd = mmRng(9);
  for (let i = 0; i < 2000; i++) sum += mmCount(3.7, rnd);
  assert.ok(Math.abs(sum / 2000 - 3.7) < 0.2, String(sum / 2000));
  let s2 = 0;
  for (let i = 0; i < 300; i++) s2 += mmCount(14569, rnd);
  assert.ok(Math.abs(s2 / 300 - 14569) < 30, String(s2 / 300));
  assert.ok(mmCount(999999, rnd) <= 1e6);
  // 1 万回で試すときは平均が 1/100 になり、回数を超えない
  let s3 = 0;
  for (let i = 0; i < 300; i++) s3 += mmCount(14569, rnd, 1e4);
  assert.ok(Math.abs(s3 / 300 - 145.69) < 3, String(s3 / 300));
  assert.equal(mmCount(1e6, rnd, 1e4), 1e4);
  // 選ぶますは重ならず、範囲の中
  const cells = mmPickCells(1e4, 9000, mmRng(3));
  assert.equal(cells.length, 9000);
  assert.equal(new Set(cells).size, 9000);
  assert.ok(cells.every((x) => Number.isInteger(x) && x >= 0 && x < 1e4));
  assert.equal(mmPickCells(10, 50, mmRng(3)).length, 10);
});

// ---- 耐量子の鍵交換 X25519MLKEM768（tr-20261203-hybrid-kem）
const HYBRID = 'tr-20261203-hybrid-kem';
const pqH = (b) => Buffer.from(b).toString('hex');

test('ハイブリッドの鍵交換: SHA3-256・SHA3-512・SHAKE128・SHAKE256 が node:crypto と一致する', async () => {
  const { createHash, randomBytes } = await import('node:crypto');
  const { pqSha3_256, pqSha3_512, pqShake128, pqShake256 } = trendCore(HYBRID, ['pqSha3_256', 'pqSha3_512', 'pqShake128', 'pqShake256']);
  for (const len of [0, 1, 71, 72, 73, 135, 136, 137, 167, 168, 169, 300]) {
    const m = randomBytes(len);
    assert.equal(pqH(pqSha3_256(m)), createHash('sha3-256').update(m).digest('hex'), 'sha3-256 ' + len);
    assert.equal(pqH(pqSha3_512(m)), createHash('sha3-512').update(m).digest('hex'), 'sha3-512 ' + len);
    assert.equal(pqH(pqShake128(m)(400)), createHash('shake128', { outputLength: 400 }).update(m).digest('hex'), 'shake128 ' + len);
    assert.equal(pqH(pqShake256(m, 200)), createHash('shake256', { outputLength: 200 }).update(m).digest('hex'), 'shake256 ' + len);
  }
});

test('ハイブリッドの鍵交換: ML-KEM-768 が node（OpenSSL）と同じ公開鍵を作り、互いに包んで開ける', async () => {
  const crypto = await import('node:crypto');
  const { pqKeyGen, pqEncaps, pqDecaps } = trendCore(HYBRID, ['pqKeyGen', 'pqEncaps', 'pqDecaps']);
  for (let i = 0; i < 3; i++) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ml-kem-768');
    const ek = publicKey.export({ format: 'der', type: 'spki' }).subarray(-1184);
    const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-64);
    const kp = pqKeyGen(seed.subarray(0, 32), seed.subarray(32));
    assert.equal(kp.ek.length, 1184);
    assert.equal(kp.dk.length, 2400);
    assert.equal(pqH(kp.ek), pqH(ek), '種から作った公開鍵');
    // 自分で包んで node が開く
    const en = pqEncaps(ek, crypto.randomBytes(32));
    assert.equal(en.c.length, 1088);
    assert.equal(pqH(crypto.decapsulate(privateKey, Buffer.from(en.c))), pqH(en.K));
    // node が包んで自分が開く
    const r = crypto.encapsulate(publicKey);
    const de = pqDecaps(kp.dk, r.ciphertext);
    assert.equal(de.rejected, false);
    assert.equal(pqH(de.K), pqH(r.sharedKey));
    // 1 ビット変えた暗号文: 失敗を知らせず、node と同じ別の鍵を返す
    const bad = Buffer.from(r.ciphertext);
    bad[100 + i] ^= 1 << i;
    const de2 = pqDecaps(kp.dk, bad);
    assert.equal(de2.rejected, true);
    assert.equal(pqH(de2.K), pqH(crypto.decapsulate(privateKey, bad)));
    assert.notEqual(pqH(de2.K), pqH(r.sharedKey));
  }
});

test('ハイブリッドの鍵交換: 長さの違う公開鍵・暗号文と、q 以上の係数を持つ公開鍵を断る', () => {
  const { pqKeyGen, pqEncaps, pqDecaps } = trendCore(HYBRID, ['pqKeyGen', 'pqEncaps', 'pqDecaps']);
  const kp = pqKeyGen(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
  assert.throws(() => pqEncaps(kp.ek.subarray(0, 1183), new Uint8Array(32)));
  const big = Uint8Array.from(kp.ek);
  big[0] = 0xff; big[1] |= 0x0f; // 最初の係数を 4095 にする
  assert.throws(() => pqEncaps(big, new Uint8Array(32)));
  assert.throws(() => pqDecaps(kp.dk, new Uint8Array(1087)));
});

test('ハイブリッドの鍵交換: X25519 が RFC 7748 の例と node:crypto に一致する', async () => {
  const crypto = await import('node:crypto');
  const { pqX25519, PQ_BASE } = trendCore(HYBRID, ['pqX25519', 'PQ_BASE']);
  const hx = (s) => Buffer.from(s, 'hex');
  assert.equal(pqH(pqX25519(hx('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'), hx('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'))), 'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552');
  const alice = hx('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
  const bob = hx('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
  assert.equal(pqH(pqX25519(alice, PQ_BASE)), '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
  assert.equal(pqH(pqX25519(bob, PQ_BASE)), 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
  assert.equal(pqH(pqX25519(alice, pqX25519(bob, PQ_BASE))), '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742');
  for (let i = 0; i < 3; i++) {
    const a = crypto.generateKeyPairSync('x25519'), b = crypto.generateKeyPairSync('x25519');
    const ss = crypto.diffieHellman({ privateKey: a.privateKey, publicKey: b.publicKey });
    const ap = a.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
    const bp = b.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    assert.equal(pqH(pqX25519(ap, bp)), ss.toString('hex'));
  }
});

test('ハイブリッドの鍵交換: 送る量は 1216 B と 1120 B、64 B が一致し、1 ビット変えると ML-KEM の半分だけ変わる', async () => {
  const { randomBytes } = await import('node:crypto');
  const { pqHybridClient, pqHybridServer, pqHybridFinish, pqRingStats, pqBitDiff, pqEq } = trendCore(HYBRID, ['pqHybridClient', 'pqHybridServer', 'pqHybridFinish', 'pqRingStats', 'pqBitDiff', 'pqEq']);
  const rand = (n) => new Uint8Array(randomBytes(n));
  for (let i = 0; i < 2; i++) {
    const c = pqHybridClient(rand), s = pqHybridServer(c.share, rand), f = pqHybridFinish(c, s.share);
    assert.equal(c.share.length, 1216);
    assert.equal(s.share.length, 1120);
    assert.equal(f.secret.length, 64);
    assert.ok(pqEq(f.secret, s.secret));
    assert.equal(pqBitDiff(f.m, s.m), 0);
    const st = pqRingStats(f.w, s.m);
    assert.equal(st.wrong, 0);
    assert.ok(st.maxDev < 832);
    const bad = Uint8Array.from(s.share);
    bad[7] ^= 16;
    const g = pqHybridFinish(c, bad);
    assert.equal(g.rejected, true);
    assert.equal(pqH(g.ecdh), pqH(s.ecdh));
    assert.notEqual(pqH(g.kem), pqH(s.kem));
  }
  assert.throws(() => pqHybridServer(new Uint8Array(1215), rand));
});

// ---- 浮動小数の文字への変換と読み取り（tr-20261203-float-uscale）
const FPU = 'tr-20261203-float-uscale';
const FPU_NAMES = ['uscale', 'uscaleExact', 'prescale', 'shortest', 'fixedWidth', 'parseDecimal', 'splitDecimal', 'exactDecimal',
  'sciOf', 'sciOfDQ', 'jsText', 'rng32', 'randomDouble', 'nearMidText', 'log2Pow10', 'log10Pow2', 'skewed', 'unText',
  'unFloor', 'unRound', 'unRoundUp', 'unCeil', 'unDiv', 'POW10', 'POW10_MIN', 'POW10_MAX'];

test('浮動小数の変換: 対数の近似と 10^p の表が正しい', () => {
  const F = trendCore(FPU, FPU_NAMES);
  for (let p = F.POW10_MIN; p <= F.POW10_MAX; p++) {
    const t = 10n ** BigInt(Math.abs(p));
    const L = t.toString(2).length;
    // ⌊log₂ 10^p⌋: p > 0 なら L − 1、p < 0 なら −L、p = 0 なら 0
    assert.equal(F.log2Pow10(p), p > 0 ? L - 1 : p < 0 ? 0 - L : 0, 'log2Pow10 ' + p);
    const { hi, lo } = F.POW10[p - F.POW10_MIN];
    const pm = (hi << 64n) - lo;
    assert.ok(pm >= 1n << 127n && pm < 1n << 128n, 'pm の大きさ ' + p);
    assert.ok(lo >= 0n && lo < 1n << 64n, 'lo の大きさ ' + p);
    // pm は 10^p / 2^pe の切り上げ
    const pe = F.log2Pow10(p) - 127;
    if (p >= 0) {
      const num = t, den = pe >= 0 ? 1n << BigInt(pe) : 1n;
      const want = pe >= 0 ? (num + den - 1n) / den : num << BigInt(-pe);
      assert.equal(pm, want, 'pm ' + p);
    } else {
      assert.equal(pm, ((1n << BigInt(-pe)) + t - 1n) / t, 'pm ' + p);
    }
  }
  // ⌊x · log₁₀ 2⌋ と ⌊log₁₀ (3/4 · 2^x)⌋ を、大きな整数で確かめる
  for (let x = -1200; x <= 1200; x++) {
    const pow = x >= 0 ? [1n << BigInt(x), 1n] : [1n, 1n << BigInt(-x)];
    const floorLog10 = (num, den) => { let k = 0; if (num >= den) { while (num >= den * 10n ** BigInt(k + 1)) k++; return k; } while (num * 10n ** BigInt(-k) < den) k--; return k; };
    assert.equal(F.log10Pow2(x), floorLog10(pow[0], pow[1]), 'log10Pow2 ' + x);
    assert.equal(F.skewed(x), floorLog10(3n * pow[0], 4n * pow[1]), 'skewed ' + x);
  }
});

test('浮動小数の変換: 丸める前の数から 4 通りに丸める（Cox さんの記事の表）', () => {
  const F = trendCore(FPU, FPU_NAMES);
  // ⟨x⟩ = ⌊4x⌋ | (端数が残ったか)
  const un = (num, den) => (4n * num / den) | ((4n * num) % den !== 0n ? 1n : 0n);
  const cases = [[6n, 1n, 6, 6, 6, 6], [25n, 4n, 6, 6, 6, 7], [13n, 2n, 6, 6, 7, 7], [27n, 4n, 6, 7, 7, 7], [7n, 1n, 7, 7, 7, 7], [15n, 2n, 7, 8, 8, 8], [17n, 2n, 8, 8, 9, 9]];
  for (const [n, d, fl, ev, up, ce] of cases) {
    const u = un(n, d);
    assert.equal(F.unFloor(u), BigInt(fl));
    assert.equal(F.unRound(u), BigInt(ev));
    assert.equal(F.unRoundUp(u), BigInt(up));
    assert.equal(F.unCeil(u), BigInt(ce));
  }
  assert.equal(F.unText(un(16n, 10n)), '1.5+');
  assert.equal(F.unText(un(13n, 2n)), '6.5');
  // 15.4 を 6 で割ると「2.5 より少し多い」になり、3 に丸まる
  const u = F.unDiv(un(154n, 10n), 6n);
  assert.equal(F.unText(u), '2.5+');
  assert.equal(F.unRound(u), 3n);
});

test('浮動小数の変換: 速い uscale は大きな整数で正確に計算した物と同じ', () => {
  const F = trendCore(FPU, FPU_NAMES);
  const r = F.rng32(20261203);
  let n = 0;
  const cmp = (x, c) => { const a = F.uscale(x, c), b = F.uscaleExact(x, c); assert.equal(a, b, `x=${x} e=${c.e} p=${c.p}`); n++; return a; };
  for (let k = -1074; k <= 1023; k += 7) { const x = 2 ** k; F.shortest(x, cmp); F.fixedWidth(x, 1 + (k & 15), false, cmp); }
  for (let i = 0; i < 1500; i++) {
    const x = F.randomDouble(r);
    const s = F.shortest(x, cmp);
    F.parseDecimal(s.d, s.q, cmp);
    F.fixedWidth(x, 1 + (r() % 17), true, cmp);
    const t = F.nearMidText(x, r);
    if (t) { const sp = F.splitDecimal(t); F.parseDecimal(sp.d, sp.p, cmp); }
  }
  assert.ok(n > 5000);
});

test('浮動小数の変換: 一番短い表し方が toExponential() と String() に一致し、読み戻すと元の数', () => {
  const F = trendCore(FPU, FPU_NAMES);
  const r = F.rng32(7);
  const xs = [0.1, 0.3, 0.1 + 0.2, 123.1, 1e23, 5e-324, Number.MAX_VALUE, Number.MIN_VALUE, 2.2250738585072014e-308, 9007199254740993];
  for (let k = -1074; k <= 1023; k++) xs.push(2 ** k);
  for (let i = 0; i < 3000; i++) xs.push(F.randomDouble(r));
  for (const x of xs) {
    const s = F.shortest(x);
    const a = F.sciOfDQ(s.d, s.q), b = F.sciOf(x.toExponential());
    assert.equal(a.dig + 'e' + a.exp, b.dig + 'e' + b.exp, String(x));
    assert.equal(F.jsText(a.dig, a.exp), String(x));
    assert.equal(F.parseDecimal(s.d, s.q), x, '読み戻し ' + x);
  }
  // 2^89 は 2 のべき乗なので、正しく丸めた …901 ではなく …902 になる（Cox さんの記事の例）
  const s89 = F.shortest(2 ** 89);
  assert.equal(s89.how, 'one');
  assert.equal(s89.d, 6189700196426902n);
  const s01 = F.shortest(0.1);
  assert.equal(s01.how, 'zero');
  assert.equal(String(s01.d) + 'e' + s01.q, '1e-1');
  assert.equal(F.shortest(5e-324).how, 'round');
});

test('浮動小数の変換: 桁数を決めた表し方が toPrecision(n) に一致し、半分は偶数へとの違いが出る', () => {
  const F = trendCore(FPU, FPU_NAMES);
  const r = F.rng32(99);
  for (let i = 0; i < 4000; i++) {
    const x = i < 2098 ? 2 ** (i - 1074) : F.randomDouble(r);
    const n = 1 + (r() % 17);
    const fw = F.fixedWidth(x, n, true);
    const a = F.sciOfDQ(fw.d, fw.q), b = F.sciOf(x.toPrecision(n));
    assert.equal(a.dig + 'e' + a.exp, b.dig + 'e' + b.exp, `${x} ${n}`);
  }
  assert.equal(F.fixedWidth(0.125, 2, true).d, 13n);
  assert.equal(F.fixedWidth(0.125, 2, false).d, 12n);
  // 99.96 を 3 桁にすると 100.0 に繰り上がり、10 で割り直す
  const c = F.fixedWidth(99.96, 3, true);
  assert.equal(String(c.d) + 'e' + c.q, '100e0');
  assert.throws(() => F.fixedWidth(1, 19, true));
});

test('浮動小数の変換: 19 桁までの文字の読み取りが Number() に一致する（真ん中のすぐそば・端）', () => {
  const F = trendCore(FPU, FPU_NAMES);
  const r = F.rng32(31337);
  const strs = ['9007199254740993', '0.1', '123.1', '1.7976931348623157e308', '1.7976931348623159e308', '1e309', '2.4703282292062327e-324',
    '2.4703282292062328e-324', '4.9406564584124654e-324', '1e-343', '9999999999999999999e-343', '2.2250738585072011e-308', '0.000', '-1.5', '1.5e+308', '9999999999999999999'];
  for (let i = 0; i < 3000; i++) { const t = F.nearMidText(F.randomDouble(r), r); if (t) strs.push(t); }
  for (const t of strs) {
    const sp = F.splitDecimal(t);
    assert.ok(sp && !sp.tooLong, t);
    let got = F.parseDecimal(sp.d, sp.p);
    if (sp.neg) got = -got;
    assert.ok(Object.is(got, Number(t)), `${t}: ${got} と ${Number(t)}`);
  }
  assert.equal(F.splitDecimal('12345678901234567891').tooLong, true);
  assert.equal(F.splitDecimal('abc'), null);
  assert.equal(F.splitDecimal('.'), null);
  const sp = F.splitDecimal('001.2300e-2');
  assert.equal(String(sp.d) + 'e' + sp.p, '123e-4');
});

test('浮動小数の変換: 正確な値と、JavaScript の書き方', () => {
  const F = trendCore(FPU, FPU_NAMES);
  assert.equal(F.exactDecimal(123.1), '123.099999999999994315658113919198513031005859375');
  assert.equal(F.exactDecimal(0.1), '0.1000000000000000055511151231257827021181583404541015625');
  assert.equal(F.exactDecimal(2 ** 89), '618970019642690137449562112');
  const tiny = F.exactDecimal(5e-324);
  assert.ok(tiny.startsWith('0.' + '0'.repeat(323) + '49406564584124654417656879286822137236505980'));
  assert.equal(tiny.length, 2 + 1074);
  for (const [dig, exp, want] of [['1', 21, '1e+21'], ['1', 20, '100000000000000000000'], ['123', -7, '1.23e-7'], ['123', -6, '0.00000123'], ['5', -324, '5e-324'], ['15', 0, '1.5']]) {
    assert.equal(F.jsText(dig, exp), want);
  }
});

const ASM = 'tr-20261203-asm-equiv';
const ASM_NAMES = ['rvParse', 'rvExec', 'rvRun', 'rvVerify', 'rvSearch', 'rvCost', 'RV_SYM', 'RV_EXAMPLES', 'sVar', 'sEval', 'bddNew', 'rng32'];

test('機械語の等価性: 疑似命令と分岐の読み取り、扱わない物はエラー', () => {
  const F = trendCore(ASM, ASM_NAMES);
  const p = F.rvParse('ble a0, a1, .L\nmv a0, a1\n.L:\nret');
  assert.equal(p.length, 3);
  assert.equal([p[0].op, p[0].rs1, p[0].rs2, p[0].tgt].join(), 'bge,2,1,2');
  assert.equal([p[1].op, p[1].rd, p[1].rs1, p[1].imm].join(), 'addi,1,2,0');
  const q = F.rvParse('neg t0, a0  # コメント\nnot a1, a1\nli t1, 100000\nseqz a0, a0');
  assert.equal(q.map((o) => o.op).join(), 'sub,xori,addi,sltiu');
  assert.equal(F.rvCost(q).n, 5);   // 12 ビットに入らない li は 2 命令
  assert.equal(F.rvCost(p).cyc, 3);  // 分岐 2 + mv 1
  for (const bad of ['mul a0, a0, a1', 'sll a0, a0, a1', 'lw a0, 0(a1)', 'foo a0', 'addi a0, a0, 5000', '.L:\nbeqz a0, .L', 'beqz a0, .X', 'add a0, a0', '']) {
    assert.throws(() => F.rvParse(bad), bad || '(空)');
  }
  assert.throws(() => F.rvExec(F.rvParse('add a0, t0, a0'), 1, 2), /書く前に読んで/);
});

test('機械語の等価性: 1 命令の値が JavaScript で直接計算した値と合う', () => {
  const F = trendCore(ASM, ASM_NAMES);
  const r = F.rng32(7);
  const cases = {
    'min a0, a0, a1': (x, y) => ((x | 0) < (y | 0) ? x : y),
    'maxu a0, a0, a1': (x, y) => Math.max(x, y),
    'sh3add a0, a0, a1': (x, y) => (x * 8 + y) % 2 ** 32,
    'srai a0, a0, 7': (x) => (x >> 7) >>> 0,
    'andn a0, a0, a1': (x, y) => (x & ~y) >>> 0,
    'sltu a0, a0, a1': (x, y) => (x < y ? 1 : 0),
    'slti a0, a0, -3': (x) => ((x | 0) < -3 ? 1 : 0),
  };
  for (const [src, f] of Object.entries(cases)) {
    const p = F.rvParse(src);
    for (let i = 0; i < 200; i++) { const x = r(), y = r(); assert.equal(F.rvExec(p, x, y), f(x, y), src); }
  }
});

test('機械語の等価性: でたらめな列で、正規化した式と BDD の値が、実際に動かした値と一致する', () => {
  const F = trendCore(ASM, ASM_NAMES);
  const r = F.rng32(99);
  const regs = ['zero', 'a0', 'a1', 't0'];
  const R = ['add', 'sub', 'and', 'or', 'xor', 'slt', 'sltu', 'sh1add', 'sh2add', 'sh3add', 'min', 'max', 'minu', 'maxu', 'andn', 'orn', 'xnor'];
  const I = [['addi', 5], ['andi', 255], ['xori', -1], ['slti', 3], ['sltiu', 1], ['slli', 3], ['srli', 5], ['srai', 31], ['ori', -16]];
  const edge = [0, 1, 0xffffffff, 0x80000000, 0x7fffffff, 2, 0xfffffffe, 3];
  for (let n = 0; n < 60; n++) {
    const lines = ['mv t0, a1'];
    const len = 2 + (r() % 5);
    for (let i = 0; i < len; i++) {
      const rd = regs[1 + (r() % 3)], s1 = regs[r() % 4];
      if (r() % 5 === 0) { lines.push(`blt ${s1}, ${regs[r() % 4]}, .L${i}`, `xor ${rd}, ${s1}, a0`, `.L${i}:`); continue; }
      if (r() % 2) lines.push(`${R[r() % R.length]} ${rd}, ${s1}, ${regs[r() % 4]}`);
      else { const [op, imm] = I[r() % I.length]; lines.push(`${op} ${rd}, ${s1}, ${imm}`); }
    }
    const text = lines.join('\n');
    const p = F.rvParse(text);
    const sym = F.rvRun(p, F.RV_SYM, F.sVar('x'), F.sVar('y'));
    const M = F.bddNew();
    const bv = F.rvRun(p, M.D, M.input(0), M.input(1));
    for (let k = 0; k < 40; k++) {
      const x = k < edge.length ? edge[k] : r(), y = k < edge.length ? edge[(k + 3) % edge.length] : r();
      const want = F.rvExec(p, x, y);
      assert.equal(F.sEval(sym, x, y), want, text);
      let got = 0;
      for (let i = 0; i < 32; i++) got |= M.evalAt(bv[i], x, y) << i;
      assert.equal(got >>> 0, want, text);
    }
  }
});

test('機械語の等価性: 例の判定（式で一致・BDD で一致・反例・前提・節点の上限）', () => {
  const F = trendCore(ASM, ASM_NAMES);
  const P = (i, k) => F.rvParse(F.RV_EXAMPLES[i][k]);
  const ex = (i, pre) => F.rvVerify(P(i, 'a'), P(i, 'b'), pre);
  const v9 = ex(0);
  assert.equal([v9.symA, v9.symB, v9.symEq, v9.bdd].join('|'), '9·x|9·x|true|same');
  const mn = ex(2);
  assert.equal([mn.symA, mn.symB, mn.symEq, mn.bdd].join('|'), 'min(x, y)|min(x, y)|true|same');   // 分岐の列と min 命令が同じ形
  assert.equal([ex(3).symEq, ex(3).bdd].join(), 'false,same');   // 絶対値: 式は違うがビットでは同じ
  const half = ex(4);
  assert.equal(half.bdd, 'diff');
  assert.notEqual(F.rvExec(P(4, 'a'), half.cex.x, 0), F.rvExec(P(4, 'b'), half.cex.x, 0));
  assert.equal(ex(4, 'u16').bdd, 'same');
  assert.equal(ex(5).bdd, 'diff');
  assert.equal(ex(5, 'u16').bdd, 'same');
  assert.equal([ex(6).symEq, ex(6).bdd].join(), 'false,same');   // x + y = (x ^ y) + 2(x & y)
  for (const pre of ['none', 'u16']) {
    const t = ex(7, pre);
    assert.equal(t.bdd, 'diff');
    assert.notEqual(F.rvExec(P(7, 'a'), t.cex.x, t.cex.y), F.rvExec(P(7, 'b'), t.cex.x, t.cex.y));
    if (pre === 'u16') assert.ok(t.cex.x < 65536 && t.cex.y < 65536);
  }
  assert.equal(F.rvVerify(P(3, 'a'), P(3, 'b'), 'none', 2000).bdd, 'limit');
});

test('機械語の等価性: 総当たりで短い列を見つけ、無いときは見つからないと返す', () => {
  const F = trendCore(ASM, ASM_NAMES);
  const run = (i, pre) => {
    const it = F.rvSearch(F.rvParse(F.RV_EXAMPLES[i].a), { pre, maxLen: 2 });
    let r;
    do { r = it.next(); } while (!r.done);
    return Array.from(r.value.found, (f) => f.text);
  };
  assert.deepEqual(run(0), ['sh3add a0, a0, a0']);
  assert.equal(run(2)[0], 'min a0, a0, a1');
  assert.ok(run(3).includes('neg t0, a0\nmax a0, a0, t0'));
  assert.equal(run(4).length, 0);                       // x / 2（0 の方へ丸める）は 2 命令以下では書けない
  assert.ok(run(4, 'u16').includes('srai a0, a0, 1'));   // 前提があれば x ≥ 0 なので 1 命令
  assert.deepEqual(run(3, 'u16'), ['']);                 // 前提があれば |x| = x で命令が要らない
  assert.ok(run(5, 'u16').includes('add a0, a0, a1\nsrli a0, a0, 1'));
});

// ---- 間取りを文章で書く（ArchLang） ----
const FLOOR = 'tr-20261204-floor-code';
const FP_NAMES = ['fpParse', 'fpCompile', 'fpApplyFix', 'fpFixAll', 'fpFaces', 'fpPlanRuns', 'fpZDiff', 'fpShared', 'FP_SAMPLE', 'FP_BROKEN'];

test('間取り: 文章を読む（全角の数字・メモ・書き間違いの行番号）', () => {
  const { fpParse } = trendCore(FLOOR, FP_NAMES);
  const p = fpParse('外壁 １８０\n# メモ\n部屋 居間 0 0 3000 3000 居間 # 南向き\n部屋 寝室 3000 0 3000 3000\n扉 居間 寝室 800\n部屋 居間 0 0 900 900\n窓 寝室 上 900');
  assert.equal(p.ext, 180);
  assert.equal(p.rooms.length, 2);
  assert.equal(p.rooms[0].use, '居間');
  assert.equal(p.rooms[1].use, 'その他');
  assert.deepEqual(Array.from(p.errors, (e) => e.line), [5, 6, 7]);
});

test('間取り: 部屋 1 つの内法は外壁の厚みを引いた広さ、2 つなら内壁の半分も引く', () => {
  const { fpCompile } = trendCore(FLOOR, FP_NAMES);
  const one = fpCompile('外壁 150\n部屋 A 0 0 3640 2730');
  assert.equal(one.net[0], (3640 - 150) * (2730 - 150));
  assert.equal(one.outer, (3640 + 150) * (2730 + 150));
  const two = fpCompile('外壁 150\n内壁 120\n部屋 A 0 0 3000 3000\n部屋 B 3000 0 3000 3000');
  assert.equal(two.net[0], (3000 - 75 - 60) * (3000 - 150));
  assert.equal(two.net[1], two.net[0]);
  assert.equal(two.segs.filter((s) => !s.ext).length, 1);
});

test('間取り: 2 つの部屋が接する区間と、B が線のどちら側か', () => {
  const { fpShared } = trendCore(FLOOR, FP_NAMES);
  const A = { x: 0, y: 0, w: 3000, h: 2000 }, B = { x: 1000, y: 2000, w: 4000, h: 1000 }, C = { x: 3000, y: -500, w: 1000, h: 1000 };
  const ab = fpShared(A, B);
  assert.deepEqual([ab.o, ab.c, ab.a, ab.b, ab.sideB], ['h', 2000, 1000, 3000, 1]);
  const ac = fpShared(A, C);
  assert.deepEqual([ac.o, ac.c, ac.a, ac.b, ac.sideB], ['v', 3000, 0, 500, 1]);
  assert.equal(fpShared(B, C), null);
});

test('間取り: 見本の家は問題が無く、面積の合計が合う', () => {
  const { fpCompile, FP_SAMPLE } = trendCore(FLOOR, FP_NAMES);
  const m = fpCompile(FP_SAMPLE);
  assert.equal(m.issues.length, 0);
  assert.equal(m.rooms.length, 9);
  assert.equal(m.rooms.reduce((s, r) => s + r.w * r.h, 0), 8190 * 7280);
  assert.equal(m.outer, (8190 + 150) * (7280 + 150));
  // 内法の合計 = 外壁の外側まで − 壁のセル（開口も壁として数える）
  let wall = 0;
  for (let j = 0; j < m.ny; j++) for (let i = 0; i < m.nx; i++) if (m.kind[j * m.nx + i]) wall += (m.xs[i + 1] - m.xs[i]) * (m.ys[j + 1] - m.ys[j]);
  assert.equal(m.net.reduce((s, a) => s + a, 0), m.outer - wall);
  assert.equal(m.openings.filter((o) => o.kind === 'win').length, 8);
});

test('間取り: わざと間違えた家の問題と、全部直した後', () => {
  const { fpCompile, fpFixAll, FP_BROKEN } = trendCore(FLOOR, FP_NAMES);
  const m = fpCompile(FP_BROKEN);
  const codes = Array.from(m.issues, (x) => x.code).sort().join(' ');
  assert.equal(codes, 'E_FIT E_INSIDE E_UNREACHABLE E_UNREACHABLE E_UNREACHABLE W_NO_WINDOW');
  // ドアが置けなかったせいで行けない部屋には、別のドアを足す案を出さない
  assert.equal(m.issues.filter((x) => x.code === 'E_UNREACHABLE' && x.fix).length, 1);
  const r = fpFixAll(FP_BROKEN);
  assert.deepEqual(Array.from(r.log, (s) => s.split(':')[0]), ['E_FIT', 'E_INSIDE', 'E_UNREACHABLE', 'W_NO_WINDOW']);
  assert.equal(fpCompile(r.text).issues.length, 0);
  assert.match(r.text, /ドア 廊下 洗面 790/);
  assert.match(r.text, /窓 寝室2 北 1690/);
  assert.match(r.text, /ドア LDK 収納 780/);
});

test('間取り: 重なり・接していないドア・同じ壁で重なる開口・出入り口なし', () => {
  const { fpCompile, fpApplyFix } = trendCore(FLOOR, FP_NAMES);
  const ov = fpCompile('部屋 A 0 0 3000 3000\n部屋 B 2000 1000 3000 3000\nドア A 外 西 800');
  assert.ok(ov.issues.some((x) => x.code === 'E_OVERLAP' && x.line === 2));
  const nt = fpCompile('部屋 A 0 0 3000 3000\n部屋 B 5000 0 3000 3000\nドア A 外 800\nドア A B 800');
  assert.ok(nt.issues.some((x) => x.code === 'E_NOT_TOUCH' && x.line === 4));
  const cl = fpCompile('部屋 A 0 0 4000 3000 居間\nドア A 外 南 800 1000\n窓 A 南 1200 1500');
  assert.ok(cl.issues.some((x) => x.code === 'E_CLASH' && x.line === 3));
  const ne = fpCompile('部屋 玄関 0 0 1820 1820 玄関');
  const it = ne.issues.find((x) => x.code === 'E_NO_ENTRANCE');
  assert.ok(it && it.fix);
  assert.equal(fpCompile(fpApplyFix('部屋 玄関 0 0 1820 1820 玄関', it.fix)).issues.length, 0);
});

test('間取り: 居室の窓が床の 1/7 に足りないと注意し、幅を広げる案を出す', () => {
  const { fpCompile, fpFixAll } = trendCore(FLOOR, FP_NAMES);
  const t = '部屋 寝室 0 0 3640 3640 寝室\nドア 寝室 外 南 800\n窓 寝室 北 600';
  const m = fpCompile(t);
  const it = m.issues.find((x) => x.code === 'W_LIGHT');
  assert.ok(it && it.fix);
  const fixed = fpFixAll(t).text;
  const m2 = fpCompile(fixed);
  assert.equal(m2.issues.length, 0);
  assert.ok(m2.winArea[0] >= m2.net[0] / 7);
});

test('間取り: 区間の引き算と、立体の面の面積', () => {
  const { fpZDiff, fpCompile, fpFaces } = trendCore(FLOOR, FP_NAMES);
  assert.deepEqual(JSON.parse(JSON.stringify(fpZDiff([[0, 2400]], [[0, 900], [2000, 2400]]))), [[900, 2000]]);
  assert.deepEqual(JSON.parse(JSON.stringify(fpZDiff([[2000, 2400]], [[0, 2400]]))), []);
  // 部屋 1 つ（ドアも窓も無い）: 上の面は壁の広さ、横の面は内と外の周りの長さ × 高さ
  const m = fpCompile('外壁 150\n高さ 2400\n部屋 A 0 0 3000 2000');
  const f = fpFaces(m);
  const top = f.filter((x) => x.f === 'T').reduce((s, x) => s + (x.x1 - x.x0) * (x.y1 - x.y0), 0);
  const side = f.filter((x) => 'NSEW'.includes(x.f)).reduce((s, x) => s + (x.x1 - x.x0 + x.y1 - x.y0) * (x.z1 - x.z0), 0);
  assert.equal(top, 2 * 150 * (3000 + 2000));
  assert.equal(side, 4 * (3000 + 2000) * 2400);
  // 窓を開けると、窓の上下の壁とガラスの面ができる
  const w = fpFaces(fpCompile('外壁 150\n部屋 A 0 0 3000 2000\n窓 A 南 1000'));
  assert.equal(w.filter((x) => x.f === 'G').length, 1);
  assert.ok(w.some((x) => x.f === 'T' && x.z1 === 900));
});

const CLOCKPRINT = 'tr-20261204-clock-print';
const CF_NAMES = ['cfRng', 'cfGauss', 'cfPlayer', 'cfGame', 'cfHistory', 'cfShuffle', 'cfFeat', 'cfChol', 'cfLowerInv', 'cfJacobi', 'cfLda', 'cfProject', 'cfScore', 'cfAlign', 'cfExperiment', 'cfSteps'];

test('時計の指紋: 乱数は種で決まり、0 以上 1 未満', () => {
  const { cfRng, cfGauss } = trendCore(CLOCKPRINT, CF_NAMES);
  const a = cfRng(7), b = cfRng(7);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  const r = cfRng(3);
  let s = 0, s2 = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) { const g = cfGauss(r); s += g; s2 += g * g; }
  assert.ok(Math.abs(s / n) < 0.03);
  assert.ok(Math.abs(s2 / n - 1) < 0.05);
});

test('時計の指紋: 1 局の時間は 3 分の中に収まり、時間切れは負け', () => {
  const { cfRng, cfPlayer, cfHistory } = trendCore(CLOCKPRINT, CF_NAMES);
  const rng = cfRng(11);
  let flags = 0, games = 0;
  for (let k = 0; k < 30; k++) {
    for (const g of cfHistory(cfPlayer(rng), 40, rng)) {
      games++;
      const n = g.t.length;
      assert.ok(n > 0);
      assert.equal(g.o.length, n);
      assert.equal(g.c.length, n);
      assert.equal(g.c[0], 180);
      const used = g.t.reduce((s, x) => s + x, 0);
      assert.ok(used <= 180 + 1e-9);
      for (let i = 1; i < n; i++) assert.ok(Math.abs(g.c[i] - (g.c[i - 1] - g.t[i - 1])) < 1e-9);
      for (let i = 0; i < n - 1; i++) assert.ok(g.t[i] >= 0.1);
      if (Math.abs(used - 180) < 1e-9) { flags++; assert.equal(g.res, -1); }
      assert.ok([1, 0, -1].includes(g.res));
    }
  }
  // 3 分切れ負けなので、時間切れはあるが多すぎない
  assert.ok(flags > 0 && flags / games < 0.3, `時間切れ ${flags} / ${games}`);
});

test('時計の指紋: 同じ夜の局は前の局の結果を覚えていて、夜の 1 局目は null', () => {
  const { cfRng, cfPlayer, cfHistory } = trendCore(CLOCKPRINT, CF_NAMES);
  const rng = cfRng(5);
  const gs = cfHistory(cfPlayer(rng), 40, rng);
  assert.equal(gs[0].after, null);
  for (let i = 1; i < gs.length; i++) {
    if (gs[i].session === gs[i - 1].session) assert.equal(gs[i].after, gs[i - 1].res);
    else assert.equal(gs[i].after, null);
  }
  assert.ok(gs[gs.length - 1].session >= 5);
});

test('時計の指紋: 1 局の 21 個の数（分布・10 手ごとの平均・残り時間）', () => {
  const { cfFeat, cfShuffle, cfRng } = trendCore(CLOCKPRINT, CF_NAMES);
  // 0.1 秒を 10 手、2 秒を 10 手、8 秒を 5 手
  const t = [...Array(10).fill(0.1), ...Array(10).fill(2), ...Array(5).fill(8)];
  const c = [];
  let clock = 180;
  for (const x of t) { c.push(clock); clock -= x; }
  const g = { t, o: Array(25).fill(1), c, res: 1 };
  const f = cfFeat(g);
  assert.equal(f.length, 21);
  assert.ok(Math.abs(f.slice(0, 8).reduce((s, x) => s + x, 0) - 1) < 1e-12);
  assert.ok(Math.abs(f[0] - 10 / 25) < 1e-12); // 0.15 秒未満
  assert.ok(Math.abs(f[4] - 10 / 25) < 1e-12); // 1.5〜3 秒
  assert.ok(Math.abs(f[6] - 5 / 25) < 1e-12);  // 6〜12 秒
  assert.ok(Math.abs(f[8] - Math.log(0.1)) < 1e-12);
  assert.ok(Math.abs(f[9] - Math.log(2)) < 1e-12);
  assert.ok(Math.abs(f[10] - Math.log(8)) < 1e-12);
  assert.ok(Math.abs(f[11] - f[8] * 0.4 - f[9] * 0.4 - f[10] * 0.2) < 1e-12); // 31 手目が無いので全体の平均
  assert.ok(Math.abs(f[18] - (180 - 1 - 20) / 180) < 1e-12);                // 21 手目の前の残り
  assert.ok(Math.abs(f[19] - 20 / 25) < 1e-12);                             // いちばん考えた手は 21 手目
  assert.equal(f[15], 0); // 相手の時間が一定なら似かたは 0
  // 順番を混ぜても時間の分布は同じで、残り時間は付け直される
  const s = cfShuffle(g, cfRng(1));
  assert.deepEqual([...s.t].sort((a, b) => a - b), [...t].sort((a, b) => a - b));
  assert.equal(s.c[0], 180);
  for (let i = 1; i < s.t.length; i++) assert.ok(Math.abs(s.c[i] - (s.c[i - 1] - s.t[i - 1])) < 1e-9);
  const fs = cfFeat(s);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(fs[i] - f[i]) < 1e-12);
});

test('時計の指紋: コレスキー分解・下三角の逆行列・ヤコビ法', () => {
  const { cfChol, cfLowerInv, cfJacobi, cfRng } = trendCore(CLOCKPRINT, CF_NAMES);
  const r = cfRng(9), n = 7;
  const M = Array.from({ length: n }, () => Array.from({ length: n }, () => r() - 0.5));
  // A = M Mᵀ + I は正定値
  const A = M.map((ri, i) => M.map((rj, j) => ri.reduce((s, v, k) => s + v * rj[k], 0) + (i === j ? 1 : 0)));
  const L = cfChol(A), Li = cfLowerInv(L);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const llt = L[i].reduce((s, v, k) => s + v * L[j][k], 0);
      assert.ok(Math.abs(llt - A[i][j]) < 1e-10);
      const eye = L[i].reduce((s, v, k) => s + v * Li[k][j], 0);
      assert.ok(Math.abs(eye - (i === j ? 1 : 0)) < 1e-10);
    }
  }
  const { vals, vecs } = cfJacobi(A);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += vecs[i][k] * vals[k] * vecs[j][k];
      assert.ok(Math.abs(s - A[i][j]) < 1e-9);
    }
  }
  assert.throws(() => cfChol([[1, 2], [2, 1]]));
});

test('時計の指紋: LDA は人を分ける向きを選び、同じ人の散らばりを 1 にそろえる', () => {
  const { cfLda, cfProject, cfRng, cfGauss } = trendCore(CLOCKPRINT, CF_NAMES);
  const r = cfRng(4), X = [], y = [];
  // 3 人。x は人ごとに中心が違い、y は人と関係なく大きく散らばる
  for (let p = 0; p < 3; p++) {
    for (let i = 0; i < 300; i++) {
      X.push([p * 2 + 0.5 * cfGauss(r), 5 * cfGauss(r)]);
      y.push(p);
    }
  }
  const m = cfLda(X, y, 1, 1e-12);
  assert.equal(m.W.length, 2);
  assert.equal(m.W[0].length, 1);
  const wx = Math.abs(m.W[0][0]) / m.sc.sd[0], wy = Math.abs(m.W[1][0]) / m.sc.sd[1];
  assert.ok(wx > 20 * wy, `${wx} ${wy}`);
  // 射影した値の同じ人の中の散らばりは 1 に近い
  let ss = 0;
  for (let p = 0; p < 3; p++) {
    const z = X.filter((_, i) => y[i] === p).map((x) => cfProject(m, x)[0]);
    const mu = z.reduce((s, v) => s + v, 0) / z.length;
    ss += z.reduce((s, v) => s + (v - mu) ** 2, 0);
  }
  assert.ok(Math.abs(ss / X.length - 1) < 0.01);
});

test('時計の指紋: 照合の順位と、回転と裏返しで向きをそろえる', () => {
  const { cfScore, cfAlign } = trendCore(CLOCKPRINT, CF_NAMES);
  // 3 人、2 局ずつ。照合の局が別の人の指紋に近い人が 1 人いる
  const pts = [
    [[0, 0], [0.2, 0]],
    [[5, 0], [0.4, 0]],
    [[10, 0], [10.1, 0]],
  ];
  const sp = pts.map(() => [[0], [1]]);
  const s = cfScore(pts, sp);
  assert.equal(Math.round(s.top1 * 3), 2);
  assert.equal(s.top5, 1);
  assert.deepEqual([...s.guess], [0, 0, 2]);
  const A = [[1, 0], [0, 2], [-1, -1], [3, 1]];
  const th = 0.7;
  const B = A.map(([x, y]) => [x * Math.cos(th) - y * Math.sin(th), -(x * Math.sin(th) + y * Math.cos(th))]);
  const C = cfAlign(A, B);
  C.forEach((p, i) => { assert.ok(Math.abs(p[0] - A[i][0]) < 1e-9); assert.ok(Math.abs(p[1] - A[i][1]) < 1e-9); });
});

test('時計の指紋: 小さな実験でも、順番どおり > 順番を混ぜた、ずるい分け方は高く出る', () => {
  const { cfExperiment, cfSteps } = trendCore(CLOCKPRINT, CF_NAMES);
  const r = cfExperiment({ seed: 20261204, nTrain: 100, nTest: 60, games: 20 });
  const v = Object.fromEntries(r.rows.map((x) => [x.key, x.top1]));
  assert.ok(v.order > v.bag, JSON.stringify(v));
  assert.ok(v.order > v.sum, JSON.stringify(v));
  assert.ok(v.mixed >= v.order, JSON.stringify(v));
  assert.ok(v.order > 10 * r.chance);
  assert.equal(r.scatter.xyRaw.length, 8 * 40);
  assert.equal(r.scatter.xyLda.length, 8 * 40);
  // 少しずつ進める版も同じ結果になり、進み具合は 0〜1 で増えていく
  const it = cfSteps({ seed: 20261204, nTrain: 100, nTest: 60, games: 20 });
  let last = -1, x = it.next(), steps = 0;
  while (!x.done) { assert.ok(x.value >= last && x.value <= 1); last = x.value; x = it.next(); steps++; }
  assert.ok(steps > 10);
  assert.deepEqual([...x.value.rows.map((q) => q.top1)], [...r.rows.map((q) => q.top1)]);
});

// 小さすぎる秘密鍵（eMudhra の d = 4 と baby-step giant-step）
const SMALLEC = 'tr-20261204-small-ec-key';
const smallEc = () => trendCore(SMALLEC, ['ecCurve', 'ecMul', 'ecOnCurve', 'ecBytes', 'b64u', 'unB64u', 'jwkOf', 'bsgs', 'bsgsPlan', 'bsgsCost', 'fmtDur', 'fmtBytes', 'fmtCount']);

test('小さな秘密鍵: G は曲線の上にあり、n × G は無限遠点になる', () => {
  const E = smallEc();
  for (const name of ['P-384', 'P-256']) {
    const c = E.ecCurve(name);
    assert.ok(E.ecOnCurve(c, c.gx, c.gy), name);
    assert.equal(E.ecMul(c, c.n), null, name);
    const A = E.ecMul(c, c.n - 1n);
    assert.equal(A[0], c.gx, name);
    assert.equal(A[1], c.p - c.gy, name);
  }
  assert.throws(() => E.ecCurve('P-521'));
});

test('小さな秘密鍵: d × G が node:crypto の公開鍵と 1 ビットも違わない', async () => {
  const crypto = await import('node:crypto');
  const E = smallEc();
  for (const [name, nodeName] of [['P-384', 'secp384r1'], ['P-256', 'prime256v1']]) {
    const c = E.ecCurve(name);
    const ds = [1n, 2n, 3n, 4n, 255n, 4294967295n, c.n - 2n];
    for (let i = 0; i < 4; i++) ds.push(BigInt('0x' + crypto.randomBytes(c.bytes).toString('hex')) % (c.n - 1n) + 1n);
    for (const d of ds) {
      const e = crypto.createECDH(nodeName);
      e.setPrivateKey(Buffer.from(E.ecBytes(d, c.bytes)));
      const pub = e.getPublicKey();
      const A = E.ecMul(c, d);
      assert.equal(A[0].toString(16), pub.subarray(1, 1 + c.bytes).toString('hex').replace(/^0+/, ''), name + ' d=' + d);
      assert.equal(A[1].toString(16), pub.subarray(1 + c.bytes).toString('hex').replace(/^0+/, ''), name + ' d=' + d);
    }
  }
});

test('小さな秘密鍵: d = 4 の JWK を node:crypto が受け取り、署名と検証が通る', async () => {
  const crypto = await import('node:crypto');
  const E = smallEc();
  for (const name of ['P-384', 'P-256']) {
    const c = E.ecCurve(name);
    const [x, y] = E.ecMul(c, 4n);
    const j = E.jwkOf(c, x, y, 4n);
    assert.equal(E.unB64u(j.d), 4n);
    assert.equal(E.unB64u(j.x), x);
    assert.equal(j.d.length, Math.ceil(c.bytes * 4 / 3));
    const priv = crypto.createPrivateKey({ key: { kty: j.kty, crv: j.crv, x: j.x, y: j.y, d: j.d }, format: 'jwk' });
    const pub = crypto.createPublicKey({ key: { kty: j.kty, crv: j.crv, x: j.x, y: j.y }, format: 'jwk' });
    const sig = crypto.sign(name === 'P-384' ? 'sha384' : 'sha256', Buffer.from('見本'), priv);
    assert.ok(crypto.verify(name === 'P-384' ? 'sha384' : 'sha256', Buffer.from('見本'), pub, sig), name);
  }
  // base64url は Buffer と同じ
  for (const len of [1, 2, 3, 4, 32, 48]) {
    const b = crypto.randomBytes(len);
    assert.equal(E.b64u(new Uint8Array(b)), b.toString('base64url'));
  }
});

test('小さな秘密鍵: baby-step giant-step が範囲の中の d を当て、範囲の外は「無い」と答える', () => {
  const E = smallEc();
  const run = (c, d, bits) => {
    const [x, y] = E.ecMul(c, d);
    let last = null;
    for (const s of E.bsgs(c, x, y, bits, 64)) last = s;
    return last;
  };
  const c = E.ecCurve('P-384');
  const plan = E.bsgsPlan(16);
  // 表の端（k = ±M）、段の継ぎ目（i × S）、範囲の最後を含める
  const ds = [1n, 2n, 4n, 200n, BigInt(plan.M), BigInt(plan.M + 1), BigInt(plan.S), BigInt(plan.S - 1), BigInt(plan.S + 1), BigInt(3 * plan.S), BigInt(2 ** 16 - 1), 12345n];
  for (const d of ds) {
    const r = run(c, d, 16);
    assert.equal(r.phase, 'done');
    assert.equal(r.d, d, 'd=' + d);
    assert.equal(BigInt(r.at.i) * BigInt(plan.S) + BigInt(r.at.k), d);
    assert.ok(Math.abs(r.at.k) <= plan.M);
  }
  assert.equal(run(c, 4n, 8).d, 4n);
  assert.equal(run(c, 2n ** 16n + 3n, 12).d, null);
  const p256 = E.ecCurve('P-256');
  assert.equal(run(p256, 987654n, 20).d, 987654n);
  // 足し算の回数は約 √(2 × 2^m)
  const r = run(c, 3n, 20);
  assert.ok(r.ops <= Math.sqrt(2 * 2 ** 20) + 4, String(r.ops));
});

test('小さな秘密鍵: 調べ切る回数と時間の見積もりと、数の書き方', () => {
  const E = smallEc();
  const k = E.bsgsCost(32, 80000);
  assert.ok(Math.abs(k.steps - 2 * Math.sqrt(2 ** 31)) < 1e-6);
  assert.ok(Math.abs(k.seconds - k.steps / 80000) < 1e-9);
  assert.equal(E.fmtDur(0.5), '500 ms');
  assert.equal(E.fmtDur(1.25), '1.3 秒');
  assert.equal(E.fmtDur(90), '1.5 分');
  assert.equal(E.fmtDur(7200), '2.0 時間');
  assert.equal(E.fmtDur(31557600 * 5), '5.0 年');
  assert.equal(E.fmtDur(31557600 * 9.96e45), '1.0 × 10⁴⁶ 年');
  assert.equal(E.fmtBytes(512), '512 バイト');
  assert.equal(E.fmtBytes(1536), '1.5 KB');
  assert.equal(E.fmtBytes(3 * 1024 ** 2), '3.0 MB');
  assert.equal(E.fmtBytes(2 ** 100), '1.3 × 10³⁰ バイト');
  assert.equal(E.fmtCount(9999), '9,999');
  assert.equal(E.fmtCount(92683), '9.3 万');
  assert.equal(E.fmtCount(3e9), '30 億');
  assert.equal(E.fmtCount(1.2e58), '1.2 × 10⁵⁸');
});

// 楕円曲線を Hopf ファイブレーションで描く（I pen plotted secp256k1）
const HOPF = 'tr-20261205-hopf-curves';
const hopf = () => trendCore(HOPF, ['curveOk', 'countFp', 'countFp2', 'groupExponentFp', 'curveInfo', 'countByFormula', 'fieldPoints', 'pointDegrees', 'frobMove', 'hopfTorus', 'torusST', 'hopfPoint', 'torusPoint', 'secpFrob', 'onorm']);
const HOPF_CURVES = [['sq', [5, 13, 17, 29, 37, 41]], ['hex', [7, 13, 19, 31, 37, 43]]];

test('楕円曲線の描き方: 論文の例 y² = x³ + 3x（mod 5）のフロベニウスは −2 + i', () => {
  const E = hopf();
  const I = E.curveInfo('sq', 5, 3);
  assert.deepEqual([I.n1, I.t, I.pi[0], I.pi[1]], [10, -4, -2, 1]);
  assert.equal(E.countByFormula('sq', 5, I.pi, 4), E.fieldPoints('sq', I.pi, 4).N);
  assert.equal(E.curveOk('sq', 7, 1), false);
  assert.equal(E.curveOk('hex', 13, 13), false);
  assert.throws(() => E.curveInfo('hex', 11, 1));
});

test('楕円曲線の描き方: 格子で並べた点の数が、式と総当たり（F_p・F_{p²}）に合う', () => {
  const E = hopf();
  for (const [kind, ps] of HOPF_CURVES) {
    for (const p of ps) {
      for (let c = 1; c < Math.min(p, 6); c++) {
        const I = E.curveInfo(kind, p, c);
        assert.equal(E.onorm(kind, I.pi), p, kind + p);
        const s1 = E.fieldPoints(kind, I.pi, 1), s2 = E.fieldPoints(kind, I.pi, 2);
        assert.equal(s1.N, I.n1, kind + p + ' ' + c);
        assert.equal(s1.N, E.countByFormula(kind, p, I.pi, 1));
        const b2 = E.countFp2(kind, p, c);
        assert.equal(s2.N, b2, kind + p + ' ' + c);
        assert.equal(E.countByFormula(kind, p, I.pi, 2), b2);
        const ge = E.groupExponentFp(kind, p, c);
        assert.equal(ge.count, I.n1);
        assert.equal(ge.exponent, s1.shape[1], kind + p + ' ' + c);
      }
    }
  }
});

test('楕円曲線の描き方: 並べた点は重ならず、次数ごとの数が部分体の点の数になる', () => {
  const E = hopf();
  for (const [kind, p, c, n] of [['hex', 7, 3, 4], ['sq', 13, 2, 3], ['hex', 13, 1, 2], ['sq', 5, 1, 4]]) {
    const I = E.curveInfo(kind, p, c);
    const set = E.fieldPoints(kind, I.pi, n);
    const seen = new Set();
    for (let k = 0; k < set.N; k++) seen.add(set.P[k] * set.N + set.Q[k]);
    assert.equal(seen.size, set.N);
    const deg = E.pointDegrees(kind, I.pi, set);
    for (let m = 1; m <= n; m++) {
      if (n % m) continue;
      let cnt = 0;
      for (const d of deg) if (m % d === 0) cnt++;
      assert.equal(cnt, E.countByFormula(kind, p, I.pi, m), kind + p + ' m=' + m);
    }
    // π を n 回かけると全部が元に戻り、1 回では F_p の点だけが残る
    let cur = { N: set.N, P: set.P, Q: set.Q }, fixed1 = 0;
    for (let i = 1; i <= n; i++) {
      const nx = E.frobMove(kind, I.pi, cur);
      if (i === 1) for (let k = 0; k < set.N; k++) if (nx.P[k] === set.P[k] && nx.Q[k] === set.Q[k]) fixed1++;
      cur = { N: set.N, P: nx.P, Q: nx.Q };
    }
    assert.equal(fixed1, I.n1);
    for (let k = 0; k < set.N; k++) assert.ok(cur.P[k] === set.P[k] && cur.Q[k] === set.Q[k]);
  }
});

test('楕円曲線の描き方: Hopf のトーラスは格子の周期を持ち、角度を保つ（正方形は 90°、六角形は 60°）', () => {
  const E = hopf();
  for (const kind of ['sq', 'hex']) {
    const T = E.hopfTorus(kind);
    assert.ok(Math.abs(T.A - 2 * Math.PI) < 1e-9);
    assert.ok(Math.abs(T.L - (kind === 'sq' ? 2 : 2 * Math.sqrt(3)) * Math.PI) < 1e-6, kind + ' L');
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60; i++) {
      const ux = rnd(), uy = rnd(), rot = (rnd() - 0.5) * 0.6;
      const f = (a, b) => E.torusPoint(T, a, b, rot);
      const p0 = f(ux, uy), p1 = f(ux + 1, uy), p2 = f(ux, uy + 1), p3 = f(ux - 2, uy + 3);
      for (const q of [p1, p2, p3]) assert.ok(Math.hypot(q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]) < 1e-8, kind + ' 周期');
      const h = 3e-4;
      const A1 = f(ux + h, uy), B1 = f(ux - h, uy), A2 = f(ux, uy + h), B2 = f(ux, uy - h);
      const e1 = [A1[0] - B1[0], A1[1] - B1[1], A1[2] - B1[2]], e2 = [A2[0] - B2[0], A2[1] - B2[1], A2[2] - B2[2]];
      const l1 = Math.hypot(e1[0], e1[1], e1[2]), l2 = Math.hypot(e2[0], e2[1], e2[2]);
      assert.ok(Math.abs(l1 / l2 - 1) < 2e-3, kind + ' 長さの比 ' + l1 / l2);
      const ang = Math.acos((e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / l1 / l2) * 180 / Math.PI;
      assert.ok(Math.abs(ang - (kind === 'sq' ? 90 : 60)) < 0.1, kind + ' 角度 ' + ang);
    }
  }
});

test('楕円曲線の描き方: secp256k1 のフロベニウスは六角形の格子に入り、ノルムが p になる', () => {
  const E = hopf();
  const S = E.secpFrob();
  assert.equal(S.ok, true);
  assert.equal(S.a * S.a + S.a * S.b + S.b * S.b, S.p);
  assert.equal(2n * S.a + S.b, S.t);
  assert.equal(S.p + 1n - S.t, S.n);
});

const CWC = 'tr-20261205-cwc-swap';
const cwc = () => trendCore(CWC, ['CWC_SEED', 'CWC_PATCH', 'cwcParse', 'cwcHex', 'cwcPop', 'cwcCheck', 'cwcSpan', 'cwcApply', 'cwcSameSet', 'cwcClique', 'cwcUnion', 'cwcRun']);

test('定重み符号: ビットの数・16 進・小さな符号の距離を数える', () => {
  const X = cwc();
  let seed = 12345;
  for (let i = 0; i < 2000; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const x = (seed ^ (seed << 7)) >>> 0;
    let c = 0;
    for (let b = 0; b < 32; b++) c += (x >>> b) & 1;
    assert.equal(X.cwcPop(x), c);
    assert.equal(X.cwcPop(x | 0), c);
  }
  assert.equal(X.cwcPop(0xFFFFFFFF), 32);
  assert.equal(X.cwcHex(0x351CFB2), '0351CFB2');
  // 長さ 6・重さ 3 の 4 語（どの 2 語も 4 か所違う）
  const toy = [0b111000, 0b100110, 0b010101, 0b001011];
  const c = X.cwcCheck(toy, 3, 4);
  assert.equal([c.n, c.pairs, c.minDist, c.atMin, c.wOk, c.below, c.ok].join(','), '4,6,4,6,4,0,true');
  const c2 = X.cwcCheck(toy.concat([0b110100]), 3, 4);
  assert.equal([c2.minDist, c2.ok].join(','), '2,false');
  assert.equal(X.cwcUnion([1, 4], [2, 4, 9], 5).join(','), '1,2,4,9');
  assert.equal(X.cwcUnion([1, 4], [2, 5, 9], 3), null);
  assert.equal(X.cwcClique([0, 1, 2, 3], Uint32Array.from(toy), 4, 4).join(','), '0,1,2,3');
});

test('定重み符号: Brouwer の表の 630 語は重さ 15・最小距離 12 で、20 次元のアフィン空間に乗る', () => {
  const X = cwc();
  const seed = X.cwcParse(X.CWC_SEED);
  assert.equal(seed.length, 630);
  assert.equal(new Set(seed).size, 630);
  const c = X.cwcCheck(seed, 15, 12);
  assert.equal([c.pairs, c.minDist, c.wOk, c.below, c.ok].join(','), '198135,12,630,0,true');
  const sp = X.cwcSpan(seed);
  assert.equal(sp.rank, 20);
  // 基底は 1 次独立で、どの語も base と基底の XOR で書ける
  const piv = new Set();
  for (const b of sp.basis) piv.add(31 - Math.clz32(b));
  assert.equal(piv.size, 20);
  for (const w of seed) {
    let v = (w ^ sp.base) >>> 0;
    for (const b of [...sp.basis].sort((p, q) => q - p)) if ((v ^ b) >>> 0 < v) v = (v ^ b) >>> 0;
    assert.equal(v, 0);
  }
});

test('定重み符号: 記事の差分を当てると 633 語・200,028 組の最小距離 12 になる', () => {
  const X = cwc();
  const seed = X.cwcParse(X.CWC_SEED);
  const code = X.cwcApply(seed, X.CWC_PATCH.out, X.CWC_PATCH.add);
  assert.equal(code.length, 633);
  const c = X.cwcCheck(code, 15, 12);
  assert.equal([c.pairs, c.minDist, c.wOk, c.below, c.ok].join(','), '200028,12,633,0,true');
  // 1 語でも距離 10 の語に替えると壊れる
  const bad = code.slice();
  const w = bad[0];
  let flip = 0;
  for (let b = 0, one = -1, zero = -1; b < 32 && flip === 0; b++) {
    if ((w >>> b) & 1) { if (one < 0) one = b; } else if (zero < 0) zero = b;
    if (one >= 0 && zero >= 0) flip = ((1 << one) | (1 << zero)) >>> 0;
  }
  bad.push((w ^ flip) >>> 0);
  assert.equal(X.cwcCheck(bad, 15, 12).ok, false);
});

test('定重み符号: 入れ替えの探索は 630 → 631 → 632 → 633 と増え、抜いた 6 語と入れた 9 語が記事と同じになる', () => {
  const X = cwc();
  const seed = X.cwcParse(X.CWC_SEED);
  const evs = [];
  for (const ev of X.cwcRun(seed, { maxRounds: 3 })) if (ev.type !== 'enum' && ev.type !== 'conf' && ev.type !== 'look') evs.push(ev);
  const en = evs.find((e) => e.type === 'enumDone');
  assert.equal([en.total, en.n].join(','), '1048576,285139');
  const r0 = evs.find((e) => e.type === 'round' && e.round === 0);
  assert.equal(r0.hist.slice(0, 4).join(','), '0,55,725,3831');
  const sw = evs.filter((e) => e.type === 'swap');
  assert.equal(sw.map((e) => e.out.length + ':' + e.inn.length + ':' + e.size).join(' '), '1:2:631 2:3:632 3:4:633');
  const done = evs.find((e) => e.type === 'done');
  assert.equal(done.check.ok, true);
  assert.equal(done.code.length, 633);
  assert.equal(X.cwcSameSet(done.outNet, X.CWC_PATCH.out), true);
  assert.equal(X.cwcSameSet(done.inNet, X.CWC_PATCH.add), true);
});

// ---- BetterSPICE（描いている間も回る回路シミュレーター） ----
const SPICE = 'tr-20261205-live-spice';
const spice = () => trendCore(SPICE, ['CK_NX', 'CK_NY', 'CK_LIST', 'ckFmt', 'ckEdge', 'ckWave', 'ckNew', 'ckPresets', 'ckMake', 'ckBuild', 'ckSim', 'ckRebuild', 'ckAdvance', 'ckAutoDt', 'ckWireCurrents']);
// 電源 5 V・抵抗・コンデンサを 1 周つないだ回路（接地は左下）
const rcLoop = (X, val = 5) => X.ckMake({ gnd: [1, 3], parts: [['V', 'v1,2', { dir: -1, val }], ['w', 'v1,1'], ['R', 'h1,1', { val: 1000 }], ['C', 'v2,1', { val: 1e-4 }], ['w', 'v2,2'], ['w', 'h1,3']] });

test('回路: 数を SI 接頭辞つきで書き、つまみの値は E6 系列', () => {
  const X = spice();
  assert.equal(X.ckFmt(1000, 'Ω'), '1 kΩ');
  assert.equal(X.ckFmt(2.2e-4, 'F'), '220 µF');
  assert.equal(X.ckFmt(-0.0032, 'A'), '−3.2 mA');
  assert.equal(X.ckFmt(0, 'V'), '0 V');
  assert.equal(X.ckFmt(999.6, 'Ω'), '1 kΩ');
  assert.equal(X.ckFmt(4.7e6, 'Ω'), '4.7 MΩ');
  assert.equal(X.ckFmt(NaN, 'V'), '—');
  assert.equal(X.CK_LIST.R.length, 37);
  assert.equal(X.CK_LIST.R[0], 1);
  assert.equal(X.CK_LIST.R[36], 1e6);
  assert.ok(X.CK_LIST.R.includes(470) && X.CK_LIST.C.includes(2.2e-4) && X.CK_LIST.C.includes(2.2e-3) && X.CK_LIST.L.includes(0.1));
  assert.equal(X.ckEdge('h3,1').join(), '3,1,4,1');
  assert.equal(X.ckEdge('v6,2').join(), '6,2,6,3');
  const sq = X.ckNew('V', 'v1,2', [], { wave: 'square', val: 5, f: 2 });
  assert.equal(X.ckWave(sq, 0.1), 5);
  assert.equal(X.ckWave(sq, 0.3), 0);
});

test('回路: 部品の名前は種類ごとの通し番号', () => {
  const X = spice();
  const c = X.ckMake(X.ckPresets().find((p) => p.id === 'bridge'));
  assert.equal(c.parts.filter((p) => p.k === 'D').map((p) => p.name).join(), 'D1,D2,D3,D4');
  assert.equal(X.ckNew('E', 'h0,0', [X.ckNew('E', 'h1,0', [])]).name, 'LED2');
  assert.equal(X.ckNew('R', 'h0,0', c.parts).name, 'R2');
});

test('回路: 導線と入れたスイッチは格子点を 1 つの節点にまとめ、切ったスイッチはまとめない', () => {
  const X = spice();
  const id = (x, y) => y * X.CK_NX + x;
  const c = X.ckMake({ gnd: [1, 3], parts: [['V', 'v1,2', { dir: -1, val: 5 }], ['w', 'v1,1'], ['S', 'h1,1', { on: true }], ['R', 'h2,1'], ['w', 'v3,1'], ['w', 'v3,2'], ['w', 'h1,3'], ['w', 'h2,3']] });
  let T = X.ckBuild(c);
  assert.equal(T.netOf[id(1, 1)], T.netOf[id(2, 1)]);
  assert.equal(T.netOf[id(3, 1)], -1);
  assert.equal(T.netOf[id(7, 0)], -2);
  assert.equal(T.n, 1);
  c.parts.find((p) => p.k === 'S').on = false;
  T = X.ckBuild(c);
  assert.notEqual(T.netOf[id(1, 1)], T.netOf[id(2, 1)]);
  assert.equal(T.n, 2);
});

test('回路: RC の充電は E(1 − e^(−t/RC)) と 0.5 mV 以内で合う', () => {
  const X = spice();
  const c = rcLoop(X);
  const S = X.ckSim(c);
  assert.equal(S.dt, 1e-3);
  const C = c.parts.find((p) => p.k === 'C');
  const tau = (1000 + 0.01) * 1e-4;
  let worst = 0;
  X.ckAdvance(S, 500, (s) => { worst = Math.max(worst, Math.abs(C.v - 5 * (1 - Math.exp(-s.t / tau)))); });
  assert.ok(worst < 5e-4, 'worst ' + worst);
  // 導線の電流は、直列の回路ならどれも抵抗の電流と同じ大きさ
  const R = c.parts.find((p) => p.k === 'R');
  const w = X.ckWireCurrents(S.T);
  assert.equal(w.length, 3);
  for (const x of w) assert.ok(Math.abs(Math.abs(x) - Math.abs(R.i)) < 1e-8, x + ' ' + R.i);  // 差は各節点の 1 nS の漏れの分
});

test('回路: RLC の振動の周期と減り方が式と合う', () => {
  const X = spice();
  const c = X.ckMake(X.ckPresets().find((p) => p.id === 'rlc'));
  const S = X.ckSim(c);
  const C = c.parts.find((p) => p.name === 'C1');
  const cross = [], peaks = [];
  let h0 = 0, h1 = 0;
  X.ckAdvance(S, Math.round(0.09 / S.dt), (s) => {
    const v = C.v - 5;
    if (s.t > 1e-3 && h1 < 0 && v >= 0) cross.push(s.t);
    if (s.t > 1e-3 && h1 > h0 && h1 > v && h1 > 0) peaks.push(h1);
    h0 = h1; h1 = v;
  });
  const R = 10.01, L = 0.1, Cc = 1e-5, a = R / (2 * L), Td = 2 * Math.PI / Math.sqrt(1 / (L * Cc) - a * a);
  const T = (cross[cross.length - 1] - cross[0]) / (cross.length - 1);
  assert.ok(Math.abs(T / Td - 1) < 2e-4, 'T ' + T + ' Td ' + Td);
  assert.ok(peaks.length >= 5);
  for (let j = 1; j < 5; j++) assert.ok(Math.abs(peaks[j] / peaks[j - 1] - Math.exp(-a * Td)) < 1e-3, 'ratio ' + peaks[j] / peaks[j - 1]);
});

test('回路: ダイオードは Shockley の式と電流の保存の両方を満たす', () => {
  const X = spice();
  const c = X.ckMake({ gnd: [1, 3], parts: [['V', 'v1,2', { dir: -1, val: 5 }], ['w', 'v1,1'], ['R', 'h1,1', { val: 1000 }], ['D', 'v2,1', { dir: 1 }], ['w', 'v2,2'], ['w', 'h1,3']] });
  const S = X.ckSim(c);
  X.ckAdvance(S, 5);
  const D = c.parts.find((p) => p.k === 'D'), R = c.parts.find((p) => p.k === 'R');
  assert.equal(S.fails, 0);
  assert.ok(D.v > 0.6 && D.v < 0.72, 'vd ' + D.v);
  assert.ok(Math.abs(D.i - R.i) < 1e-9);
  assert.ok(Math.abs(D.i - 2.52e-9 * (Math.exp(D.v / (1.752 * 0.025852)) - 1)) < 1e-7);
  assert.ok(Math.abs(5 - D.v - R.i * (1000 + 0.01)) < 1e-6);
  // 逆向きにするとほとんど流れない
  c.parts.find((p) => p.k === 'D').dir = -1;
  X.ckRebuild(S);
  X.ckAdvance(S, 5);
  assert.ok(Math.abs(R.i) < 1e-7, 'rev ' + R.i);
});

test('回路: ブリッジの全波整流は 4 つのダイオードが交代で流し、出力は約 12 − 2·0.75 V', () => {
  const X = spice();
  const c = X.ckMake(X.ckPresets().find((p) => p.id === 'bridge'));
  const S = X.ckSim(c);
  const C = c.parts.find((p) => p.name === 'C1');
  X.ckAdvance(S, Math.round(0.2 / S.dt));
  let mx = -1e9, mn = 1e9;
  const peak = {};
  X.ckAdvance(S, Math.round(0.02 / S.dt), () => {
    mx = Math.max(mx, C.v); mn = Math.min(mn, C.v);
    for (const p of c.parts) if (p.k === 'D') peak[p.name] = Math.max(peak[p.name] || 0, p.i);
  });
  assert.equal(S.fails, 0);
  assert.ok(mx > 10.3 && mx < 10.7, 'max ' + mx);
  assert.ok(mx - mn > 0.3 && mx - mn < 0.47, 'ripple ' + (mx - mn));
  for (const k of ['D1', 'D2', 'D3', 'D4']) assert.ok(peak[k] > 0.05, k + ' ' + peak[k]);
  // どの格子点でも、導線と部品の電流の出入りが釣り合う
  const T = S.T, w = X.ckWireCurrents(T), out = new Float64Array(T.N);
  for (const el of T.elems) { out[el.fa] += el.p.i; out[el.qa] -= el.p.i; }
  T.wires.forEach((x, j) => { out[x.a] += w[j]; out[x.b] -= w[j]; });
  for (const v of out) assert.ok(Math.abs(v) < 1e-6, 'kcl ' + v);
});

test('回路: 値を変えたりスイッチを切ったりしても、コンデンサの電圧は続きから', () => {
  const X = spice();
  const c = X.ckMake(X.ckPresets().find((p) => p.id === 'led'));
  const S = X.ckSim(c);
  const E = c.parts.find((p) => p.name === 'LED1'), C = c.parts.find((p) => p.name === 'C1');
  X.ckAdvance(S, 2000);
  assert.ok(E.i > 0.014 && E.i < 0.016, 'led ' + E.i);
  assert.ok(E.v > 1.95 && E.v < 2.15, 'vled ' + E.v);
  const before = C.v;
  c.parts.find((p) => p.k === 'S').on = false;
  X.ckRebuild(S);
  assert.equal(C.v, before);
  X.ckAdvance(S, 1);
  assert.ok(Math.abs(C.v - before) < 0.02, 'jump ' + (C.v - before));
  X.ckAdvance(S, 499);
  assert.ok(E.i > 0.007 && E.i < 0.012, 'after 0.5 s ' + E.i);
  // 抵抗の値を変えても作り直さずに続く
  const R = c.parts.find((p) => p.name === 'R1');
  const v0 = C.v;
  R.val = 4700; S.dt = X.ckAutoDt(c.parts); S.be = true;
  X.ckAdvance(S, 1);
  assert.ok(Math.abs(C.v - v0) < 0.01);
});

test('回路: 電源を導線で短絡すると知らせ、電流は E / 0.01 Ω', () => {
  const X = spice();
  const c = X.ckMake({ gnd: [1, 3], parts: [['V', 'v1,2', { dir: -1, val: 5 }], ['w', 'v1,1'], ['w', 'h1,1'], ['w', 'v2,1'], ['w', 'v2,2'], ['w', 'h1,3']] });
  const S = X.ckSim(c);
  assert.equal(S.T.shorts.length, 1);
  X.ckAdvance(S, 1);
  assert.ok(Math.abs(c.parts[0].i - 500) < 1e-6, 'i ' + c.parts[0].i);
});

// ---- 力の鎖（tr-20261206-force-chains） ----
const FORCE = 'tr-20261206-force-chains';
const fcX = () => trendCore(FORCE, ['fcInit', 'fcStep', 'fcPick', 'fcRemove', 'fcDiskLoad', 'fcStressAt', 'fcDiff', 'fcColorTable', 'fcRender', 'fcStats', 'FC_GMAX']);
function fcSettle(X, S, maxSteps) {
  for (let s = 0; s < maxSteps; s += 50) {
    for (let k = 0; k < 50; k++) X.fcStep(S, k === 49);
    if (S.vmax < 0.05 && Math.abs(S.vpy) < 0.05) return s + 50;
  }
  return -1;
}

test('力の鎖: 並べた直後はどの円板も重ならず、箱の中に入っている', () => {
  const X = fcX();
  for (const mixed of [true, false]) {
    const S = X.fcInit({ n: 350, mixed, seed: 9 });
    for (let i = 0; i < S.n; i++) {
      assert.ok(S.x[i] - S.r[i] >= 0 && S.x[i] + S.r[i] <= S.W && S.y[i] - S.r[i] >= 0 && S.y[i] + S.r[i] <= S.H, 'box ' + i);
      for (let j = i + 1; j < S.n; j++) {
        const d = Math.hypot(S.x[j] - S.x[i], S.y[j] - S.y[i]);
        assert.ok(d >= S.r[i] + S.r[j], 'overlap ' + i + ' ' + j);
      }
    }
  }
  assert.throws(() => X.fcInit({ n: 2000 }));
});

test('力の鎖: 落ち着くと、床の力は押す力と円板の重さの和につり合い、重なりは小さい', () => {
  const X = fcX();
  const S = X.fcInit({ n: 60, w: 200, h: 200, P: 0.5, fmax: 40000, seed: 5 });
  let weight = 0;
  for (let i = 0; i < S.n; i++) weight += S.m[i] * S.g;
  const steps = fcSettle(X, S, 8000);
  assert.ok(steps > 0, '落ち着かない');
  assert.ok(Math.abs(S.piston / (0.5 * 40000) - 1) < 0.01, 'piston ' + S.piston);
  assert.ok(Math.abs(S.floor / (0.5 * 40000 + weight) - 1) < 0.01, 'floor ' + S.floor);
  for (let c = 0; c < S.cs.n; c++) {
    const i = S.cs.ci[c], j = S.cs.cj[c];
    const ov = j >= 0 ? S.r[i] + S.r[j] - Math.hypot(S.x[j] - S.x[i], S.y[j] - S.y[i]) : S.cs.f[c] / S.k;
    assert.ok(ov < 0.05 * S.r[i], 'overlap ' + ov);
  }
  // 押す力を 0 にすると、押し板は円板から離れて力が 0 になる
  S.P = 0;
  fcSettle(X, S, 8000);
  assert.equal(S.piston, 0);
  assert.ok(Math.abs(S.floor / weight - 1) < 0.01, 'floor only weight ' + S.floor);
});

test('力の鎖: 同じ種なら同じ動きになる', () => {
  const X = fcX();
  const a = X.fcInit({ n: 40, w: 160, h: 160, seed: 3 }), b = X.fcInit({ n: 40, w: 160, h: 160, seed: 3 });
  for (let k = 0; k < 300; k++) { X.fcStep(a, false); X.fcStep(b, false); }
  assert.deepEqual(Array.from(a.x), Array.from(b.x));
  assert.deepEqual(Array.from(a.y), Array.from(b.y));
  const c = X.fcInit({ n: 40, w: 160, h: 160, seed: 4 });
  assert.notDeepEqual(Array.from(a.r), Array.from(c.r));
});

test('力の鎖: 円板を選んで抜くと、接触の力の合計からも消える', () => {
  const X = fcX();
  const S = X.fcInit({ n: 40, w: 160, h: 160, P: 0.3, fmax: 20000, seed: 2 });
  fcSettle(X, S, 4000);
  const i = X.fcPick(S, S.x[7] + 0.5 * S.r[7], S.y[7]);
  assert.equal(i, 7);
  assert.equal(X.fcPick(S, -50, -50), -1);
  const load = X.fcDiskLoad(S);
  let sum = 0, twice = 0;
  for (let c = 0; c < S.cs.n; c++) { sum += S.cs.f[c]; twice += S.cs.cj[c] >= 0 ? 2 * S.cs.f[c] : S.cs.f[c]; }
  assert.ok(Math.abs(load.reduce((a, b) => a + b, 0) - twice) < 1e-6 * twice);
  assert.ok(sum > 0);
  assert.equal(X.fcRemove(S, 7), true);
  assert.equal(X.fcRemove(S, 7), false);
  assert.equal(X.fcRemove(S, 99), false);
  for (let k = 0; k < 50; k++) X.fcStep(S, k === 49);
  for (let c = 0; c < S.cs.n; c++) assert.ok(S.cs.ci[c] !== 7 && S.cs.cj[c] !== 7);
  assert.equal(X.fcPick(S, S.x[7], S.y[7]) === 7, false);
});

test('力の鎖: 直径の両端を押した円板の応力は、教科書の式と同じ', () => {
  const X = fcX();
  // 半径 R の円板の上と下の縁に、同じ大きさ P の力
  const R = 2, P = 5, bx = [0, 0], by = [R, -R], ux = [0, 0], uy = [1, -1], f = [P, P];
  const out = [0, 0, 0];
  X.fcStressAt(out, 0, 0, bx, by, ux, uy, f, 0, 2);
  assert.ok(Math.abs(X.fcDiff(out[0], out[1], out[2]) - 4 * P / (Math.PI * R)) < 1e-12);
  // 水平の直径の上: σx − σy = 4P/(πR) × R²(R² − x²) / (R² + x²)²（D = 2R の教科書の式を書き直したもの）
  for (const x of [0.3, 0.9, 1.5, 1.9]) {
    X.fcStressAt(out, x, 0, bx, by, ux, uy, f, 0, 2);
    const want = 4 * P / (Math.PI * R) * R * R * (R * R - x * x) / ((R * R + x * x) ** 2);
    assert.ok(Math.abs(X.fcDiff(out[0], out[1], out[2]) - want) < 1e-12 * Math.max(1, want), 'x ' + x);
    assert.ok(Math.abs(out[2]) < 1e-12);
  }
  // 120° ずつの 3 つの同じ力では、中心の応力は等方になり、主応力の差は 0
  const a3 = [90, 210, 330].map((d) => d * Math.PI / 180);
  X.fcStressAt(out, 0, 0, a3.map((a) => R * Math.cos(a)), a3.map((a) => R * Math.sin(a)), a3.map(Math.cos), a3.map(Math.sin), [P, P, P], 0, 3);
  assert.ok(X.fcDiff(out[0], out[1], out[2]) < 1e-12);
  assert.ok(out[0] < 0 && Math.abs(out[0] - out[1]) < 1e-12);
});

test('力の鎖: 色の表は 0 で黒、550 nm ほどで赤紫、546 nm の光は半波長で最も明るい', () => {
  const X = fcX();
  const T = X.fcColorTable(false, 1024, X.FC_GMAX);
  const at = (t, g) => { const i = Math.round(g * (t.n - 1) / t.gmax); return [t.r[i], t.g[i], t.b[i]]; };
  assert.deepEqual(at(T, 0), [0, 0, 0]);
  const [r1, g1, b1] = at(T, 250);
  assert.ok(r1 > 220 && g1 > 220 && b1 > 220, '1 次の白 ' + [r1, g1, b1]);
  const [r2, g2, b2] = at(T, 550);
  assert.ok(g2 + 40 < r2 && g2 + 40 < b2, '1 次の赤紫 ' + [r2, g2, b2]);
  const w = [T.r[T.n], T.g[T.n], T.b[T.n]];
  assert.ok(Math.max(...w) - Math.min(...w) <= 3 && w[0] > 200, '混ざった色 ' + w);
  const M = X.fcColorTable(true, 4096, 1092);
  assert.equal(at(M, 273)[1], 255);
  assert.ok(at(M, 546)[1] <= 2 && at(M, 1092)[1] <= 2);
});

test('力の鎖: 偏光の絵は、円板の中心で表の色になり、外は黒。直線偏光は角度で明暗が変わる', () => {
  const X = fcX();
  const T = X.fcColorTable(false, 1024, X.FC_GMAX);
  const P = 300;
  // 1 枚の円板（中心は画素 (50, 50) の真ん中）を床と押し板で上下から押す
  const S = { n: 1, x: [50.5], y: [49.5], r: [20], alive: [1], cs: { n: 2, ci: [0, 0], cj: [-3, -4], nx: [0, 0], ny: [-1, 1], f: [P, P] } };
  const img = new Uint32Array(100 * 100);
  const px = (k) => [img[k] & 255, (img[k] >>> 8) & 255, (img[k] >>> 16) & 255];
  const kopt = 2;
  X.fcRender(S, img, 100, 100, 1, T, { plane: false, alpha: 0, kopt });
  const gam = kopt * 4 * P / (Math.PI * 20);
  const idx = Math.floor(gam * (T.n - 1) / T.gmax);
  assert.deepEqual(px(50 * 100 + 50), [T.r[idx], T.g[idx], T.b[idx]]);
  assert.equal(img[5 * 100 + 5] >>> 0, 0xff000000);
  // 中心の主応力の向きは縦と横。偏光板が 0° なら暗く、45° なら円偏光と同じ明るさ
  X.fcRender(S, img, 100, 100, 1, T, { plane: true, alpha: 0, kopt });
  assert.deepEqual(px(50 * 100 + 50), [0, 0, 0]);
  X.fcRender(S, img, 100, 100, 1, T, { plane: true, alpha: Math.PI / 4, kopt });
  const c = px(50 * 100 + 50);
  assert.ok(Math.abs(c[0] - T.r[idx]) <= 1 && Math.abs(c[1] - T.g[idx]) <= 1 && Math.abs(c[2] - T.b[idx]) <= 1, String(c));
});

test('力の鎖: 力の並びから、平均・上位 1 割の割合・分布を出す', () => {
  const X = fcX();
  const f = new Float64Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const st = X.fcStats(f, 10);
  assert.equal(st.mean, 5.5);
  assert.equal(st.max, 10);
  assert.ok(Math.abs(st.top10 - 10 / 55) < 1e-12);
  assert.equal(st.over2, 0);
  let area = 0;
  for (let b = 0; b < 20; b++) area += st.hist[b] * 0.25;
  assert.ok(Math.abs(area - 1) < 1e-12);
  // 平均の 0.25 倍ごとの区切り: 1/5.5 = 0.18 は 0 番、10/5.5 = 1.82 は 7 番
  assert.ok(st.hist[0] > 0 && st.hist[7] > 0);
  const g = X.fcStats(new Float64Array([1, 1, 1, 1, 30]), 5);
  assert.ok(Math.abs(g.over2 - 0.2) < 1e-12 && Math.abs(g.over3 - 0.2) < 1e-12 && Math.abs(g.beyond - 0) < 1e-12);
  assert.equal(X.fcStats(new Float64Array(0), 0).n, 0);
});

// ---- 流れてくる画面の設計図を組み立てる（OpenUI） ----
const STREAM_UI = 'tr-20261206-stream-ui';
const guX = () => trendCore(STREAM_UI, ['GU_LIB', 'GU_SAMPLES', 'guLex', 'guParse', 'guBuild', 'guToJSON', 'guToLang', 'guPieces', 'guTokens', 'guSplit', 'guMerge', 'guPatchView']);
const guErr = (R) => Array.from(R.errors, (e) => e.line + ':' + e.msg);

test('画面の設計図: 書き終えた文は root からたどって木になり、名前は後から書いてよい', () => {
  const X = guX();
  const R = X.guBuild('root = Stack([a, b])\na = Title("見出し", "説明")\nb = Bars("数", ["x", "y"], [3, 12], "個")\n', true);
  assert.deepEqual([R.root, R.stmts, R.partial, R.errors.length, R.waiting.length, R.orphan.length], ['root', 3, 0, 0, 0, 0]);
  assert.equal(JSON.stringify(X.guToJSON(R.tree)),
    '{"type":"Stack","props":{"children":[{"type":"Title","props":{"title":"見出し","sub":"説明"}},{"type":"Bars","props":{"title":"数","labels":["x","y"],"values":[3,12],"unit":"個"}}]}}');
  // まだ届いていない名前は wait になる
  const W = X.guBuild('root = Stack([a, b])\na = Title("x")\n', false);
  assert.deepEqual(Array.from(W.waiting), ['b']);
  assert.equal(W.tree.props.children.items[1].k, 'wait');
  // 統計と予定の 1 つずつは、JSON では名前付きの項目になる
  const S = X.guBuild('root = Stats([["売上", "10", "+1%"]])\n', true);
  assert.equal(JSON.stringify(X.guToJSON(S.tree)), '{"type":"Stats","props":{"items":[{"label":"売上","value":"10","delta":"+1%"}]}}');
});

test('画面の設計図: 届く途中の文は誤りにせず、途中の印を付けてそこまでの値を返す', () => {
  const X = guX();
  const R = X.guBuild('root = Bars("地域", ["北海道", "東', false);
  assert.equal(R.errors.length, 0);
  assert.equal(R.partial, 1);
  const labels = R.tree.props.labels;
  assert.deepEqual([labels.partial, labels.items.length, labels.items[1].v, labels.items[1].partial], [true, 2, '東', true]);
  // 名前の途中・負の数の途中・= の直後も、届く途中なら誤りにしない
  for (const s of ['root = Stack([he', 'root = Bars("a", ["x"], [-', 'root =', 'root = Stack([\n  head,\n  ta'])
    assert.equal(X.guBuild(s, false).errors.length, 0, s);
  // 届き終えた（done）なら、閉じていない物は誤り
  assert.deepEqual(guErr(X.guBuild('root = Stack([\n  head,\n  ta', true)), ['1:「[」が閉じていません']);
  assert.deepEqual(guErr(X.guBuild('root = Title("abc', true)), ['1:文字列の「"」が閉じていません']);
});

test('画面の設計図: 見本と直しの文をどの字で切っても、わざと入れた誤り以外は出ない', () => {
  const X = guX();
  for (let si = 0; si < X.GU_SAMPLES.length; si++) {
    const s = X.GU_SAMPLES[si];
    const allowed = si === 2 ? ['7:「(」が閉じていません'] : [];
    for (const [text, view] of [[s.text, (t) => t], [s.patch, (t) => X.guPatchView(s.text, t)]]) {
      let done = 0;
      for (let i = 0; i <= text.length; i++) {
        const R = X.guBuild(view(text.slice(0, i)), false);
        for (const e of guErr(R)) assert.ok(allowed.includes(e), si + ' ' + i + ' ' + e);
        const c = R.stmts - R.partial;
        assert.ok(c >= done, si + ' ' + i + ' 書き終えた文が減った');
        done = c;
      }
    }
  }
});

test('画面の設計図: 誤りの文だけを飛ばし、一覧に無い部品と使われない文を数える', () => {
  const X = guX();
  const s = X.GU_SAMPLES[2];
  const R = X.guBuild(s.text, true);
  assert.deepEqual([guErr(R), Array.from(R.waiting), Array.from(R.unknown), Array.from(R.orphan), R.stmts],
    [['7:「(」が閉じていません'], ['cost'], ['Map'], ['extra'], 8]);
  // 直しをつなぐと誤りは消え、外した map は使われない文になる
  const F = X.guBuild(X.guMerge(s.text, s.patch), true);
  assert.deepEqual([F.errors.length, F.waiting.length, F.unknown.length, Array.from(F.orphan)], [0, 0, 0, ['map', 'extra']]);
  // 行の頭が名前でない・= が無い・余分な字・自分自身を含む
  assert.deepEqual(guErr(X.guBuild('"a"\nroot = Title("x")\n', true)), ['1:行の頭には「名前 =」を書きます（"a"がありました）']);
  assert.deepEqual(guErr(X.guBuild('root Title("x")\n', true)), ['1:「root」の後に「=」が要ります']);
  assert.deepEqual(guErr(X.guBuild('root = Title("x") 1\n', true)), ['1:文の終わりに余分な1があります']);
  assert.deepEqual(guErr(X.guBuild('root = Stack([a])\na = Stack([root])\n', true)), ['1:「root」が自分自身を中に含んでいます']);
  // 部品の名前に Object の持ち物（constructor など）を書いても、一覧に無い部品として扱う
  assert.deepEqual(Array.from(X.guBuild('root = constructor(1)\n', true).unknown), ['constructor']);
});

test('画面の設計図: 直しの差分は同じ名前の文を差し替え、新しい名前の文を後ろに足す', () => {
  const X = guX();
  assert.equal(X.guMerge('root = Stack([a])\na = Title("1")\n', 'root = Stack([a, b])\nb = Title("2")\n'),
    'root = Stack([a, b])\na = Title("1")\nb = Title("2")\n');
  assert.equal(X.guMerge('a = 1\nb = 2\n', 'b = 3\n'), 'a = 1\nb = 3\n');
  // 受け取っている途中: 前からある名前の行は届き終えるまで前のまま、新しい名前の行は後ろに置く
  assert.equal(X.guPatchView('root = Stack([a])\na = Title("1")\n', 'root = Stack([a, '), 'root = Stack([a])\na = Title("1")\n');
  assert.equal(X.guPatchView('root = Stack([a])\n', 'root = Stack([a, b])\nb = Ti'), 'root = Stack([a, b])\nb = Ti');
  // 差分の量は全部を書き直すより少ない（2〜5 割）
  for (const s of X.GU_SAMPLES) {
    const r = X.guTokens(s.patch) / X.guTokens(X.guMerge(s.text, s.patch));
    assert.ok(r > 0.15 && r < 0.5, String(r));
  }
});

test('画面の設計図: 木を文に戻すと同じ行の集まりになり、JSON よりトークンも字数も少ない', () => {
  const X = guX();
  const lines = (t) => t.split('\n').filter(Boolean).sort().join('\n');
  for (let si = 0; si < 2; si++) {
    for (const t of [X.GU_SAMPLES[si].text, X.guMerge(X.GU_SAMPLES[si].text, X.GU_SAMPLES[si].patch)]) {
      const R = X.guBuild(t, true);
      assert.equal(lines(X.guToLang(R.tree)), lines(t));
    }
  }
  for (const s of X.GU_SAMPLES) {
    for (const t of [s.text, X.guMerge(s.text, s.patch)]) {
      const R = X.guBuild(t, true);
      const L = X.guToLang(R.tree), J = JSON.stringify(X.guToJSON(R.tree));
      const save = 1 - X.guTokens(L) / X.guTokens(J), saveC = 1 - L.length / J.length;
      assert.ok(save > 0.1 && save < 0.25, 'tokens ' + save);
      assert.ok(saveC > 0.25 && saveC < 0.4, 'chars ' + saveC);
    }
  }
});

test('画面の設計図: トークンの目安は、元の文をすき間なく切り分けて数える', () => {
  const X = guX();
  for (const s of X.GU_SAMPLES) for (const t of [s.text, s.patch]) assert.equal(X.guPieces(t).join(''), t);
  assert.deepEqual(Array.from(X.guPieces('Stack([12345, "売上です"])')), ['Stack', '([', '123', '45', ',', ' ', '"', '売', '上', 'です', '"]', ')']);
  assert.equal(X.guTokens(''), 0);
});

// ---- SSH の鍵と randomart（tr-20261206-ssh-randomart） ----
// 正解は手元の OpenSSH 10.2 の ssh-keygen -lv の出力（試しに作って捨てた鍵の公開鍵）。sk- の 2 つは既存の点から組んだ公開鍵
const SSH_ART = 'tr-20261206-ssh-randomart';
const SSH_FIX = [
  {
    "name": "ecdsab384",
    "line": "ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBHEFSiF1GTfNyHJqio5RNeqrwp7p7x1ghDk2ndzoO+NhlNmu8rPexLVgcLWwh/v5uoHloIttf2xalZxeuE84F8DrV3gqVFmwV/KZUVheOf5dyvjtiva7YgTxZQruslRfwg== test@ecdsab384",
    "bits": 384,
    "fp": "SHA256:2dEGkrAMe2mXVbSbKsQMf5W9jUqLewsBacebnEzxEIw",
    "kind": "ECDSA",
    "art": "+---[ECDSA 384]---+\n|    . ...+*+o    |\n|     + oE*.* +   |\n|    . B * = B .  |\n|     o B O B o + |\n|        S X + o .|\n|       . . = o   |\n|        . + o    |\n|         . o.    |\n|          ....   |\n+----[SHA256]-----+"
  },
  {
    "name": "ecdsab256",
    "line": "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBH+HYpNBnjQDVc2Vrhv/4uRuQTWj+j7iWNKoYaY5vOCTx0kd2lrU6iqug2mnDItO8hhdR/J7Zb7d3iN5X2jxHWU= test@ecdsab256",
    "bits": 256,
    "fp": "SHA256:PxvkNeolmH7oK7g+oincUhehQul1jtszynkwk8/rYs0",
    "kind": "ECDSA",
    "art": "+---[ECDSA 256]---+\n|  .              |\n| o . o           |\n|o . = .          |\n| o o o           |\n|  . + . S . o    |\n|   B =   * o .   |\n|. + %.o o.B .    |\n|.+.BoE.....*     |\n|+.oo*=.o+oo      |\n+----[SHA256]-----+"
  },
  {
    "name": "ecdsab521",
    "line": "ecdsa-sha2-nistp521 AAAAE2VjZHNhLXNoYTItbmlzdHA1MjEAAAAIbmlzdHA1MjEAAACFBABjFvgWflowWZseIrQtM8+0N4DXSxoF2uZ1KAZtjhWSFKgszTp94qrFT9L3OShBZ+npzM/n+yCbJ8Mh45zXHlMzfwG0IwDj2pvAMVpZ0Xbf9kMqntLdYrTA/Kxv9MH2dAPikhY0U2Aj5O6Kli1n2CtVwsQQXDRIII3skLaHkPoHqiVzeg== test@ecdsab521",
    "bits": 521,
    "fp": "SHA256:DiaKiAFsBIJ9x7XtGlRWBySJd+twtTIvgoKp/Bs9Q8w",
    "kind": "ECDSA",
    "art": "+---[ECDSA 521]---+\n|=o   . ...+++..  |\n|= . . o .=o....  |\n|.o . .  o... o . |\n|o    o . .. = .  |\n|.   .oE S..+ +   |\n|oo .o=.o.o. o .  |\n|+.... +.o  . .   |\n|  o  . o         |\n|   .o.           |\n+----[SHA256]-----+"
  },
  {
    "name": "ed25519",
    "line": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIL7ywedna8RfS6VZU5zl3AeWUtXeCOKhnO9qNu4RsQAw test@ed25519",
    "bits": 256,
    "fp": "SHA256:OvCKeujBXMJICEYjANt16NiL2LWrOTz6FpM6ZJdne6k",
    "kind": "ED25519",
    "art": "+--[ED25519 256]--+\n|O+  ...          |\n|=o....           |\n|o..+             |\n|+ . +            |\n|.= =oo  S        |\n|+oOoo= .         |\n|oB.oo.= .        |\n|+ Bo.o +         |\n|+O=+.Eo          |\n+----[SHA256]-----+"
  },
  {
    "name": "rsab3072",
    "line": "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQD13fICBte3xXIyJghJqNOCb5YVLG1BuPxW82x4OUUAjwriWCl0SR9OMXU0KRTBBQlhCwx6AtHi9d3Ip1oZOiIHsrRv8BW3xZqs/f15uIjuf/wNp85uYmcSJqQu/zwy5uUZUezkZ59niC7fu2sOg3yBNHzRL9gPClbAFmEfLTvU1RtWAleJWpgDPi1mumy5Hdmov9Lb6qqpeX3xxTZQcjLpkIr5mb/nMJONmwIFxbUi40XwDC5lHScUdcrQI/wNjDyHQc5eCUXEerKurs/St1JIgcJaAmZcWqIE0vJfvclTxjAYNiM/MXvyAKKv3I7WXJlvWLPq3+2VymGiLquzflwJqk7GyeHCVvEj7Ya94DbrHiXOyS/Mw+XmNRADX2Uqo0dFZFTe/A0Sxoi6pm8L4tqYi+qaclB2kZwkxu7ON2o+l9GrsyVOP5x+VZTG3nszUzUmMziFbjKJ6+VzDDaFcJvztBBbssq9hB2hf/RA3qlbRjJxXTcNd1Yd/MaL1GqXbyc= test@rsab3072",
    "bits": 3072,
    "fp": "SHA256:PUmbRkZk7jouJu5aJxo6InoD9Eg8YlCeZzs58Jt5KT0",
    "kind": "RSA",
    "art": "+---[RSA 3072]----+\n| ..      .+      |\n|.. .     +       |\n|o + o     =      |\n|.* = o   * +     |\n|= + *   S O      |\n|.. . B . o .     |\n| .. B E o        |\n|+.o+.=oo .       |\n|*oo=oo ..        |\n+----[SHA256]-----+"
  },
  {
    "name": "rsab1024",
    "line": "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQC+OZ7oXUzka/f99NBLTfZNiwo0LOtoWFwZ59H2KrcOUapb4UmxIAt5P7MzgKMbYMQ0dvU8fm64LugN5Z7ukEBQJ1OTfAQxmtDXiBekib9v9Z28AuBTLh85TD3Cg8LzrefHOeMA9fRPTv323mk3V2R/J+slrTuMn5MC9yH5WfQKkQ== test@rsab1024",
    "bits": 1024,
    "fp": "SHA256:pN2ro55xc/ZYcIkMLNgeNbyl00OJymxQ2+o8RXGlWD4",
    "kind": "RSA",
    "art": "+---[RSA 1024]----+\n|     ...+.oo.    |\n|    .o =oB+.     |\n|    .+=.B*E      |\n|     .=O++oo .   |\n|     .+ S.=.o    |\n|     o .   +     |\n|      = o + .    |\n|       =.= +     |\n|     .+.... .    |\n+----[SHA256]-----+"
  },
  {
    "name": "sked",
    "line": "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIL7ywedna8RfS6VZU5zl3AeWUtXeCOKhnO9qNu4RsQAwAAAABHNzaDo= test@sked",
    "bits": 256,
    "fp": "SHA256:HGvZOomP5y5rtTYSwxU5Rn0STdPskfK1DAaFl8ZuFT8",
    "kind": "ED25519-SK",
    "art": "+[ED25519-SK 256]-+\n|       ..o.=B+.o.|\n|        = o.+O=.o|\n|       ..o o=++Eo|\n|       ..=   ooo.|\n|     . .S . .    |\n|      +o.o       |\n|      .++.       |\n|      +o=.       |\n|     .oO+.       |\n+----[SHA256]-----+"
  },
  {
    "name": "skec",
    "line": "sk-ecdsa-sha2-nistp256@openssh.com AAAAInNrLWVjZHNhLXNoYTItbmlzdHAyNTZAb3BlbnNzaC5jb20AAAAIbmlzdHAyNTYAAABBBH+HYpNBnjQDVc2Vrhv/4uRuQTWj+j7iWNKoYaY5vOCTx0kd2lrU6iqug2mnDItO8hhdR/J7Zb7d3iN5X2jxHWUAAAAEc3NoOg== test@skec",
    "bits": 256,
    "fp": "SHA256:CkHTdToxOodCsNUZ+IhwMSOhtMcslwFkZ+GFlwQ0gqA",
    "kind": "ECDSA-SK",
    "art": "+-[ECDSA-SK 256]--+\n|BBB@X*o++ .      |\n|B.XO*++o =       |\n|E=.O+o+ +        |\n|  = .o.o .       |\n|    .   S        |\n|     . .         |\n|      .          |\n|                 |\n|                 |\n+----[SHA256]-----+"
  }
];
const sshSha = (b) => new Uint8Array(createHash('sha256').update(b).digest());
const SSH_NAMES = ['b64enc', 'b64dec', 'mpint', 'bitLength', 'blobOf', 'parseBlob', 'parseLine', 'parseText', 'splitTokens', 'fingerprint', 'artTitle', 'artLines', 'walk', 'stepInfo', 'strength', 'relation', 'sshString', 'ascii', 'cat'];

test('SSH の鍵: 指紋と randomart が ssh-keygen -lv の出力と 1 字も違わない（8 種類）', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  for (const f of SSH_FIX) {
    const { info, blob } = C.parseLine(f.line);
    assert.equal(info.label, f.kind, f.name);
    assert.equal(info.bits, f.bits, f.name);
    const dg = sshSha(blob);
    assert.equal(C.fingerprint(dg), f.fp, f.name);
    assert.equal(C.artLines(dg, C.artTitle(info)).lines.join('\n'), f.art, f.name);
  }
});

test('SSH の鍵: 読んだ中身から組み直すと元の並びと同じになり、内訳の大きさの合計は全体の大きさ', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  for (const f of SSH_FIX) {
    const { info, blob } = C.parseLine(f.line);
    const sum = Array.from(info.parts, (p) => p.size).reduce((a, b) => a + b, 0);
    assert.equal(sum, blob.length, f.name);
    assert.equal(C.b64enc(blob), f.line.split(' ')[1], f.name);
    let key = null;
    if (info.fam === 'ed25519') key = { kind: 'ed25519', pk: info.pk };
    if (info.fam === 'ecdsa') key = { kind: 'ecdsa', curve: info.curve, q: info.q };
    if (info.fam === 'rsa') key = { kind: 'rsa', e: info.e, n: info.n };
    if (key) assert.equal(Buffer.from(C.blobOf(key)).toString('hex'), Buffer.from(blob).toString('hex'), f.name);
  }
  // Web Crypto の JWK の n は先頭に 00 が無い。組むときに mpint が 00 を足す
  const rsa = C.parseLine(SSH_FIX.find((f) => f.name === 'rsab3072').line).info;
  assert.equal(rsa.n[0], 0);
  const again = C.blobOf({ kind: 'rsa', e: new Uint8Array([1, 0, 1]), n: rsa.n.slice(1) });
  assert.equal(C.parseBlob(again).bits, 3072);
});

test('SSH の鍵: Base64 は Node の Buffer と同じ。= の埋めなし・Base64url も読み、変な字は断る', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  for (let len = 0; len <= 40; len++) {
    const b = Uint8Array.from({ length: len }, rnd);
    const want = Buffer.from(b).toString('base64');
    assert.equal(C.b64enc(b), want, 'len ' + len);
    assert.equal(C.b64enc(b, false), want.replace(/=+$/, ''), 'len ' + len);
    assert.equal(Buffer.from(C.b64dec(want)).toString('hex'), Buffer.from(b).toString('hex'), 'len ' + len);
    assert.equal(Buffer.from(C.b64dec(Buffer.from(b).toString('base64url'))).toString('hex'), Buffer.from(b).toString('hex'), 'url ' + len);
  }
  assert.throws(() => C.b64dec('AB*C'));
  assert.throws(() => C.b64dec('ABCDE'));
});

test('SSH の鍵: mpint は先頭の 0 を外し、先頭のビットが 1 なら 00 を足す。ビットの長さを数える', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  const h = (a) => Buffer.from(C.mpint(new Uint8Array(a))).toString('hex');
  assert.equal(h([0x80]), '0080');
  assert.equal(h([0, 0, 1]), '01');
  assert.equal(h([0, 0x7f, 0xff]), '7fff');
  assert.equal(h([0, 0]), '');
  assert.equal(C.bitLength(new Uint8Array([0, 1])), 1);
  assert.equal(C.bitLength(new Uint8Array([0x80, 0])), 16);
  assert.equal(C.bitLength(new Uint8Array([0, 0])), 0);
});

test('SSH の鍵: authorized_keys のオプション（"…" の中の空白）とコメントを分け、壊れた行は理由を言って断る', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  const ed = SSH_FIX.find((f) => f.name === 'ed25519').line.split(' ');
  const r = C.parseLine('from="10.0.0.1,host a",no-pty ' + ed[0] + ' ' + ed[1] + ' my  key');
  assert.equal(r.options, 'from="10.0.0.1,host a",no-pty');
  assert.equal(r.comment, 'my key');
  assert.equal(r.info.type, 'ssh-ed25519');
  assert.deepEqual(Array.from(C.splitTokens('a "b c" d\t e')), ['a', '"b c"', 'd', 'e']);
  // 行の種類と中の種類が違う
  assert.throws(() => C.parseLine('ssh-rsa ' + ed[1]), /違います/);
  // 公開鍵が無い
  assert.throws(() => C.parseLine('hello world'), /見つかりません/);
  const blob = C.b64dec(ed[1]);
  // 途中で切れている
  assert.throws(() => C.parseBlob(blob.slice(0, blob.length - 3)), /途中で切れています/);
  // 後ろに余分なバイト
  assert.throws(() => C.parseBlob(C.cat(blob, new Uint8Array([1, 2]))), /余分な 2 バイト/);
  // 種類と曲線の名前が合わない
  const ec = C.parseLine(SSH_FIX.find((f) => f.name === 'ecdsab256').line).info;
  const wrong = C.cat(C.sshString(C.ascii('ecdsa-sha2-nistp384')), C.sshString(C.ascii('nistp256')), C.sshString(ec.q));
  assert.throws(() => C.parseBlob(wrong), /合いません/);
  // Ed25519 の長さ違い
  assert.throws(() => C.parseBlob(C.cat(C.sshString(C.ascii('ssh-ed25519')), C.sshString(new Uint8Array(31)))), /32 バイト/);
});

test('SSH の鍵: 合成の鍵は種類だけ読み、証明書は中を読まない。貼った文章の秘密鍵は飛ばす', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  const comp = C.cat(C.sshString(C.ascii('ssh-mldsa87-p384')), new Uint8Array(2700));
  const ci = C.parseBlob(comp);
  assert.equal(ci.fam, 'composite');
  assert.equal(ci.known, true);
  assert.equal(Array.from(ci.parts, (p) => p.size).reduce((a, b) => a + b, 0), comp.length);
  assert.equal(C.artTitle(ci), '[MLDSA87-P384]');
  assert.equal(C.strength(ci).kind, 'pq');
  const cert = C.parseBlob(C.cat(C.sshString(C.ascii('ssh-ed25519-cert-v01@openssh.com')), C.sshString(new Uint8Array(32))));
  assert.equal(cert.cert, true);
  assert.equal(C.strength(cert), null);
  assert.match(C.relation(cert), /証明書/);
  const ed = SSH_FIX.find((f) => f.name === 'ed25519').line;
  const text = ['# コメントの行', '', ed, '-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXktdjEAAAAA', '-----END OPENSSH PRIVATE KEY-----', 'nonsense', ed].join('\r\n');
  const out = C.parseText(text);
  assert.deepEqual(Array.from(out, (x) => x.line), [3, 4, 7, 8]);
  assert.equal(out[1].priv, true);
  assert.match(out[2].error, /見つかりません/);
  assert.equal(out[3].info.type, 'ssh-ed25519');
  assert.equal(C.parseText((ed + '\n').repeat(5), 3).length, 4);
});

test('SSH の鍵: 駒は 1 バイトで 4 歩動き、途中の絵には E が無く、最後の絵だけに E がある', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  const dg = sshSha(Buffer.from('dekiru'));
  const path = C.walk(dg);
  assert.equal(path.length, 128);
  let x = 8, y = 4;
  for (let i = 0; i < path.length; i++) {
    const s = C.stepInfo(dg, i);
    x = Math.min(16, Math.max(0, x + (s.pair & 1 ? 1 : -1)));
    y = Math.min(8, Math.max(0, y + (s.pair & 2 ? 1 : -1)));
    assert.deepEqual([path[i][0], path[i][1]], [x, y], 'step ' + i);
  }
  const a0 = C.artLines(dg, '[T]', 'SHA256', 0);
  assert.equal(a0.steps, 0);
  assert.equal(a0.lines[5][9], 'S');
  assert.equal(a0.lines.join('').replace(/[+\-|\[\]TSHA256 ]/g, ''), '');
  const mid = C.artLines(dg, '[T]', 'SHA256', 50);
  assert.ok(!mid.lines.slice(1, -1).join('').includes('E'));
  const end = C.artLines(dg, '[T]');
  assert.equal(end.steps, 128);
  assert.equal(end.lines[end.y + 1][end.x + 1], 'E');
  assert.equal(end.lines.length, 11);
  for (const l of end.lines) assert.equal(l.length, 19);
  assert.equal(C.stepInfo(new Uint8Array([0b11100100]), 1).dir, '右上');
  assert.equal(C.stepInfo(new Uint8Array([0b11100100]), 2).dir, '左下');
});

test('SSH の鍵: 強さの目安は楕円曲線が N/2 → N/3、RSA は NIST の表のまま。見出しは長いと大きさを外す', () => {
  const C = trendCore(SSH_ART, SSH_NAMES);
  const st = (name) => { const s = C.strength(C.parseLine(SSH_FIX.find((f) => f.name === name).line).info); return [s.kind, s.now, s.rumor]; };
  assert.deepEqual(st('ecdsab256'), ['ecc', 128, 85]);
  assert.deepEqual(st('ecdsab384'), ['ecc', 192, 128]);
  assert.deepEqual(st('ecdsab521'), ['ecc', 260, 173]);
  assert.deepEqual(st('ed25519'), ['ecc', 128, 85]);
  assert.deepEqual(st('rsab3072'), ['rsa', 128, 128]);
  assert.deepEqual(st('rsab1024'), ['rsa', 80, 80]);
  assert.equal(C.artTitle({ label: 'ED25519-SK', bits: 256, type: '' }), '[ED25519-SK 256]');
  assert.equal(C.artTitle({ label: 'MLDSA44-ED25519', bits: 256, type: '' }), '[MLDSA44-ED25519');
  assert.equal(C.artTitle({ label: 'ABCDEFGHIJKLMNOPQ', bits: null, type: '' }), '[ABCDEFGHIJKLMNO');
});

const CIPHER = 'tr-20261207-cipher-anneal';
const CIPHER_NAMES = ['toRomaji', 'cleanLetters', 'buildModel', 'scoreText', 'encrypt', 'prepare', 'makeAnneal', 'annealSteps', 'decode',
  'correctCount', 'letterAccuracy', 'guessFromKey', 'rngOf', 'shuffled', 'CORPUS_JA', 'CORPUS_EN', 'PLAINS'];

test('換字の暗号: かなをヘボン式に近いローマ字にする（拗音・促音・長音・小さい母音・助詞の は へ を）', () => {
  const { toRomaji } = trendCore(CIPHER, CIPHER_NAMES);
  const r = (s) => toRomaji(s).text;
  assert.equal(r('きょう は はれ'), 'kyou wa hare');
  assert.equal(r('しゃしん と ちゃわん と じゅうす'), 'shashin to chawan to juusu');
  assert.equal(r('じゅっぷん まっちゃ きって'), 'juppun matcha kitte');
  assert.equal(r('カレー と ファイル と ティー'), 'karee to fairu to tii');
  assert.equal(r('えき へ いく 。 みず を のむ'), 'eki e iku mizu o nomu');
  assert.equal(r('ほんや さんぽ'), 'honya sanpo');
  assert.equal(r('Hello, World!'), 'hello world');
  const k = toRomaji('きょう は 晴れ');
  assert.equal(k.text, 'kyou wa re');
  assert.equal(k.skipped, 1);
});

test('換字の暗号: 4 文字の並びの統計は、どの 3 文字の後でも次の文字の確率の合計が 1 になる', () => {
  const { buildModel, toRomaji, CORPUS_JA } = trendCore(CIPHER, CIPHER_NAMES);
  const m = buildModel(toRomaji(CORPUS_JA).text);
  assert.equal(m.length, 27 ** 4);
  const code = (s) => Array.from(s, (c) => (c === ' ' ? 26 : c.charCodeAt(0) - 97));
  for (const ctx of [' no', 'shi', 'kyo', 'qqq', 'xz ', '   ']) {
    const [a, b, c] = code(ctx);
    let sum = 0;
    for (let d = 0; d < 27; d++) sum += Math.exp(m[((a * 27 + b) * 27 + c) * 27 + d]);
    assert.ok(Math.abs(sum - 1) < 1e-4, ctx + ' の合計 ' + sum);
  }
});

test('換字の暗号: 日本語の文は日本語の統計で、英語の文は英語の統計で点数が高く、並べ替えた文より高い', () => {
  const { buildModel, scoreText, toRomaji, CORPUS_JA, CORPUS_EN, PLAINS } = trendCore(CIPHER, CIPHER_NAMES);
  const ja = buildModel(toRomaji(CORPUS_JA).text), en = buildModel(toRomaji(CORPUS_EN).text);
  const j = toRomaji(PLAINS.find((p) => p.id === 'ja1').text).text;
  const e = toRomaji(PLAINS.find((p) => p.id === 'en1').text).text;
  assert.ok(scoreText(ja, j) > scoreText(en, j));
  assert.ok(scoreText(en, e) > scoreText(ja, e));
  const scrambled = Array.from(j).reverse().join('');
  assert.ok(scoreText(ja, j) > scoreText(ja, scrambled) + 100);
});

test('換字の暗号: 正しい鍵で戻すと元の文になり、記号の数と出た回数が合う', () => {
  const { encrypt, prepare, decode, guessFromKey, correctCount, letterAccuracy, shuffled, rngOf, cleanLetters } = trendCore(CIPHER, CIPHER_NAMES);
  const plain = cleanLetters('the quick brown fox jumps over the lazy dog, again and again.');
  const key = shuffled(26, rngOf(5));
  const sym = encrypt(plain, key);
  assert.equal(sym.length, plain.length);
  assert.equal(sym.filter((s) => s < 0).length, (plain.match(/ /g) || []).length);
  const c = prepare(sym);
  assert.equal(c.k, 26);
  assert.equal(c.count.reduce((a, b) => a + b, 0), plain.replace(/ /g, '').length);
  const g = guessFromKey(c, key);
  assert.equal(decode(c, g), plain);
  assert.equal(correctCount(c, g, key), 26);
  assert.equal(letterAccuracy(c, g, key), 1);
  const wrong = Array.from(g);
  [wrong[0], wrong[1]] = [wrong[1], wrong[0]];
  assert.equal(correctCount(c, wrong, key), 24);
});

test('換字の暗号: 焼きなまし法は正しい言語の統計なら元の文に着き、違う言語では元の文より点数の高い別の文に着く', () => {
  const { toRomaji, buildModel, scoreText, encrypt, prepare, makeAnneal, annealSteps, decode, letterAccuracy, shuffled, rngOf, CORPUS_JA, CORPUS_EN, PLAINS } = trendCore(CIPHER, CIPHER_NAMES);
  const M = { ja: buildModel(toRomaji(CORPUS_JA).text), en: buildModel(toRomaji(CORPUS_EN).text) };
  // 見本と同じ設定（8 万歩、温度 25 → 0.5）
  const OPT = { steps: 80000, t0: 25, t1: 0.5 };
  for (const [id, lang, seed] of [['ja1', 'ja', 11], ['ja2', 'ja', 13], ['en1', 'en', 12]]) {
    const plain = toRomaji(PLAINS.find((p) => p.id === id).text).text;
    const key = shuffled(26, rngOf(seed));
    const c = prepare(encrypt(plain, key));
    const st = makeAnneal(c, M[lang], { seed: seed * 7, ...OPT });
    while (!st.done) annealSteps(st, 5000);
    assert.equal(decode(c, st.bestGuess), plain, id);
    assert.ok(Math.abs(st.best - scoreText(M[lang], plain)) < 1e-3, id);
    const other = lang === 'ja' ? 'en' : 'ja';
    const st2 = makeAnneal(c, M[other], { seed: seed * 7, ...OPT });
    annealSteps(st2, OPT.steps);
    assert.ok(letterAccuracy(c, st2.bestGuess, key) < 0.6, id + ' を ' + other + ' の統計で');
    assert.ok(st2.best > scoreText(M[other], plain), id + ' を ' + other + ' の統計で');
  }
});
