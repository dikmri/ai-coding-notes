// 『まちなりフォーリー』（アバン 24 秒 ＋ OP 32 秒）の再生プレーヤー。
// ・絵は、書き出し（HyperFrames）と同じ部品（js/film/）で、同じ時刻の 1 コマをページの中で描く。動画ファイルは使わない
// ・音（アバンの効果音と OP の曲をつないだ media/program.m4a、0.9 MB）は「再生」を押したときに初めて読み、Web Audio の時計で鳴らす。
//   絵はその時計の時刻で描く
// ・題名・歌詞・役名は、書き出しと同じ 1920×1080 の枠に HTML で重ね、枠ごと表示の幅に縮める（film/*.html と同じ見た目にするため）
// ・「ページいっぱい」（ブラウザの窓いっぱい）と「全画面」（モニター全体）に切り替えられる
// ・?t=秒 で始める位置。window.__henshu.renderAt(t) で 1 コマを描ける（確かめの道具用）
import { createStage } from './film/stage.mjs';
import { pickCut } from './film/film.mjs';
import { AVANT } from './film/avant.mjs';
import { OP } from './film/op.mjs';
import { titleOverlay } from './film/title.mjs';
import { opOverlay } from './film/op-overlay.mjs';
import { log, watchErrors, logFile } from './log.mjs';

const base = new URL('../', import.meta.url).href;
const AV_LEN = 24, OP_LEN = 32, DURATION = AV_LEN + OP_LEN, TITLE_AT = 22;
const AUDIO = { file: 'program.m4a' };
// カットの一覧（全体の時刻）。アバンの最後の 2 秒は題名の札
const CUTS = [
  ...AVANT.map((c) => ({ id: c.id, part: 'アバン', start: c.start })),
  { id: '題名', part: 'アバン', start: TITLE_AT },
  ...OP.map((c) => ({ id: c.id, part: 'OP', start: AV_LEN + c.start })),
];
const CHAPTERS = { avant: 0, op: AV_LEN };

const params = new URLSearchParams(location.search);
const root = document.getElementById('player');
const screen = root.querySelector('.hs-screen');
const frameEl = root.querySelector('.hs-frame');
const titleEl = document.getElementById('hs-title');
const opEl = document.getElementById('hs-op');
const statusEl = document.getElementById('status');
const setStatus = (s) => { if (statusEl) statusEl.textContent = s; };
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const fmtTimeJa = (t) => `${Math.floor(t / 60)} 分 ${Math.floor(t % 60)} 秒`;

watchErrors();
log('load', { logFile, ua: navigator.userAgent.slice(0, 120), dpr: devicePixelRatio, viewport: `${innerWidth}x${innerHeight}` });

// 1920×1080 の枠を、表示の幅に合わせて縮める
new ResizeObserver(([e]) => frameEl.style.setProperty('--k', String(e.contentRect.width / 1920))).observe(screen);

let stage = null, titleFn = null, opFn = null;
const ready = (async () => {
  const t0 = performance.now();
  try {
    if (!window.DEKIRU_DATA?.['vroid-b']) throw new Error('人のデータ（vroid-b.js）を読めませんでした');
    stage = await createStage(frameEl.querySelector('.stage'), { width: 1920, height: 1080 });
    titleFn = titleOverlay(titleEl, TITLE_AT);
    opFn = opOverlay(opEl);
    log('data', { ms: Math.round(performance.now() - t0), canvas: stage.size.join('x'), cuts: CUTS.length });
    return stage;
  } catch (err) {
    log('error.data', { msg: String(err?.stack || err).slice(0, 600) }, `error ${err.message}`);
    setStatus(/webgl/i.test(String(err)) || !document.createElement('canvas').getContext('webgl2') ? 'このブラウザは WebGL2 が使えないため、再生できません。' : 'データを読めませんでした。ページを読み直してください。');
    throw err;
  }
})();

