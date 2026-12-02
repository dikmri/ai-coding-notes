// プレーヤーが読むデータ: 動き（track）、場所（set）、2 人の人（vrm2js の .js）、口の形（mouth）
// 声の m4a は、再生を押したときに player.mjs が読む
export const KEYS = ['yoshiko', 'masako'];
export const NAMES = { yoshiko: '芳子', masako: '政子', narr: '語り' };

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
async function bin(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.arrayBuffer();
}
// 人のデータは window.DEKIRU_DATA に入る .js（図鑑と同じ形）。<script> で読む
function script(url) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = url;
    s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error(`${url} を読めません`));
    document.head.append(s);
  });
}

export async function loadAll(base, onStep = () => {}) {
  const d = `${base}data/`;
  const t0 = performance.now();
  const [track, tbin, set, sbin, mouth] = await Promise.all([
    json(`${d}track.json`), bin(`${d}track.bin`), json(`${d}set.json`), bin(`${d}set.bin`), json(`${d}mouth.json`),
  ]);
  onStep('場所と動き', performance.now() - t0);
  await Promise.all(KEYS.map((k) => script(`${d}itoko-${k}.js`)));
  const chars = Object.fromEntries(KEYS.map((k) => [k, window.DEKIRU_DATA?.[`itoko-${k}`]]));
  for (const k of KEYS) if (!chars[k]) throw new Error(`人のデータ itoko-${k} がありません`);
  onStep('人', performance.now() - t0);
  return { base, track, tbin, set, sbin, mouth, chars, duration: track.frames / track.fps };
}

// 時刻の表示（0:00）と読み上げ用（0 分 00 秒）
export const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const fmtTimeJa = (t) => `${Math.floor(t / 60)} 分 ${Math.floor(t % 60)} 秒`;
