// 回収率レースの計算の中心（画面を持たない純粋な関数だけ）。テストは tests/kaishu-core.test.mjs と tests/kaishu-odds.test.mjs。
//
// 考え方:
// ・ギャンブルごとに「1 単位（宝くじ 1 枚・1 レース・パチンコ 1 回転など）の払い戻しの分布」を作る。分布は値（円）と確率の組。
// ・1 回（3,000 円）は、単位を unitsPerStep 個まとめたもの。レースの画面は、1 回ずつ分布から引いて足していく。
// ・予想モードの勝つ確率は、仮のレースを何万回も回して、1 位になった割合を数える（モンテカルロ法）。
//   速く回すため、出る回数が多い払い戻しは合計を正規分布で近似し、まれな払い戻しは個数を二項分布で引いてから 1 つずつ値を引く。

/* ---------------- 乱数 ---------------- */

// 種から作る乱数（sfc32。種は splitmix32 で広げる）。next() は [0, 1)、normal() は標準正規分布
export function makeRng(seed = 1) {
  let s = seed >>> 0;
  const split = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = split(), b = split(), c = split(), d = split();
  const u32 = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 12; i++) u32();
  let spare = null;
  const next = () => (u32() * 2 ** 21 + (u32() >>> 11)) / 2 ** 53;
  return {
    next,
    normal() {
      if (spare !== null) { const v = spare; spare = null; return v; }
      let u = 0;
      while (u <= 0) u = next();
      const r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * next();
      spare = r * Math.sin(th);
      return r * Math.cos(th);
    },
  };
}

/* ---------------- 分布 ---------------- */

// 値と確率の組から分布を作る。同じ値はまとめ、値の小さい順に並べ、確率の合計を 1 にそろえる
export function makePmf(values, probs) {
  const m = new Map();
  for (let i = 0; i < values.length; i++) {
    if (!(probs[i] > 0)) continue;
    m.set(values[i], (m.get(values[i]) || 0) + probs[i]);
  }
  const keys = [...m.keys()].sort((x, y) => x - y);
  let sum = 0;
  for (const k of keys) sum += m.get(k);
  return { values: Float64Array.from(keys), probs: Float64Array.from(keys, (k) => m.get(k) / sum) };
}

export function pmfMean(pmf) {
  let s = 0;
  for (let i = 0; i < pmf.values.length; i++) s += pmf.values[i] * pmf.probs[i];
  return s;
}

export function pmfVar(pmf) {
  const m = pmfMean(pmf);
  let s = 0;
  for (let i = 0; i < pmf.values.length; i++) s += (pmf.values[i] - m) ** 2 * pmf.probs[i];
  return s;
}

// 別名法（Vose）: 確率の表から O(1) で 1 つ引ける表を作る
export function buildAlias(probs) {
  const n = probs.length;
  const prob = new Float64Array(n), alias = new Int32Array(n);
  let sum = 0;
  for (const p of probs) sum += p;
  const scaled = Float64Array.from(probs, (p) => (p / sum) * n);
  const small = [], large = [];
  for (let i = 0; i < n; i++) (scaled[i] < 1 ? small : large).push(i);
  while (small.length && large.length) {
    const s = small.pop(), l = large.pop();
    prob[s] = scaled[s];
    alias[s] = l;
    scaled[l] = scaled[l] + scaled[s] - 1;
    (scaled[l] < 1 ? small : large).push(l);
  }
  for (const i of large) { prob[i] = 1; alias[i] = i; }
  for (const i of small) { prob[i] = 1; alias[i] = i; }
  return { prob, alias, n };
}

export function aliasSample(t, rng) {
  const u = rng.next() * t.n;
  const i = Math.min(t.n - 1, Math.floor(u));
  return u - i < t.prob[i] ? i : t.alias[i];
}

// 二項分布 B(n, p) から 1 つ引く。平均が小さいときは逆関数法（正確）、大きいときは正規分布で近似する
export function binomial(n, p, rng) {
  if (!(n > 0) || !(p > 0)) return 0;
  if (p >= 1) return n;
  if (p > 0.5) return n - binomial(n, 1 - p, rng);
  const mean = n * p;
  if (mean < 30) {
    const q = 1 - p, s = p / q, a = (n + 1) * s;
    let r = Math.exp(n * Math.log1p(-p));
    let u = rng.next(), k = 0;
    while (u > r) {
      u -= r;
      k++;
      if (k > n) return n;
      r *= a / k - s;
      if (r <= 0) break;
    }
    return k;
  }
  const k = Math.round(mean + Math.sqrt(mean * (1 - p)) * rng.normal());
  return Math.max(0, Math.min(n, k));
}

