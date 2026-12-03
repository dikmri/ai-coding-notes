// いとこ同志のプレーヤー: 字幕の改行（wrapSub）と、台詞に書いた文節の区切り（SUB_PHRASES）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wrapSub, SUB_PHRASES } from '../reports/itoko/js/subs.mjs';

const join = (lines) => lines.join('');
const plain = (s) => s.replaceAll('/', '');

test('1 行に入る時は、区切りを消した 1 行を返す', () => {
  assert.deepEqual(wrapSub('「芳子さん、/どうぞ/勘弁して/頂戴」', 28), ['「芳子さん、どうぞ勘弁して頂戴」']);
});

test('折る時は文節の区切りでだけ折り、どの行も字数の上限に収める', () => {
  const s = '学校で/戴いた/修業証書を/見ていた/芳子さんは、/其の/言葉と/一緒に/顔を/上げました。';
  const lines = wrapSub(s, 22);
  assert.equal(lines.length, 2);
  assert.equal(join(lines), plain(s));
  const bounds = new Set(); let n = 0;
  for (const p of s.split('/')) { n += p.length; bounds.add(n); }
  let at = 0;
  for (const l of lines.slice(0, -1)) { at += l.length; assert.ok(bounds.has(at), `文節の途中で折った: ${l}`); }
  for (const l of lines) assert.ok(l.length <= 22, `上限を超えた: ${l}`);
});

test('行の長さの差が小さい時は、読点の後で折る', () => {
  // 読点の後で折ると 12 字と 14 字、読点の無い所で折ると 13 字ずつ
  const s = 'あいうえお/かきくけこさ、/し/すせそたち/つてとなにぬね';
  assert.deepEqual(wrapSub(s, 16), ['あいうえおかきくけこさ、', 'しすせそたちつてとなにぬね']);
});

test('読点の後で折ると長さが大きく偏る時は、そろう方の文節で折る', () => {
  // 読点の後だと 6 字と 19 字、文節の所だと 13 字と 12 字
  const s = 'あいうえお、/かきくけこさし/すせそたちつて/なにぬねの';
  assert.deepEqual(wrapSub(s, 22), ['あいうえお、かきくけこさし', 'すせそたちつてなにぬねの']);
});

test('行の数はできるだけ少なくする', () => {
  const s = 'あいう、/えおか、/きくけ、/こさし、/すせそ、/たちつ';
  assert.equal(wrapSub(s, 12).length, 2);
});

test('1 つの文節が上限より長くても、文字を落とさずに返す', () => {
  const s = 'あいうえおかきくけこさしすせそ/たちつ';
  const lines = wrapSub(s, 10);
  assert.equal(join(lines), plain(s));
});

test('字数の上限が小さすぎても止まらない', () => {
  assert.equal(join(wrapSub('あい/うえ', 0)), 'あいうえ');
});

test('区切りを書いた台詞は、書き出した台詞の文字と一致し、全部の台詞にある', () => {
  const track = JSON.parse(readFileSync(new URL('../reports/itoko/data/track.json', import.meta.url), 'utf8'));
  for (const v of track.voices) {
    assert.ok(SUB_PHRASES[v.name], `区切りが無い: ${v.name}`);
    assert.equal(plain(SUB_PHRASES[v.name]), v.text, v.name);
  }
});
