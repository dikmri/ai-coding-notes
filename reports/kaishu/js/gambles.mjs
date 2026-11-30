// 回収率レースに出す 8 つのギャンブルの定義。回収率の数字と出典は、レポートの表と同じもの。
// 1 回 = 3,000 円。どれにも同じ額を入れ続ける。お金はすべて架空。
import { makeRng, racePmf, lotteryPmf, totoBigPmf, pachinkoSpinPmf, slotGamePmf, unitsForRate, pmfMean, pmfVar } from './core.mjs';

export const STAKE = 3000;

// レースの長さ（1 回 3,000 円 × 回数）
export const LENGTHS = [
  { id: 's', steps: 100, label: '30 万円', short: '30万' },
  { id: 'm', steps: 1000, label: '300 万円', short: '300万' },
  { id: 'l', steps: 10000, label: '3,000 万円', short: '3000万' },
];

// 年末ジャンボ宝くじ（第 1134 回、2026 年）の当せん金と本数（23 ユニット、4 億 6,000 万枚）
export const JUMBO_PRIZES = [
  [700000000, 23], [150000000, 46], [100000, 4577], [100000000, 23], [10000000, 46],
  [1000000, 1380], [10000, 1380000], [3000, 4600000], [300, 46000000],
];
export const JUMBO_TICKETS = 460000000;
const jumboRate = JUMBO_PRIZES.reduce((s, [y, c]) => s + y * c, 0) / (JUMBO_TICKETS * 300);

// DK-SIS 白書 2025 年版（2024 年のデータ）の 4 円パチンコと 20 円パチスロの売上と粗利から: 回収率 ≒ 1 − 粗利 ÷ 売上
export const DKSIS = { pachinko: { sales: 20779, gross: 3295 }, pachislot: { sales: 24119, gross: 3034 } };
const PACHINKO_RATE = 1 - DKSIS.pachinko.gross / DKSIS.pachinko.sales;    // 0.8414…
const PACHISLOT_RATE = 1 - DKSIS.pachislot.gross / DKSIS.pachislot.sales; // 0.8742…

// パチンコの台は『今日も打とーっと』（dedama/）の「P 宇宙海賊カニ船長」と同じ仕様（オリジナルの架空の台）
export const PACHINKO_SPEC = { p: 319.7, hesoBalls: 450, rushBalls: 1500, hesoSt: 0.5, stSpins: 163, stP: 99.4, jitanSpins: 100, yenPerBall: 100 / 28 };
// パチスロはこのページのためのオリジナルの架空の台「S 港の灯台番」。1,000 円で 50 枚（1 枚 20 円）、50 枚で 32 ゲーム、5.6 枚で 100 円に換金
export const SLOT_SPEC = { setCoins: 100, kinds: [[0.88, 0.7], [0.12, 0.89]], maxSets: 30, yenPerCoin: 100 / 5.6, gamesPerStep: (STAKE / 20) * (32 / 50) };

