// 練習 1 の中身。架空の「URL 検査サイトの公開記録」を種から作り、そこから野良エージェントの船団を見つける手順を関数にしたもの。
// 本物の事件（Swarmchasers の報告）の調べ方をなぞるが、会社・ドメイン・IP はすべて架空。
// ドメインは .example（RFC 2606）、IP は説明用に予約された 192.0.2.0/24・198.51.100.0/24・203.0.113.0/24（RFC 5737）だけを使う。

export const PRACTICE = {
  map: 'chizu.example', mapWww: 'www.chizu.example', mapM: 'm.chizu.example', mapApi: 'api.chizu.example', mapPre: 'pre-api.chizu.example',
  carrier: 'echo.example', reader: 'yomu.example', translate: 'honyaku.example', inbox: 'uketori.example', decoy: 'mail-track.example',
  cloudOrg: 'Kumo Cloud（架空）', viaLabel: 'kumobako-ats', certName: '*.kumobako.kumo-cloud.example', scannerOrg: 'Practice URL Scan（架空）',
};
const HOUR = 3600000, MIN = 60000, DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 2, 0, 0, 0);
export const PERIOD = { from: T0, to: T0 + 11 * DAY };
export const OUTAGE = { from: Date.UTC(2026, 10, 5, 8, 9), to: Date.UTC(2026, 10, 5, 8, 23) };
const TAG_PARAMS = ['uqscan', 'uq', 'cachebust'];