// 全体の時刻 t の 1 コマを描く。アバンの間は OP の文字を消し、OP の間は題名の札を消す
function drawAt(t) {
  if (t < AV_LEN) {
    stage.render(pickCut(AVANT, t), t);
    titleFn(t);
    opFn(-1);
  } else {
    const u = Math.min(t - AV_LEN, OP_LEN);
    stage.render(pickCut(OP, u), u);
    titleEl.style.opacity = '0';
    opFn(u);
  }
}
const cutAtTime = (t) => { let i = 0; while (i + 1 < CUTS.length && CUTS[i + 1].start <= t + 1e-6) i++; return i; };
// 人が出るカット（start は全体の時刻）。次に来るカットの人の揺れものを、前のコマの空き時間に進めておく（stage.prepare）
const PREP = [
  ...AVANT.map((cut) => ({ cut, start: cut.start })),
  ...OP.map((cut) => ({ cut, start: AV_LEN + cut.start })),
].filter((p) => p.cut.actors?.length);
const filmCutAt = (t) => (t < AV_LEN ? pickCut(AVANT, t) : pickCut(OP, Math.min(t - AV_LEN, OP_LEN)));

window.__henshu = { ready: ready.then(() => ({ duration: DURATION, cuts: CUTS })), renderAt: (t) => drawAt(t) };

setupPlayer();

