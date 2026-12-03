// 字幕の改行。ブラウザに任せると日本語は 1 文字ごとに折れるので、台詞に書いた文節の区切り（/）でだけ折る。
// 行の数はできるだけ少なくし、その中で「行の長さがそろう」「句読点の後で折る」がいちばん良くなる所を選ぶ。
// 試験: tests/itoko-subs.test.mjs

// 台詞（書き出した track.json の voices の name と text）ごとの文節の区切り。
// 区切りは「ここで改行しても読める所」だけに置く（「二年目の/終業式」のように、かかる語と受ける語は分けない）。
// 難しい漢字と、今と違う読み方・送り仮名の語には {漢字|かな} で振り仮名を付ける（2026-12-03 作者の依頼）。
// 人の名前は、最初に出る所にだけ付ける
export const SUB_PHRASES = {
  '7-01-1-narr-b': '二年目の{終業式|しゅうぎょうしき}が/すんだ日、/お家に帰ると/{政子|まさこ}さんは/{袴|はかま}を/はいたまま、/{芳子|よしこ}さんのお部屋に/来ました。',
  '7-02-1-narr': '（{友子|ともこ}さんは/二年{丈|だけ}すると、/もう/学校は/{廃|や}めてしまったのです。）',
  '7-05-1-masako': '「芳子さん、/どうぞ/{勘弁|かんべん}して{頂戴|ちょうだい}」',
  '7-06-1-narr': '学校で{戴|いただ}いた/{修業証書|しゅうぎょうしょうしょ}を/見ていた/芳子さんは、/{其|そ}の言葉と/一緒に/顔を上げました。',
  '7-07-1-masako': '「{真個|ほんとう}に――/{御免|ごめん}なさい、/芳子さん、/私、/今まで/{沢山|たくさん}/{貴女|あなた}に/すまない事を/してしまったわね、/{真個|ほんとう}に/悪かったと/思うの、/友子さんが……。」',
  '7-08-1-yoshiko': '「よくってよ、/よくってよ/政子さん、/私何とも思やしないわ、/{只|ただ}ね、/{貴女|あなた}が、/私の/思っている事さえ/知っていて/{下|くだ}されば、/もう/それだけで/いいの」',
  '7-09-1-narr': '芳子さんには、/これだけ/政子さんが/思っている事が、/すっかり/手に取るように/{分|わか}りました。',
  '7-10-1-yoshiko': '「{私共|わたしども}は/{矢張|やっぱ}り/仲よしなのよ/政子さん」',
  '7-11-1-narr': '二人は/知らないうちに、/{眼|め}一杯に/{涙|なみだ}をためながら、/楽しく/{仕合|しあわ}せな心に/{成|な}って/{微笑|ほほえ}み合いました。',
  '7-12-1-narr-c': 'まあ、/{真個|ほんとう}に/お{互|たがい}によく/{解|わか}り合って、/よいところを/信じ合った時ほど、/人の心が/{晴々|はればれ}と/空のように/{成|な}ることは/ありませんでしょう。',
  '7-13-1-narr-b': '政子さんと/芳子さんとは、/その小さい子供だった時の/通りの{心持|こころもち}に/なって/遊びました。',
  '7-14-1-narr': '{暖|あたたか}い{卵色|たまごいろ}の太陽が、/二つぴったりと/並んだ/仲のよい/二人のお友達の/影を、/さも{悦|うれ}しそうに、/明るい白い/{障子|しょうじ}の上に、/パッと/{照|てら}し出しました。',
};

// 振り仮名: 台詞の中の {漢字|かな}。音声の台本（src/voice/scene7.json）の読みに合わせる
const RUBY = /\{([^|{}]+)\|([^|{}]+)\}/g;
// 区切りと振り仮名の印を消した文（書き出した台詞の文と同じになる）
export const subPlain = (s) => s.replaceAll('/', '').replace(RUBY, '$1');
// 1 行を、ただの文字 { text } と振り仮名の付いた語 { base, rt } の並びに分ける
export function subParts(line) {
  const out = [];
  let at = 0;
  for (const m of line.matchAll(RUBY)) {
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    out.push({ base: m[1], rt: m[2] });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}
// 行の幅（全角 1 字を 1）。振り仮名は半分の大きさなので、漢字より長い時だけ、はみ出す分を数える
export const subWidth = (s) => subParts(s.replaceAll('/', ''))
  .reduce((w, p) => w + (p.text !== undefined ? p.text.length : Math.max(p.base.length, p.rt.length / 2)), 0);

// 区切りの後で折った時の重み（行の長さの差の 2 乗と足す）。句点・閉じ括弧の後は 0、読点・点線・ダッシュの後は 2、
// 句読点の無い文節の区切りは 16（4 字ぶんの差の 2 乗）
const breakCost = (seg) => {
  const c = subPlain(seg).at(-1);
  if ('。」』）'.includes(c)) return 0;
  if ('、…―'.includes(c)) return 2;
  return 16;
};

// phrased: 文節を / で区切った台詞。maxChars: 1 行に入る字数（全角 1 字を 1 と数える）。
// 返り値: 行の配列（振り仮名の印は行の中に残す。subParts で分けて表示する）
export function wrapSub(phrased, maxChars) {
  const segs = phrased.split('/').filter((s) => s.length);
  const whole = segs.join('');
  const W = subWidth(whole);
  const max = Math.max(1, Math.floor(maxChars) || 1);
  if (W <= max || segs.length < 2) return [whole];
  const n = segs.length;
  const pre = [0];
  for (const s of segs) pre.push(pre.at(-1) + subWidth(s));
  // 行の数 k を少ない方から試す。1 つの文節だけの行は上限を超えてもよいので、k = n なら必ず組める
  for (let k = Math.ceil(W / max); k <= n; k++) {
    const avg = W / k;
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
