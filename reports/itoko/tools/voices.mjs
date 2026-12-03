// 場面 7 の声を、プレーヤーが読む形にする。
//   声の WAV（H:\test\yuri-anime\voice\s7）→ reports/itoko/media/<名前>.m4a（AAC、モノラル）
//   人物のセリフの口の形（1 秒 50 コマ、上の 3 ビットが 0 閉じる・1 あ・2 い・3 う・4 え・5 お、下の 5 ビットが開き）→ data/mouth.json
// 使い方: node reports/itoko/tools/voices.mjs   （先に Blender の export.write_track で data/track.json を作っておく）
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readWav, kanaMorae, mouthTrack } from '../../../tools/lib/voice.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.ITOKO_VOICE || 'H:/test/yuri-anime/voice/s7';
const track = JSON.parse(readFileSync(join(HERE, 'data', 'track.json'), 'utf8'));
// 人物のセリフの読み（口の母音を決める）。語りは画面に口が映らないので要らない
const KANA = {
  '7-05': 'よしこさん、どうぞかんべんしてちょうだい。',
  '7-07': 'ほんとうに、ごめんなさい、よしこさん。わたし、いままで、たくさんあなたにすまないことをしてしまったわね。ほんとうに、わるかったとおもうの。ともこさんが。',
  '7-08': 'よくってよ、よくってよ、まさこさん。わたし、なんともおもやしないわ。ただね、あなたが、わたしのおもっていることさえしっていてくだされば、もうそれだけでいいの。',
  '7-10': 'わたしどもは、やっぱりなかよしなのよ、まさこさん。',
};
mkdirSync(join(HERE, 'media'), { recursive: true });
const mouth = {};
for (const v of track.voices) {
  const wav = join(SRC, v.name + '.wav'), m4a = join(HERE, 'media', v.name + '.m4a');
  // m4a が無いか、声を作り直して WAV のほうが新しいときだけ書き出す
  if (!existsSync(m4a) || statSync(wav).mtimeMs > statSync(m4a).mtimeMs) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-ac', '1', '-c:a', 'aac', '-b:a', '72k', m4a]);
  if (v.who !== 'narr' && KANA[v.cut]) {
    const w = readWav(readFileSync(wav));
    const q = mouthTrack(w.data, w.sampleRate, kanaMorae(KANA[v.cut]), 50);
    mouth[v.name] = Buffer.from(q).toString('base64');
  }
  console.log(v.cut, v.name, v.who);
}
writeFileSync(join(HERE, 'data', 'mouth.json'), JSON.stringify({ tick: 50, mouth }) + '\n');
console.log('口の形:', Object.keys(mouth).length, '本');
