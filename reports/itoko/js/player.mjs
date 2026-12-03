// 再生プレーヤー（レポートの中と、プレーヤーだけのページで共通）。
// ・声（12 本・1.2 MB）と曲（Suno、2.0 MB）は「再生」を押したときに初めて読み、Web Audio の時計で鳴らす。絵は同じ時計の時刻で描く
// ・曲は、声が鳴る間だけ音量を下げる（mix.mjs の折れ線）
// ・「ページいっぱい」（ブラウザの窓いっぱい）と「全画面」（モニター全体）に切り替えられる。字幕は出す・消すを選べる
// ・?capture=1 では音を鳴らさず、window.__itoko.renderAt(t) で 1 コマずつ描けるようにする（確かめの道具用）。?t=秒 で始める位置
import { loadAll, fmtTime, fmtTimeJa, NAMES } from './data.mjs';
import { createRenderer } from './render.mjs';
import { voiceAt } from './track.mjs';
import { duckCurve, gainAt } from './mix.mjs';
import { wrapSub, SUB_PHRASES, subPlain, subParts } from './subs.mjs';

// 曲: 0 秒から鳴らす。ふだんは声より約 7 dB 下、声の間は約 15 dB 下（曲と声はどちらも約 -16 LUFS）
const MUSIC = { file: 'bgm-s7.m4a', base: 0.45, duck: 0.17, attack: 0.5, release: 1.2 };
import { log, watchErrors, logFile } from './log.mjs';

const base = new URL('../', import.meta.url).href;
const params = new URLSearchParams(location.search);
const capture = params.has('capture');
const root = document.getElementById('player');
const standalone = root.hasAttribute('data-standalone');
const canvas = document.getElementById('stage');
const subEl = document.getElementById('sub');
const statusEl = document.getElementById('status');
const setStatus = (s) => { if (statusEl) statusEl.textContent = s; };

watchErrors();
log('load', { capture, standalone, logFile, ua: navigator.userAgent.slice(0, 120), dpr: devicePixelRatio, viewport: `${innerWidth}x${innerHeight}` });

let A = null, R = null;
const ready = (async () => {
  const t0 = performance.now();
  try {
    A = await loadAll(base, (step, ms) => { setStatus(`データを読んでいます…（${step}）`); log('data.step', { step, ms: Math.round(ms) }); });
    R = createRenderer(canvas, A, { log, capture });
    const info = await R.ready;
    log('data', { duration: +A.duration.toFixed(2), cuts: R.cuts.length, voices: A.track.voices.length, ms: Math.round(performance.now() - t0), ...info });
    fillTranscript();
    return R;
  } catch (err) {
    log('error.data', { msg: String(err?.stack || err).slice(0, 600) }, `error ${err.message}`);
    setStatus(/WebGL2/.test(err.message) ? 'このブラウザは WebGL2 が使えないため、再生できません。' : 'データを読めませんでした。ページを読み直してください。');
    throw err;
  }
})();

// セリフの全文（書き起こし）
function fillTranscript() {
  const ol = document.getElementById('script');
  if (!ol || ol.childElementCount) return;
  for (const v of A.track.voices) {
    const li = document.createElement('li');
    const tm = document.createElement('span'); tm.className = 'it-tm'; tm.textContent = fmtTime(v.at);
    const who = document.createElement('span'); who.className = 'it-who'; who.textContent = NAMES[v.who] || v.who;
    li.append(tm, who, document.createTextNode(v.text));
    ol.append(li);
  }
}

