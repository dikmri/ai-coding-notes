// JavaScript で描くブロックの模様。
// 16x16 のタイルを Canvas2D で描き、WebGL には TEXTURE_2D_ARRAY として渡す。
// ホットバーのプレビュー用の 2D キャンバス生成にも同じタイルを使う。

import { LAYER_COUNT } from './blocks.js';

export const TILE = 16;
export const LAYERS = LAYER_COUNT;


function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas() {
  const c = document.createElement('canvas');
  c.width = TILE;
  c.height = TILE;
  return c;
}

function px(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, 1, 1);
}

function speckle(ctx, rng, colors, density = 0.5) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      if (rng() < density) px(ctx, x, y, colors[(rng() * colors.length) | 0]);
    }
  }
}

function blobs(ctx, rng, color, count, rMin, rMax) {
  for (let i = 0; i < count; i++) {
    const cx = (rng() * TILE) | 0;
    const cy = (rng() * TILE) | 0;
    const r = rMin + rng() * (rMax - rMin);
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) {
          px(ctx, ((x % TILE) + TILE) % TILE, ((y % TILE) + TILE) % TILE, color);
        }
      }
    }
  }
}

const TILE_DRAWERS = {
  grassTop(ctx, rng) {
    ctx.fillStyle = '#6a8f4c';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#5d8043', '#779d56', '#82a75f'], 0.55);
    blobs(ctx, rng, '#8fb36a', 3, 1, 2.4);
  },
  grassSide(ctx, rng) {
    // 土の地
    ctx.fillStyle = '#7d5a3a';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#6d4c30', '#8a6644', '#93704d'], 0.5);
    // 上部に草のフリンジ
    for (let x = 0; x < TILE; x++) {
      const depth = 3 + ((rng() * 3) | 0);
      for (let y = 0; y < depth; y++) {
        px(ctx, x, y, y === 0 ? '#6a8f4c' : (rng() < 0.5 ? '#5d8043' : '#779d56'));
      }
    }
  },
  dirt(ctx, rng) {
    ctx.fillStyle = '#7d5a3a';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#6d4c30', '#8a6644', '#93704d', '#66452c'], 0.6);
    blobs(ctx, rng, '#5d3f28', 2, 0.8, 1.8);
  },
  stone(ctx, rng) {
    ctx.fillStyle = '#8a8d91';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#7c7f84', '#95989c', '#82858a'], 0.55);
    // ひび
    ctx.strokeStyle = 'rgba(70,72,76,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    let x = (rng() * 6) | 0;
    let y = 0;
    ctx.moveTo(x + 0.5, 0);
    while (y < TILE) {
      x += ((rng() * 5) | 0) - 2;
      y += 2 + ((rng() * 3) | 0);
      ctx.lineTo(x + 0.5, y);
    }
    ctx.stroke();
  },
  sand(ctx, rng) {
    ctx.fillStyle = '#d9c489';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#cbb478', '#e4d19b', '#d0ba80'], 0.6);
  },
  water(ctx, rng) {
    ctx.fillStyle = '#2f7d9e';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#3b8aab', '#2a7191', '#4697b8'], 0.5);
    // 横のうねり
    ctx.strokeStyle = 'rgba(190,230,240,0.35)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      const y = 2 + i * 5 + ((rng() * 2) | 0);
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      for (let x = 0; x <= TILE; x += 4) {
        ctx.lineTo(x + 0.5, y + 0.5 + Math.sin((x + i * 3) * 1.3) * 1.2);
      }
      ctx.stroke();
    }
  },
  woodTop(ctx, rng) {
    ctx.fillStyle = '#a07b4d';
    ctx.fillRect(0, 0, TILE, TILE);
    const cx = TILE / 2;
    const cy = TILE / 2;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.sqrt((x - cx + 0.5) ** 2 + (y - cy + 0.5) ** 2);
        if ((d | 0) % 3 === 0) px(ctx, x, y, '#8a6740');
        else if ((d | 0) % 3 === 1 && rng() < 0.3) px(ctx, x, y, '#b08a58');
      }
    }
    px(ctx, cx | 0, cy | 0, '#6d4c30');
  },
  woodSide(ctx, rng) {
    ctx.fillStyle = '#6f4f30';
    ctx.fillRect(0, 0, TILE, TILE);
    for (let x = 0; x < TILE; x++) {
      const shade = rng();
      for (let y = 0; y < TILE; y++) {
        if (shade < 0.3 && (y % 5) === 0) px(ctx, x, y, '#5d4128');
        else if (shade > 0.75 && (y % 7) === 2) px(ctx, x, y, '#7d5a38');
        else if (rng() < 0.08) px(ctx, x, y, '#63452a');
      }
    }
    // 節
    blobs(ctx, rng, '#573d25', 1, 1, 1.6);
  },
  leaves(ctx, rng) {
    ctx.fillStyle = '#3f6b33';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#356029', '#487a3a', '#2c5223', '#517f42'], 0.85);
    // 光を通す小的な穴
    for (let i = 0; i < 7; i++) {
      px(ctx, (rng() * TILE) | 0, (rng() * TILE) | 0, '#2a4a20');
    }
  },
  plank(ctx, rng) {
    ctx.fillStyle = '#b28a58';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#a67f4f', '#bd9562', '#aa8252'], 0.4);
    // 板の継ぎ目
    ctx.fillStyle = 'rgba(90,64,38,0.7)';
    for (let y = 3; y < TILE; y += 4) ctx.fillRect(0, y, TILE, 1);
    ctx.fillRect(5, 0, 1, 4);
    ctx.fillRect(11, 4, 1, 4);
    ctx.fillRect(3, 8, 1, 4);
    ctx.fillRect(9, 12, 1, 4);
  },
  snow(ctx, rng) {
    ctx.fillStyle = '#eef3f6';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#e2e9ee', '#f8fbfd', '#dde5ea'], 0.4);
  },
  bedrock(ctx, rng) {
    ctx.fillStyle = '#3a3c40';
    ctx.fillRect(0, 0, TILE, TILE);
    speckle(ctx, rng, ['#2c2e31', '#46484d', '#33353a', '#51535a'], 0.8);
    blobs(ctx, rng, '#232529', 3, 1, 2.2);
  },
};

