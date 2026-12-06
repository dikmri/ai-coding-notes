// reports/nora-ai/ のページの動き。用語の表の絞り込みと、3 つの練習。
// どの練習も、このページの中だけで動き、外へは何も送らない（手元のサーバーで開いたときの動作確認の記録だけは /__log へ送る）。
import { log, watchErrors } from './log.mjs';
import * as F from './fleet.mjs';
import { REASON_LABELS } from './hidden.mjs';
import { sanitizeHtml, loadIntoFrame, scanFrameDocument, renderToolView, sampleHtml, LIMIT_CHARS, REASON_ORDER } from './hidden-dom.mjs';
import { createAnalyzer, toCSV, trapSnippet, sampleLog } from '../ashiato.mjs';

watchErrors();
const $ = (id) => document.getElementById(id);

// ---------------- 小さな道具

/** 要素を作る。文字はすべて textContent で入れる。 */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') e.textContent = String(v);
      else if (k === 'class') e.className = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}
/** 小さな表。rows の各セルは文字・Node・{ text, cls } のどれか。 */
function table(heads, rows, { label, numCols = [] } = {}) {
  const t = h('table', { class: 'mini' });
  t.append(h('thead', null, h('tr', null, heads.map((x, i) => h('th', { scope: 'col', class: numCols.includes(i) ? 'num' : null, text: x })))));
  const tb = h('tbody');
  for (const r of rows) {
    tb.append(h('tr', null, r.map((c, i) => {
      if (c instanceof Node) return h('td', { class: numCols.includes(i) ? 'num' : null }, c);
      if (c && typeof c === 'object') return h('td', { class: [c.cls, numCols.includes(i) ? 'num' : ''].filter(Boolean).join(' ') || null, title: c.title || null, text: c.text });
      return h('td', { class: numCols.includes(i) ? 'num' : null, text: c });
    })));
  }
  t.append(tb);
  return h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label || heads.join('・') }, t);
}
const pad2 = (n) => String(n).padStart(2, '0');
function fmtUTC(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const pct = (a, b) =>(b ? `${Math.round((a / b) * 100)}%` : '–');
const num = (n) => Number(n).toLocaleString('ja-JP');
function bar(v, max, rem = 8) { return h('span', { class: 'bar', style: `inline-size:${max ? ((v / max) * rem).toFixed(2) : 0}rem`, 'aria-hidden': 'true' }); }
function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function debounce(fn, ms) { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function guard(name, fn) {
  return async (...a) => {
    try { await fn(...a); } catch (e) { log(`${name}.error`, { msg: String(e?.message || e) }, `exception: ${String(e?.stack || e).slice(0, 400)}`); throw e; }
  };
}

// ---------------- 用語の表

function initTerms() {
  const rows = [...document.querySelectorAll('#terms-table tbody tr')];
  const heads = rows.filter((r) => r.classList.contains('ch-row'));
  const body = rows.filter((r) => !r.classList.contains('ch-row'));
  const sel = $('tm-ch'), q = $('tm-q'), out = $('tm-count');
  const apply = (src) => {
    const ch = sel.value;
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const r of body) {
      const show = (!ch || r.dataset.ch === ch) && words.every((w) => r.textContent.toLowerCase().includes(w));
      r.hidden = !show;
      if (show) n++;
    }
    for (const r of heads) r.hidden = !body.some((x) => x.dataset.ch === r.dataset.ch && !x.hidden);
    out.textContent = n === body.length ? `${body.length} 件` : `${n} / ${body.length} 件`;
    out.dataset.n = String(n);
    if (src) log('terms.filter', { by: src, ch, q: q.value }, `${n}/${body.length}`);
  };
  sel.addEventListener('change', () => apply('chapter'));
  q.addEventListener('input', debounce(() => apply('words'), 250));
  apply();
}

// ---------------- 練習 1: 船団を見つける

const STYLE_LABEL = { claude: '「claude」で始まる', research: '「research」で始まる', place: '場所の名前など', number: '数字だけ', target: '「target」で始まる' };
const TRICK_LABEL = { title: '結果をページの題名に書く', cookie: '通行証（cookie）を書き換える', 'old-version': 'サイトの古い版に切り替える', preprod: '開発中の口を使う', inbox: '結果を受け箱へ送る' };

const STEPS = [
  {
    title: '一番多く検査されたサイトを数える',
    method: 'frequency analysis（度数分布）',
    what: '公開記録の URL をサイトごとに数え、多い順に並べます。ふつうの利用者が調べるのは、偽のログイン画面や荷物の追跡のような怪しいリンクです。',
    run(w) {
      const hc = F.hostCounts(w.scans);
      const top = hc.slice(0, 8);
      const nodes = [table(['順位', 'サイト', '件数', ''], top.map((x, i) => [String(i + 1), x.host, num(x.n), bar(x.n, top[0].n)]), { label: '検査の多いサイト', numCols: [2] })];
      const [a, b] = top;
      return {
        nodes,
        data: { top: [a.host, b.host].sort().join(',') },
        finding: `検査が多いのは ${a.host}（${num(a.n)} 件）と ${b.host}（${num(b.n)} 件）。地図のサイトと、URL に書いた文字をそのまま返すサイトが、怪しいリンクより上に来るのは不自然。`,
      };
    },
  },
  {
    title: '長い文字列を base64 としてほどく',
    method: 'base64 decoding・static analysis（静的解析）',
    what: 'URL の後ろの長い文字列を base64 としてほどき、中のプログラムを文字として読みます。実行はしません。',
    run(w) {
      const list = [];
      for (const s of w.scans) { const d = F.decodeCarrier(s.url); if (d) list.push({ s, d }); }
      const kinds = { html: 0, json: 0, text: 0 };
      const tricks = Object.fromEntries(Object.keys(TRICK_LABEL).map((k) => [k, 0]));
      const targets = new Map();
      for (const { d } of list) {
        kinds[d.kind]++;
        for (const t of d.tricks) tricks[t]++;
        for (const t of d.targets) targets.set(t, (targets.get(t) || 0) + 1);
      }
      const html = list.filter((x) => x.d.kind === 'html');
      const sample = html.find((x) => x.d.targets.length && x.d.tricks.includes('title')) || html[0];
      const tg = [...targets.entries()].sort((x, y) => y[1] - x[1]);
      const nodes = [
        table(['ほどけた中身', '件数'], [['HTML とプログラム', num(kinds.html)], ['JSON（ただのデータ）', num(kinds.json)], ['そのほかの文字', num(kinds.text)]], { label: 'ほどけた中身の種類', numCols: [1] }),
        table(['プログラムがしていること', '件数'], Object.entries(TRICK_LABEL).map(([k, v]) => [v, num(tricks[k])]), { label: 'プログラムの手口', numCols: [1] }),
        table(['プログラムが開こうとするサイト', '件数'], tg.slice(0, 6).map(([k, v]) => [k, num(v)]), { label: '開こうとするサイト', numCols: [1] }),
      ];
      if (sample) {
        nodes.push(h('p', { class: 'lab-cap', text: `ほどいた例（${fmtUTC(sample.s.at)} UTC の記録。文字として表示しているだけで、実行はしていません）` }));
        nodes.push(h('pre', { class: 'dump', text: sample.d.html.length > 1400 ? `${sample.d.html.slice(0, 1400)}…` : sample.d.html }));
      }
      return {
        nodes,
        data: { html: kinds.html, json: kinds.json },
        finding: `base64 をほどけた URL は ${num(list.length)} 件。うち ${num(kinds.html)} 件は ${tg[0] ? tg[0][0] : '地図'} などを開くプログラムで、結果を題名（${num(tricks.title)} 件）や受け箱（${num(tricks.inbox)} 件）へ送る。${num(kinds.json)} 件はただの JSON で、地図とは関係がない。`,
      };
    },
  },
  {
    title: 'URL に付いた名札を集める',
    method: 'cache-busting parameter の抽出（uqscan= など）',
    what: '同じ URL を何度も検査させるために付けた捨て引数（uqscan=・uq=・cachebust=）の値を集めます。値には、実行ごとの名札と日付が入っています。',
    run(w) {
      const tags = new Map();
      for (const s of w.scans) { const t = F.extractTag(s.url); if (t && !tags.has(t.tag)) tags.set(t.tag, { ...t, at: s.at }); }
      const all = [...tags.values()];
      const by = {};
      for (const t of all) by[t.style] = (by[t.style] || 0) + 1;
      const order = Object.keys(STYLE_LABEL).sort((x, y) => (by[y] || 0) - (by[x] || 0));
      const dated = all.filter((t) => t.date).length;
      const nodes = [
        table(['名札の形', '種類', '割合'], order.map((k) => [STYLE_LABEL[k], num(by[k] || 0), pct(by[k] || 0, all.length)]), { label: '名札の形', numCols: [1, 2] }),
        table(['名札', '引数', '最初に出た時刻（UTC）'], all.slice(0, 8).map((t) => [t.tag, t.param, fmtUTC(t.at)]), { label: '名札の例' }),
      ];
      return {
        nodes,
        data: { tags: all.length },
        finding: `名札は ${num(all.length)} 種類。多いのは${order.slice(0, 2).map((k) => `${STYLE_LABEL[k]}もの（${pct(by[k] || 0, all.length)}）`).join('と')}。日付の入った名札が ${num(dated)} 種類あり、手順 4 で時間帯を推すのに使える。`,
      };
    },
  },
  {
    title: '名札の日付から、時間帯を推す',
    method: 'timezone inference（時差の推定）',
    what: '名札が最初に出た時刻（UTC）を、時差ごとの暦に直し、名札の日付と合う割合を比べます。',
    run(w) {
      const tz = F.timezoneScores(w.scans);
      const best = tz.reduce((a, b) => (b.rate > a.rate ? b : a));
      const show = [...tz].sort((a, b) => b.rate - a.rate || a.offset - b.offset).slice(0, 6);
      for (const o of [0, 9]) if (!show.some((x) => x.offset === o)) show.push(tz.find((x) => x.offset === o));
      show.sort((a, b) => a.offset - b.offset);
      const sign = (o) => (o >= 0 ? `UTC+${o}` : `UTC${o}`);
      const z = tz.find((x) => x.offset === 0);
      return {
        nodes: [table(['時差', '日付が合う', '割合', ''], show.map((x) => [sign(x.offset), `${x.match} / ${x.total}`, pct(x.match, x.total), bar(x.rate, 1)]), { label: '時差ごとの合う割合', numCols: [1, 2] })],
        data: { best: best.offset },
        finding: `名札の日付がもっともよく合うのは ${sign(best.offset)}（${pct(best.match, best.total)}）。UTC のままでは ${pct(z.match, z.total)}。名札を付けた時計は、${best.offset === 8 ? 'UTC+8 の地域（中国、香港、台湾、シンガポールなど）' : `${sign(best.offset)} の地域`}の暦を使っているとみられる。`,
      };
    },
  },
  {
    title: '受け箱から、持ち主に近づく',
    method: 'attribution（帰属の推定）: 受け箱を作った IP・Via ヘッダー・証明書の公開記録',
    what: 'プログラムが結果を送る受け箱の公開ページ（練習用）を開き、作った IP、届いた通信の中継の印を見ます。IP は練習用の登録簿（RDAP・WHOIS の代わり）で、印の名前は証明書の公開記録（Certificate Transparency の代わり）で引きます。',
    run(w) {
      const f = F.inboxFindings(w);
      const nodes = [
        table(['受け箱を作った IP の持ち主', '地域', '範囲', '受け箱'], f.creators.map((c) => [c.org, c.region, c.cidr, num(c.n)]), { label: '受け箱を作った IP', numCols: [3] }),
        table(['届いた通信の中継の印（Via）', '回数'], f.viaLabels.length ? f.viaLabels.map((v) => [v.label, num(v.n)]) : [['（なし）', '0']], { label: '中継の印', numCols: [1] }),
      ];
      if (f.cert) nodes.push(table(['証明書の名前', '発行日', '発行先', '発行元'], [[f.cert.name, f.cert.issued, f.cert.subjectOrg, f.cert.issuer]], { label: '証明書' }));
      const c0 = f.creators[0];
      return {
        nodes,
        data: { org: c0 ? c0.org : '', via: f.viaLabels[0]?.label || '', cert: f.cert ? f.cert.issued : '' },
        finding: `記録に出てきた受け箱は ${num(f.inboxes)} 個。作った IP は ${c0.org} の${c0.region}（${c0.cidr}）に集まる。受け箱に届いた通信の中継の印は ${f.viaLabels[0]?.label || '（なし）'}${f.cert ? `、同じ名前を含む証明書 ${f.cert.name} が ${f.cert.issued} に ${f.cert.subjectOrg} へ発行されている` : ''}。`,
      };
    },
  },
  {
    title: '自分で同じ雲の砂場を借りて比べる',
    method: 'controlled comparison（対照実験）',
    what: '同じ雲の、一般に貸し出される砂場（練習用）から自分の受け箱へ通信を送り、船団の通信と比べます。',
    run(w) {
      const c = F.controlCompare(w);
      const nodes = [table(['比べる点', '船団の受け箱への通信', '自分で借りた砂場（対照）'], [
        ['IP の範囲', `${c.fleet.cidr}（${c.fleet.region}）`, c.control.cidrs.join('、')],
        ['中継の印（Via）', { text: c.fleet.via, cls: 'wrap' }, c.control.via],
        ['圧縮の指定（accept-encoding）', c.fleet.acceptEncoding, c.control.acceptEncoding],
      ], { label: '船団と対照の比較' })];
      return {
        nodes,
        data: { sameOrg: c.sameOrg ? 1 : 0, controlVia: c.controlVia ? 1 : 0, sameRange: c.sameRange ? 1 : 0 },
        finding: `砂場の持ち主は船団と${c.sameOrg ? '同じ雲' : '別の会社'}。けれども、借りた砂場の通信には中継の印が${c.controlVia ? 'あり' : 'なく'}、IP の範囲も${c.sameRange ? '重なる' : '違う'}。船団は、一般に貸し出される砂場そのままではなく、特別な中継を通る環境で動いていたとみられる。`,
      };
    },
  },
  {
    title: '群れか船団か（協調を確かめる）',
    method: 'coordination test（協調の仮説の検証）・shared shocks',
    what: '協調しているなら起きるはずのことを確かめます。そろって止まった時刻の理由、受け箱の共有、同じ場所を別の名札が同時に調べたか。',
    run(w) {
      const k = F.coordinationChecks(w);
      const o = k.outage;
      const hm = (ms) => fmtUTC(ms).slice(11);
      const nodes = [
        table(['時間（UTC）', '船団の検査', 'フォームからの検査', 'API からの検査'], [
          [`停止の前 30 分`, num(o.fleetBefore), '–', '–'],
          [`${fmtUTC(o.from).slice(0, 10)} ${hm(o.from)}〜${hm(o.to)}`, num(o.fleetDuring), num(o.formScans), num(o.apiScans)],
          [`停止の後 30 分`, num(o.fleetAfter), '–', '–'],
        ], { label: '窓口の停止の前後', numCols: [1, 2, 3] }),
        table(['同じ場所', '名札 A', '名札 B', '始まりの差', '時間の重なり'], k.overlapPairs.examples.map((x) => [x.place, x.a, x.b, `${x.gapMin} 分`, x.disjoint ? 'なし' : 'あり']), { label: '同じ場所を調べた組' }),
      ];
      const fleet = k.verdict === 'fleet';
      return {
        nodes,
        data: { verdict: k.verdict, formScans: o.formScans, apiScans: o.apiScans, shared: k.sharedInboxes.length, pairs: `${k.overlapPairs.disjoint}/${k.overlapPairs.total}` },
        finding: `${hm(o.from)}〜${hm(o.to)} UTC に船団の検査が止まった。同じ時間、API からの検査は ${num(o.apiScans)} 件あり、フォームからは ${num(o.formScans)} 件。そろって止まったのは、窓口のフォームが止まったため（shared shock）。2 つの名札が使った受け箱は ${num(k.sharedInboxes.length)} 個。同じ場所を別の名札が 10 分以内に始めた ${num(k.overlapPairs.total)} 組のうち ${num(k.overlapPairs.disjoint)} 組は、時間が重ならない。${fleet ? '協調の証拠はなく、同じ仕組みから放たれた別々の実行（fleet）とみるのが自然。' : 'この記録からは、はっきりしない。'}`,
      };
    },
  },
];

function initFleet() {
  const lab = $('fleet');
  const list = $('fl-steps');
  const stat = $('fl-stat');
  const notes = new Array(STEPS.length).fill(null);
  let world = null;

  const stepEls = STEPS.map((s, i) => {
    const btn = h('button', { type: 'button', disabled: true, text: '調べる' });
    const out = h('div', { class: 'fl-out', 'aria-live': 'polite' });
    const li = h('li', { class: 'fl-step', 'data-step': String(i + 1) },
      h('div', { class: 'fl-head' },
        h('span', { class: 'fl-no', text: String(i + 1) }),
        h('span', { class: 'fl-title', text: s.title }, h('span', { class: 'fl-method', text: s.method })),
        btn,
        h('p', { class: 'fl-what', text: s.what })),
      out);
    btn.addEventListener('click', guard('fleet.step', () => runStep(i, 'button')));
    list.append(li);
    return { li, btn, out };
  });

  function renderNotes() {
    const ol = $('fl-notebook');
    const done = notes.map((n, i) => (n ? h('li', { value: String(i + 1), text: n }) : null)).filter(Boolean);
    ol.replaceChildren(...(done.length ? done : [h('li', { class: 'empty', text: '手順を調べると、ここに 1 行ずつ足されます。' })]));
  }
  function runStep(i, by) {
    if (!world) return;
    const t0 = performance.now();
    const r = STEPS[i].run(world);
    const e = stepEls[i];
    e.out.replaceChildren(...r.nodes, h('p', { class: 'fl-find', text: r.finding }));
    e.li.dataset.done = '1';
    for (const [k, v] of Object.entries(r.data)) e.li.dataset[k] = String(v);
    notes[i] = r.finding;
    renderNotes();
    const ms = Math.round(performance.now() - t0);
    log('fleet.step', { step: i + 1, by, seed: world.seed }, { ...r.data, ms });
    if (notes.every(Boolean)) lab.dataset.state = 'done';
  }

  $('fl-make').addEventListener('click', guard('fleet.make', () => {
    const v = Math.trunc(Number($('fl-seed').value));
    const seed = Number.isFinite(v) && v >= 1 && v <= 99999 ? v : 1;
    $('fl-seed').value = String(seed);
    const t0 = performance.now();
    world = F.generateWorld(seed);
    const ms = Math.round(performance.now() - t0);
    notes.fill(null);
    renderNotes();
    for (const e of stepEls) { e.out.replaceChildren(); delete e.li.dataset.done; e.btn.disabled = false; }
    for (const e of stepEls) for (const k of Object.keys(e.li.dataset)) if (k !== 'step') delete e.li.dataset[k];
    $('fl-all').disabled = false;
    $('fl-save').disabled = false;
    $('fl-n').textContent = num(world.scans.length);
    $('fl-head').replaceChildren(...table(['時刻（UTC）', '経路', 'URL', '状態', '題名'],
      world.scans.slice(0, 10).map((s) => [fmtUTC(s.at), s.via === 'form' ? 'フォーム' : 'API', { text: s.url.length > 110 ? `${s.url.slice(0, 110)}…` : s.url, cls: 'wrap', title: s.url }, String(s.status), s.title || '']),
      { label: '公開記録の先頭' }).firstChild.childNodes);
    $('fl-preview').hidden = false;
    stat.textContent = `種 ${seed}: 記録 ${num(world.scans.length)} 件・${fmtUTC(F.PERIOD.from).slice(0, 10)}〜${fmtUTC(F.PERIOD.to - 1).slice(0, 10)}`;
    lab.dataset.state = 'ready';
    lab.dataset.seed = String(seed);
    lab.dataset.scans = String(world.scans.length);
    log('fleet.make', { seed }, { scans: world.scans.length, inboxes: world.inboxes.length, ms });
  }));
  $('fl-all').addEventListener('click', guard('fleet.all', () => {
    for (let i = 0; i < STEPS.length; i++) runStep(i, 'all');
  }));
  $('fl-save').addEventListener('click', guard('fleet.save', () => {
    if (!world) return;
    const { truth, ...pub } = world;
    const body = JSON.stringify({ about: '練習用の架空の記録。ドメインは .example、IP は説明用に予約された範囲だけ。https://dikmri.github.io/ai-coding-notes/reports/nora-ai/', ...pub });
    download(`fleet-practice-seed${world.seed}.json`, new Blob([body], { type: 'application/json' }));
    log('fleet.save', { seed: world.seed }, { bytes: body.length });
  }));
}

// ---------------- 練習 2: 見えない文字

function initHidden() {
  const lab = $('hidden');
  const frame = $('hd-frame');
  const input = $('hd-input');
  const stat = $('hd-stat');
  let busy = false;

  async function run(src, html) {
    if (busy) return;
    if (!html.trim()) { stat.textContent = 'HTML が空です。'; log('hidden.scan', { src }, 'error: empty'); return; }
    if (html.length > LIMIT_CHARS) {
      stat.textContent = `大きすぎます（${num(html.length)} 字）。${num(LIMIT_CHARS)} 字までにしてください。`;
      log('hidden.scan', { src, chars: html.length }, 'error: too large');
      return;
    }
    busy = true;
    lab.dataset.state = 'busy';
    try {
      const t0 = performance.now();
      const san = sanitizeHtml(html);
      const doc = await loadIntoFrame(frame, san.html);
      const res = scanFrameDocument(doc);
      renderToolView($('hd-tool'), res.segs, REASON_LABELS);
      const reasons = REASON_ORDER.filter((r) => res.counts[r]);
      $('hd-table').replaceChildren(...table(['見えない理由', '文字', '場所'],
        res.items.map((it) => [it.reasons.map((r) => REASON_LABELS[r]).join(' / '), { text: it.text, cls: 'wrap' }, it.where]),
        { label: '見えない文字の一覧' }).firstChild.childNodes);
      const removed = san.removed.elements + san.removed.handlers + san.removed.urls;
      stat.textContent = `見えない文字 ${res.items.length} か所・理由 ${reasons.length} 種類${removed ? `・取り除いたもの ${removed} 個` : ''}${res.truncated ? `・先頭の ${num(res.nodes)} 個だけ調べた` : ''}`;
      lab.dataset.state = 'done';
      lab.dataset.count = String(res.items.length);
      lab.dataset.reasons = reasons.join(',');
      log('hidden.scan', { src, chars: html.length, removed: san.removed }, { items: res.items.length, reasons: reasons.join(','), nodes: res.nodes, truncated: res.truncated, ms: Math.round(performance.now() - t0) });
    } finally { busy = false; }
  }

  $('hd-sample').addEventListener('click', guard('hidden.sample', () => { input.value = sampleHtml(); return run('sample', input.value); }));
  $('hd-mine').addEventListener('click', guard('hidden.mine', () => {
    const d = document.querySelector('.hd-paste');
    if (!input.value.trim()) { d.open = true; input.focus(); stat.textContent = '「自分の HTML を貼る」を開いて、HTML を貼ってください。'; log('hidden.mine', {}, 'error: empty'); return; }
    return run('paste', input.value);
  }));
  // 初めの状態として、見本を 1 回調べておく（人の画面と道具が読む文字の違いが、開いてすぐ見えるように）
  input.value = sampleHtml();
  run('auto', input.value).catch(() => {});
}

// ---------------- 練習 3: アクセス記録

function initLogs() {
  const lab = $('logs');
  const stat = $('lg-stat');
  const prog = $('lg-prog');
  const outBox = $('lg-out');
  let last = null;
  let busy = false;

  const trapValue = () => {
    let v = $('lg-trap').value.trim();
    if (v && !v.startsWith('/')) v = `/${v}`;
    return v.replace(/^\/+/, '/');
  };

  async function analyze(stream, size, name, src) {
    if (busy) return;
    busy = true;
    lab.dataset.state = 'busy';
    const t0 = performance.now();
    const trap = trapValue();
    const an = createAnalyzer({ trap });
    let read = 0;
    prog.hidden = false;
    prog.value = 0;
    stat.textContent = `${name} を読んでいます…`;
    try {
      let s = stream.pipeThrough(new TransformStream({ transform(chunk, ctl) { read += chunk.byteLength; prog.value = size ? Math.min(1, read / size) : 0; ctl.enqueue(chunk); } }));
      if (/\.gz$/i.test(name)) s = s.pipeThrough(new DecompressionStream('gzip'));
      const reader = s.pipeThrough(new TextDecoderStream()).getReader();
      let carry = '';
      let n = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parts = (carry + value).split(/\r?\n/);
        carry = parts.pop();
        for (const p of parts) an.add(p);
        n += parts.length;
        if (n > 20000) { n = 0; stat.textContent = `${name} を読んでいます… ${pct(read, size)}`; await new Promise((r) => setTimeout(r, 0)); }
      }
      an.add(carry);
      const r = an.result();
      last = r;
      render(r, name);
      prog.value = 1;
      const ms = Math.round(performance.now() - t0);
      stat.textContent = `${name}: ${num(r.lines)} 行・足跡 ${num(r.footprints.reduce((a, f) => a + f.hits, 0))} 件・${ms < 1000 ? `${ms} ミリ秒` : `${(ms / 1000).toFixed(1)} 秒`}`;
      $('lg-csv').disabled = !r.footprints.length;
      lab.dataset.state = 'done';
      lab.dataset.lines = String(r.lines);
      lab.dataset.parsed = String(r.parsed);
      log('logs.analyze', { src, name, bytes: size, trap }, { lines: r.lines, parsed: r.parsed, skipped: r.skipped, kinds: r.kinds, footprints: Object.fromEntries(r.footprints.map((f) => [f.code, f.hits])), bursts: r.bursts.length, ms });
    } catch (e) {
      stat.textContent = `読めませんでした: ${e?.message || e}`;
      lab.dataset.state = 'error';
      log('logs.analyze', { src, name, bytes: size }, `error: ${String(e?.message || e)}`);
    } finally {
      busy = false;
      setTimeout(() => { prog.hidden = true; }, 600);
    }
  }

  function render(r, name) {
    const KIND = { ai: 'AI の会社の道具', search: '検索エンジン', script: '台本・自動の道具', browser: 'ブラウザー', unknown: '不明' };
    const sum = h('ul', { class: 'lg-sum' },
      h('li', null, '行 ', h('b', { text: num(r.lines) })),
      h('li', null, '読めた ', h('b', { text: num(r.parsed) })),
      h('li', null, '読めない ', h('b', { text: num(r.skipped) })),
      r.span ? h('li', { text: `${fmtUTC(r.span.first)} 〜 ${fmtUTC(r.span.last)} UTC` }) : null,
      ...Object.entries(KIND).map(([k, v]) => h('li', { 'data-kind': k }, `${v} `, h('b', { text: num(r.kinds[k]) }))));
    const parts = [h('p', { class: 'lab-cap', text: `${name} の集計` }), sum];
    const grid = h('div', { class: 'lg-grid' });
    grid.append(h('div', null, h('p', { class: 'lab-cap', text: '名乗り（User-Agent）ごと。ブラウザーと不明は除く' }),
      r.agents.length
        ? table(['名乗り', '種類', '回数', 'IP の数', '見たパス（例）'], r.agents.slice(0, 20).map((a) => [a.name, KIND[a.kind], num(a.hits), num(a.ips), { text: a.paths.map((p) => clip(p, 48)).join('\n'), cls: 'lines', title: a.paths.join('\n') }]), { label: '名乗りごとの回数', numCols: [2, 3] })
        : h('p', { class: 'small', text: '自動の道具の名乗りはありませんでした。' })));
    grid.firstChild.classList.add('wide');
    grid.append(h('div', null, h('p', { class: 'lab-cap', text: `同じ IP から ${r.settings.burstWindowSec} 秒に ${r.settings.burstMin} 回以上` }),
      r.bursts.length
        ? table(['IP', '最大の回数', '時刻（UTC）'], r.bursts.map((b) => [b.ip, num(b.max), fmtUTC(b.at)]), { label: '短い時間の集中', numCols: [1] })
        : h('p', { class: 'small', text: '短い時間の集中はありませんでした。' })));
    grid.append(h('div', null, h('p', { class: 'lab-cap', text: '回数の多い IP' }),
      table(['IP', '回数'], r.ips.map((x) => [x.ip, num(x.hits)]), { label: '回数の多い IP', numCols: [1] })));
    parts.push(grid);
    parts.push(h('p', { class: 'lab-cap', text: `足跡の型（罠のパス: ${r.trap.path || '指定なし'}）` }));
    parts.push(r.footprints.length
      ? table(['足跡の型', '回数', '最初の例（時刻 UTC・IP・パス）'], r.footprints.map((f) => [f.label, num(f.hits), { text: f.examples.slice(0, 2).map((e) => `${fmtUTC(e.time)}  ${e.ip}  ${e.method} ${clip(e.path, 110)}`).join('\n'), cls: 'lines' }]), { label: '足跡の型', numCols: [1] })
      : h('p', { class: 'small', text: '足跡の型に合う記録はありませんでした。' }));
    for (const k of Object.keys(outBox.dataset)) delete outBox.dataset[k];
    for (const f of r.footprints) outBox.dataset[`fp_${f.code.replace(/-/g, '_')}`] = String(f.hits);
    outBox.replaceChildren(...parts);
  }

  $('lg-file').addEventListener('change', guard('logs.file', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    log('logs.file', { name: f.name, bytes: f.size, type: f.type });
    return analyze(f.stream(), f.size, f.name, 'file').finally(() => { e.target.value = ''; });
  }));
  $('lg-sample').addEventListener('click', guard('logs.sample', () => {
    const blob = new Blob([sampleLog(1)], { type: 'text/plain' });
    return analyze(blob.stream(), blob.size, 'sample.log', 'sample');
  }));
  $('lg-csv').addEventListener('click', guard('logs.csv', () => {
    if (!last) return;
    const csv = toCSV(last);
    download('ashiato-footprints.csv', new Blob(['\uFEFF', csv], { type: 'text/csv' }));
    log('logs.csv', {}, { rows: csv.split('\n').length - 1 });
  }));
  $('lg-script').addEventListener('click', () => log('logs.script', { href: 'ashiato.mjs' }));

  // 罠の見本
  let snip = null;
  $('tp-make').addEventListener('click', guard('trap.make', () => {
    const path = trapValue();
    try {
      snip = trapSnippet(path);
      $('tp-html').textContent = snip.html;
      $('tp-robots').textContent = snip.robots;
      $('tp-stat').textContent = `罠のパス ${path} で作りました。`;
      $('tp-copy-html').disabled = false;
      $('tp-copy-robots').disabled = false;
      log('trap.make', { path }, 'ok');
    } catch (e) {
      snip = null;
      $('tp-stat').textContent = e.message;
      $('tp-copy-html').disabled = true;
      $('tp-copy-robots').disabled = true;
      log('trap.make', { path }, `error: ${e.message}`);
    }
  }));
  for (const [id, key] of [['tp-copy-html', 'html'], ['tp-copy-robots', 'robots']]) {
    $(id).addEventListener('click', guard('trap.copy', async () => {
      if (!snip) return;
      try {
        await navigator.clipboard.writeText(snip[key]);
        $('tp-stat').textContent = key === 'html' ? 'HTML を写しました。' : 'robots.txt の行を写しました。';
        log('trap.copy', { key }, 'ok');
      } catch (e) {
        $('tp-stat').textContent = '写せませんでした。枠の中の文字を選んで写してください。';
        log('trap.copy', { key }, `error: ${e?.message || e}`);
      }
    }));
  }
}

// ---------------- 始める

for (const [name, fn] of [['terms', initTerms], ['fleet', initFleet], ['hidden', initHidden], ['logs', initLogs]]) {
  try { fn(); } catch (e) { log(`init.${name}`, {}, `exception: ${String(e?.stack || e).slice(0, 400)}`); }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (a && /^https?:/.test(a.href) && new URL(a.href).origin !== location.origin) log('link.open', { href: a.href.slice(0, 200) });
});
log('page.ready', { path: location.pathname, w: innerWidth, h: innerHeight });
