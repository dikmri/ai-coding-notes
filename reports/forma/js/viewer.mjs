// Forma と Blender の見本を左右に並べて回す表示部品。
// 見本を選ぶ・並べ方を選ぶ・再生と停止・最初から・寄る／引く・向きを戻す・ページいっぱい・全画面。
// 計器: 組み立ての時間・台本の行数・試行（成功と失敗の数）・三角形の数・glb の大きさ・部品と骨、動きの値、描く速さ。
// URL の ?sample=fish&view=both&t=1.2&paused=1&fit=1 で、開いたときの見本・並べ方・時刻・ページいっぱいを決められる（撮影の台本が使う）。
import { loadGlb, sampleAnimation, updateWorld } from './glb.mjs';
import { Renderer } from './render.mjs';
import { poseForma } from './rigs.mjs';
import { log, logFile, watchErrors } from './log.mjs';

watchErrors();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fmtInt = (n) => Math.round(n).toLocaleString('ja-JP');
const fmtBytes = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(2)} MB` : `${Math.round(b / 1e3)} KB`);
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

const root = $('#fv');
const canvas = $('#fv-canvas');
const status = $('#fv-status');
const q = new URLSearchParams(location.search);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  sample: q.get('sample') || 'fan',
  view: q.get('view') || 'both',
  playing: q.get('paused') ? false : !reduce,
  t: Number(q.get('t')) || 0,
  yaw: -30, pitch: 12, zoom: 1,
  visible: true,
};
const cache = new Map();
let summary = null, renderer = null, current = null, last = performance.now();
const frameMs = new Float32Array(120);
let frameIx = 0, statT = 0, statFrames = 0, fps = 0;

function setStatus(text) { status.textContent = text; }

async function loadSample(id) {
  if (cache.has(id)) return cache.get(id);
  const s = summary.samples.find((x) => x.id === id);
  const t0 = performance.now();
  let bytes = 0;
  const one = async (file, srgb) => {
    const t1 = performance.now();
    try {
      const model = await loadGlb(`models/${file}`, (b) => { bytes += b; setStatus(`${s.name} を読んでいます（${fmtBytes(bytes)}）`); });
      updateWorld(model);
      log('glb.load', { file }, `ok ${model.bytes}B ${Math.round(performance.now() - t1)}ms`);
      return { name: file.replace(/^.*-forma-|\.glb$/g, ''), model, gpu: renderer.upload(model, { srgb }) };
    } catch (err) {
      log('glb.load', { file }, `error ${err.message}`);
      throw err;
    }
  };
  const p = (async () => {
    const forma = await Promise.all(s.tools.forma.files.map((f) => one(f.file, true)));
    const [blender] = await Promise.all(s.tools.blender.files.map((f) => one(f.file, false)));
    const all = [...forma.map((x) => x.model), blender.model];
    const b = Renderer.bounds(all);
    const entry = { s, forma, blender, bounds: b };
    log('sample.load', { sample: id }, `ok ${bytes}B ${Math.round(performance.now() - t0)}ms`);
    return entry;
  })();
  cache.set(id, p);
  p.catch(() => cache.delete(id));
  return p;
}

function camera(b, aspect) {
  const c = [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2];
  const r = Math.hypot(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]) / 2;
  const fov = (34 * Math.PI) / 180;
  const fit = aspect < 1 ? 1 / aspect : 1;
  const dist = (r / Math.sin(fov / 2)) * 0.92 * fit / state.zoom;
  const y = (state.yaw * Math.PI) / 180, p = (state.pitch * Math.PI) / 180;
  const eye = [c[0] + Math.sin(y) * Math.cos(p) * dist, c[1] + Math.sin(p) * dist, c[2] + Math.cos(y) * Math.cos(p) * dist];
  return { eye, target: c, fov };
}

function floorOf(b) {
  const size = Math.max(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2], b.hi[1] - b.lo[1]) * 1.6;
  // 1 マスの幅は 1・2・5 × 10 のべき乗から、床の幅の 1/12 に近いものを選ぶ
  const raw = size / 12, e = 10 ** Math.floor(Math.log10(raw)), k = raw / e;
  const step = (k >= 5 ? 5 : k >= 2 ? 2 : 1) * e;
  return { y: b.lo[1] - size * 0.002, center: [(b.lo[0] + b.hi[0]) / 2, 0, (b.lo[2] + b.hi[2]) / 2], size, step };
}
const fmtLen = (m) => (m >= 1 ? `${+m.toFixed(2)} m` : `${+(m * 100).toFixed(1)} cm`);

function pose(entry, t) {
  const fp = poseForma(entry.s.id, t);
  for (const part of entry.forma) {
    updateWorld(part.model, fp.parts[part.name] || undefined);
  }
  sampleAnimation(entry.blender.model, t);
  updateWorld(entry.blender.model);
  return fp.values;
}

function meterRow(label, value, ratio, scaleText) {
  return `<div class="fv-row"><dt>${label}</dt><dd><span class="fv-val">${value}</span><span class="fv-bar" style="--r:${Math.max(0.01, Math.min(1, ratio)).toFixed(3)}" aria-hidden="true"></span><span class="fv-scale">${scaleText}</span></dd></div>`;
}

function renderMeters(entry) {
  const max = (k) => Math.max(...summary.samples.flatMap((s) => Object.values(s.tools).map((t) => t[k] || 0)));
  const mm = { make: max('make_ms'), lines: max('script_lines'), tris: max('tris'), bytes: max('glb_bytes') };
  for (const tool of ['forma', 'blender']) {
    const t = entry.s.tools[tool];
    const leds = t.attempts.map((a, i) => `<span class="fv-led ${a.ok ? 'is-ok' : 'is-ng'}" title="${i + 1} 回目: ${a.ok ? '成功' : '失敗'}（${a.note}）"></span>`).join('');
    const okN = t.attempts.filter((a) => a.ok).length;
    $(`#fv-meter-${tool} dl`).innerHTML = [
      meterRow('組み立て', fmtMs(t.make_ms), t.make_ms / mm.make, `0〜${fmtMs(mm.make)}`),
      meterRow('台本', `${t.script_lines} 行`, t.script_lines / mm.lines, `0〜${mm.lines} 行`),
      `<div class="fv-row"><dt>試行</dt><dd><span class="fv-val">${t.first_ok} 回目に成功</span><span class="fv-leds" role="img" aria-label="${t.attempts.length} 回のうち成功 ${okN} 回、失敗 ${t.attempts.length - okN} 回">${leds}</span><span class="fv-scale">● 成功 ○ 失敗</span></dd></div>`,
      meterRow('三角形', fmtInt(t.tris), t.tris / mm.tris, `0〜${fmtInt(mm.tris)}`),
      meterRow('glb', fmtBytes(t.glb_bytes), t.glb_bytes / mm.bytes, `0〜${fmtBytes(mm.bytes)}`),
      `<div class="fv-row"><dt>部品・骨</dt><dd><span class="fv-val">${t.parts} 個 ・ 骨 ${t.bones} 本</span><span class="fv-scale">${tool === 'forma' ? '動き: ページの JS で部品を回す' : '動き: glb の骨とキーフレーム'}</span></dd></div>`,
    ].join('');
  }
}

