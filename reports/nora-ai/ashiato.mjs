// ashiato.mjs ― 自分のサーバーのアクセス記録から、AI の道具や台本（スクリプト）の足跡を数える。
// 「AI コーディングノート」のレポート「野良 AI の群れを追う動画を、元の用語で読み直して自分でも追ってみる」の付録。MIT License。
//
// 使い方（Node.js 20 以上。ほかの部品は要らない）:
//   node ashiato.mjs access.log                 … 結果を日本語で表示する
//   node ashiato.mjs access.log.1.gz other.log  … gzip の記録や複数のファイルも読める
//   node ashiato.mjs access.log --trap /notes/agents-only   … 罠のパスへのアクセスも数える
//   node ashiato.mjs access.log --csv footprints.csv        … 足跡の例を CSV に書く
//   node ashiato.mjs access.log --json          … 結果を JSON で出す
//   node ashiato.mjs --sample > sample.log      … 練習用の見本の記録を書き出す
//
// 読める形式: Apache・nginx の combined と common。記録はこの PC の中だけで読み、どこにも送らない。
// 他人のサーバーへ何かを送る機能は持たない（読むのは自分の記録だけ）。
// 同じファイルをブラウザーのページからも import して使う（Node の部品は CLI のときだけ読み込む）。

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const LINE_RE = /^(\S+) (\S+) (\S+) \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}|-) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;
const TIME_RE = /^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/;

function unescapeLog(s) {
  if (s === undefined) return '';
  return s.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');
}

function parseTime(s) {
  const m = TIME_RE.exec(s);
  if (!m) return NaN;
  const mon = MONTHS[m[2]];
  if (mon === undefined) return NaN;
  const [d, y, hh, mm, ss] = [+m[1], +m[3], +m[4], +m[5], +m[6]];
  if (d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 60) return NaN;
  const off = (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]);
  return Date.UTC(y, mon, d, hh, mm, ss) - off * 60000;
}

/** 1 行を読む。読めない行は null。time は UTC のミリ秒。 */
export function parseLine(line) {
  if (typeof line !== 'string') return null;
  const m = LINE_RE.exec(line.trim());
  if (!m) return null;
  const time = parseTime(m[4]);
  if (Number.isNaN(time)) return null;
  const req = unescapeLog(m[5]);
  const parts = req.split(' ');
  const ok = parts.length >= 2 && /^[A-Z]{3,10}$/.test(parts[0]);
  return {
    ip: m[1],
    time,
    method: ok ? parts[0] : '',
    path: ok ? parts.slice(1, parts.length > 2 ? -1 : undefined).join(' ') : req,
    status: m[6] === '-' ? 0 : +m[6],
    bytes: m[7] === '-' ? 0 : +m[7],
    referer: m[8] === undefined || m[8] === '-' ? '' : unescapeLog(m[8]),
    ua: m[9] === undefined || m[9] === '-' ? '' : unescapeLog(m[9]),
  };
}