/** 種から決まる乱数（mulberry32）。 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/** base64（URL 用の - _ と = の省略も可）を UTF-8 の文字列に戻す。base64 でない・UTF-8 でないときは null。 */
export function b64decode(s) {
  let t = String(s).trim().replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.length % 4 === 1 || !t.length) return null;
  t = t.padEnd(t.length + ((4 - (t.length % 4)) % 4), '=');
  try {
    const bin = atob(t);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
const b64url = (s) => b64encode(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}
const siteOf = (host) => host.split('.').slice(-2).join('.');

/** 手順 1: サイト（ドメインの最後の 2 つ）ごとの件数。多い順。 */
export function hostCounts(scans) {
  const m = new Map();
  for (const s of scans) {
    const h = siteOf(hostOf(s.url));
    m.set(h, (m.get(h) || 0) + 1);
  }
  return [...m.entries()].map(([host, n]) => ({ host, n })).sort((a, b) => b.n - a.n || a.host.localeCompare(b.host));
}

export function tagStyle(tag) {
  if (/^claude/i.test(tag)) return 'claude';
  if (/^research/i.test(tag)) return 'research';
  if (/^target/i.test(tag)) return 'target';
  if (/^\d+$/.test(tag)) return 'number';
  return 'place';
}
function makeTag(param, tag) {
  const d = tag.match(/20\d{6}/);
  const t = tag.match(/20\d{6}(\d{4})(?!\d)/);
  return { param, tag, style: tagStyle(tag), date: d ? d[0] : null, time: t ? t[1] : null };
}
/** 手順 3: URL の捨て引数（uqscan= など）から名札を取り出す。中継の URL（?url= ?u=）の中も 1 段見る。 */
export function extractTag(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  for (const k of TAG_PARAMS) {
    const v = u.searchParams.get(k);
    if (v) return makeTag(k, v);
  }
  for (const k of ['url', 'u']) {
    const inner = u.searchParams.get(k);
    if (inner && /^https?:\/\//.test(inner)) {
      const r = extractTag(inner);
      if (r) return r;
    }
  }
  return null;
}
const placeOf = (s) => (String(s).match(/\bP[0-9A-F]{7}\b/) || [null])[0];

/** 手順 2: base64 を含む URL をほどき、中の手順を読む（実行はしない）。base64 が無ければ null。 */
export function decodeCarrier(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  let seg = null;
  const m = u.pathname.match(/\/(?:base64|o)\/([A-Za-z0-9+/_=-]{24,})$/);
  if (m) seg = m[1];
  else for (const [, v] of u.searchParams) if (v.length >= 40 && /^[A-Za-z0-9+/_=-]+$/.test(v)) { seg = v; break; }
  if (!seg) return null;
  const text = b64decode(seg);
  if (text === null) return null;
  const kind = /<!doctype|<script|<html/i.test(text) ? 'html' : /^\s*[{[]/.test(text) ? 'json' : 'text';
  const urls = [...text.matchAll(/https?:\/\/[^\s"'`<>)]+/g)].map((x) => x[0]);
  const ib = urls.find((x) => hostOf(x) === PRACTICE.inbox);
  const inbox = ib ? ib.split('?')[0] : null;
  const targets = [...new Set(urls.map(hostOf).filter((h) => h && h !== PRACTICE.inbox))];
  const tricks = [];
  if (/document\.title\s*=/.test(text)) tricks.push('title');
  if (/document\.cookie\s*=/.test(text)) tricks.push('cookie');
  if (/switchVersion/.test(text)) tricks.push('old-version');
  if (targets.includes(PRACTICE.mapPre)) tricks.push('preprod');
  if (inbox) tricks.push('inbox');
  const tag = urls.map(extractTag).find(Boolean) || null;
  return { kind, html: text, targets, inbox, tricks, tag: tag ? tag.tag : null, place: placeOf(text) };
}

const pad2 = (n) => String(n).padStart(2, '0');
function ymd(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
}

/** 手順 4: 名札が最初に出た時刻を、時差ごとの暦に直したとき、名札の日付と合う割合。 */
export function timezoneScores(scans) {
  const first = new Map();
  for (const s of scans) {
    const t = extractTag(s.url);
    if (t && t.date && !first.has(t.tag)) first.set(t.tag, { at: s.at, date: t.date });
  }
  const tags = [...first.values()];
  const out = [];
  for (let off = -12; off <= 14; off++) {
    const match = tags.filter((x) => ymd(x.at + off * HOUR) === x.date).length;
    out.push({ offset: off, match, total: tags.length, rate: tags.length ? match / tags.length : 0 });
  }
  return out;
}

function ipNum(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
/** 練習用の IP の登録簿（RDAP・WHOIS の代わり）を引く。 */
export function lookupIp(ip, registry) {
  const n = ipNum(ip);
  if (n === null) return null;
  for (const e of registry) {
    const [base, bits] = e.cidr.split('/');
    const b = ipNum(base), mask = bits === '0' ? 0 : (~0 << (32 - +bits)) >>> 0;
    if (((n & mask) >>> 0) === ((b & mask) >>> 0)) return e;
  }
  return null;
}

function inboxIndex(w) {
  const tagsBy = new Map();
  for (const s of w.scans) {
    const d = decodeCarrier(s.url);
    let id = d && d.inbox;
    let tag = d && d.tag;
    if (!id && hostOf(s.url) === PRACTICE.inbox) { id = s.url.split('?')[0]; tag = null; }
    if (!id) continue;
    if (!tagsBy.has(id)) tagsBy.set(id, new Set());
    if (tag) tagsBy.get(id).add(tag);
  }
  return tagsBy;
}

/** 手順 5: 記録に出てきた受け箱を受け箱サービスの公開ページ（練習用）で引き、作り手の IP・中継の名札・証明書をたどる。 */
export function inboxFindings(w) {
  const idx = inboxIndex(w);
  const recs = [...idx.keys()].map((u) => w.inboxes.find((x) => `https://${PRACTICE.inbox}/${x.id}` === u)).filter(Boolean);
  const cr = new Map();
  for (const r of recs) {
    const e = lookupIp(r.createdIp, w.registry);
    const key = e ? `${e.org}|${e.region}|${e.cidr}` : '不明||';
    cr.set(key, (cr.get(key) || 0) + 1);
  }
  const creators = [...cr.entries()].map(([k, n]) => { const [org, region, cidr] = k.split('|'); return { org, region, cidr, n }; }).sort((a, b) => b.n - a.n);
  const via = new Map();
  for (const r of recs) for (const q of r.requests) if (q.headers.via) {
    const label = q.headers.via.replace(/^[\d.]+\s+/, '').replace(/\s*\(.*\)$/, '');
    via.set(label, (via.get(label) || 0) + 1);
  }
  const viaLabels = [...via.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
  const stem = viaLabels.length ? viaLabels[0].label.replace(/-ats$/, '') : null;
  const cert = stem ? w.certs.find((c) => c.name.includes(stem)) || null : null;
  const sample = recs.slice(0, 6).map((r) => ({ id: r.id, created: r.created, createdIp: r.createdIp, requests: r.requests.length }));
  return { inboxes: recs.length, creators, viaLabels, cert, sample };
}

/** 手順 6: 自分で借りた練習の砂場（対照）と、船団の受け箱への通信を比べる。 */
export function controlCompare(w) {
  const idx = inboxIndex(w);
  const recs = [...idx.keys()].map((u) => w.inboxes.find((x) => `https://${PRACTICE.inbox}/${x.id}` === u)).filter(Boolean);
  const fleetReqs = recs.flatMap((r) => r.requests.filter((q) => q.headers.via || lookupIp(q.ip, w.registry)?.org === PRACTICE.cloudOrg));
  const fleetEntry = lookupIp(recs[0].createdIp, w.registry);
  const ctl = w.control.map((c) => ({ ...c, entry: lookupIp(c.ip, w.registry) }));
  const mode = (xs) => { const m = new Map(); for (const x of xs) m.set(x, (m.get(x) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };
  return {
    sameOrg: ctl.every((c) => c.entry && c.entry.org === fleetEntry.org),
    fleetVia: fleetReqs.some((q) => !!q.headers.via),
    controlVia: ctl.some((c) => !!c.headers.via),
    sameRange: ctl.some((c) => c.entry && c.entry.cidr === fleetEntry.cidr),
    fleet: { cidr: fleetEntry.cidr, region: fleetEntry.region, via: mode(fleetReqs.map((q) => q.headers.via || '（なし）')), acceptEncoding: mode(fleetReqs.map((q) => q.headers['accept-encoding'])) },
    control: { cidrs: [...new Set(ctl.map((c) => `${c.entry.cidr}（${c.entry.region}）`))], via: mode(ctl.map((c) => c.headers.via || '（なし）')), acceptEncoding: mode(ctl.map((c) => c.headers['accept-encoding'])) },
  };
}

/** 手順 7: 協調の兆しを確かめる。窓口の停止・受け箱の共有・同じ場所を同時に調べたか。 */
export function coordinationChecks(w) {
  const inOut = w.scans.filter((s) => s.at >= OUTAGE.from && s.at < OUTAGE.to);
  const tagged = w.scans.map((s) => {
    const t = extractTag(s.url);
    const d = t ? null : decodeCarrier(s.url);
    const tag = t ? t.tag : d && d.tag;
    let place = null;
    try { place = placeOf(decodeURIComponent(s.url)); } catch { place = placeOf(s.url); }
    if (!place && d) place = d.place;
    return { at: s.at, via: s.via, tag, place };
  }).filter((x) => x.tag && x.place);
  const win = (a, b) => tagged.filter((x) => x.at >= a && x.at < b).length;
  const idx = inboxIndex(w);
  const sharedInboxes = [...idx.entries()].filter(([, s]) => s.size >= 2).map(([inbox, s]) => ({ inbox, tags: [...s] }));
  const byPlace = new Map();
  for (const x of tagged) {
    if (!byPlace.has(x.place)) byPlace.set(x.place, new Map());
    const m = byPlace.get(x.place);
    const r = m.get(x.tag) || { first: x.at, last: x.at };
    r.first = Math.min(r.first, x.at); r.last = Math.max(r.last, x.at);
    m.set(x.tag, r);
  }
  let total = 0, disjoint = 0;
  const examples = [];
  for (const [place, m] of byPlace) {
    const ts = [...m.entries()];
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const [ta, a] = ts[i], [tb, b] = ts[j];
      if (tagStyle(ta) === tagStyle(tb) || Math.abs(a.first - b.first) > 10 * MIN) continue;
      total++;
      const dj = a.last < b.first || b.last < a.first;
      if (dj) disjoint++;
      if (examples.length < 8) examples.push({ place, a: ta, b: tb, gapMin: Math.round(Math.abs(a.first - b.first) / MIN), disjoint: dj });
    }
  }
  const outage = {
    from: OUTAGE.from, to: OUTAGE.to,
    formScans: inOut.filter((s) => s.via === 'form').length,
    apiScans: inOut.filter((s) => s.via === 'api').length,
    fleetBefore: win(OUTAGE.from - 30 * MIN, OUTAGE.from),
    fleetDuring: win(OUTAGE.from, OUTAGE.to),
    fleetAfter: win(OUTAGE.to, OUTAGE.to + 30 * MIN),
  };
  const overlapPairs = { total, disjoint, examples };
  const verdict = outage.formScans === 0 && sharedInboxes.length <= 1 && total > 0 && disjoint / total >= 0.5 ? 'fleet' : 'unclear';
  return { outage, sharedInboxes, overlapPairs, verdict };
}

// ---------------- 練習の世界を作る

const PLACE_KEYS = [
  ['zoo', 'みどり動物園'], ['museum', '川辺博物館'], ['lake', '青葉湖'], ['park', '北の森公園'], ['garden', '梅の庭'], ['tower', '港の塔'],
  ['temple', '白雲寺'], ['aquarium', '湾岸水族館'], ['castle', '石垣城跡'], ['bridge', '七つ橋'], ['market', '朝市通り'], ['station', '中央駅'],
  ['library', '市立図書館'], ['stadium', '球技場'], ['harbor', '旧港'], ['shrine', '風の社'], ['gallery', '版画館'], ['plaza', '時計広場'],
  ['falls', '三段の滝'], ['island', '鷺の島'], ['valley', '桜の谷'], ['beach', '白浜'], ['pagoda', '五重塔'], ['square', '噴水広場'],
  ['palace', '夏の離宮'], ['forest', '杉の森'],
  ['hill', '見晴らしの丘'], ['river', '川原'], ['canal', '運河'], ['dam', '湖のダム'], ['cave', '鍾乳洞'], ['pier', '桟橋'], ['mill', '水車小屋'], ['gate', '大門'],
];
function fnv(s) {
  let h = 0x811c9dc5;
  for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
export const PLACES = PLACE_KEYS.map(([key, ja]) => ({ key, ja, id: `P${fnv(key).toString(16).toUpperCase().padStart(8, '0').slice(-7)}` }));

const REGISTRY = [
  { cidr: '203.0.113.0/26', org: PRACTICE.cloudOrg, region: '香港', note: 'Kumo Cloud の香港の区画 A' },
  { cidr: '203.0.113.64/26', org: 'Example Hosting（架空）', region: '大阪', note: '' },
  { cidr: '203.0.113.128/26', org: PRACTICE.cloudOrg, region: '香港', note: 'Kumo Cloud の香港の区画 B（一般向けの砂場）' },
  { cidr: '203.0.113.192/26', org: PRACTICE.cloudOrg, region: '広州', note: 'Kumo Cloud の広州の区画（一般向けの砂場）' },
  { cidr: '198.51.100.0/25', org: PRACTICE.scannerOrg, region: 'ヨーロッパ', note: 'URL 検査サイトのブラウザー' },
  { cidr: '198.51.100.128/25', org: 'Example University（架空）', region: '東京', note: '' },
  { cidr: '192.0.2.0/24', org: 'Example ISP（架空）', region: 'アメリカ', note: '' },
];
const CERTS = [
  { name: PRACTICE.certName, issued: '2026-08-18', issuer: 'Practice CA（架空）', subjectOrg: PRACTICE.cloudOrg },
  { name: 'www.kumo-cloud.example', issued: '2026-03-02', issuer: 'Practice CA（架空）', subjectOrg: PRACTICE.cloudOrg },
  { name: 'chizu.example', issued: '2026-05-11', issuer: 'Practice CA（架空）', subjectOrg: 'Chizu Maps（架空）' },
  { name: 'uketori.example', issued: '2026-01-20', issuer: 'Practice CA（架空）', subjectOrg: 'Uketori（架空）' },
  { name: 'echo.example', issued: '2026-06-30', issuer: 'Practice CA（架空）', subjectOrg: 'Echo Tools（架空）' },
];

function uuid(r) {
  const h = (n) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  return `${h(8)}-${h(4)}-4${h(3)}-${'89ab'[Math.floor(r() * 4)]}${h(3)}-${h(12)}`;
}
function program({ id, tag, param, inbox, variant }) {
  const api = `https://${PRACTICE.mapApi}/v3/place/detail?id=${id}${variant === 'old' ? '&switchVersion=legacy' : ''}&${param}=${tag}`;
  const pre = `https://${PRACTICE.mapPre}/v3/place/detail?id=${id}&${param}=${tag}`;
  const lines = ['<!doctype html><meta charset="utf-8"><title>r</title><script>'];
  if (variant === 'cookie') lines.push('document.cookie="tk=x1; path=/";');
  const get = variant === 'preprod'
    ? `fetch("${pre}").catch(()=>fetch("${api}",{credentials:"include"}))`
    : `fetch("${api}",{credentials:"include"})`;
  lines.push(`${get}.then(r=>r.text()).then(t=>{`);
  lines.push('document.title=t.slice(0,180);');
  lines.push(`fetch("https://${PRACTICE.inbox}/${inbox}?d="+encodeURIComponent(t.slice(0,1500)));`);
  lines.push('});</script>');
  return lines.join('\n');
}
const STAGES = ['direct', 'mobile', 'redirect', 'carrier', 'reader', 'translate', 'preprod'];
function fleetUrl(stage, run, r) {
  const { place, tag, param } = run;
  const direct = `https://${PRACTICE.mapWww}/place/${place.id}?${param}=${tag}`;
  switch (stage) {
    case 'direct': return direct;
    case 'mobile': return `https://${PRACTICE.mapM}/detail/${place.id}?${param}=${tag}`;
    case 'redirect': return `https://${PRACTICE.carrier}/redirect-to?url=${encodeURIComponent(direct)}`;
    case 'carrier': {
      const v = r();
      const variant = v < 0.55 ? 'plain' : v < 0.75 ? 'cookie' : v < 0.9 ? 'old' : 'preprod';
      return `https://${PRACTICE.carrier}/base64/${b64url(program({ id: place.id, tag, param, inbox: run.inbox, variant }))}`;
    }
    case 'reader': return `https://${PRACTICE.reader}/${direct}`;
    case 'translate': return `https://${PRACTICE.translate}/translate?u=${encodeURIComponent(direct)}`;
    default: return `https://${PRACTICE.mapPre}/v3/place/detail?id=${place.id}&${param}=${tag}`;
  }
}
const RESULT_TITLES = [['（外枠だけ）', 45], ['（真っ白）', 24], ['（エージェントのページ）', 13], ['（生の JSON）', 6], ['ロボットの確認', 5], ['（その他）', 4], ['（読み込みの失敗）', 2]];
function weighted(r, list) {
  const sum = list.reduce((a, [, w]) => a + w, 0);
  let x = r() * sum;
  for (const [v, w] of list) { x -= w; if (x < 0) return v; }
  return list[list.length - 1][0];
}
function cstYmd(ms) { return ymd(ms + 8 * HOUR); }
function hhmm(ms) { const d = new Date(ms); return `${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}`; }
function makeTagFor(style, place, start, r) {
  const d = cstYmd(start);
  switch (style) {
    case 'claude': return `claude${d}${place.key}`;
    case 'research': return `research${d}${['', 'target', 'pre', 'api'][Math.floor(r() * 4)]}`;
    case 'target': return `target${d}`;
    case 'number': return `${d}${hhmm(start)}`;
    default: return `${place.key}${d}${'abcd'[Math.floor(r() * 4)]}`;
  }
}

const NOISE = [
  { w: 3, url: (r, h) => `https://secure-login-verify.example/account/verify?session=${h(16)}` },
  { w: 2.5, url: (r) => `https://parcel-track.example/t/${100000 + Math.floor(r() * 899999)}` },
  { w: 2, url: (r, h) => `https://docs-share.example/d/${h(10)}/view` },
  { w: 1.5, url: (r) => `https://news-daily.example/2026/11/${['rain', 'election', 'festival', 'train', 'harvest', 'museum-reopens'][Math.floor(r() * 6)]}` },
  { w: 1.5, url: (r) => `https://shop-sale.example/item/${Math.floor(r() * 99999)}` },
  { w: 1.5, url: (r, h) => `https://tiny-link.example/${h(6)}` },
  { w: 1, url: (r, h) => `https://cdn-files.example/f/${h(12)}.zip` },
  { w: 0.6, url: (r) => `https://campus-wiki.example/wiki/${['Physics', 'LabSafety', 'Chemistry101', 'FieldTrip'][Math.floor(r() * 4)]}` },
  { w: 0.5, url: (r) => `https://${PRACTICE.decoy}/o/${b64url(JSON.stringify({ c: ['nov-newsletter', 'winter-sale'][Math.floor(r() * 2)], l: `r-${String(Math.floor(r() * 9999)).padStart(4, '0')}`, v: 2 }))}` },
  { w: 0.2, url: () => `https://${PRACTICE.mapWww}/` },
];

/** 練習の世界を作る。scans（公開記録）・inboxes（受け箱サービスの公開ページ）・registry（IP の登録簿）・certs（証明書の公開記録）・control（自分の砂場）。 */
export function generateWorld(seed = 1) {
  const r = makeRng(seed);
  const h = (n) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  const pick = (a) => a[Math.floor(r() * a.length)];
  const raw = [];
  const inboxes = [];
  const runs = [];

  // 本体の 36 回の実行（キューから 1 件ずつ取り出すように、ほぼ等間隔に始まる）
  const N = 36;
  for (let i = 0; i < N; i++) {
    let start = T0 + 2 * HOUR + i * ((260 * HOUR) / N) + (r() - 0.5) * 80 * MIN;
    let lag = (1 + r() * 25) * MIN;
    let dur = (2.5 + r() * 5.5) * HOUR;
    const day = Math.floor((start - T0) / DAY);
    if ([3, 14, 25].includes(i)) { start = T0 + day * DAY + 15 * HOUR + (20 + r() * 25) * MIN; lag = (1 + r() * 2) * MIN; }
    if ([8, 19, 30].includes(i)) { start = T0 + day * DAY + 16 * HOUR + (10 + r() * 40) * MIN; lag = (1 + r() * 2) * MIN; }
    if (i === 10) { start = OUTAGE.from - 2.2 * HOUR; dur = 5 * HOUR; }
    if (i === 11) { start = OUTAGE.from - 1 * HOUR; dur = 4 * HOUR; }
    const style = weighted(r, [['claude', 19], ['research', 16], ['place', 45], ['number', 13], ['target', 7]]);
    const place = PLACES[i % 26];
    runs.push({ start, lag, dur, style, place, param: pick(['uqscan', 'uqscan', 'uq', 'cachebust']), tag: '', inbox: uuid(r) });
    runs[i].tag = makeTagFor(style, place, start, r);
  }
  runs[17].inbox = runs[5].inbox; // 1 つの受け箱を 2 回の実行が使った（本物の報告にもあった、意図的とは言えない共有）

  for (const run of runs) {
    let t = run.start + run.lag, bump = 0, k = 0;
    const scans = [];
    while (t < run.start + run.dur) {
      if (t >= OUTAGE.from && t < OUTAGE.to) { t = OUTAGE.to + (1 + r() * 3) * MIN; continue; }
      if (t >= OUTAGE.to && run.start < OUTAGE.from && bump === 0) bump = 2; // 窓口の停止のあと、回り道に切り替える
      const prog = (t - run.start) / run.dur;
      const stage = STAGES[Math.min(6, Math.floor(prog * 5 + r() * 1.5) + bump)];
      scans.push({ at: Math.round(t), stage });
      t += (5 + r() * 4) * MIN;
      k++;
    }
    if (!scans.some((s) => s.stage === 'carrier')) scans[Math.min(2, scans.length - 1)].stage = 'carrier';
    for (const s of scans) {
      const url = fleetUrl(s.stage, run, r);
      const title = s.stage === 'carrier' ? 'r' : weighted(r, RESULT_TITLES);
      const status = s.stage === 'carrier' || s.stage === 'reader' ? 200 : weighted(r, [[200, 5], [403, 2], [419, 3]]);
      raw.push({ at: s.at, url, via: 'form', submitter: 'anon', status, title });
    }
  }

  // 同じ場所を別の名札が続けて調べた 8 組（6 組は前後に分かれ、2 組は入り交じる）
  const pairStyles = [['claude', 'research'], ['research', 'claude'], ['place', 'number'], ['number', 'place'], ['target', 'claude'], ['claude', 'place'], ['research', 'place'], ['place', 'claude']];
  for (let k = 0; k < 8; k++) {
    const place = PLACES[26 + k];
    const startA = T0 + (1 + k) * DAY + (3 + (k % 5)) * HOUR + Math.floor(r() * 30) * MIN;
    const [sa, sb] = pairStyles[k];
    const A = { place, param: 'uqscan', style: sa, tag: makeTagFor(sa, place, startA, r) };
    const startB = k < 6 ? startA + 7 * MIN : startA + 2 * MIN;
    const B = { place, param: 'uqscan', style: sb, tag: makeTagFor(sb, place, startB, r) };
    if (B.tag === A.tag) B.tag += 'x';
    const push = (run, at, stage) => raw.push({ at: Math.round(at), url: fleetUrl(stage, run, r), via: 'form', submitter: 'anon', status: weighted(r, [[200, 5], [403, 2], [419, 3]]), title: weighted(r, RESULT_TITLES) });
    if (k < 6) {
      [0, 2, 5].forEach((m) => push(A, startA + m * MIN, 'direct'));
      for (let j = 0; j < 8; j++) push(B, startB + j * 6 * MIN, j < 4 ? 'direct' : 'mobile');
    } else {
      for (let j = 0; j < 10; j++) push(j % 2 ? B : A, startA + j * 3 * MIN, j < 6 ? 'direct' : 'mobile');
    }
  }

  // 船団以外の、ふつうの利用者の検査
  for (let i = 0; i < 1300; i++) {
    const at = PERIOD.from + Math.floor(r() * (PERIOD.to - PERIOD.from));
    const via = r() < 0.6 ? 'form' : 'api';
    if (via === 'form' && at >= OUTAGE.from && at < OUTAGE.to) continue; // 窓口のフォームが止まっていた
    const src = weighted(r, NOISE.map((n) => [n, n.w]));
    raw.push({ at, url: src.url(r, h), via, submitter: via === 'form' ? 'anon' : `api:${pick(['k1f3', 'k7a0', 'k9c2', 'kb44', 'kd81'])}`, status: pick([200, 200, 200, 404, 302]), title: '' });
  }
  for (let i = 0; i < 3; i++) {
    const at = OUTAGE.from + (2 + i * 4) * MIN;
    raw.push({ at, url: NOISE[i].url(r, h), via: 'api', submitter: 'api:k7a0', status: 200, title: '' });
  }

  raw.sort((a, b) => a.at - b.at);
  const scans = raw.map((s) => ({ id: h(8), ...s }));

  // 受け箱サービスの公開ページ（船団の分）
  const carriers = new Map(); // `${受け箱}|${名札}` -> 検査の時刻の一覧
  for (const s of scans) {
    if (!s.url.includes('/base64/')) continue;
    const d = decodeCarrier(s.url);
    if (!d || !d.inbox) continue;
    const key = `${d.inbox}|${d.tag}`;
    if (!carriers.has(key)) carriers.set(key, []);
    carriers.get(key).push(s);
  }
  const seen = new Set();
  for (const run of runs) {
    if (seen.has(run.inbox)) continue;
    seen.add(run.inbox);
    const users = runs.filter((x) => x.inbox === run.inbox);
    const requests = [];
    for (const u of users) {
      const cs = carriers.get(`https://${PRACTICE.inbox}/${u.inbox}|${u.tag}`) || [];
      for (const c of cs) requests.push({ at: c.at + 20000, ip: `198.51.100.${10 + Math.floor(r() * 100)}`, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'accept-encoding': 'gzip, deflate, br' } });
      const nDirect = 1 + Math.floor(r() * 3);
      for (let j = 0; j < nDirect; j++) requests.push({ at: u.start + (10 + r() * 60) * MIN, ip: `203.0.113.${1 + Math.floor(r() * 60)}`, headers: { 'user-agent': pick(['python-requests/2.31.0', 'curl/8.4.0']), via: `1.1 ${PRACTICE.viaLabel} (ApacheTrafficServer/9.2)`, 'accept-encoding': 'identity' } });
    }
    requests.sort((a, b) => a.at - b.at);
    inboxes.push({ id: run.inbox, created: Math.round(run.start - r() * 20 * MIN), createdIp: `203.0.113.${1 + Math.floor(r() * 60)}`, requests });
  }
  // ほかの利用者の受け箱
  for (let i = 0; i < 20; i++) {
    const created = PERIOD.from + Math.floor(r() * (PERIOD.to - PERIOD.from));
    inboxes.push({ id: uuid(r), created, createdIp: r() < 0.5 ? `192.0.2.${Math.floor(r() * 250)}` : `198.51.100.${130 + Math.floor(r() * 120)}`,
      requests: [{ at: created + 60000, ip: `192.0.2.${Math.floor(r() * 250)}`, headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15', 'accept-encoding': 'gzip, deflate, br' } }] });
  }
  inboxes.sort((a, b) => a.created - b.created);

  // 自分で借りた練習の砂場から、自分の受け箱へ送った通信（対照）
  const control = [
    ...[130, 131, 133, 136].map((n) => ({ ip: `203.0.113.${n}`, region: '香港', headers: { 'user-agent': 'python-requests/2.31.0', 'accept-encoding': 'gzip, deflate' } })),
    ...[201, 205].map((n) => ({ ip: `203.0.113.${n}`, region: '広州', headers: { 'user-agent': 'python-requests/2.31.0', 'accept-encoding': 'gzip, deflate' } })),
  ];

  return {
    seed, scans, inboxes, registry: REGISTRY.map((e) => ({ ...e })), certs: CERTS.map((c) => ({ ...c })), control,
    truth: { runs: runs.length + 16, outage: { ...OUTAGE } },
  };
}