// 描く大きさ: 表示の幅 × 画素の細かさ（1.5 倍まで、横 1920 まで）。16:9
function backing() {
  const r = canvas.getBoundingClientRect();
  const w = Math.max(320, Math.min(1920, Math.round(r.width * Math.min(1.5, devicePixelRatio || 1))));
  return { width: w, height: Math.round(w * 9 / 16) };
}
let subOn = true, lastSub = '', lastSubW = 0;
// 字幕を行に分けて入れる。いったん文を入れて実際の字の大きさと幅を読み、1 行の字数を出してから、
// subs.mjs の文節の区切りで折る（区切りが無い台詞は、ブラウザの折り返しに任せる）。
// 振り仮名の印 {漢字|かな} は <ruby> にする
const subLine = (l) => subParts(l).map((p) => {
  if (p.text !== undefined) return p.text;
  const r = document.createElement('ruby');
  const rt = document.createElement('rt');
  rt.textContent = p.rt;
  r.append(p.base, rt);
  return r;
});
function setSub(v, text) {
  subEl.dataset.who = v ? v.voice.who : '';
  if (!text) { subEl.replaceChildren(); return; }
  subEl.textContent = text;
  const cs = getComputedStyle(subEl);
  const fs = parseFloat(cs.fontSize), ls = parseFloat(cs.letterSpacing) || 0;
  const maxChars = Math.floor((subEl.clientWidth + ls) / (fs + ls));
  const phr = SUB_PHRASES[v.voice.name];
  const lines = phr && subPlain(phr) === text ? wrapSub(phr, maxChars) : [text];
  subEl.replaceChildren(...lines.flatMap((l, i) => (i ? [document.createElement('br'), ...subLine(l)] : subLine(l))));
  log('sub', { name: v.voice.name, maxChars, lines: lines.length, ruby: lines.reduce((n, l) => n + subParts(l).filter((p) => p.rt).length, 0) });
}
function frameAt(t, dt, still = false, test = null) {
  const size = backing();
  if (canvas.width !== size.width || canvas.height !== size.height) { canvas.width = size.width; canvas.height = size.height; }
  const info = R.render(t, dt, { ...size, still, test });
  // 字幕: セリフの少し前から、言い終えて少しあとまで。画面の幅が変わったら折り直す
  const v = voiceAt(A.track.voices.map((x) => ({ ...x, at: x.at - 0.1, len: x.len + 0.5 })), t);
  const text = subOn && v ? v.voice.text : '';
  const w = text ? subEl.parentElement.clientWidth : 0;
  if (text !== lastSub || w !== lastSubW) {
    setSub(v, text);
    lastSub = text; lastSubW = w;
  }
  return info;
}

// ------------------------------------------------------------------ 確かめの道具用
if (capture) {
  document.documentElement.classList.add('capture');
  window.__itoko = {
    ready: ready.then(() => ({ duration: R.duration, cuts: R.cuts })),
    renderAt(t, dt = 0, test = null) { return frameAt(t, dt, false, test); },   // test: 顔の寄りと表情を決めて描く（render.mjs の render を見る）
  };
} else {
  setupPlayer();
}