export const GAMBLES = [
  {
    id: 'keiba', name: '競馬', short: '競馬', sub: '単勝', rate: 0.8,
    how: '1 レースの単勝（16 頭立て）に 3,000 円',
    race: { field: 16, sigma: 1.3, bet: 'win', races: 4000 },
  },
  {
    id: 'keirin', name: '競輪', short: '競輪', sub: '3連単', rate: 0.75,
    how: '1 レースの 3 連単（9 車立て）に 3,000 円',
    race: { field: 9, sigma: 0.95, bet: 'trifecta', races: 2500 },
  },
  {
    id: 'boat', name: 'ボートレース', short: 'ボート', sub: '3連単', rate: 0.75,
    how: '1 レースの 3 連単（6 艇立て、1 号艇が有利）に 3,000 円',
    race: { field: 6, sigma: 0.6, bias: [1.8, 0.6, 0.35, 0.1, -0.25, -0.6], bet: 'trifecta', races: 4000 },
  },
  {
    id: 'auto', name: 'オートレース', short: 'オート', sub: '3連単', rate: 0.7,
    how: '1 レースの 3 連単（8 車立て）に 3,000 円',
    race: { field: 8, sigma: 0.9, bet: 'trifecta', races: 3000 },
  },
  {
    id: 'jumbo', name: '宝くじ', short: '宝くじ', sub: '年末ジャンボ', rate: jumboRate,
    how: '年末ジャンボを 10 枚（1 枚 300 円、下 1 けたが 0〜9 の 10 枚）',
    // 下 1 けたが 0〜9 の 10 枚なので、7 等（300 円）は毎回ちょうど 1 枚当たる。ほかの等級は 1 枚ずつ本数の割合で引く
    build: () => ({ pmf: lotteryPmf(JUMBO_PRIZES.filter(([y]) => y !== 300), JUMBO_TICKETS), unitsPerStep: 10, fixed: 300 }),
  },
  {
    id: 'toto', name: 'toto', short: 'toto', sub: 'BIG', rate: 0.5,
    how: 'BIG を 10 口（1 口 300 円、14 試合をでたらめに選ぶ）',
    build: () => ({ pmf: totoBigPmf({ price: 300, rate: 0.5, shares: [0.8, 0.07, 0.02, 0.03, 0.03, 0.05] }), unitsPerStep: 10 }),
  },
  {
    id: 'pachinko', name: 'パチンコ', short: 'パチンコ', sub: 'ST機', rate: PACHINKO_RATE,
    how: '4 円パチンコに現金 3,000 円（約 48 回転）。出玉は 28 玉 100 円で換金',
    build: () => {
      const pmf = pachinkoSpinPmf(PACHINKO_SPEC);
      return { pmf, unitsPerStep: unitsForRate(pmf, STAKE, PACHINKO_RATE) };
    },
  },
  {
    id: 'pachislot', name: 'パチスロ', short: 'パチスロ', sub: 'AT機', rate: PACHISLOT_RATE,
    how: '20 円スロットに現金 3,000 円（150 枚・96 ゲーム）。出たコインは 5.6 枚 100 円で換金',
    build: () => {
      // AT の初当たりの確率は、店の平均の回収率に合うように決める
      const at = pmfMean(slotGamePmf({ ...SLOT_SPEC, p: 1 }));
      const p = (SLOT_SPEC.gamesPerStep * at) / (PACHISLOT_RATE * STAKE);
      return { pmf: slotGamePmf({ ...SLOT_SPEC, p }), unitsPerStep: SLOT_SPEC.gamesPerStep, atP: p };
    },
  },
];

// 大きな当たりの知らせに出す名前（1 単位の払い戻し yen から）
const JUMBO_NAMES = new Map([[700000000, '1 等'], [150000000, '1 等の前後賞'], [100000, '1 等の組違い賞'], [100000000, '2 等'], [10000000, '3 等'], [1000000, '4 等'], [10000, '5 等'], [3000, '6 等'], [300, '7 等']]);
const TOTO_VALUES = [...totoBigPmf({ price: 300, rate: 0.5, shares: [0.8, 0.07, 0.02, 0.03, 0.03, 0.05] }).values];
export function describeHit(id, yen) {
  if (id === 'jumbo') return JUMBO_NAMES.get(yen) || '';
  if (id === 'toto') { const i = TOTO_VALUES.indexOf(yen); return i > 0 ? `${TOTO_VALUES.length - i} 等` : ''; }
  if (id === 'pachinko') {
    const n = Math.round((yen / PACHINKO_SPEC.yenPerBall - PACHINKO_SPEC.hesoBalls) / PACHINKO_SPEC.rushBalls);
    return n > 0 ? `初当たり＋10R × ${n} 連` : '初当たり（3R）';
  }
  if (id === 'pachislot') { const sets = Math.round(yen / (SLOT_SPEC.setCoins * SLOT_SPEC.yenPerCoin)); return `AT ${sets} セット（${(sets * SLOT_SPEC.setCoins).toLocaleString('ja-JP')} 枚）`; }
  return `${(Math.round((yen / STAKE) * 10) / 10).toFixed(1)} 倍`;
}

// 公営競技のモデル: 1 レースごとに強さ = bias + sigma × 正規乱数 を引き、勝つ確率は softmax。sigma と bias は、
// 1 番人気が勝つ割合がおよそ 3 割（ボートレースは 1 号艇がおよそ 5 割）になるように決めた仮定（tools/analyze.mjs で確かめる）

// 8 つの分布を作る（公営競技の分布は種を決めて作るので、毎回同じになる）
export function buildModels(seed = 20261130) {
  const rng = makeRng(seed);
  return GAMBLES.map((g) => {
    const m = g.race ? { pmf: racePmf({ ...g.race, rate: g.rate, stake: STAKE, rng }), unitsPerStep: 1 } : g.build(rng);
    const stepMean = pmfMean(m.pmf) * m.unitsPerStep + (m.fixed || 0);
    const stepSd = Math.sqrt(pmfVar(m.pmf) * m.unitsPerStep);
    return { ...g, ...m, stepMean, stepSd };
  });
}
