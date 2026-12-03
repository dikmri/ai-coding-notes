// プレーヤーの書体（IBM Plex Sans JP、SIL OFL 1.1）を、画面に出す字だけに絞ってページに同梱する
// 棚のルール（reports/README.md「外部 CDN を読まない」）のため、Google Fonts を外から読まずに、ここで作ったファイルを読む。
// 使い方:
//   node font-subset.mjs            字を集めて数と大きさの見込みを出す（何も落とさない）
//   node font-subset.mjs --save     絞った woff2 を reports/itoko/fonts/ へ保存する
// 字幕の文（data/track.json）、振り仮名（js/subs.mjs）、プレーヤーの部品の文（.wp の中、js/player.mjs）を変えたら --save で作り直す。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(ROOT + p, 'utf8');
const WEIGHTS = [500, 600, 700];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

export function collectChars() {
  const set = new Set();
  const add = (s) => { for (const ch of s) if (ch.codePointAt(0) >= 0x20) set.add(ch); };
  for (let c = 0x20; c < 0x7f; c++) set.add(String.fromCharCode(c));
  const track = JSON.parse(read('data/track.json'));
  for (const v of track.voices) add(v.text);
  // 台本の文字列（コメントは除く）: 引用符の中の ASCII でない字
  for (const f of ['js/player.mjs', 'js/subs.mjs']) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    for (const m of src.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) add(m[2].replace(/[\x00-\x7f]/g, ''));
  }
  // プレーヤーの部品（section.wp の中の文と aria-label・title）
  for (const f of ['index.html', 'player/index.html']) {
    const html = read(f);
    const m = html.match(/<section class="wp[\s\S]*?<\/section>/);
    if (!m) throw new Error(`${f}: section.wp が無い`);
    add(m[0].replace(/<[^>]*\b(?:aria-label|title)="([^"]*)"[^>]*>/g, ' $1 ').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ''));
  }
  return [...set].sort().join('');
}

async function cssFor(weight, text) {
  const url = `https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+JP:wght@${weight}&text=${encodeURIComponent(text)}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`css ${weight}: ${res.status}`);
  const css = await res.text();
  const src = css.match(/url\((https:[^)]+)\) format\('woff2'\)/);
  if (!src) throw new Error(`css ${weight}: woff2 の url が無い\n${css}`);
  return src[1];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = collectChars();
  const save = process.argv.includes('--save');
  console.log(`字の数 ${[...text].length}`);
  if (save) mkdirSync(ROOT + 'fonts', { recursive: true });
  for (const w of WEIGHTS) {
    const url = await cssFor(w, text);
    if (!save) {
      const head = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA } });
      console.log(`${w}: ${head.headers.get('content-length')} bytes  ${url.slice(0, 80)}…`);
      continue;
    }
    const buf = Buffer.from(await (await fetch(url, { headers: { 'User-Agent': UA } })).arrayBuffer());
    if (buf.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error(`${w}: woff2 ではない`);
    const out = `fonts/ibm-plex-sans-jp-${w}.woff2`;
    writeFileSync(ROOT + out, buf);
    console.log(`${w}: ${buf.length} bytes → reports/itoko/${out}`);
  }
}