// ------------------------------------------------------------------ 再生プレーヤー
function setupPlayer() {
  const playBtn = document.getElementById('play');
  const restartBtn = document.getElementById('restart');
  const prevBtn = document.getElementById('prev');
  const nextBtn = document.getElementById('next');
  const subBtn = document.getElementById('subs');
  const fitBtn = document.getElementById('fit');
  const fsBtn = document.getElementById('fullscreen');
  const seek = document.getElementById('seek');
  const vol = document.getElementById('volume');
  const timeEl = document.getElementById('time');
  const cutEl = document.getElementById('cut');
  const toolbar = root.querySelector('[role="toolbar"]');
  let actx = null, gain = null, srcs = [], bufs = null, loading = null;
  let musicBuf = null, musicGain = null, musicCurve = null;
  let playing = false, offset = Math.max(0, Number(params.get('t')) || 0), startAt = 0, perfStart = 0;
  let raf = 0, visible = true, lastDrawT = null, lastCut = '';
  let perf = { frames: 0, worst: 0, since: performance.now(), last: 0 };

  const syncSlider = (el) => { el.style.setProperty('--control-value', el.value); el.style.setProperty('--attr-min', el.min || 0); el.style.setProperty('--attr-max', el.max || 100); };
  syncSlider(vol);
  const mode = () => (document.fullscreenElement === root ? 'fullscreen' : root.classList.contains('is-fit') && !standalone ? 'fit' : 'inline');
  const layoutLog = (event) => {
    const se = document.scrollingElement, r = canvas.getBoundingClientRect();
    log(event, { mode: mode(), viewport: `${innerWidth}x${innerHeight}`, scroll: `${se.scrollWidth}x${se.scrollHeight}`, canvas: `${Math.round(r.width)}x${Math.round(r.height)}`, backing: `${canvas.width}x${canvas.height}` });
  };

  // ツールバーの中は、矢印キーでボタンを移る（focusgroup が使えないブラウザでは tabindex を回す）
  if (toolbar && !('focusgroup' in HTMLElement.prototype) && !('focusGroup' in HTMLElement.prototype)) {
    const items = () => [...toolbar.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled);
    const setCurrent = (el) => { for (const b of toolbar.querySelectorAll('button')) b.tabIndex = b === el ? 0 : -1; };
    setCurrent(items()[0]);
    toolbar.addEventListener('focusin', (e) => { if (e.target.matches('button')) setCurrent(e.target); });
    toolbar.addEventListener('keydown', (e) => {
      const list = items(), i = list.indexOf(document.activeElement);
      if (i < 0) return;
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % list.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + list.length) % list.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = list.length - 1;
      if (j === null) return;
      e.preventDefault(); e.stopPropagation();
      setCurrent(list[j]); list[j].focus();
    });
    // 隠れていたボタンが出たり、使えるようになったりしたら、回す先を選び直す
    const fix = () => { const list = items(); if (!list.some((b) => b.tabIndex === 0)) setCurrent(list[0]); };
    new MutationObserver(fix).observe(toolbar, { attributes: true, subtree: true, attributeFilter: ['hidden', 'disabled'] });
  }

  ready.then(() => {
    seek.max = String(R.duration.toFixed(2));
    syncSlider(seek);
    for (const b of [playBtn, restartBtn, prevBtn, nextBtn]) b.disabled = false;
    seek.disabled = false;
    setStatus('');
    draw(offset, 0);
    layoutLog('layout');
  }).catch(() => {});

  // プレーヤーが画面の外にあるあいだは描かない（声は鳴らし続ける）
  if ('IntersectionObserver' in window && !standalone) {
    new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting;
      if (visible !== was) { log('visible', { visible, pos: +position().toFixed(2), playing }); if (visible) requestDraw(); }
    }, { rootMargin: '100px 0px' }).observe(root);
  }

  // 声: 12 本を読んで解く（再生を押すまで読まない）
  function loadVoices() {
    if (loading) return loading;
    loading = (async () => {
      const t0 = performance.now();
      setStatus('声と曲を読んでいます…');
      const out = {};
      let bytes = 0;
      // 曲は読めなくても、声だけで再生を続ける
      const music = (async () => {
        try {
          const res = await fetch(`${base}media/${MUSIC.file}`);
          if (!res.ok) throw new Error(`${MUSIC.file} ${res.status}`);
          const ab = await res.arrayBuffer();
          const size = ab.byteLength;   // decodeAudioData のあとは中身が空になる
          musicBuf = await actx.decodeAudioData(ab);
          musicCurve = duckCurve(A.track.voices, MUSIC);
          log('music.decode', { bytes: size, duration: +musicBuf.duration.toFixed(2), curvePoints: musicCurve.length, ms: Math.round(performance.now() - t0) });
        } catch (err) {
          log('error.music', { msg: String(err) }, `error ${err.message}`);
        }
      })();
      await Promise.all(A.track.voices.map(async (v) => {
        const res = await fetch(`${base}media/${v.name}.m4a`);
        if (!res.ok) throw new Error(`${v.name}.m4a ${res.status}`);
        const ab = await res.arrayBuffer(); bytes += ab.byteLength;
        out[v.name] = await actx.decodeAudioData(ab);
      }));
      await music;
      bufs = out;
      log('voices.decode', { count: Object.keys(out).length, bytes, sampleRate: actx.sampleRate, ms: Math.round(performance.now() - t0) });
      setStatus('');
      return out;
    })().catch((err) => {
      log('error.voices', { msg: String(err) }, `error ${err.message}`);
      setStatus('声を読めませんでした。声なしで再生します。');
      loading = null;
      return null;
    });
    return loading;
  }

  // いま見えている・聞こえている時刻（出力の遅れを差し引く）
  function position() {
    if (!playing) return offset;
    if (!actx) return offset + (performance.now() - perfStart) / 1000;
    let now = actx.currentTime;
    if (actx.getOutputTimestamp) {
      const ts = actx.getOutputTimestamp();
      if (ts.contextTime > 0) now = ts.contextTime; else now -= actx.outputLatency || 0;
    } else now -= actx.outputLatency || 0;
    return Math.max(0, now - startAt);
  }
  function stopVoices() { for (const s of srcs) { try { s.stop(); } catch { /* 鳴り終わっている */ } } srcs = []; }
  function startVoices(from) {
    stopVoices();
    if (!bufs || !actx) return;
    const now = actx.currentTime;
    for (const v of A.track.voices) {
      const b = bufs[v.name];
      if (!b || v.at + b.duration <= from) continue;
      const s = actx.createBufferSource(); s.buffer = b; s.connect(gain);
      if (v.at >= from) s.start(startAt + v.at); else s.start(now, from - v.at);
      srcs.push(s);
    }
    // 曲: その時刻から鳴らし、声の間だけ音量を下げる折れ線を、その時刻から先だけ当てる
    if (musicBuf && musicGain && from < musicBuf.duration) {
      const g = musicGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(gainAt(musicCurve, from), now);
      for (const [t, v] of musicCurve) if (t > from) g.linearRampToValueAtTime(v, startAt + t);
      const s = actx.createBufferSource(); s.buffer = musicBuf; s.connect(musicGain);
      s.start(now, from);
      srcs.push(s);
    }
  }

  async function play(via) {
    await ready;
    if (!actx) {
      try { actx = new AudioContext({ latencyHint: 'playback' }); } catch (err) { log('error.audio', { msg: String(err) }, `error ${err.message}`); }
    }
    if (actx) {
      if (actx.state === 'suspended') await actx.resume();
      if (!gain) { gain = actx.createGain(); gain.gain.value = Number(vol.value) / 100; gain.connect(actx.destination); }
      if (!musicGain) { musicGain = actx.createGain(); musicGain.gain.value = MUSIC.base; musicGain.connect(gain); }
      if (!bufs) { playBtn.disabled = true; try { await loadVoices(); } finally { playBtn.disabled = false; } }
    }
    if (offset >= R.duration - 0.05) offset = 0;
    if (actx) startAt = actx.currentTime - offset; else perfStart = performance.now();
    playing = true;
    startVoices(offset);
    perf = { frames: 0, worst: 0, since: performance.now(), last: 0 };
    log('play', { pos: +offset.toFixed(2), via, mode: mode(), state: actx?.state ?? 'none', outputLatency: actx?.outputLatency ?? null, voices: bufs ? Object.keys(bufs).length : 0, music: !!musicBuf });
    updateButtons();
    loop();
  }
  function pause(via) {
    if (!playing) return;
    offset = position();
    playing = false;
    stopVoices();
    log('pause', { pos: +offset.toFixed(2), via });
    updateButtons();
    requestDraw();
  }
  async function seekTo(t, via) {
    const from = position(), was = playing;
    if (playing) { playing = false; stopVoices(); }
    offset = Math.max(0, Math.min(t, R.duration - 0.01));
    log('seek', { from: +from.toFixed(2), to: +offset.toFixed(2), via, wasPlaying: was });
    if (was) await play('seek'); else { lastDrawT = null; requestDraw(); }
  }
  const cutAtTime = (t) => { let i = 0; while (i + 1 < R.cuts.length && R.cuts[i + 1].start <= t + 1e-6) i++; return i; };
  function stepCut(dir, via) {
    const t = position(), i = cutAtTime(t);
    // 前へ: カットの始まりから 1 秒以内なら 1 つ前のカットへ、それより後ならこのカットの始まりへ
    const j = dir > 0 ? Math.min(R.cuts.length - 1, i + 1) : (t - R.cuts[i].start < 1 ? Math.max(0, i - 1) : i);
    log('cut.step', { dir, from: R.cuts[i].id, to: R.cuts[j].id, via });
    seekTo(R.cuts[j].start + 0.001, via);
  }
  function updateButtons() { playBtn.textContent = playing ? '一時停止' : '再生'; }
  function updateTexts(t, info) {
    const tt = Math.min(t, R.duration);
    timeEl.textContent = `${fmtTime(tt)} / ${fmtTime(R.duration)}`;
    if (document.activeElement !== seek) { seek.value = String(tt.toFixed(2)); syncSlider(seek); }
    seek.setAttribute('aria-valuetext', `${fmtTimeJa(tt)} / ${fmtTimeJa(R.duration)}`);
    const i = cutAtTime(tt), id = R.cuts[i].id;
    if (id !== lastCut) {
      cutEl.textContent = `カット ${id}（${i + 1}/${R.cuts.length}）`;
      if (playing) log('cut', { id, pos: +tt.toFixed(2), info });
      lastCut = id;
    }
  }

  function draw(t, dt) {
    if (!R) return;
    const info = visible ? frameAt(t, dt, !playing) : null;
    updateTexts(t, info);
    return info;
  }
  function frame(now) {
    raf = 0;
    const t = position();
    const dt = lastDrawT == null ? 0 : Math.max(0, Math.min(0.1, t - lastDrawT));
    lastDrawT = t;
    const t0 = performance.now();
    try { draw(t, playing ? dt : 0); } catch (err) { log('exception.render', { msg: String(err?.stack || err).slice(0, 600), pos: +t.toFixed(2) }, 'exception'); playing = false; stopVoices(); updateButtons(); throw err; }
    if (playing) {
      const ft = performance.now() - t0, gap = perf.last ? now - perf.last : 0;
      perf.last = now; perf.frames++; perf.worst = Math.max(perf.worst, gap); perf.cpu = Math.max(perf.cpu || 0, ft);
      if (now - perf.since > 10000) {
        log('perf', { fps: +((perf.frames * 1000) / (now - perf.since)).toFixed(1), worstMs: Math.round(perf.worst), cpuMs: +perf.cpu.toFixed(1), pos: +t.toFixed(1), mode: mode(), backing: `${canvas.width}x${canvas.height}`, visible, musicGain: musicGain ? +musicGain.gain.value.toFixed(3) : null, musicExpect: musicCurve ? +gainAt(musicCurve, t).toFixed(3) : null });
        perf = { frames: 0, worst: 0, since: now, last: now };
      }
      if (t >= R.duration) {
        playing = false; offset = R.duration; stopVoices();
        log('ended', { pos: +t.toFixed(2) });
        updateButtons();
        loop();   // 終わったあとは、止めた絵を描き直す（終わりの暗転は残るので真っ黒のまま）
      } else loop();
    } else perf.last = 0;
  }
  function loop() { if (!raf && R) raf = requestAnimationFrame(frame); }
  function requestDraw() { loop(); }

  // ---------------- ページいっぱい・全画面
  let inerted = [];
  function setFit(on, via) {
    if (standalone || !fitBtn) return;
    if (on === root.classList.contains('is-fit')) return;
    root.classList.toggle('is-fit', on);
    document.documentElement.classList.toggle('wp-fit-open', on);
    fitBtn.setAttribute('aria-pressed', String(on));
    // 窓いっぱいのあいだは、後ろのページを操作できないようにする
    if (on) {
      inerted = [];
      for (let el = root; el && el !== document.body; el = el.parentElement) {
        for (const sib of el.parentElement.children) if (sib !== el && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
      }
    } else { for (const el of inerted) el.inert = false; inerted = []; }
    log('fit', { on, via });
    requestDraw();
    requestAnimationFrame(() => layoutLog('layout'));
  }
  if (fitBtn) fitBtn.addEventListener('click', () => setFit(!root.classList.contains('is-fit'), 'button'));
  if (fsBtn && document.fullscreenEnabled && root.requestFullscreen) {
    fsBtn.hidden = false;
    fsBtn.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else { setFit(false, 'fullscreen'); await root.requestFullscreen({ navigationUI: 'hide' }); }
      } catch (err) { log('error.fullscreen', { msg: String(err) }, `error ${err.message}`); }
    });
    document.addEventListener('fullscreenchange', () => {
      const on = document.fullscreenElement === root;
      fsBtn.setAttribute('aria-pressed', String(on));
      log('fullscreen', { on });
      requestDraw();
      requestAnimationFrame(() => layoutLog('layout'));
    });
  } else log('fullscreen.unsupported', {});

  subBtn.addEventListener('click', () => {
    subOn = !subOn;
    subBtn.setAttribute('aria-pressed', String(subOn));
    log('subtitles', { on: subOn });
    lastSub = null; requestDraw();
  });
  playBtn.addEventListener('click', () => (playing ? pause('button') : play('button')));
  restartBtn.addEventListener('click', () => seekTo(0, 'restart'));
  prevBtn.addEventListener('click', () => stepCut(-1, 'button'));
  nextBtn.addEventListener('click', () => stepCut(1, 'button'));
  seek.addEventListener('input', () => {
    syncSlider(seek);
    if (!playing) { offset = Number(seek.value); lastDrawT = null; requestDraw(); }
  });
  seek.addEventListener('change', () => seekTo(Number(seek.value), 'slider'));
  let volTimer = 0;
  vol.addEventListener('input', () => {
    syncSlider(vol);
    if (gain) gain.gain.setTargetAtTime(Number(vol.value) / 100, actx.currentTime, 0.02);
    clearTimeout(volTimer);
    volTimer = setTimeout(() => log('volume', { value: Number(vol.value) }), 400);
  });
  // キー操作: プレーヤーだけのページと、ページいっぱい・全画面のときだけ（記事の中ではスペースでのスクロールを奪わない）
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('is-fit') && !standalone) { setFit(false, 'escape'); return; }
    if (!(standalone || mode() !== 'inline')) return;
    if (e.target.closest('input, button, select, textarea, a, summary')) return;
    if (e.key === ' ') { e.preventDefault(); log('key', { key: 'space' }); playing ? pause('key') : play('key'); }
    else if (e.key === 'ArrowRight' && e.shiftKey) { log('key', { key: 'shift+right' }); stepCut(1, 'key'); }
    else if (e.key === 'ArrowLeft' && e.shiftKey) { log('key', { key: 'shift+left' }); stepCut(-1, 'key'); }
    else if (e.key === 'ArrowRight') { log('key', { key: 'right' }); seekTo(position() + 5, 'key'); }
    else if (e.key === 'ArrowLeft') { log('key', { key: 'left' }); seekTo(position() - 5, 'key'); }
  });
  document.addEventListener('visibilitychange', () => log('visibility', { state: document.visibilityState, pos: +position().toFixed(2), playing }));
  let resizeTimer = 0;
  new ResizeObserver(() => { requestDraw(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => layoutLog('resize'), 500); }).observe(canvas);
}
