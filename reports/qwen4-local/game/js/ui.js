// ホットバー・照準・ブロック名などの UI。

import { BLOCK_NAMES, HOTBAR, faceLayer } from './blocks.js';
import { makeTileCanvas } from './textures.js';

export class UI {
  constructor() {
    this.slots = [];
    this.selectedIndex = -1;
    this.nameTimer = 0;
  }

  build() {
    const bar = document.getElementById('hotbar');
    HOTBAR.forEach((type, i) => {
      const slot = document.createElement('div');
      slot.className = 'slot';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1);
      slot.appendChild(num);
      const c = document.createElement('canvas');
      c.width = 40;
      c.height = 40;
      this.drawCube(c, type);
      slot.appendChild(c);
      slot.title = BLOCK_NAMES[type];
      bar.appendChild(slot);
      this.slots.push(slot);
    });
    this.nameEl = document.getElementById('blockName');
    this.hintEl = document.getElementById('hint');
  }

  // 上面・左右面をひし形に変換して描いた簡易アイソメトリックのブロック。
  drawCube(canvas, type) {
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const top = makeTileCanvas(faceLayer(type, 2));
    const side = makeTileCanvas(faceLayer(type, 0));
    const w = 17.6; // 一面の幅
    const cx = 20;
    const cy = 5;
    // 上面（ひし形）: (x,y) -> (cx + (x-y)*w/16, cy + (x+y)*w/32)
    ctx.save();
    ctx.transform(w / 16, w / 32, -w / 16, w / 32, cx, cy);
    ctx.drawImage(top, 0, 0);
    ctx.restore();
    // 左面: 平行四辺形、下方向に 16px
    ctx.save();
    ctx.transform(w / 16, w / 32, 0, 1, cx - w, cy + w / 2);
    ctx.drawImage(side, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    ctx.fillRect(0, 0, 16, 16);
    ctx.restore();
    // 右面
    ctx.save();
    ctx.transform(w / 16, -w / 32, 0, 1, cx, cy + w);
    ctx.drawImage(side, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(0, 0, 16, 16);
    ctx.restore();
  }

  select(index) {
    if (index === this.selectedIndex) return;
    if (this.selectedIndex >= 0 && this.slots[this.selectedIndex]) {
      this.slots[this.selectedIndex].classList.remove('selected');
    }
    this.selectedIndex = index;
    this.slots[index].classList.add('selected');
    this.showName(BLOCK_NAMES[HOTBAR[index]]);
  }

  showName(name) {
    this.nameEl.textContent = name;
    this.nameEl.classList.add('show');
    clearTimeout(this.nameTimer);
    this.nameTimer = setTimeout(() => this.nameEl.classList.remove('show'), 1200);
  }

  hideHint() {
    this.hintEl.classList.add('hidden');
  }

  showHint() {
    this.hintEl.classList.remove('hidden');
  }

  setUnderwater(on) {
    document.getElementById('underwater').classList.toggle('show', on);
  }
}