function setupPlayer() {
  const playBtn = document.getElementById('play');
  const avantBtn = document.getElementById('ch-avant');
  const opBtn = document.getElementById('ch-op');
  const fitBtn = document.getElementById('fit');
  const fsBtn = document.getElementById('fullscreen');
  const seek = document.getElementById('seek');
  const vol = document.getElementById('volume');
  const timeEl = document.getElementById('time');
  const cutEl = document.getElementById('cut');
  const toolbar = root.querySelector('[role="toolbar"]');
  let actx = null, gain = null, src = null, buf = null, loading = null;
  let playing = false, offset = Math.min(DURATION, Math.max(0, Number(params.get('t')) || 0)), startAt = 0, perfStart = 0;
  let raf = 0, visible = true, lastCut = -1;
  let perf = { frames: 0, worst: 0, since: performance.now(), last: 0, cpu: 0 };

  // 使えないボタンは aria-disabled にする（フォーカスと矢印キーの移動は残し、押しても何もしない）
  const isOff = (b) => b.getAttribute('aria-disabled') === 'true';
  const setOff = (b, off) => b.setAttribute('aria-disabled', String(off));
  const syncSlider = (el) => { el.style.setProperty('--control-value', el.value); el.style.setProperty('--attr-min', el.min || 0); el.style.setProperty('--attr-max', el.max || 100); };
  syncSlider(vol); syncSlider(seek);
  const mode = () => (document.fullscreenElement === root ? 'fullscreen' : root.classList.contains('is-fit') ? 'fit' : 'inline');
  const layoutLog = (event) => {
    const se = document.scrollingElement, r = screen.getBoundingClientRect();
    log(event, { mode: mode(), viewport: `${innerWidth}x${innerHeight}`, scroll: `${se.scrollWidth}x${se.scrollHeight}`, screen: `${Math.round(r.width)}x${Math.round(r.height)}`, k: frameEl.style.getPropertyValue('--k') });
  };

  // ツールバーの中は矢印キーでボタンを移る。focusgroup が使えないブラウザだけ、tabindex を回す
  if (toolbar && !('focusGroup' in HTMLElement.prototype)) {
    const items = () => [...toolbar.querySelectorAll('button')].filter((b) => !b.hidden);
    const setCurrent = (el) => { for (const b of toolbar.querySelectorAll('button')) b.tabIndex = b === el ? 0 : -1; };
    setCurrent(items()[0]);
    toolbar.addEventListener('focusin', (e) => { if (e.target.matches('button')) setCurrent(e.target); });
    toolbar.addEventListener('keydown', (e) => {
      const list = items(), i = list.indexOf(document.activeElement);
      if (i < 0) return;
      const rtl = getComputedStyle(toolbar).direction === 'rtl';
      let j = null;
      if (e.key === 'ArrowRight') j = (i + (rtl ? -1 : 1) + list.length) % list.length;
      else if (e.key === 'ArrowLeft') j = (i + (rtl ? 1 : -1) + list.length) % list.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = list.length - 1;
      if (j === null) return;
      e.preventDefault(); e.stopPropagation();
      setCurrent(list[j]); list[j].focus();
    });
    // 隠れていたボタン（全画面）が出たら、回す先を選び直す
    new MutationObserver(() => { const list = items(); if (!list.some((b) => b.tabIndex === 0)) setCurrent(list[0]); }).observe(toolbar, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
  }

  ready.then(() => {
    for (const b of [playBtn, avantBtn, opBtn]) setOff(b, false);
    seek.disabled = false;
    setStatus('');
    draw(offset);
    layoutLog('layout');
    prepareIdle();
  }).catch(() => {});

  // プレーヤーが画面の外にあるあいだは描かない（音は鳴らし続ける）
  new IntersectionObserver(([e]) => {
    const was = visible;
    visible = e.isIntersecting;
    if (visible !== was) { log('visible', { visible, pos: +position().toFixed(2), playing }); if (visible) loop(); }
  }, { rootMargin: '100px 0px' }).observe(root);

  // 音: 1 本を読んで解く（再生を押すまで読まない）。読めなくても、音なしで再生を続ける
  function loadAudio() {
    if (loading) return loading;
    loading = (async () => {
      const t0 = performance.now();
      setStatus('音を読んでいます…');
      const res = await fetch(`${base}media/${AUDIO.file}`);
      if (!res.ok) throw new Error(`${AUDIO.file} ${res.status}`);
      const ab = await res.arrayBuffer();
      const bytes = ab.byteLength;   // decodeAudioData のあとは中身が空になる
      buf = await actx.decodeAudioData(ab);
      log('audio.decode', { bytes, duration: +buf.duration.toFixed(2), sampleRate: buf.sampleRate, ms: Math.round(performance.now() - t0) });
      setStatus('');
      return buf;
    })().catch((err) => {
      log('error.audio', { msg: String(err) }, `error ${err.message}`);
      setStatus('音を読めませんでした。音なしで再生します。');
      return null;
    });
    return loading;
  }

  // いま見えている・聞こえている時刻（出力の遅れを差し引く）
  function position() {
    if (!playing) return offset;
    if (!actx || !buf) return offset + (performance.now() - perfStart) / 1000;
    let now = actx.currentTime;
    if (actx.getOutputTimestamp) {
      const ts = actx.getOutputTimestamp();
      if (ts.contextTime > 0) now = ts.contextTime; else now -= actx.outputLatency || 0;
    } else now -= actx.outputLatency || 0;
    return Math.max(0, now - startAt);
  }
  function stopAudio() { if (src) { try { src.stop(); } catch { /* 鳴り終わっている */ } src = null; } }
  function startAudio(from) {
    stopAudio();
    if (!buf || !actx || from >= buf.duration) return;
    src = actx.createBufferSource(); src.buffer = buf; src.connect(gain);
    src.start(actx.currentTime, from);
  }

  async function play(via) {
    await ready;
    if (!actx) {
      try { actx = new AudioContext({ latencyHint: 'playback' }); } catch (err) { log('error.audio', { msg: String(err) }, `error ${err.message}`); }
    }
    if (actx) {
      if (actx.state === 'suspended') await actx.resume();
      if (!gain) { gain = actx.createGain(); gain.gain.value = Number(vol.value) / 100; gain.connect(actx.destination); }
      if (!buf) { setOff(playBtn, true); try { await loadAudio(); } finally { setOff(playBtn, false); } }
    }
    if (offset >= DURATION - 0.05) offset = 0;
    if (actx && buf) startAt = actx.currentTime - offset; else perfStart = performance.now();
    playing = true;
    startAudio(offset);
    perf = { frames: 0, worst: 0, since: performance.now(), last: 0, cpu: 0 };
    log('play', { pos: +offset.toFixed(2), via, mode: mode(), state: actx?.state ?? 'none', outputLatency: actx?.outputLatency ?? null, audio: !!buf });
    updateButtons();
    loop();
  }
  function pause(via) {
    if (!playing) return;
    offset = position();
    playing = false;
    stopAudio();
    log('pause', { pos: +offset.toFixed(2), via });
    updateButtons();
    loop();
    prepareIdle();
  }
  async function seekTo(t, via) {
    const from = position(), was = playing;
    if (playing) { playing = false; stopAudio(); }
    offset = Math.max(0, Math.min(t, DURATION - 0.01));
    log('seek', { from: +from.toFixed(2), to: +offset.toFixed(2), via, wasPlaying: was });
    if (was) await play('seek'); else { loop(); prepareIdle(); }
  }
  function stepCut(dir, via) {
    const t = position(), i = cutAtTime(t);
    // 前へ: カットの始まりから 1 秒以内なら 1 つ前のカットへ、それより後ならこのカットの始まりへ
    const j = dir > 0 ? Math.min(CUTS.length - 1, i + 1) : (t - CUTS[i].start < 1 ? Math.max(0, i - 1) : i);
    log('cut.step', { dir, from: CUTS[i].id, to: CUTS[j].id, via });
    seekTo(CUTS[j].start + 0.001, via);
  }
  function updateButtons() { playBtn.textContent = playing ? '一時停止' : '再生'; }
  function updateTexts(t) {
    const tt = Math.min(t, DURATION);
    timeEl.textContent = `${fmtTime(tt)} / ${fmtTime(DURATION)}`;
    if (document.activeElement !== seek) { seek.value = String(tt.toFixed(2)); syncSlider(seek); }
    seek.setAttribute('aria-valuetext', `${fmtTimeJa(tt)} / ${fmtTimeJa(DURATION)}`);
    const i = cutAtTime(tt);
    if (i !== lastCut) {
      const c = CUTS[i];
      cutEl.textContent = `${c.part} ${c.id}`;
      if (playing) log('cut', { id: c.id, part: c.part, pos: +tt.toFixed(2) });
      lastCut = i;
    }
  }

  function draw(t) {
    if (!stage) return;
    if (visible) drawAt(Math.min(t, DURATION));
    updateTexts(t);
  }
  function frame(now) {
    raf = 0;
    const t = position();
    const t0 = performance.now();
    try { draw(t); } catch (err) { log('exception.render', { msg: String(err?.stack || err).slice(0, 600), pos: +t.toFixed(2) }, 'exception'); playing = false; stopAudio(); updateButtons(); throw err; }
    if (!playing) { perf.last = 0; return; }
    const ft = performance.now() - t0, gap = perf.last ? now - perf.last : 0;
    perf.last = now; perf.frames++; perf.worst = Math.max(perf.worst, gap); perf.cpu = Math.max(perf.cpu, ft);
    if (now - perf.since > 10000) {
      log('perf', { fps: +((perf.frames * 1000) / (now - perf.since)).toFixed(1), worstMs: Math.round(perf.worst), cpuMs: +perf.cpu.toFixed(1), pos: +t.toFixed(1), mode: mode(), visible });
      perf = { frames: 0, worst: 0, since: now, last: now, cpu: 0 };
    }
    if (t >= DURATION) {
      playing = false; offset = DURATION; stopAudio();
      log('ended', { pos: +t.toFixed(2) });
      updateButtons();
      draw(DURATION);
      prepareIdle();
    } else {
      prepareNext(t, 2, 'frame');   // 描いたあとの 2 ms だけ使う（描く時間の記録 cpuMs には入れない）
      loop();
    }
  }
  function loop() { if (!raf && stage) raf = requestAnimationFrame(frame); }

  // ---------------- 次に人が出るカットの準備
  // 人の髪やスカートの揺れは 0 秒から一定の刻みで計算する。準備しないと、カットの最初のコマで
  // それまでの刻みをまとめて計算し、画面が止まる（アバンの a2 で 258 刻み、約 45 ms）
  let prepAcc = null;
  function prepareNext(t, budgetMs, via) {
    const next = stage && PREP.find((p) => p.start > t + 1e-6);
    if (!next) return true;
    const t0 = performance.now();
    const r = stage.prepare(next.cut, t0 + budgetMs, filmCutAt(t).actors || []);
    if (r.steps) {
      if (prepAcc?.id !== next.cut.id) prepAcc = { id: next.cut.id, steps: 0, ms: 0, calls: 0, via };
      prepAcc.steps += r.steps; prepAcc.ms += performance.now() - t0; prepAcc.calls++;
      if (!prepAcc.via.includes(via)) prepAcc.via += '+' + via;
    }
    if (r.done && prepAcc?.id === next.cut.id) {
      log('prepare', { cut: next.cut.id, steps: prepAcc.steps, ms: +prepAcc.ms.toFixed(1), calls: prepAcc.calls, via: prepAcc.via, pos: +t.toFixed(2) });
      prepAcc = null;
    }
    return r.done;
  }
  // 止まっている間は、background の処理で 8 ms ずつ準備する。scheduler.postTask が無いブラウザは setTimeout で代える
  let idleCtl = null;
  const postBackground = (fn, signal) => {
    if ('scheduler' in window && 'postTask' in window.scheduler) window.scheduler.postTask(fn, { priority: 'background', signal }).catch(() => {});
    else setTimeout(() => { if (!signal.aborted) fn(); }, 0);
  };
  function prepareIdle() {
    idleCtl?.abort();
    const ctl = idleCtl = new AbortController();
    // 終わりで止まっているときは、次の再生が頭から始まる（play と同じ決まり）
    const step = () => { if (!ctl.signal.aborted && !playing && !prepareNext(offset >= DURATION - 0.05 ? 0 : offset, 8, 'idle')) postBackground(step, ctl.signal); };
    postBackground(step, ctl.signal);
  }

  // ---------------- ページいっぱい・全画面
  let inerted = [];
  function setFit(on, via) {
    if (on === root.classList.contains('is-fit')) return;
    root.classList.toggle('is-fit', on);
    document.documentElement.classList.toggle('hs-fit-open', on);
    fitBtn.setAttribute('aria-pressed', String(on));
    // 窓いっぱいのあいだは、後ろのページを操作できないようにする
    if (on) {
      inerted = [];
      for (let el = root; el && el !== document.body; el = el.parentElement) {
        for (const sib of el.parentElement.children) if (sib !== el && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
      }
    } else { for (const el of inerted) el.inert = false; inerted = []; }
    log('fit', { on, via });
    loop();
    requestAnimationFrame(() => layoutLog('layout'));
  }
  fitBtn.addEventListener('click', () => setFit(!root.classList.contains('is-fit'), 'button'));
  if (document.fullscreenEnabled && root.requestFullscreen) {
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
      loop();
      requestAnimationFrame(() => layoutLog('layout'));
    });
  } else log('fullscreen.unsupported', {});

  playBtn.addEventListener('click', () => { if (!isOff(playBtn)) (playing ? pause('button') : play('button')); });
  avantBtn.addEventListener('click', () => { if (!isOff(avantBtn)) { log('chapter', { to: 'avant' }); seekTo(CHAPTERS.avant, 'chapter'); } });
  opBtn.addEventListener('click', () => { if (!isOff(opBtn)) { log('chapter', { to: 'op' }); seekTo(CHAPTERS.op, 'chapter'); } });
  seek.addEventListener('input', () => {
    syncSlider(seek);
    if (!playing) { offset = Number(seek.value); loop(); }
  });
  seek.addEventListener('change', () => seekTo(Number(seek.value), 'slider'));
  let volTimer = 0;
  vol.addEventListener('input', () => {
    syncSlider(vol);
    if (gain) gain.gain.setTargetAtTime(Number(vol.value) / 100, actx.currentTime, 0.02);
    clearTimeout(volTimer);
    volTimer = setTimeout(() => log('volume', { value: Number(vol.value) }), 400);
  });
  // キー操作: ページいっぱい・全画面のときだけ（記事の中ではスペースでのスクロールを奪わない）
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('is-fit')) { setFit(false, 'escape'); return; }
    if (mode() === 'inline') return;
    if (e.target.closest('input, button, select, textarea, a, summary')) return;
    if (e.key === ' ') { e.preventDefault(); log('key', { key: 'space' }); playing ? pause('key') : play('key'); }
    else if (e.key === 'ArrowRight' && e.shiftKey) { log('key', { key: 'shift+right' }); stepCut(1, 'key'); }
    else if (e.key === 'ArrowLeft' && e.shiftKey) { log('key', { key: 'shift+left' }); stepCut(-1, 'key'); }
    else if (e.key === 'ArrowRight') { log('key', { key: 'right' }); seekTo(position() + 5, 'key'); }
    else if (e.key === 'ArrowLeft') { log('key', { key: 'left' }); seekTo(position() - 5, 'key'); }
  });
  document.addEventListener('visibilitychange', () => log('visibility', { state: document.visibilityState, pos: +position().toFixed(2), playing }));
  let resizeTimer = 0;
  new ResizeObserver(() => { loop(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => layoutLog('resize'), 500); }).observe(screen);
}