/* ---------------- ギャンブルごとの 1 単位の分布 ---------------- */

// くじ: [[当せん金, 本数], …] と発売枚数から、1 枚の払い戻しの分布
export function lotteryPmf(prizes, total) {
  const values = [0], probs = [1];
  for (const [yen, count] of prizes) { values.push(yen); probs.push(count / total); probs[0] -= count / total; }
  return makePmf(values, probs);
}

// toto BIG: 14 試合の結果をコンピューターがでたらめに選ぶので、1 試合ごとに 1/3 で当たる。
// 等級 g（g 試合はずれ）の確率は C(14, g)·2^g / 3^14。当せん金は「売上 × 払戻率 × 等級の配分 ÷ 当たる口数」の平均
export function totoBigPmf({ price = 300, rate = 0.5, shares, matches = 14 }) {
  const all = 3 ** matches;
  const comb = (n, k) => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c; };
  const values = [0], probs = [1];
  shares.forEach((share, g) => {
    const p = (comb(matches, g) * 2 ** g) / all;
    values.push((price * rate * share) / p);
    probs.push(p);
    probs[0] -= p;
  });
  return makePmf(values, probs);
}

// 公営競技（パリミュチュエル方式）: 買った人の割合 = 勝つ確率（市場が正しい）とし、買う人は人気の割合どおりに 1 点を選ぶ。
// 1 レースごとに強さ a_i = bias_i + sigma·N(0,1) を引き、勝つ確率は softmax(a)。
// 単勝: 馬 i を選んで当たる確率は p_i²、払い戻しは 賭け金 × 払戻率 / p_i。
// 3 連単: 着順 c の確率 P_c をハービルの式（p_i · p_j/(1−p_i) · p_k/(1−p_i−p_j)）で出し、選んで当たる確率は P_c²、払い戻しは 賭け金 × 払戻率 / P_c。
// どのレースでも「Σ P_c² × 払戻率/P_c = 払戻率」なので、平均はちょうど払戻率になる。値は対数の幅でまとめる（平均は変えない）
export function racePmf({ field, sigma, bias = [], bet = 'win', rate, stake, races = 2000, rng, binRatio = 1.03 }) {
  const lr = Math.log(binRatio);
  const sumW = new Map(), sumWM = new Map();
  let miss = 0;
  const a = new Float64Array(field), p = new Float64Array(field);
  const add = (P) => {
    const w = P * P, m = rate / P;
    const b = Math.floor(Math.log(m) / lr);
    sumW.set(b, (sumW.get(b) || 0) + w);
    sumWM.set(b, (sumWM.get(b) || 0) + w * m);
    return w;
  };
  for (let r = 0; r < races; r++) {
    let mx = -Infinity;
    for (let i = 0; i < field; i++) { a[i] = (bias[i] || 0) + sigma * rng.normal(); if (a[i] > mx) mx = a[i]; }
    let z = 0;
    for (let i = 0; i < field; i++) { p[i] = Math.exp(a[i] - mx); z += p[i]; }
    for (let i = 0; i < field; i++) p[i] /= z;
    let hit = 0;
    if (bet === 'win') {
      for (let i = 0; i < field; i++) hit += add(p[i]);
    } else {
      for (let i = 0; i < field; i++) for (let j = 0; j < field; j++) {
        if (j === i) continue;
        const pij = (p[i] * p[j]) / (1 - p[i]);
        for (let k = 0; k < field; k++) {
          if (k === i || k === j) continue;
          hit += add((pij * p[k]) / (1 - p[i] - p[j]));
        }
      }
    }
    miss += 1 - hit;
  }
  const values = [0], probs = [miss / races];
  for (const [b, w] of sumW) { values.push((sumWM.get(b) / w) * stake); probs.push(w / races); }
  return makePmf(values, probs);
}

