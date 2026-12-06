// エントリポイント: 起動、入力、ゲームループ、window.game API。

import { World, WX, WY, WZ } from './world.js';
import { buildChunkMesh } from './mesher.js';
import { Renderer } from './renderer.js';
import { Player, findSpawn, raycast } from './player.js';
import { AIR, WATER, BLOCK_NAMES, HOTBAR } from './blocks.js';
import { UI } from './ui.js';

const REACH = 6;

class Game {
  constructor() {
    const canvas = document.getElementById('scene');
    this.world = new World();
    this.renderer = new Renderer(canvas);
    this.ui = new UI();
    this.ui.build();

    const spawn = findSpawn(this.world);
    this.player = new Player(this.world, spawn.x, spawn.y, spawn.z);

    // 全チャンクをメッシュ化してアップロード
    for (let cz = 0; cz < WZ / 16; cz++) {
      for (let cx = 0; cx < WX / 16; cx++) {
        this.renderer.uploadChunk(cz * (WX / 16) + cx, buildChunkMesh(this.world, cx, cz));
      }
    }

    this.keys = new Set();
    this.selected = 0; // HOTBAR のインデックス
    this.ui.select(0);
    this.locked = false;
    this.mouseDown = 0;
    this.breakCooldown = 0;
    this.placeCooldown = 0;

    this.bindInput(canvas);
    this.bindApi();

    this.lastTime = performance.now();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  bindInput(canvas) {
    canvas.addEventListener('click', () => {
      if (!this.locked) canvas.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.ui.hideHint();
      else this.ui.showHint();
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.player.yaw -= e.movementX * 0.0024;
      this.player.pitch -= e.movementY * 0.0024;
      const lim = Math.PI / 2 - 0.01;
      if (this.player.pitch > lim) this.player.pitch = lim;
      if (this.player.pitch < -lim) this.player.pitch = -lim;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) {
        this.mouseDown |= 1;
        this.breakCooldown = 0;
      } else if (e.button === 2) {
        this.mouseDown |= 2;
        this.placeCooldown = 0;
      }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown &= ~1;
      if (e.button === 2) this.mouseDown &= ~2;
    });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      this.setSelected((this.selected + dir + HOTBAR.length) % HOTBAR.length);
    }, { passive: true });
    document.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5));
        if (n >= 1 && n <= HOTBAR.length) this.setSelected(n - 1);
      }
      if (e.code === 'Space') e.preventDefault();
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const canvas = this.renderer.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
  }

  setSelected(index) {
    this.selected = index;
    this.ui.select(index);
  }

  get selectedType() {
    return HOTBAR[this.selected];
  }

  // 照準先に壊す・置く
  act() {
    const p = this.player;
    const dir = p.lookDir();
    const hit = raycast(this.world, p.x, p.eyeY(), p.z, dir.x, dir.y, dir.z, REACH);
    if (!hit) return;
    if (this.mouseDown & 1) {
      this.world.set(hit.x, hit.y, hit.z, AIR);
      this.breakCooldown = 0.22;
    } else if (this.mouseDown & 2) {
      const nx = hit.x + hit.nx;
      const ny = hit.y + hit.ny;
      const nz = hit.z + hit.nz;
      if (this.world.get(nx, ny, nz) === AIR && !this.overlapsPlayer(nx, ny, nz)) {
        this.world.set(nx, ny, nz, this.selectedType);
        this.placeCooldown = 0.22;
      }
    }
  }

  // 置く場所がプレイヤーの AABB と重なるか
  overlapsPlayer(bx, by, bz) {
    const p = this.player;
    const hw = 0.3;
    const px0 = p.x - hw;
    const px1 = p.x + hw;
    const py0 = p.y;
    const py1 = p.y + 1.8;
    const pz0 = p.z - hw;
    const pz1 = p.z + hw;
    return bx + 1 > px0 && bx < px1 &&
           by + 1 > py0 && by < py1 &&
           bz + 1 > pz0 && bz < pz1;
  }

  // Dirty になったチャンクのメッシュを作り直す
  rebuildDirty() {
    if (this.world.dirtyChunks.size === 0) return;
    const cxPerRow = WX / 16;
    for (const ci of this.world.dirtyChunks) {
      const cx = ci % cxPerRow;
      const cz = (ci / cxPerRow) | 0;
      this.renderer.uploadChunk(ci, buildChunkMesh(this.world, cx, cz));
    }
    this.world.dirtyChunks.clear();
  }

  frame(now) {
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.05) dt = 0.05; // .tab に戻ったときの跳ねすぎ防止

    const input = { forward: 0, right: 0, jump: false };
    if (this.keys.has('KeyW')) input.forward += 1;
    if (this.keys.has('KeyS')) input.forward -= 1;
    if (this.keys.has('KeyD')) input.right += 1;
    if (this.keys.has('KeyA')) input.right -= 1;
    if (this.keys.has('Space')) input.jump = true;
    this.player.update(dt, input);

    this.breakCooldown -= dt;
    this.placeCooldown -= dt;
    if (this.locked && (this.mouseDown & 1) && this.breakCooldown <= 0) this.act();
    if (this.locked && (this.mouseDown & 2) && this.placeCooldown <= 0) this.act();

    this.rebuildDirty();

    // 水中判定（UI と描画）
    const p = this.player;
    const headInWater = this.world.get(
      Math.floor(p.x), Math.floor(p.eyeY()), Math.floor(p.z),
    ) === WATER;
    this.ui.setUnderwater(headInWater);

    const cam = { x: p.x, y: p.eyeY(), z: p.z, yaw: p.yaw, pitch: p.pitch };
    this.renderer.render(cam, this.world, headInWater);

    // window.game.player の同期
    this.gamePlayer.x = p.x;
    this.gamePlayer.y = p.y;
    this.gamePlayer.z = p.z;
    this.gamePlayer.yaw = p.yaw;
    this.gamePlayer.pitch = p.pitch;

    requestAnimationFrame(this.frame);
  }

  bindApi() {
    const world = this.world;
    const game = {
      player: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
      getBlock: (x, y, z) => world.get(x | 0, y | 0, z | 0),
      setBlock: (x, y, z, type) => world.set(x | 0, y | 0, z | 0, type | 0),
      seed: world.seed,
      size: { x: WX, y: WY, z: WZ },
      blockNames: BLOCK_NAMES,
    };
    this.gamePlayer = game.player;
    Object.defineProperty(game, 'selected', {
      get: () => HOTBAR[this.selected],
    });
    window.game = game;
  }
}

function fail(message) {
  const el = document.getElementById('fallback');
  el.textContent = message;
  el.style.display = 'grid';
}

try {
  window.tsuchikaze = new Game();
} catch (err) {
  console.error(err);
  fail('起動に失敗しました: ' + err.message);
}