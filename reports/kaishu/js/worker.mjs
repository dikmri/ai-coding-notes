// 重い計算を画面の外で行う Worker。
// 1. 8 つのギャンブルの分布を作って返す（レースの画面はこの分布から 1 回ずつ引く）
// 2. 長さごとに仮のレースを trials 回回し、1 位になった回数を返す（予想モードのオッズに使う）
import { buildModels } from './gambles.mjs';
import { makeRng, simulateTotals, winProbs } from './core.mjs';

let models = null;
self.addEventListener('message', (e) => {
  const { type } = e.data;
  try {
    if (type === 'models') {
      const t0 = performance.now();
      models = buildModels();
      self.postMessage({
        type: 'models', ms: performance.now() - t0,
        models: models.map((m) => ({ id: m.id, pmf: m.pmf, unitsPerStep: m.unitsPerStep, fixed: m.fixed || 0, stepMean: m.stepMean, stepSd: m.stepSd, atP: m.atP ?? null })),
      });
    } else if (type === 'odds') {
      const { lengthId, steps, trials, seed } = e.data;
      const t0 = performance.now();
      const tot = simulateTotals(models, steps, trials, makeRng(seed));
      const p = winProbs(tot, models.length, trials);
      const wins = [...p].map((x) => Math.round(x * trials));
      self.postMessage({ type: 'odds', lengthId, trials, wins, ms: performance.now() - t0 });
    }
  } catch (err) {
    self.postMessage({ type: 'error', of: type, msg: String(err && err.stack || err) });
  }
});