// パチンコ（ST 機）: 1 回転の払い戻しの分布（円）。
// 初当たり 1/p → ヘソの当たり（hesoBalls 発）。hesoSt の割合で ST（stSpins 回を 1/stP）、残りは時短（jitanSpins 回を 1/p）。
// ST・時短中の当たりは全部 rushBalls 発で、また ST。ST の継続率 c = 1 − (1 − 1/stP)^stSpins、時短の引き戻し j = 1 − (1 − 1/p)^jitanSpins。
// ST・時短中は電チューで玉がほとんど減らないので、その間に使う玉は数えない
export function pachinkoSpinPmf({ p, hesoBalls, rushBalls, hesoSt, stSpins, stP, jitanSpins, yenPerBall, maxChain = 400 }) {
  const c = 1 - (1 - 1 / stP) ** stSpins;
  const j = 1 - (1 - 1 / p) ** jitanSpins;
  const values = [0], probs = [1 - 1 / p];
  for (let n = 0; n <= maxChain; n++) {
    const viaSt = hesoSt * c ** n * (1 - c);
    const viaJitan = n === 0 ? (1 - hesoSt) * (1 - j) : (1 - hesoSt) * j * c ** (n - 1) * (1 - c);
    values.push((hesoBalls + rushBalls * n) * yenPerBall);
    probs.push((viaSt + viaJitan) / p);
  }
  return makePmf(values, probs);
}

// パチスロ（AT 機）: 1 ゲームの払い戻しの分布（円）。AT の初当たり 1/p。
// AT は 1 セット setCoins 枚。種類 [振り分け, 継続率] ごとに、セット数は 1 + 幾何分布。1 回の AT は maxSets セットで終わる
export function slotGamePmf({ p, setCoins, kinds, maxSets, yenPerCoin }) {
  const values = [0], probs = [1 - 1 / p];
  for (let n = 1; n <= maxSets; n++) {
    let q = 0;
    for (const [w, cont] of kinds) q += w * (n < maxSets ? cont ** (n - 1) * (1 - cont) : cont ** (n - 1));
    values.push(n * setCoins * yenPerCoin);
    probs.push(q / p);
  }
  return makePmf(values, probs);
}

// 1 回（stake 円）の平均の払い戻しが rate × stake になる単位の数（パチンコの回転数・パチスロのゲーム数）
export function unitsForRate(pmf, stake, rate) {
  return (rate * stake) / pmfMean(pmf);
}

/* ---------------- 1 回ずつ引く（レースの画面） ---------------- */

// 1 回分の払い戻しを引く。unitsPerStep に端数があるときは、回ごとに単位の数を 1 つずつ増減して平均を合わせる。
// fixed は毎回決まって戻る額（宝くじ 10 枚の 7 等 300 円など）。
// lastMax は直前の回で一番大きかった 1 単位の払い戻し（大当たりの知らせに使う）
export function stepSampler(g) {
  const t = buildAlias(g.pmf.probs);
  const v = g.pmf.values;
  const fixed = g.fixed || 0;
  let acc = 0;
  const s = {
    lastMax: 0,
    sample(rng) {
      acc += g.unitsPerStep;
      const n = Math.floor(acc + 1e-9);
      acc -= n;
      let sum = fixed, mx = 0;
      for (let i = 0; i < n; i++) {
        const x = v[aliasSample(t, rng)];
        sum += x;
        if (x > mx) mx = x;
      }
      s.lastMax = mx;
      return sum;
    },
  };
  return s;
}

/* ---------------- モンテカルロ（予想モード） ---------------- */

