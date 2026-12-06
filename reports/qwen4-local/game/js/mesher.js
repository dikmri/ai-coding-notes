// チャンク単位のメッシュ生成。見えている面だけを描画用配列にする。
// DOM と WebGL に依存しない（node でのロジックテストにも使える）。

import { AIR, WATER, isOpaque, faceLayer } from './blocks.js';
import { WX, WY, WZ, CHUNK } from './world.js';

// 面の表。頂点は外側から見た反時計回り（手前面）。
// 面の番号: 0=+x 1=-x 2=+y 3=-y 4=+z 5=-z
const FACES = [
  {
    n: [1, 0, 0], shade: 0.74,
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
    uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  {
    n: [-1, 0, 0], shade: 0.74,
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  {
    n: [0, 1, 0], shade: 1.0,
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  {
    n: [0, -1, 0], shade: 0.55,
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  {
    n: [0, 0, 1], shade: 0.84,
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  {
    n: [0, 0, -1], shade: 0.84,
    corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    uvs: [[0, 1], [0, 0], [1, 0], [1, 1]],
  },
];

// 環境オクルージョン（近似）: 隣接块の数で 4 段階の暗さ。
const AO_SHADE = [0.6, 0.75, 0.88, 1.0];

// 頂点レイアウト: 位置(3) + uv(2) + テクスチャレイヤー(1) + 明度(1) = 7 float
const STRIDE = 7;

export function buildChunkMesh(world, cx, cz) {
  const opaque = { vertices: [], indices: [] };
  const water = { vertices: [], indices: [] };

  // 範囲外: 側面と下は不透明扱い（世界端の面を描かない）、上は空気扱い。
  const opaqueAt = (x, y, z) => {
    if (y < 0) return true;
    if (y >= WY) return false;
    if (x < 0 || x >= WX || z < 0 || z >= WZ) return true;
    return isOpaque(world.get(x, y, z));
  };
  const airAt = (x, y, z) => {
    if (x < 0 || x >= WX || y < 0 || y >= WY || z < 0 || z >= WZ) return false;
    return world.get(x, y, z) === AIR;
  };

  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;

  for (let z = z0; z < z0 + CHUNK; z++) {
    for (let x = x0; x < x0 + CHUNK; x++) {
      for (let y = 0; y < WY; y++) {
        const type = world.get(x, y, z);
        if (type === AIR) continue;
        if (type === WATER) {
          emitWater(water, world, x, y, z, airAt);
          continue;
        }
        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          if (opaqueAt(x + face.n[0], y + face.n[1], z + face.n[2])) continue;
          emitFace(opaque, x, y, z, f, type, opaqueAt);
        }
      }
    }
  }

  return {
    opaque: finalize(opaque),
    water: finalize(water),
  };
}

function finalize(m) {
  return {
    vertices: new Float32Array(m.vertices),
    indices: new Uint32Array(m.indices),
  };
}

function emitFace(target, x, y, z, faceIndex, type, opaqueAt) {
  const face = FACES[faceIndex];
  const layer = faceLayer(type, faceIndex);
  const base = target.vertices.length / STRIDE;

  // 環境オクルージョン: 面の外側で各頂点に接する 3 块（side1, side2, corner）を調べる。
  const n = face.n;
  const axes = [];
  for (let a = 0; a < 3; a++) if (n[a] === 0) axes.push(a);
  const ao = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i];
    const d1 = [0, 0, 0];
    const d2 = [0, 0, 0];
    d1[axes[0]] = c[axes[0]] === 1 ? 1 : -1;
    d2[axes[1]] = c[axes[1]] === 1 ? 1 : -1;
    const s1 = opaqueAt(x + n[0] + d1[0], y + n[1] + d1[1], z + n[2] + d1[2]) ? 1 : 0;
    const s2 = opaqueAt(x + n[0] + d2[0], y + n[1] + d2[1], z + n[2] + d2[2]) ? 1 : 0;
    const co = opaqueAt(
      x + n[0] + d1[0] + d2[0],
      y + n[1] + d1[1] + d2[1],
      z + n[2] + d1[2] + d2[2],
    ) ? 1 : 0;
    ao[i] = s1 && s2 ? 0 : 3 - (s1 + s2 + co);
  }

  for (let i = 0; i < 4; i++) {
    const c = face.corners[i];
    const uv = face.uvs[i];
    target.vertices.push(
      x + c[0], y + c[1], z + c[2],
      uv[0], uv[1], layer,
      face.shade * AO_SHADE[ao[i]],
    );
  }

  // 対角線の分割は AO が非対称のときに反転させる（歪みを防ぐ）。
  if (ao[0] + ao[2] < ao[1] + ao[3]) {
    target.indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
  } else {
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function emitWater(target, world, x, y, z, airAt) {
  // 水面はすこし低くして、游泳していても水辺が見えるようにする。
  const above = world.get(x, y + 1, z);
  const top = above === WATER ? 1 : 0.9;
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    if (!airAt(x + face.n[0], y + face.n[1], z + face.n[2])) continue; // 空気に触れる面だけ
    const layer = faceLayer(WATER, f);
    const base = target.vertices.length / STRIDE;
    for (let i = 0; i < 4; i++) {
      const c = face.corners[i];
      const uv = face.uvs[i];
      const py = y + (c[1] === 1 ? top : 0);
      target.vertices.push(x + c[0], py, z + c[2], uv[0], uv[1], layer, face.shade);
    }
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}
