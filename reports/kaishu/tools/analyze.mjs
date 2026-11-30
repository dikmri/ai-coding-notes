// レポートに書く数字を出す道具。使い方: node reports/kaishu/tools/analyze.mjs [試行の数=20000]
// ・ギャンブルごとの 1 回（3,000 円）の平均・標準偏差・何も戻らない割合
// ・公営競技のモデルの 1 番人気が勝つ割合（仮定の確かめ）
// ・長さごとの勝つ確率・オッズ・収支がプラスになる割合・回収率の中央値
import { buildModels, GAMBLES, LENGTHS, STAKE } from '../js/gambles.mjs';
import { makeRng, simulateTotals, winProbs, oddsFromWins } from '../js/core.mjs';

const T = +(process.argv[2] || 20000);
const t0 = performance.now();
const models = buildModels();
console.log(`分布を作る: ${(performance.now() - t0).toFixed(0)} ms`);
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const yen = (x) => `${Math.round(x).toLocaleString('ja-JP')} 円`;

console.log('\n■ 1 回（3,000 円）あたり');
for (const m of models) {
  const zero = m.pmf.values[0] === 0 ? m.pmf.probs[0] ** m.unitsPerStep : 0; // 宝くじは「決まった 300 円だけ」の割合
  console.log(`${m.name.padEnd(8, '　')} 回収率 ${pct(m.stepMean / STAKE, 2)}  標準偏差 ${yen(m.stepSd)}  何も戻らない ${pct(zero)}  単位/回 ${m.unitsPerStep.toFixed(2)}${m.atP ? `  AT 1/${m.atP.toFixed(1)}` : ''}  区分 ${m.pmf.values.length}`);
}

// 公営競技のモデル: 1 番人気（勝つ確率が一番高い）が勝つ割合の平均
console.log('\n■ 公営競技のモデル（1 番人気が勝つ割合の平均）');
for (const { name, race } of GAMBLES.filter((g) => g.race)) {
  const { field, sigma, bias = [] } = race;
  const rng = makeRng(5);
  let fav = 0, first = 0; const R = 20000;
  for (let r = 0; r < R; r++) {
    const a = Array.from({ length: field }, (_, i) => (bias[i] || 0) + sigma * rng.normal());
    const mx = Math.max(...a); const e = a.map((x) => Math.exp(x - mx)); const z = e.reduce((s, x) => s + x, 0);
    const p = e.map((x) => x / z);
    fav += Math.max(...p); first += p[0];
  }
  console.log(`${name}: 1 番人気 ${pct(fav / R)}${bias.length ? `、1 号艇 ${pct(first / R)}` : ''}`);
}

console.log(`\n■ 長さごと（試行 ${T.toLocaleString()} 回）`);
for (const L of LENGTHS) {
  const t1 = performance.now();
  const tot = simulateTotals(models, L.steps, T, makeRng(1000 + L.steps));
  const G = models.length;
  const p = winProbs(tot, G, T);
  const odds = oddsFromWins([...p].map((x) => Math.round(x * T)), T);
  console.log(`\n[${L.label}・${L.steps} 回] ${(performance.now() - t1).toFixed(0)} ms`);
  const invest = L.steps * STAKE;
  models.forEach((m, g) => {
    const col = Float64Array.from({ length: T }, (_, t) => tot[t * G + g]).sort();
    const plusN = col.filter((x) => x >= invest).length, plus = plusN / T;
    console.log(`${m.name.padEnd(8, '　')} 勝つ ${pct(p[g], 2).padStart(7)}  オッズ ${String(odds[g]).padStart(7)}  プラス ${pct(plus).padStart(6)}（${plusN} 回）  回収率 中央値 ${pct(col[T >> 1] / invest).padStart(7)}  10%点 ${pct(col[Math.floor(T * 0.1)] / invest).padStart(7)}  90%点 ${pct(col[Math.floor(T * 0.9)] / invest).padStart(8)}  期待収支 ${yen(invest * (m.stepMean / STAKE - 1))}`);
  });
}
