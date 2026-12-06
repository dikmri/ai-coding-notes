// 地形の自動生成とブロックの保管庫。DOM に依存しない。

import { AIR, GRASS, DIRT, STONE, SAND, WATER, WOOD, LEAVES, SNOW, BEDROCK } from './blocks.js';
import { makeNoise2D, fbm, hash2D } from './noise.js';

export const WX = 128; // 幅
export const WZ = 128; // 奥行き
export const WY = 48;  // 高さ
export const CHUNK = 16;
export const CX = WX / CHUNK; // 8
export const CZ = WZ / CHUNK; // 8
export const SEA_LEVEL = 20;
const SNOW_LINE = 26;
export class World {
  constructor(seed = (Math.random() * 0x7fffffff) | 0) {
    this.seed = seed >>> 0;
    this.data = new Uint8Array(WX * WY * WZ);
    this.heights = new Uint8Array(WX * WZ);
    this.dirtyChunks = new Set(); // メッシュの作り直しが必要なチャンク
    this.generate();
    this.dirtyChunks.clear(); // 初回アップロード前に再メッシュしない
  }

  index(x, y, z) {
    return x + z * WX + y * WX * WZ;
  }

  inBounds(x, y, z) {
    return x >= 0 && x < WX && y >= 0 && y < WY && z >= 0 && z < WZ;
  }

  // 範囲外は空気（0）を返す。
  get(x, y, z) {
    if (!this.inBounds(x, y, z)) return AIR;
    return this.data[this.index(x, y, z)];
  }

  generate() {
    const nBase = makeNoise2D(this.seed);
    const nDetail = makeNoise2D(this.seed ^ 0x9e3779b9);
    for (let z = 0; z < WZ; z++) {
      for (let x = 0; x < WX; x++) {
        const base = fbm(nBase, x / 64, z / 64, 4);
        const detail = fbm(nDetail, x / 18 + 137.5, z / 18 + 71.25, 2);
        let h = Math.round(8 + base * 28 + detail * 5);
        if (h < 4) h = 4;
        if (h > WY - 12) h = WY - 12; // 木と葉のぶんを残す
        this.heights[z * WX + x] = h;

        for (let y = 0; y <= h; y++) {
          let t;
          if (y === 0) t = BEDROCK;
          else if (y < h - 3) t = STONE;
          else if (y < h) t = DIRT;
          else if (h <= SEA_LEVEL + 1) t = SAND; // 海岸と水底
          else if (h >= SNOW_LINE) t = SNOW;
          else t = GRASS;
          this.data[this.index(x, y, z)] = t;
        }
        if (h < SEA_LEVEL) {
          for (let y = h + 1; y <= SEA_LEVEL; y++) {
            this.data[this.index(x, y, z)] = WATER;
          }
        }
      }
    }
    this.growTrees();
  }

  growTrees() {
    for (let z = 2; z < WZ - 2; z++) {
      for (let x = 2; x < WX - 2; x++) {
        const h = this.heights[z * WX + x];
        if (h <= SEA_LEVEL + 1 || h >= SNOW_LINE - 1) continue;
        if (this.data[this.index(x, h, z)] !== GRASS) continue;
        if (hash2D(x, z, this.seed ^ 0x5bf03635) > 0.012) continue;
        this.plantTree(x, h, z);
      }
    }
  }

  plantTree(x, h, z) {
    const trunkH = 4 + Math.floor(hash2D(x + 7, z + 13, this.seed) * 3); // 4〜6
    const top = h + trunkH;
    if (top + 1 >= WY) return;
    for (let y = h + 1; y <= top; y++) {
      this.data[this.index(x, y, z)] = WOOD;
    }
    for (let dy = -2; dy <= 1; dy++) {
      const y = top + dy;
      if (y >= WY) continue;
      const r = dy <= -1 ? 2 : dy === 0 ? 1 : 0;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dy === 1 && (dx !== 0 || dz !== 0)) continue;
          // 下2段の四つ角をときどき欠かして樹冠の輪郭を自然にする
          if (r === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2 &&
              hash2D(x + dx * 3, z + dz * 5, y * 31 + this.seed) < 0.45) continue;
          const xx = x + dx;
          const zz = z + dz;
          if (xx < 0 || xx >= WX || zz < 0 || zz >= WZ) continue;
          const i = this.index(xx, y, zz);
          if (this.data[i] === AIR) this.data[i] = LEAVES;
        }
      }
    }
  }

  // ブロックを置く・消す。成功したら true。隣接チャンクも Dirty にする。
  set(x, y, z, type) {
    if (!this.inBounds(x, y, z)) return false;
    if (y === 0) return false; // 最下層の岩盤は変えない
    const i = this.index(x, y, z);
    if (this.data[i] === type) return true;
    this.data[i] = type;
    const cx = x >> 4;
    const cz = z >> 4;
    this.markDirty(cx, cz);
    if ((x & 15) === 0 && cx > 0) this.markDirty(cx - 1, cz);
    if ((x & 15) === 15 && cx < CX - 1) this.markDirty(cx + 1, cz);
    if ((z & 15) === 0 && cz > 0) this.markDirty(cx, cz - 1);
    if ((z & 15) === 15 && cz < CZ - 1) this.markDirty(cx, cz + 1);
    return true;
  }

  markDirty(cx, cz) {
    this.dirtyChunks.add(cz * CX + cx);
  }
}
