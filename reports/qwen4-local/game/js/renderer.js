// WebGL2 での描画。チャンクごとのメッシュ、雾、空、フラスタムカリング。

import { CHUNK, CX, CZ } from './world.js';
import { createTextureArray } from './textures.js';

// 空と雾の色（地平に近い暖かみのある色 -> 高いほど青）。
const SKY_ZENITH = [0.36, 0.55, 0.72];
const SKY_HORIZON = [0.83, 0.87, 0.88];
const UW_ZENITH = [0.08, 0.28, 0.4];
const UW_HORIZON = [0.1, 0.35, 0.48];
const FOG_MIN = 40;
const FOG_MAX = 110;

const TERRAIN_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;
layout(location = 2) in float aLayer;
layout(location = 3) in float aShade;

uniform mat4 uProj;
uniform mat4 uView;

out vec2 vUV;
out float vLayer;
out float vShade;
out float vDist;

void main() {
  vec4 view = uView * vec4(aPos, 1.0);
  gl_Position = uProj * view;
  vUV = aUV;
  vLayer = aLayer;
  vShade = aShade;
  vDist = length(view.xyz);
}`;

const TERRAIN_FS = `#version 300 es
precision highp float;
precision highp int;

uniform highp sampler2DArray uTex;
uniform vec3 uFogColor;
uniform vec2 uFogRange; // min, max
uniform float uAlpha;

in vec2 vUV;
in float vLayer;
in float vShade;
in float vDist;

out vec4 outColor;

void main() {
  vec4 texel = texture(uTex, vec3(vUV, vLayer));
  vec3 color = texel.rgb * vShade;
  float fog = clamp((vDist - uFogRange.x) / (uFogRange.y - uFogRange.x), 0.0, 1.0);
  color = mix(color, uFogColor, fog);
  outColor = vec4(color, texel.a * uAlpha);
}`;

const SKY_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.9999, 1.0);
}`;

const SKY_FS = `#version 300 es
precision highp float;

in vec2 vNdc;
out vec4 outColor;

uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;

void main() {
  vec3 dir = normalize(uForward + uRight * (vNdc.x * uTanHalfFov * uAspect)
                      + uUp * (vNdc.y * uTanHalfFov));
  float t = clamp(dir.y, 0.0, 1.0);
  vec3 color = mix(uHorizon, uZenith, pow(t, 0.55));
  // 地平線付近の帯
  color = mix(color, uHorizon * 1.06, exp(-abs(dir.y) * 9.0) * 0.5);
  // 太陽（地平より上に出す）
  float sun = dot(dir, uSunDir);
  color += vec3(1.0, 0.92, 0.75) * pow(max(sun, 0.0), 900.0) * 1.2;
  color += vec3(1.0, 0.85, 0.6) * pow(max(sun, 0.0), 24.0) * 0.12;
  outColor = vec4(color, 1.0);
}`;

function makeShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader compile error: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function makeProgram(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  gl.attachShader(prog, makeShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, makeShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('Program link error: ' + gl.getProgramInfoLog(prog));
  }
  return prog;
}

