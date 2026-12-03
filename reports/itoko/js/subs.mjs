// 字幕の改行。ブラウザに任せると日本語は 1 文字ごとに折れるので、台詞に書いた文節の区切り（/）でだけ折る。
// 行の数はできるだけ少なくし、その中で「行の長さがそろう」「句読点の後で折る」がいちばん良くなる所を選ぶ。
// 試験: tests/itoko-subs.test.mjs

// 台詞（書き出した track.json の voices の name と text）ごとの文節の区切り。
// 区切りは「ここで改行しても読める所」だけに置く（「二年目の/終業式」のように、かかる語と受ける語は分けない）
export const SUB_PHRASES = {
  '7-01-1-narr-b': '二年目の終業式が/すんだ日、/お家に帰ると/政子さんは/袴を/はいたまま、/芳子さんのお部屋に/来ました。',
  '7-02-1-narr': '（友子さんは/二年丈すると、/もう/学校は/廃めてしまったのです。）',
  '7-05-1-masako': '「芳子さん、/どうぞ/勘弁して頂戴」',
  '7-06-1-narr': '学校で戴いた/修業証書を/見ていた/芳子さんは、/其の言葉と/一緒に/顔を上げました。',
  '7-07-1-masako': '「真個に――/御免なさい、/芳子さん、/私、/今まで/沢山/貴女に/すまない事を/してしまったわね、/真個に/悪かったと/思うの、/友子さんが……。」',
  '7-08-1-yoshiko': '「よくってよ、/よくってよ/政子さん、/私何とも思やしないわ、/只ね、/貴女が、/私の/思っている事さえ/知っていて/下されば、/もう/それだけで/いいの」',
  '7-09-1-narr': '芳子さんには、/これだけ/政子さんが/思っている事が、/すっかり/手に取るように/分りました。',
  '7-10-1-yoshiko': '「私共は/矢張り/仲よしなのよ/政子さん」',
  '7-11-1-narr': '二人は/知らないうちに、/眼一杯に/涙をためながら、/楽しく/仕合せな心に/成って/微笑み合いました。',
  '7-12-1-narr-c': 'まあ、/真個に/お互によく/解り合って、/よいところを/信じ合った時ほど、/人の心が/晴々と/空のように/成ることは/ありませんでしょう。',
  '7-13-1-narr-b': '政子さんと/芳子さんとは、/その小さい子供だった時の/通りの心持に/なって/遊びました。',
  '7-14-1-narr': '暖い卵色の太陽が、/二つぴったりと/並んだ/仲のよい/二人のお友達の/影を、/さも悦しそうに、/明るい白い/障子の上に、/パッと/照し出しました。',
};

// 区切りの後で折った時の重み（行の長さの差の 2 乗と足す）。句点・閉じ括弧の後は 0、読点・点線・ダッシュの後は 2、
// 句読点の無い文節の区切りは 16（4 字ぶんの差の 2 乗）
const breakCost = (seg) => {
  const c = seg.at(-1);
  if ('。」』）'.includes(c)) return 0;
  if ('、…―'.includes(c)) return 2;
  return 16;
};

// phrased: 文節を / で区切った台詞。maxChars: 1 行に入る字数（全角 1 字を 1 と数える）。返り値: 行の配列
export function wrapSub(phrased, maxChars) {
  const segs = phrased.split('/').filter((s) => s.length);
  const whole = segs.join('');
  const max = Math.max(1, Math.floor(maxChars) || 1);
  if (whole.length <= max || segs.length < 2) return [whole];
  const n = segs.length;
  const pre = [0];
  for (const s of segs) pre.push(pre.at(-1) + s.length);
  // 行の数 k を少ない方から試す。1 つの文節だけの行は上限を超えてもよいので、k = n なら必ず組める
  for (let k = Math.ceil(whole.length / max); k <= n; k++) {
    const avg = whole.length / k;
    // best[j][i]: 先頭の i 個の文節を j 行に組んだ時のいちばん小さい重み。from[j][i]: その時の j 行目の始まり
    const best = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(Infinity));
    const from = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(-1));
    best[0][0] = 0;
    for (let j = 1; j <= k; j++) {
      for (let i = j; i <= n; i++) {
        for (let s = j - 1; s < i; s++) {
          if (best[j - 1][s] === Infinity) continue;
          const len = pre[i] - pre[s];
          if (len > max && i - s > 1) continue;
          const c = best[j - 1][s] + (len - avg) ** 2 + (i < n ? breakCost(segs[i - 1]) : 0);
          if (c < best[j][i]) { best[j][i] = c; from[j][i] = s; }
        }
      }
    }
    if (best[k][n] === Infinity) continue;
    const lines = [];
    for (let j = k, i = n; j > 0; j--) { const s = from[j][i]; lines.unshift(segs.slice(s, i).join('')); i = s; }
    return lines;
  }
  return [whole];
}