function renderLive(values, stats) {
  $('#fv-live-forma').textContent = Object.entries(values).map(([k, v]) => `${k} ${v}`).join('  ');
  const period = current?.s.period || 1;
  const frame = Math.floor((state.t % period) * 30) + 1;
  $('#fv-live-blender').textContent = `コマ ${String(frame).padStart(3, '0')} / ${period * 30 + 1}`;
  const meter = $('#fv-clock');
  meter.value = (state.t % period) / period;
  $('#fv-clock-text').textContent = `${(state.t % period).toFixed(2)} / ${period.toFixed(2)} s`;
  $('#fv-perf').textContent = `${fps.toFixed(0)} fps ・ 描く命令 ${stats.calls} 回 ・ 三角形 ${fmtInt(stats.tris)}`;
}

function drawGraph() {
  const g = $('#fv-graph');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(g.clientWidth * dpr), h = Math.round(g.clientHeight * dpr);
  if (!w || !h) return;
  if (g.width !== w || g.height !== h) { g.width = w; g.height = h; }
  const c = g.getContext('2d');
  c.clearRect(0, 0, w, h);
  c.strokeStyle = '#1f2a33';
  c.lineWidth = 1;
  for (const ms of [16.7, 33.3]) { const y = h - (ms / 50) * h; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  c.strokeStyle = '#7fd1c3';
  c.lineWidth = 1.5 * dpr;
  c.beginPath();
  for (let i = 0; i < frameMs.length; i++) {
    const v = frameMs[(frameIx + i) % frameMs.length];
    const x = (i / (frameMs.length - 1)) * w, y = h - Math.min(1, v / 50) * h;
    if (i) c.lineTo(x, y); else c.moveTo(x, y);
  }
  c.stroke();
}

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!state.visible || !current) return;
  if (state.playing) state.t += dt;
  frameMs[frameIx] = dt * 1000; frameIx = (frameIx + 1) % frameMs.length;
  statFrames++; statT += dt;
  if (statT >= 1) { fps = statFrames / statT; statFrames = 0; statT = 0; }
  const values = pose(current, state.t);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const views = [];
  const both = state.view === 'both';
  const aspect = (both ? W / 2 : W) / Math.max(1, H);
  const cam = camera(current.bounds, aspect), floor = floorOf(current.bounds);
  if (both || state.view === 'forma') views.push({ rect: [0, 0, both ? 0.5 : 1, 1], cam, floor, items: current.forma });
  if (both || state.view === 'blender') views.push({ rect: [both ? 0.5 : 0, 0, both ? 0.5 : 1, 1], cam, floor, items: [current.blender] });
  const stats = renderer.frame(views);
  renderLive(values, stats);
  drawGraph();
  if ((now / 1000) % 10 < dt && state.playing) log('stats', { sample: state.sample, view: state.view }, { fps: Math.round(fps), calls: stats.calls, tris: stats.tris });
}

