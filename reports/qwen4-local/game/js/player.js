// プレイヤーの移動・衝突・レイキャスト。DOM に依存しない。

import { AIR, WATER, GRASS, isSolid } from './blocks.js';
import { WX, WY, WZ } from './world.js';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const GRAVITY = 24;
const JUMP_SPEED = 8.2;
const WALK_SPEED = 4.3;
const SWIM_SPEED = 3.0;
const MAX_FALL = 40;

// 視線レイの voxel 走査（Amanatides & Woo）。
// 返り値: { x, y, z, nx, ny, nz, type } | null
export function raycast(world, ox, oy, oz, dx, dy, dz, maxDist) {
  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;
  let tMaxX = dx !== 0
    ? ((dx > 0 ? x + 1 - ox : ox - x) * tDeltaX)
    : Infinity;
  let tMaxY = dy !== 0
    ? ((dy > 0 ? y + 1 - oy : oy - y) * tDeltaY)
    : Infinity;
  let tMaxZ = dz !== 0
    ? ((dz > 0 ? z + 1 - oz : oz - z) * tDeltaZ)
    : Infinity;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;
  while (t <= maxDist) {
    const type = world.get(x, y, z);
    if (type !== AIR && type !== WATER) {
      return { x, y, z, nx, ny, nz, type };
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      nx = -stepX; ny = 0; nz = 0;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      nx = 0; ny = -stepY; nz = 0;
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      nx = 0; ny = 0; nz = -stepZ;
    }
  }
  return null;
}

export class Player {
  constructor(world, x, y, z) {
    this.world = world;
    this.x = x;
    this.y = y; // 足の位置
    this.z = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.inWater = false;
  }

  // 視線方向の単位ベクトル。
  lookDir() {
    const cp = Math.cos(this.pitch);
    return {
      x: -Math.sin(this.yaw) * cp,
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * cp,
    };
  }

  eyeY() {
    return this.y + EYE_HEIGHT;
  }

  // AABB が固体ブロックと重なるか。
  collides(px, py, pz) {
    const hw = PLAYER_WIDTH / 2;
    const x0 = Math.floor(px - hw);
    const x1 = Math.floor(px + hw);
    const y0 = Math.floor(py);
    const y1 = Math.floor(py + PLAYER_HEIGHT - 0.001);
    const z0 = Math.floor(pz - hw);
    const z1 = Math.floor(pz + hw);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (!this.world.inBounds(x, y, z)) {
            if (y < 0 || x < 0 || x >= WX || z < 0 || z >= WZ) return true; // 世界の下と外は固体
          } else if (isSolid(this.world.get(x, y, z))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  inWaterAt() {
    const hw = PLAYER_WIDTH / 2;
    for (let y = Math.floor(this.y + 0.4); y <= Math.floor(this.y + 1.2); y++) {
      for (let z = Math.floor(this.z - hw); z <= Math.floor(this.z + hw); z++) {
        for (let x = Math.floor(this.x - hw); x <= Math.floor(this.x + hw); x++) {
          if (this.world.get(x, y, z) === WATER) return true;
        }
      }
    }
    return false;
  }

  // input: { forward, right, jump }（-1..1）
  update(dt, input) {
    this.inWater = this.inWaterAt();

    // 移動方向（水平面）。yaw=0 は -z 方向。
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let mx = -sin * input.forward + cos * input.right;
    let mz = -cos * input.forward - sin * input.right;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const speed = this.inWater ? SWIM_SPEED : WALK_SPEED;
    this.vx = mx * speed;
    this.vz = mz * speed;

    if (this.inWater) {
      // 水中: 沈み切り、Space で浮上。
      this.vy -= GRAVITY * 0.25 * dt;
      if (this.vy < -3) this.vy = -3;
      if (input.jump) this.vy = 3.2;
    } else {
      this.vy -= GRAVITY * dt;
      if (this.vy < -MAX_FALL) this.vy = -MAX_FALL;
      if (input.jump && this.onGround) {
        this.vy = JUMP_SPEED;
        this.onGround = false;
      }
    }

    // 軸ごとに移動して衝突を解決する。
    this.moveAxis(this.vx * dt, 0, 0);
    this.moveAxis(0, this.vy * dt, 0);
    this.moveAxis(0, 0, this.vz * dt);

    // 接地判定: 少し下に押し付けて衝突するなら地面に付いている。
    this.onGround = this.collides(this.x, this.y - 0.02, this.z);
    if (this.vy <= 0 && this.onGround) this.vy = 0;
  }

  moveAxis(dx, dy, dz) {
    if (dx === 0 && dy === 0 && dz === 0) return;
    this.x += dx;
    this.y += dy;
    this.z += dz;
    if (this.collides(this.x, this.y, this.z)) {
      // 戻す。各軸は 1/1000 ブロック刻みで引き戻し、めり込まない隙間を作る。
      const step = 0.001;
      for (let i = 0; i < 2000; i++) {
        this.x -= dx * step;
        this.y -= dy * step;
        this.z -= dz * step;
        if (!this.collides(this.x, this.y, this.z)) break;
      }
      // 端にぴったり付けず、さらに 0.001 引く。
      this.x -= dx * step;
      this.y -= dy * step;
      this.z -= dz * step;
    }
  }
}

// 足場のある場所を探す（スポーン用）。
export function findSpawn(world) {
  const cx = WX >> 1;
  const cz = WZ >> 1;
  for (let r = 0; r < 60; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (r > 0 && Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx;
        const z = cz + dz;
        if (x < 2 || x >= WX - 2 || z < 2 || z >= WZ - 2) continue;
        const h = world.heights[z * WX + x];
        if (h <= 0 || h >= WY - 8) continue;
        const surface = world.get(x, h, z);
        if (surface !== GRASS) continue; // 草のみ
        if (world.get(x, h + 1, z) !== AIR) continue;
        if (world.get(x, h + 2, z) !== AIR) continue;
        if (world.get(x, h + 3, z) !== AIR) continue;
        return { x: x + 0.5, y: h + 1, z: z + 0.5 };
      }
    }
  }
  return { x: cx + 0.5, y: WY - 6, z: cz + 0.5 };
}