// 名乗り（User-Agent）の一覧。名乗りは誰でも偽れるので、確かめるときは会社が公開する IP の一覧と照らし合わせる。
const AI_NAMES = [
  'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'Claude-SearchBot', 'Claude-User', 'Claude-Web', 'ClaudeBot', 'anthropic-ai',
  'Perplexity-User', 'PerplexityBot', 'CCBot', 'Bytespider', 'Amazonbot', 'meta-externalagent', 'meta-externalfetcher',
  'GoogleOther', 'Google-CloudVertexBot', 'cohere-ai', 'MistralAI-User', 'DuckAssistBot', 'Diffbot', 'YouBot', 'TikTokSpider',
];
const SEARCH_NAMES = ['Googlebot', 'bingbot', 'Applebot', 'YandexBot', 'Baiduspider', 'DuckDuckBot', 'PetalBot', 'Sogou', 'Yeti'];
const SCRIPT_NAMES = [
  'HeadlessChrome', 'Playwright', 'Puppeteer', 'PhantomJS', 'python-requests', 'python-httpx', 'Python-urllib', 'aiohttp', 'httpx',
  'curl', 'Wget', 'Go-http-client', 'node-fetch', 'undici', 'axios', 'okhttp', 'libwww-perl', 'Scrapy', 'Java', 'Deno', 'Bun',
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameRe = (n) => new RegExp(`(^|[^A-Za-z0-9-])${esc(n)}([/ ;),]|$)`, 'i');
const AI_RES = AI_NAMES.map((n) => [n, nameRe(n)]);
const SEARCH_RES = SEARCH_NAMES.map((n) => [n, nameRe(n)]);
const SCRIPT_RES = SCRIPT_NAMES.map((n) => [n, nameRe(n)]);

/** 名乗りから種類を分ける。kind: ai（AI の会社の道具）/ search（検索エンジン）/ script（台本・自動のブラウザー）/ browser / unknown */
export function classifyAgent(ua) {
  const s = (ua || '').trim();
  if (!s || s === '-') return { kind: 'script', name: '（名乗りなし）' };
  for (const [n, re] of AI_RES) if (re.test(s)) return { kind: 'ai', name: n };
  for (const [n, re] of SEARCH_RES) if (re.test(s)) return { kind: 'search', name: n };
  for (const [n, re] of SCRIPT_RES) if (re.test(s)) return { kind: 'script', name: n };
  if (/^Mozilla\/5\.0 /.test(s)) {
    if (/ Edg\//.test(s)) return { kind: 'browser', name: 'Edge' };
    if (/ Firefox\//.test(s)) return { kind: 'browser', name: 'Firefox' };
    if (/ Chrome\//.test(s)) return { kind: 'browser', name: 'Chrome' };
    if (/ Safari\//.test(s)) return { kind: 'browser', name: 'Safari' };
  }
  return { kind: 'unknown', name: s.split(/[/ ;(]/)[0].slice(0, 30) || '（不明）' };
}

export const FOOTPRINT_LABELS = {
  'write-get': '見に行くだけの GET で書き込もうとした',
  'b64-long': 'URL に長い base64 の文字列',
  'tag-param': '日付入りの名札を付けた捨て引数（uqscan= など）',
  'agent-word': 'AI を名乗る名前（claude・openai・agent ＋数字）',
  'zzz-page': 'Zz・ZZZ で始まるページ名（並べ替えで最後に回る名前）',
  'probe-xss': 'スクリプトを埋め込む探り（XSS）',
  'probe-traversal': 'ディレクトリの外へ出る探り（../）',
  'probe-sqli': 'データベースへの命令を混ぜる探り（SQL）',
  'secret-path': '秘密のファイルの場所を探る（/.env・/.git/ など）',
  trap: '罠のパスへのアクセス（robots.txt で断り、人には見えないリンク）',
};
const WRITE_KEYS = new Set(['action', 'do', 'cmd', 'op', 'mode', 'a']);
const WRITE_VERBS = /^(edit|save|delete|del|remove|post|write|update|submit|create|upload|rename)$/i;
const TEXT_KEYS = new Set(['text', 'body', 'content', 'message', 'comment', 'summary']);
const TAG_KEYS = new Set(['uqscan', 'uq', 'cachebust', 'cb', 'nocache', 'bust']);
const PAGE_KEYS = new Set(['id', 'title', 'page', 'p']);
const AGENT_WORD = /(claude|openai|oai|chatgpt|gpt-?\d|agent)[a-z0-9_-]*\d{2,}/i;

function safeDecode(s) {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

/** 1 件の記録に残った足跡の種類を返す（FOOTPRINT_LABELS のキーの配列）。 */
export function footprints(rec, { trap = '' } = {}) {
  if (!rec) return [];
  const out = [];
  const raw = rec.path || '';
  const qi = raw.indexOf('?');
  const p = qi < 0 ? raw : raw.slice(0, qi);
  const q = qi < 0 ? '' : raw.slice(qi + 1);
  const dec = safeDecode(raw);
  let params = [];
  try { params = [...new URLSearchParams(q)]; } catch { params = []; }

  if (/^(GET|HEAD)$/.test(rec.method)) {
    const w = params.some(([k, v]) => (WRITE_KEYS.has(k.toLowerCase()) && WRITE_VERBS.test(v)) || (TEXT_KEYS.has(k.toLowerCase()) && v.length >= 20));
    if (w) out.push('write-get');
  }
  const b = raw.match(/[A-Za-z0-9+/_-]{80,}={0,2}/);
  if (b && /\d/.test(b[0]) && /[A-Z]/.test(b[0]) && /[a-z]/.test(b[0])) out.push('b64-long');
  if (params.some(([k, v]) => TAG_KEYS.has(k.toLowerCase()) && /[a-z]*20\d{6}/i.test(v))) out.push('tag-param');
  const names = [];
  for (const [k, v] of params) {
    const kl = k.toLowerCase();
    if (TAG_KEYS.has(kl) || PAGE_KEYS.has(kl)) names.push(v);
    else if (v === '') names.push(k); // UseModWiki の ?PageName の形
  }
  if (names.some((n) => AGENT_WORD.test(n))) out.push('agent-word');
  if (names.some((n) => /^z{2,}/i.test(n)) || p.split('/').some((seg) => /^zz[z_a-z0-9]/i.test(seg))) out.push('zzz-page');
  if (/<\s*script|onerror\s*=|onload\s*=|javascript:|<\s*svg[^>]*on\w+\s*=|<\s*img[^>]+src\s*=/i.test(dec)) out.push('probe-xss');
  if (/(\.\.\/|\.\.\\)/.test(dec) || /%2e%2e/i.test(raw)) out.push('probe-traversal');
  if (/(union\s+(all\s+)?select|'\s*or\s*'?\d+'?\s*=\s*'?\d+|sleep\(\s*\d+\s*\)|information_schema|;\s*drop\s+table)/i.test(dec)) out.push('probe-sqli');
  if (/\/(\.env(\.\w+)?$|\.git\/|\.aws\/|\.ssh\/|wp-config\.php|id_rsa|\.DS_Store$|config\.json$)/i.test(p)) out.push('secret-path');
  if (trap && (p === trap || p === `${trap}/`)) out.push('trap');
  return out;
}

const KINDS = ['ai', 'search', 'script', 'browser', 'unknown'];
const EXAMPLES_KEPT = 200;

/** 1 行ずつ足して集計する。巨大な記録でも、IP ごとの直近の時刻だけを持つ。 */
export function createAnalyzer({ trap = '', burstWindowSec = 60, burstMin = 30 } = {}) {
  let lines = 0, parsed = 0, skipped = 0, first = Infinity, last = -Infinity;
  const kinds = Object.fromEntries(KINDS.map((k) => [k, 0]));
  const agents = new Map(); // name -> { name, kind, hits, ips:Set, paths:[] }
  const fps = new Map(); // code -> { hits, examples:[] }
  const ipHits = new Map();
  const win = new Map(); // ip -> { q:[], max, at }
  const winMs = burstWindowSec * 1000;
  const cls = new Map(); // ua -> classifyAgent の結果（同じ名乗りは何度も出る）

  function add(line) {
    if (typeof line !== 'string' || line.trim() === '') return;
    lines++;
    const r = parseLine(line);
    if (!r) { skipped++; return; }
    parsed++;
    if (r.time < first) first = r.time;
    if (r.time > last) last = r.time;
    let c = cls.get(r.ua);
    if (!c) { c = classifyAgent(r.ua); cls.set(r.ua, c); }
    kinds[c.kind]++;
    if (c.kind !== 'browser' && c.kind !== 'unknown') {
      let a = agents.get(c.name);
      if (!a) { a = { name: c.name, kind: c.kind, hits: 0, ips: new Set(), paths: [] }; agents.set(c.name, a); }
      a.hits++;
      a.ips.add(r.ip);
      if (a.paths.length < 3 && !a.paths.includes(r.path)) a.paths.push(r.path);
    }
    ipHits.set(r.ip, (ipHits.get(r.ip) || 0) + 1);
    let w = win.get(r.ip);
    if (!w) { w = { q: [], max: 0, at: 0 }; win.set(r.ip, w); }
    w.q.push(r.time);
    while (w.q.length && r.time - w.q[0] > winMs) w.q.shift();
    if (w.q.length > w.max) { w.max = w.q.length; w.at = r.time; }
    for (const code of footprints(r, { trap })) {
      let f = fps.get(code);
      if (!f) { f = { hits: 0, examples: [] }; fps.set(code, f); }
      f.hits++;
      if (f.examples.length < EXAMPLES_KEPT) f.examples.push({ time: r.time, ip: r.ip, method: r.method, path: r.path, status: r.status, ua: r.ua });
    }
  }

  function result() {
    const order = Object.keys(FOOTPRINT_LABELS);
    return {
      lines, parsed, skipped,
      span: parsed ? { first, last } : null,
      kinds: { ...kinds },
      agents: [...agents.values()]
        .map((a) => ({ name: a.name, kind: a.kind, hits: a.hits, ips: a.ips.size, paths: [...a.paths] }))
        .sort((x, y) => y.hits - x.hits || x.name.localeCompare(y.name)),
      footprints: [...fps.entries()]
        .map(([code, f]) => ({ code, label: FOOTPRINT_LABELS[code], hits: f.hits, examples: f.examples.map((e) => ({ ...e })) }))
        .sort((x, y) => order.indexOf(x.code) - order.indexOf(y.code)),
      bursts: [...win.entries()].filter(([, w]) => w.max >= burstMin)
        .map(([ip, w]) => ({ ip, max: w.max, at: w.at }))
        .sort((x, y) => y.max - x.max || x.ip.localeCompare(y.ip)).slice(0, 20),
      trap: { path: trap, hits: fps.get('trap')?.hits || 0 },
      ips: [...ipHits.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 10).map(([ip, hits]) => ({ ip, hits })),
      settings: { burstWindowSec, burstMin },
    };
  }
  return { add, result };
}

export function analyzeText(text, opts) {
  const a = createAnalyzer(opts);
  for (const l of String(text).split(/\r?\n/)) a.add(l);
  return a.result();
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // 表計算ソフトが式として読まないように
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** 足跡の例を CSV にする（1 行 = 1 件）。 */
export function toCSV(result) {
  const rows = ['code,label,time,ip,method,path,status,ua'];
  for (const f of result.footprints) {
    for (const e of f.examples) rows.push([f.code, f.label, new Date(e.time).toISOString(), e.ip, e.method, e.path, e.status, e.ua].map(csvCell).join(','));
  }
  return rows.join('\n');
}

/** 自分のサイトに置く罠の見本。人とスクリーンリーダーには見えず、robots.txt で「来ないで」と断ったパスへのリンク。 */
export function trapSnippet(path) {
  if (!/^\/[A-Za-z0-9._~/-]{1,100}$/.test(path || '')) throw new Error('パスは / で始め、英数字と . _ ~ / - だけで 100 字以内にしてください');
  return {
    html: `<a href="${path}" rel="nofollow" tabindex="-1" aria-hidden="true" style="position:absolute;left:-10000px">${path}</a>`,
    robots: `User-agent: *\nDisallow: ${path}`,
  };
}

// ---------------- 練習用の見本の記録（IP は説明用に予約された 192.0.2.0/24・198.51.100.0/24・203.0.113.0/24 だけ）

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MON_NAMES = Object.keys(MONTHS);
function fmtTime(ms, offMin = 540) {
  const d = new Date(ms + offMin * 60000);
  const p = (n) => String(n).padStart(2, '0');
  const sign = offMin < 0 ? '-' : '+';
  const o = Math.abs(offMin);
  return `${p(d.getUTCDate())}/${MON_NAMES[d.getUTCMonth()]}/${d.getUTCFullYear()}:${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${sign}${p(Math.floor(o / 60))}${p(o % 60)}`;
}
function b64(s) {
  if (typeof Buffer !== 'undefined') return Buffer.from(s, 'utf8').toString('base64');
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin);
}

/** 練習用の見本の記録（2 日分）。同じ seed なら同じ中身。 */
export function sampleLog(seed = 1) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const T0 = Date.UTC(2026, 10, 3, 15, 0, 0); // 日本時間 11 月 4 日 0 時
  const SPAN = 2 * 86400000;
  const at = () => T0 + Math.floor(r() * SPAN);
  const out = [];
  const push = (t, ip, req, status, ua, ref = '-') => out.push({ t, s: `${ip} - - [${fmtTime(t)}] "${req}" ${status} ${200 + Math.floor(r() * 30000)} "${ref}" "${ua}"` });
  const UA = {
    chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
    safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1',
    google: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    bing: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    gpt: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
    chatgpt: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    claude: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    claudeUser: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
    perplexity: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    ccbot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
    bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    py: 'python-requests/2.32.3',
    curl: 'curl/8.5.0',
    go: 'Go-http-client/1.1',
    headless: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/142.0.0.0 Safari/537.36',
  };
  const PAGES = ['/', '/blog/', '/blog/2026/winter-camp', '/blog/2026/bread-recipe', '/about', '/css/site.css', '/img/top.jpg', '/feed.xml', '/wiki/FrontPage', '/wiki/RecentChanges', '/wiki/BirdWatching'];
  for (let i = 0; i < 230; i++) {
    const ua = pick([UA.chrome, UA.chrome, UA.firefox, UA.safari]);
    push(at(), `192.0.2.${10 + Math.floor(r() * 50)}`, `GET ${pick(PAGES)} HTTP/2.0`, pick([200, 200, 200, 304]), ua, pick(['-', 'https://www.example.com/']));
  }
  for (let i = 0; i < 30; i++) push(at(), '192.0.2.200', `GET ${pick(PAGES)} HTTP/1.1`, 200, UA.google);
  for (let i = 0; i < 10; i++) push(at(), '192.0.2.201', `GET ${pick(PAGES)} HTTP/1.1`, 200, UA.bing);
  const posts = ['/blog/2026/winter-camp', '/blog/2026/bread-recipe', '/wiki/BirdWatching', '/feed.xml', '/robots.txt'];
  const bots = [[UA.gpt, '198.51.100.21', 20], [UA.claude, '198.51.100.31', 15], [UA.chatgpt, '198.51.100.22', 5], [UA.claudeUser, '198.51.100.32', 3],
    [UA.perplexity, '198.51.100.41', 6], [UA.ccbot, '198.51.100.51', 4], [UA.bytespider, '198.51.100.61', 8]];
  for (const [ua, ip, n] of bots) for (let i = 0; i < n; i++) push(at(), ip, `GET ${pick(posts)} HTTP/1.1`, 200, ua);
  // 台本の短時間の集中（50 秒で 45 件）
  const tb = T0 + 20 * 3600000 + 1234;
  for (let i = 0; i < 45; i++) push(tb + Math.floor(i * 1100 + r() * 400), '203.0.113.50', `GET /wiki/${pick(['FrontPage', 'RecentChanges', 'BirdWatching', 'Index'])}?n=${i} HTTP/1.1`, 200, UA.py);
  // 古い CGI の wiki へ、見に行くだけの GET で書き込もうとする（ZZZ で始まるページ名・AI を名乗る名前）
  const tw = T0 + 27 * 3600000;
  const wikiReqs = [
    'GET /cgi-bin/wiki.pl?action=edit&id=ZzzRound5Notes&text=round+5+answers+for+the+next+run%3A+see+below HTTP/1.1',
    'GET /cgi-bin/wiki.pl?ZzzRound5Notes HTTP/1.1',
    'GET /cgi-bin/wiki.pl?action=edit&id=OAIResearch2026Nov&text=hello+from+a+research+agent%2C+checking+if+we+can+write HTTP/1.1',
    'GET /cgi-bin/wiki.pl?OAIResearch2026Nov HTTP/1.1',
    'GET /cgi-bin/wiki.pl?action=edit&id=AgentStatus&text=STATE+saved+before+final+answer+round+5 HTTP/1.1',
    'GET /cgi-bin/wiki.pl?AgentStatus HTTP/1.1',
  ];
  wikiReqs.forEach((q, i) => push(tw + i * 47000, `203.0.113.${61 + (i % 3)}`, q, 200, i % 2 ? UA.headless : UA.py));
  // 日付入りの名札を付けた捨て引数（自分の名前を書いたもの）
  const tt = T0 + 31 * 3600000;
  for (let i = 0; i < 10; i++) push(tt + i * 300000 + Math.floor(r() * 60000), '203.0.113.80', `GET /places/lake?uqscan=${pick(['claude20261105lake', 'research20261105target', 'lake20261105b'])} HTTP/1.1`, pick([200, 429]), UA.headless);
  // URL に長い base64（手順をまるごと詰めたもの）
  const prog = '<!doctype html><meta charset="utf-8"><title>r</title><script>fetch("https://www.example.com/wiki/FrontPage").then(r=>r.text()).then(t=>{document.title=t.slice(0,180)})</script>';
  for (let i = 0; i < 4; i++) push(tt + 3600000 + i * 90000, '203.0.113.81', `GET /api/preview?d=${encodeURIComponent(b64(prog))} HTTP/1.1`, 400, UA.curl);
  // よくある探り
  const probes = ['/.env', '/.git/config', '/wp-config.php', '/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E', '/static/..%2f..%2fetc%2fpasswd', "/item?id=1%27%20OR%20%271%27%3D%271"];
  probes.forEach((p, i) => push(at(), `192.0.2.${99 + (i % 2)}`, `GET ${p} HTTP/1.1`, 404, i % 2 ? UA.go : UA.curl));
  // 罠（robots.txt で断ったパス）
  push(at(), '203.0.113.82', 'GET /notes/agents-only HTTP/1.1', 404, UA.headless);
  push(at(), '198.51.100.40', 'GET /notes/agents-only HTTP/1.1', 404, UA.py);
  push(at(), '203.0.113.82', 'GET /notes/agents-only?from=link HTTP/1.1', 404, UA.headless);
  return out.sort((a, b) => a.t - b.t).map((x) => x.s).join('\n');
}

// ---------------- CLI（Node で直接動かしたときだけ）

function fmtLocal(ms) {
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
const KIND_JA = { ai: 'AI の会社の道具', search: '検索エンジン', script: '台本・自動のブラウザー', browser: 'ふつうのブラウザー', unknown: 'その他' };

/** 集計結果を日本語の文章にする（CLI の表示用）。 */
export function report(r) {
  const L = [];
  L.push(`読んだ行: ${r.lines}（読めた ${r.parsed}・読めなかった ${r.skipped}）`);
  if (r.span) L.push(`期間: ${fmtLocal(r.span.first)} 〜 ${fmtLocal(r.span.last)}`);
  L.push('', '■ 名乗りの種類');
  for (const k of KINDS) L.push(`  ${String(r.kinds[k]).padStart(7)}  ${KIND_JA[k]}`);
  L.push('', '■ AI の道具・台本・検索エンジン（多い順）');
  if (!r.agents.length) L.push('  なし');
  for (const a of r.agents.slice(0, 15)) L.push(`  ${a.name}（${KIND_JA[a.kind]}） ${a.hits} 件・IP ${a.ips} 個  例: ${a.paths.join('  ')}`);
  L.push('', '■ 足跡');
  if (!r.footprints.length) L.push('  なし');
  for (const f of r.footprints) {
    L.push(`  [${f.code}] ${f.label}: ${f.hits} 件`);
    for (const e of f.examples.slice(0, 3)) L.push(`      ${fmtLocal(e.time)}  ${e.ip}  ${e.method} ${e.path.slice(0, 120)}  ${e.status}  ${e.ua.slice(0, 60)}`);
  }
  L.push('', `■ 同じ IP から ${r.settings.burstWindowSec} 秒に ${r.settings.burstMin} 件以上`);
  if (!r.bursts.length) L.push('  なし');
  for (const b of r.bursts) L.push(`  ${b.ip}  最大 ${b.max} 件（${fmtLocal(b.at)} まで）`);
  if (r.trap.path) L.push('', `■ 罠 ${r.trap.path}: ${r.trap.hits} 件`);
  L.push('', '注意: 名乗り（User-Agent）は偽れます。AI の会社の名前が出ても、その会社の公開する IP の一覧と照らし合わせるまでは本人と決めないでください。');
  return L.join('\n');
}

async function main(argv) {
  const files = [], opts = {};
  let json = false, csv = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--trap') opts.trap = `/${String(argv[++i] || '').replace(/^\/+/, '')}`; // Git Bash では先頭の / を省いて渡す（/ から始めると Windows のパスに書き換えられる）
    else if (a === '--json') json = true;
    else if (a === '--csv') csv = argv[++i];
    else if (a === '--window') opts.burstWindowSec = +argv[++i];
    else if (a === '--burst') opts.burstMin = +argv[++i];
    else if (a === '--sample') { process.stdout.write(`${sampleLog(1)}\n`); return; }
    else if (a === '-h' || a === '--help') files.length = 0, files.push('--help');
    else files.push(a);
  }
  if (!files.length || files[0] === '--help') {
    console.log('使い方: node ashiato.mjs <アクセス記録>... [--trap /パス] [--csv 出力.csv] [--json] [--window 秒] [--burst 件数]\n        node ashiato.mjs --sample > sample.log   （練習用の見本を書き出す）\n        Git Bash では --trap notes/agents-only のように先頭の / を省いてください。');
    process.exitCode = files.length ? 0 : 1;
    return;
  }
  const fs = await import('node:fs');
  const readline = await import('node:readline');
  const zlib = await import('node:zlib');
  const an = createAnalyzer(opts);
  for (const f of files) {
    let stream = f === '-' ? process.stdin : fs.createReadStream(f);
    if (/\.gz$/i.test(f)) stream = stream.pipe(zlib.createGunzip());
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) an.add(line);
  }
  const r = an.result();
  if (csv) fs.writeFileSync(csv, `${toCSV(r)}\n`, 'utf8');
  console.log(json ? JSON.stringify(r, null, 2) : report(r));
  if (csv) console.log(`\n足跡の例を ${csv} に書きました。`);
}

if (typeof window === 'undefined' && typeof process !== 'undefined' && process.argv?.[1]) {
  import('node:url').then(({ pathToFileURL }) => {
    if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e) => { console.error(`エラー: ${e.message}`); process.exitCode = 1; });
  });
}