async function select(id, via) {
  state.sample = id;
  $$('.fv-samples button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sample === id)));
  const s = summary.samples.find((x) => x.id === id);
  $('#fv-title').textContent = `${s.kind}: ${s.name}`;
  log('ui.sample', { sample: id, via });
  try {
    const entry = await loadSample(id);
    if (state.sample !== id) return;
    current = entry;
    state.t = via === 'url' ? state.t : 0;
    renderMeters(entry);
    $('#fv-grid').textContent = `床の 1 マス ${fmtLen(floorOf(entry.bounds).step)}`;
    canvas.setAttribute('aria-label', `${s.kind}「${s.name}」の 3D の模型。左が Forma、右が Blender で作った物で、同じ動きをする。絵の上でつかんで動かすと回る。`);
    setStatus(`${s.kind}「${s.name}」を表示しています。左が Forma、右が Blender です。`);
    root.dataset.ready = id;
  } catch (err) {
    setStatus(`読み込めませんでした: ${err.message}`);
  }
}

function setView(v, via) {
  state.view = v;
  root.dataset.view = v;
  $$('.fv-views button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  log('ui.view', { view: v, via });
}

function setPlaying(on, via) {
  state.playing = on;
  const b = $('#fv-play');
  b.textContent = on ? '止める' : '再生';
  log('ui.play', { on, via, t: +state.t.toFixed(2) });
}

function setFit(on, via) {
  if (on === root.classList.contains('is-fit')) return;
  root.classList.toggle('is-fit', on);
  document.documentElement.classList.toggle('fv-fit-open', on);
  $('#fv-fit').setAttribute('aria-pressed', String(on));
  if (on) root.scrollIntoView({ block: 'start' });
  log('ui.fit', { on, via });
}

async function init() {
  try {
    renderer = new Renderer(canvas);
  } catch (err) {
    setStatus(`3D を表示できません: ${err.message}。下の静止画で両方の絵を見られます。`);
    log('init', { webgl2: false }, `error ${err.message}`);
    return;
  }
  try {
    summary = await (await fetch('data/summary.json')).json();
  } catch (err) {
    setStatus(`数字の表を読めませんでした: ${err.message}`);
    log('init.summary', {}, `error ${err.message}`);
    return;
  }
  log('init', { webgl2: true, dpr: devicePixelRatio, w: canvas.clientWidth, h: canvas.clientHeight, logFile, reduce, query: location.search });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); log('gl.lost', {}, 'error context lost'); setStatus('描画が止まりました。ページを読み直してください。'); });

  $$('.fv-samples button').forEach((b) => b.addEventListener('click', () => select(b.dataset.sample, 'button')));
  $$('.fv-views button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view, 'button')));
  $('#fv-play').addEventListener('click', () => setPlaying(!state.playing, 'button'));
  $('#fv-restart').addEventListener('click', () => { state.t = 0; log('ui.restart', { sample: state.sample }); });
  const zoom = (k, via) => { state.zoom = Math.min(6, Math.max(0.4, state.zoom * k)); log('ui.zoom', { zoom: +state.zoom.toFixed(2), via }); };
  $('#fv-in').addEventListener('click', () => zoom(1.25, 'button'));
  $('#fv-out').addEventListener('click', () => zoom(0.8, 'button'));
  $('#fv-home').addEventListener('click', () => { state.yaw = -30; state.pitch = 12; state.zoom = 1; log('ui.home', {}); });
  $('#fv-fit').addEventListener('click', () => setFit(!root.classList.contains('is-fit'), 'button'));
  const fs = $('#fv-fs');
  if (document.fullscreenEnabled && root.requestFullscreen) {
    fs.hidden = false;
    fs.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else { setFit(false, 'fullscreen'); await root.requestFullscreen({ navigationUI: 'hide' }); }
      } catch (err) { log('ui.fullscreen', {}, `error ${err.message}`); }
    });
    document.addEventListener('fullscreenchange', () => {
      const on = document.fullscreenElement === root;
      fs.setAttribute('aria-pressed', String(on));
      log('ui.fullscreen', { on });
    });
  } else log('ui.fullscreen.unsupported', {});
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('is-fit')) setFit(false, 'escape'); });

  // 回す: 絵の上でつかんで動かす。矢印のキーでも回せる
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: state.yaw, pitch: state.pitch }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    state.yaw = drag.yaw - (e.clientX - drag.x) * 0.4;
    state.pitch = Math.min(80, Math.max(-20, drag.pitch + (e.clientY - drag.y) * 0.3));
  });
  const end = () => { if (drag) log('ui.orbit', { yaw: Math.round(state.yaw), pitch: Math.round(state.pitch) }); drag = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => {
    if (!root.classList.contains('is-fit') && document.fullscreenElement !== root) return; // 記事の中ではページを送る
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, 'wheel');
  }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
    if (k) { e.preventDefault(); state.yaw += k[0]; state.pitch = Math.min(80, Math.max(-20, state.pitch + k[1])); log('ui.orbit', { key: e.key, yaw: Math.round(state.yaw), pitch: Math.round(state.pitch) }); }
    else if (e.key === '+' || e.key === '=') zoom(1.25, 'key');
    else if (e.key === '-') zoom(0.8, 'key');
  });

  // 画面の外にあるときは描かない
  new IntersectionObserver(([en]) => { state.visible = en.isIntersecting; }, { threshold: 0 }).observe(canvas);

  setView(['both', 'forma', 'blender'].includes(state.view) ? state.view : 'both', 'init');
  setPlaying(state.playing, reduce ? 'reduced-motion' : 'init');
  await select(summary.samples.some((s) => s.id === state.sample) ? state.sample : 'fan', q.get('sample') ? 'url' : 'init');
  if (q.get('fit') === '1') setFit(true, 'url');
  requestAnimationFrame(tick);
}

init();