// 列主の 4x4 行列（WebGL 規約）。
function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function lookRotation(yaw, pitch) {
  // ビュー行列の回転部分。カメラの右/上/手前を列に持つ。
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const right = [cy, 0, -sy];
  const up = [sy * sp, cp, cy * sp];
  const fwd = [-sy * cp, sp, -cy * cp]; // 視線方向（player.js の lookDir と一致）
  return { right, up, fwd };
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 非対応のブラウザです。');
    this.gl = gl;
    this.canvas = canvas;

    this.terrainProg = makeProgram(gl, TERRAIN_VS, TERRAIN_FS);
    this.skyProg = makeProgram(gl, SKY_VS, SKY_FS);

    this.uTerrain = {
      proj: gl.getUniformLocation(this.terrainProg, 'uProj'),
      view: gl.getUniformLocation(this.terrainProg, 'uView'),
      tex: gl.getUniformLocation(this.terrainProg, 'uTex'),
      fogColor: gl.getUniformLocation(this.terrainProg, 'uFogColor'),
      fogRange: gl.getUniformLocation(this.terrainProg, 'uFogRange'),
      alpha: gl.getUniformLocation(this.terrainProg, 'uAlpha'),
    };
    this.uSky = {
      right: gl.getUniformLocation(this.skyProg, 'uRight'),
      up: gl.getUniformLocation(this.skyProg, 'uUp'),
      forward: gl.getUniformLocation(this.skyProg, 'uForward'),
      tanHalfFov: gl.getUniformLocation(this.skyProg, 'uTanHalfFov'),
      aspect: gl.getUniformLocation(this.skyProg, 'uAspect'),
      zenith: gl.getUniformLocation(this.skyProg, 'uZenith'),
      horizon: gl.getUniformLocation(this.skyProg, 'uHorizon'),
      sunDir: gl.getUniformLocation(this.skyProg, 'uSunDir'),
    };

    this.texture = createTextureArray(gl);
    gl.uniform1i(this.uTerrain.tex, 0);

    // 空の三角形（全画面）。
    this.skyVao = gl.createVertexArray();
    gl.bindVertexArray(this.skyVao);
    const skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 3, -1, -1, 3,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // チャンクごとの VAO/バッファ。
    this.chunkMeshes = new Array(CX * CZ).fill(null);
    this.chunksDirty = true;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
  }

  // メッシュを GPU にアップロードする。
  uploadChunk(ci, mesh) {
    const gl = this.gl;
    let entry = this.chunkMeshes[ci];
    if (!entry) {
      entry = { opaque: null, water: null };
      this.chunkMeshes[ci] = entry;
    }
    entry.opaque = this.uploadPart(entry.opaque, mesh.opaque);
    entry.water = this.uploadPart(entry.water, mesh.water);
  }

  uploadPart(part, mesh) {
    const gl = this.gl;
    if (mesh.vertices.length === 0) {
      if (part) gl.deleteVertexArray(part.vao);
      return null;
    }
    if (!part) {
      part = { vao: gl.createVertexArray(), vbo: gl.createBuffer(), ebo: gl.createBuffer(), count: 0 };
    }
    gl.bindVertexArray(part.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    const stride = 7 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 5 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 6 * 4);
    gl.bindVertexArray(null);
    part.count = mesh.indices.length;
    return part;
  }


  render(cam, world, underwater) {
    const gl = this.gl;
    const { width, height } = this.canvas;
    gl.viewport(0, 0, width, height);

    const proj = perspective(70 * Math.PI / 180, width / height, 0.1, 300);
    const { right, up, fwd } = lookRotation(cam.yaw, cam.pitch);

    // ビュー行列: 回転の転置 * 平行移動
    const view = new Float32Array([
      right[0], up[0], -fwd[0], 0,
      right[1], up[1], -fwd[1], 0,
      right[2], up[2], -fwd[2], 0,
      -(right[0] * cam.x + right[1] * cam.y + right[2] * cam.z),
      -(up[0] * cam.x + up[1] * cam.y + up[2] * cam.z),
      (fwd[0] * cam.x + fwd[1] * cam.y + fwd[2] * cam.z),
      1,
    ]);

    gl.clearColor(SKY_HORIZON[0], SKY_HORIZON[1], SKY_HORIZON[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 空
    gl.useProgram(this.skyProg);
    gl.depthMask(false);
    gl.uniform3fv(this.uSky.right, right);
    gl.uniform3fv(this.uSky.up, up);
    gl.uniform3fv(this.uSky.forward, fwd);
    gl.uniform1f(this.uSky.tanHalfFov, Math.tan(35 * Math.PI / 180));
    gl.uniform1f(this.uSky.aspect, width / height);
    if (underwater) {
      gl.uniform3fv(this.uSky.zenith, UW_ZENITH);
      gl.uniform3fv(this.uSky.horizon, UW_HORIZON);
      gl.uniform3f(this.uSky.sunDir, 0, 1, 0);
    } else {
      gl.uniform3fv(this.uSky.zenith, SKY_ZENITH);
      gl.uniform3fv(this.uSky.horizon, SKY_HORIZON);
      gl.uniform3f(this.uSky.sunDir, 0.45, 0.62, -0.64);
    }
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);

    // 地形
    gl.useProgram(this.terrainProg);
    gl.uniformMatrix4fv(this.uTerrain.proj, false, proj);
    gl.uniformMatrix4fv(this.uTerrain.view, false, view);
    const fogColor = underwater ? UW_HORIZON : SKY_HORIZON;
    gl.uniform3fv(this.uTerrain.fogColor, fogColor);
    gl.uniform2f(this.uTerrain.fogRange, underwater ? 2 : FOG_MIN, underwater ? 24 : FOG_MAX);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);

    // 不透明
    gl.disable(gl.BLEND);
    gl.uniform1f(this.uTerrain.alpha, 1);
    for (let ci = 0; ci < this.chunkMeshes.length; ci++) {
      const part = this.chunkMeshes[ci] && this.chunkMeshes[ci].opaque;
      if (!part) continue;
      const cx = ci % CX;
      const cz = (ci / CX) | 0;
      if (!this.chunkVisible(cx, cz, cam, view)) continue;
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
    }

    // 水（手前 -> 奥の簡易ソート）
    const waterParts = [];
    for (let ci = 0; ci < this.chunkMeshes.length; ci++) {
      const part = this.chunkMeshes[ci] && this.chunkMeshes[ci].water;
      if (!part) continue;
      const cx = ci % CX;
      const cz = (ci / CX) | 0;
      const centerX = cx * CHUNK + CHUNK / 2;
      const centerZ = cz * CHUNK + CHUNK / 2;
      const dx = centerX - cam.x;
      const dz = centerZ - cam.z;
      waterParts.push({ part, dist: dx * dx + dz * dz });
    }
    waterParts.sort((a, b) => b.dist - a.dist);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform1f(this.uTerrain.alpha, 0.72);
    for (const wp of waterParts) {
      gl.bindVertexArray(wp.part.vao);
      gl.drawElements(gl.TRIANGLES, wp.part.count, gl.UNSIGNED_INT, 0);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  // 画面に写っているチャンクかどうか（背面と遠景を切り捨てる）。
  chunkVisible(cx, cz, cam, view) {
    const centerX = cx * CHUNK + CHUNK / 2 - cam.x;
    const centerY = 24 - cam.y;
    const centerZ = cz * CHUNK + CHUNK / 2 - cam.z;
    const distSq = centerX * centerX + centerY * centerY + centerZ * centerZ;
    if (distSq > (FOG_MAX + 14) * (FOG_MAX + 14)) return false;
    // view 行列の 3 列目（z 軸）で内積: 手前の側だけ描く。
    const vz = view[2] * centerX + view[6] * centerY + view[10] * centerZ;
    const radius = 12 + 8;
    return vz < radius;
  }
}