// LAYER 番号 -> タイル名（blocks.js の LAYER と同じ順番）。
const LAYER_TILE = [
  'grassTop',  // 0 GRASS_TOP
  'grassSide', // 1 GRASS_SIDE
  'dirt',      // 2
  'stone',     // 3
  'sand',      // 4
  'water',     // 5
  'woodSide',  // 6 WOOD_SIDE
  'woodTop',   // 7 WOOD_TOP
  'leaves',    // 8
  'plank',     // 9
  'snow',      // 10
  'bedrock',   // 11
];

// タイルを LAYER 番目に描いた Canvas2D キャンバスを返す（UI 用）。
export function makeTileCanvas(layerIndex) {
  const c = canvas();
  const ctx = c.getContext('2d');
  const name = LAYER_TILE[layerIndex];
  TILE_DRAWERS[name](ctx, makeRng(1234 + layerIndex * 999));
  return c;
}

// WebGL 用の TEXTURE_2D_ARRAY を作る。
export function createTextureArray(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  const size = TILE * TILE * LAYERS * 4;
  const pixels = new Uint8Array(size);
  const tile = canvas();
  const tctx = tile.getContext('2d');
  for (let layer = 0; layer < LAYERS; layer++) {
    tctx.clearRect(0, 0, TILE, TILE);
    TILE_DRAWERS[LAYER_TILE[layer]](tctx, makeRng(1234 + layer * 999));
    const img = tctx.getImageData(0, 0, TILE, TILE);
    pixels.set(img.data, layer * TILE * TILE * 4);
  }
  gl.texImage3D(
    gl.TEXTURE_2D_ARRAY, 0, gl.RGBA,
    TILE, TILE, LAYERS,
    0, gl.RGBA, gl.UNSIGNED_BYTE, pixels,
  );
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
