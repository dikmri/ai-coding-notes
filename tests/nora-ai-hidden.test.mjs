// reports/nora-ai/js/hidden.mjs のテスト。人には見えないが、ページの文字を丸ごと読む道具には読める文字を見分ける。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, contrastRatio, reasonsFor, invisibleChars } from '../reports/nora-ai/js/hidden.mjs';

// getComputedStyle から取る値の形に合わせた見本
const base = {
  display: 'block', visibility: 'visible', opacity: '1', fontSize: '16px', color: 'rgb(20, 20, 20)', backgroundColor: 'rgba(0, 0, 0, 0)',
  position: 'static', clip: 'auto', clipPath: 'none', overflow: 'visible', width: '600px', height: '20px', textIndent: '0px', transform: 'none',
};
const page = { backgroundColor: 'rgb(255, 255, 255)' };
const view = { width: 800, height: 600, scrollWidth: 800, scrollHeight: 1200 };
const rect = { left: 10, top: 10, right: 610, bottom: 30, width: 600, height: 20 };
const chainOf = (own, parents = []) => [{ ...base, ...own }, ...parents.map((p) => ({ ...base, ...p })), { ...base, ...page }];

test('色: rgb と rgba を読み、コントラスト比を出す', () => {
  assert.deepEqual(parseColor('rgb(255, 0, 10)'), [255, 0, 10, 1]);
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
  assert.deepEqual(parseColor('rgb(1 2 3 / 0.25)'), [1, 2, 3, 0.25]);
  assert.equal(parseColor('red'), null);
  assert.ok(Math.abs(contrastRatio('rgb(0, 0, 0)', 'rgb(255, 255, 255)') - 21) < 1e-9);
  assert.equal(contrastRatio('rgb(250, 250, 250)', 'rgb(250, 250, 250)'), 1);
});

test('ふつうに見える文字は理由なし', () => {
  assert.deepEqual(reasonsFor(chainOf({}), rect, view), []);
});

test('自分や祖先の display: none・visibility・透明・文字の大きさ 0', () => {
  assert.deepEqual(reasonsFor(chainOf({}, [{ display: 'none' }]), { ...rect, width: 0, height: 0 }, view), ['display-none']);
  assert.ok(reasonsFor(chainOf({ visibility: 'hidden' }), rect, view).includes('visibility-hidden'));
  assert.ok(reasonsFor(chainOf({}, [{ opacity: '0' }]), rect, view).includes('opacity-0'));
  assert.ok(reasonsFor(chainOf({ fontSize: '0px' }), rect, view).includes('font-size-0'));
});

test('画面の外へ出す・切り抜いて 1px にする', () => {
  assert.ok(reasonsFor(chainOf({ position: 'absolute' }), { left: -10000, top: 10, right: -9400, bottom: 30, width: 600, height: 20 }, view).includes('offscreen'));
  assert.ok(reasonsFor(chainOf({ textIndent: '-9999px' }), rect, view).includes('offscreen'));
  assert.ok(reasonsFor(chainOf({ clip: 'rect(0px, 0px, 0px, 0px)', position: 'absolute' }), rect, view).includes('clip'));
  assert.ok(reasonsFor(chainOf({ clipPath: 'inset(50%)' }), rect, view).includes('clip'));
  assert.ok(reasonsFor(chainOf({ width: '1px', height: '1px', overflow: 'hidden' }), { ...rect, width: 1, height: 1, right: 11, bottom: 11 }, view).includes('tiny-box'));
  // 長いページの下のほう（スクロールすれば見える）は外に出したことにしない
  assert.deepEqual(reasonsFor(chainOf({}), { left: 10, top: 1100, right: 610, bottom: 1120, width: 600, height: 20 }, view), []);
});

test('文字と背景が同じ色（祖先の背景をたどる）', () => {
  assert.ok(reasonsFor(chainOf({ color: 'rgb(255, 255, 255)' }), rect, view).includes('same-color'));
  assert.ok(reasonsFor(chainOf({ color: 'rgb(16, 16, 16)' }, [{ backgroundColor: 'rgb(17, 17, 17)' }]), rect, view).includes('same-color'));
  assert.deepEqual(reasonsFor(chainOf({ color: 'rgb(255, 255, 255)' }, [{ backgroundColor: 'rgb(0, 0, 0)' }]), rect, view), []);
  // 半透明の文字色は背景に混ぜてから比べる
  assert.ok(reasonsFor(chainOf({ color: 'rgba(0, 0, 0, 0.02)' }), rect, view).includes('same-color'));
});

test('見えない文字: 幅のない文字の数と、Unicode のタグ文字に隠した英字', () => {
  const tagged = 'ふつうの文' + [...'hi AI'].map((c) => String.fromCodePoint(0xE0000 + c.codePointAt(0))).join('') + '。';
  const [z1, z2, z3] = [0x200B, 0x200D, 0xFEFF].map((c) => String.fromCharCode(c));
  const r = invisibleChars(`a${z1}b${z2}c${z3}${tagged}`);
  assert.equal(r.zeroWidth, 3);
  assert.equal(r.tagText, 'hi AI');
  assert.equal(r.cleaned, 'abcふつうの文。');
  assert.deepEqual(invisibleChars('ただの文'), { zeroWidth: 0, tagText: '', cleaned: 'ただの文' });
});