// steps 回続けたときの払い戻しの合計を、trials 回分引く。戻り値は Float64Array(trials × ギャンブルの数)、並びは [試行][ギャンブル]
export function simulateTotals(gambles, steps, trials, rng, { common = 30 } = {}) {
  const G = gambles.length;
  const plans = gambles.map((g) => {
    const n = Math.round(steps * g.unitsPerStep);
    const { values, probs } = g.pmf;
    let mu = 0, m2 = 0, pr = 0;
    const rv = [], rp = [];
    for (let i = 0; i < values.length; i++) {
      if (n * probs[i] >= common) { mu += probs[i] * values[i]; m2 += probs[i] * values[i] ** 2; }
      else { pr += probs[i]; rv.push(values[i]); rp.push(probs[i]); }
    }
    return {
      n, base: steps * (g.fixed || 0), mean: n * mu, sd: Math.sqrt(Math.max(0, n * (m2 - mu * mu))),
      pr, rv: Float64Array.from(rv), alias: rp.length ? buildAlias(rp) : null,
    };
  });
  const out = new Float64Array(trials * G);
  for (let t = 0; t < trials; t++) {
    for (let g = 0; g < G; g++) {
      const P = plans[g];
      let x = P.sd > 0 ? Math.max(0, P.mean + P.sd * rng.normal()) : P.mean;
      if (P.alias) {
        const m = binomial(P.n, Math.min(1, P.pr), rng);
        for (let k = 0; k < m; k++) x += P.rv[aliasSample(P.alias, rng)];
      }
      out[t * G + g] = P.base + x;
    }
  }
  return out;
}

// 試行ごとに合計が一番大きいものを 1 位とし、1 位になった割合を返す。同着は等分する
export function winProbs(totals, G, trials) {
  const w = new Float64Array(G);
  for (let t = 0; t < trials; t++) {
    let mx = -Infinity, k = 0;
    for (let g = 0; g < G; g++) { const x = totals[t * G + g]; if (x > mx) { mx = x; k = 1; } else if (x === mx) k++; }
    for (let g = 0; g < G; g++) if (totals[t * G + g] === mx) w[g] += 1 / k;
  }
  for (let g = 0; g < G; g++) w[g] /= trials;
  return w;
}

// 1 位になった回数からオッズを決める。オッズ = (1 − 控除率) / 勝つ確率 を 0.1 倍単位で切り捨て、1.0〜9999.9 倍に収める。
// 勝つ確率は (勝ち + smoothing) / (試行 + smoothing × 数) にして、一度も勝たなかったものにも有限のオッズを付ける
export function oddsFromWins(wins, trials, { takeout = 0, smoothing = 0.5, min = 1, max = 9999.9 } = {}) {
  const G = wins.length;
  return wins.map((w) => {
    const p = (w + smoothing) / (trials + smoothing * G);
    const raw = (1 - takeout) / p;
    const o = Math.floor(raw * 10 + 1e-9) / 10;
    return Math.min(max, Math.max(min, o));
  });
}

// 予想の払い戻し。winner は 1 位の番号（同着なら番号の配列。当たりなら払い戻しを同着の数で割る）
export function settleBet({ pick, stake, odds }, winner) {
  const winners = Array.isArray(winner) ? winner : [winner];
  const hit = winners.includes(pick);
  const payout = hit ? Math.floor((stake * odds) / winners.length + 1e-9) : 0;
  return { hit, payout, net: payout - stake };
}

// 大きな当たりの知らせの基準: 1 回（単位 unitsPerStep 個）あたり tail の割合でしか出ない、一番小さい 1 単位の払い戻し。
// 一番大きい値でも tail より出やすいときは、一番大きい値を返す
export function tailThreshold(pmf, unitsPerStep, tail) {
  const { values, probs } = pmf;
  let acc = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    acc += probs[i] * unitsPerStep;
    if (acc > tail) return i === values.length - 1 ? values[i] : values[i + 1];
  }
  return values[0];
}

/* ---------------- 当たりの光と音 ---------------- */

// 当たりの段階。x は 1 回の払い戻し（決まって戻る額を除く）、unitMax はその回で一番大きい 1 単位の払い戻し、big は知らせの基準。
// 'mega': 大きな当たりで、3 位以下から一気に首位へ / 'big': 大きな当たり / 'small': 1 回で賭け金の 2 倍以上 / null: それ以外
export function classifyHit({ x, unitMax, stake, big, rankBefore, rankAfter }) {
  if (unitMax >= big) return rankAfter === 1 && rankBefore >= 3 ? 'mega' : 'big';
  if (x >= 2 * stake) return 'small';
  return null;
}

// 1 秒（1,000 ミリ秒）に perSec 回までしか通さない。音と光が鳴りっぱなしにならないようにする
export function makeLimiter(perSec) {
  const times = [];
  return (now) => {
    while (times.length && now - times[0] >= 1000) times.shift();
    if (times.length >= perSec) return false;
    times.push(now);
    return true;
  };
}
