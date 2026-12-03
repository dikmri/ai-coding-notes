// WebGL2 で glb の模型を描く。左右 2 つの枠（Forma と Blender）を、同じ光・同じカメラ・同じ描き方で描く。
// 光は太陽 1 つ・補助の光・空と地面の色の照り返し。影は描かない。どちらの道具の描き方でもない、このページの共通の描き方である。
import { ident, mul, invert, perspective, lookAt } from './mat4.mjs';

const MAX_JOINTS = 32;
const VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_nrm;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec4 a_col;
layout(location=4) in vec4 a_jnt;
layout(location=5) in vec4 a_wgt;
uniform mat4 u_model, u_viewProj;
uniform bool u_skin;
uniform mat4 u_joints[${MAX_JOINTS}];
out vec3 v_pos; out vec3 v_nrm; out vec2 v_uv; out vec4 v_col;
void main() {
  mat4 m = u_model;
  if (u_skin) {
    m = a_wgt.x * u_joints[int(a_jnt.x)] + a_wgt.y * u_joints[int(a_jnt.y)] + a_wgt.z * u_joints[int(a_jnt.z)] + a_wgt.w * u_joints[int(a_jnt.w)];
  }
  vec4 w = m * vec4(a_pos, 1.0);
  v_pos = w.xyz;
  v_nrm = mat3(m) * a_nrm;
  v_uv = a_uv;
  v_col = a_col;
  gl_Position = u_viewProj * w;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 v_pos; in vec3 v_nrm; in vec2 v_uv; in vec4 v_col;
uniform vec4 u_base; uniform float u_metal, u_rough; uniform vec3 u_emit;
uniform bool u_tex; uniform sampler2D u_image;
uniform vec3 u_eye, u_sun, u_fill;
out vec4 o;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec4 base = u_base * v_col;
  if (u_tex) base *= texture(u_image, v_uv);
  if (base.a < 0.004) discard;
  vec3 n = normalize(v_nrm);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(u_eye - v_pos);
  float r = clamp(u_rough, 0.04, 1.0);
  float ndl = max(dot(n, u_sun), 0.0), ndf = max(dot(n, u_fill), 0.0);
  vec3 sky = mix(vec3(0.15, 0.14, 0.13), vec3(0.46, 0.50, 0.56), n.y * 0.5 + 0.5);
  vec3 diffuse = base.rgb * (1.0 - u_metal) * (sky + ndl * vec3(2.3, 2.2, 2.05) + ndf * vec3(0.35, 0.42, 0.55));
  vec3 f0 = mix(vec3(0.04), base.rgb, u_metal);
  float nv = max(dot(n, v), 0.0);
  vec3 fres = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0) * (1.0 - r);
  vec3 h = normalize(u_sun + v);
  float sh = min(2.0 / (r * r * r * r + 1e-4) - 2.0, 2048.0);
  vec3 spec = fres * pow(max(dot(n, h), 0.0), sh) * (sh + 8.0) / 25.0 * ndl * 2.2;
  vec3 rv = reflect(-v, n);
  vec3 env = mix(vec3(0.10, 0.10, 0.11), vec3(0.62, 0.68, 0.76), smoothstep(-0.3, 0.6, rv.y)) * fres * (1.0 - 0.8 * r);
  vec3 c = diffuse + spec + env + u_emit;
  o = vec4(pow(aces(c * 0.9), vec3(1.0 / 2.2)), base.a);
}`;
// 床: 模型の足もとの格子。外へ行くほど薄くする
const GVS = `#version 300 es
layout(location=0) in vec2 a_xz;
uniform mat4 u_viewProj; uniform vec3 u_center; uniform float u_size, u_y;
out vec2 v_xz;
void main() { v_xz = u_center.xz + a_xz * u_size; gl_Position = u_viewProj * vec4(v_xz.x, u_y, v_xz.y, 1.0); }`;
const GFS = `#version 300 es
precision highp float;
in vec2 v_xz; uniform vec3 u_center; uniform float u_size, u_step; uniform vec3 u_line;
out vec4 o;
float grid(vec2 p, float s) { vec2 g = abs(fract(p / s - 0.5) - 0.5) / fwidth(p / s); return 1.0 - min(min(g.x, g.y), 1.0); }
void main() {
  float d = length(v_xz - u_center.xz) / u_size;
  float fade = 1.0 - smoothstep(0.35, 1.0, d);
  float a = max(grid(v_xz, u_step) * 0.45, grid(v_xz, u_step * 10.0));
  o = vec4(u_line, a * fade * 0.8);
}`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`影の計算の組み立てに失敗: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`影の計算のつなぎに失敗: ${gl.getProgramInfoLog(p)}`);
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('この環境では WebGL2 を使えません');
    this.gl = gl;
    this.main = compile(gl, VS, FS);
    this.grid = compile(gl, GVS, GFS);
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.joints = new Float32Array(MAX_JOINTS * 16);
    this.stats = { calls: 0, tris: 0 };
  }

  /** 模型を GPU へ送る。srgb: 材質の色を画面の色（sRGB）として読む（Forma の glb） */
  upload(model, { srgb = false } = {}) {
    const gl = this.gl;
    const textures = model.images.map((im) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, im);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
    const mats = model.materials.map((m) => {
      const rgb = m.base.slice(0, 3).map((c) => (srgb ? toLinear(c) : c));
      const alpha = m.base[3] * (1 - 0.55 * m.transmission);
      return { ...m, rgba: [...rgb, alpha], blend: m.blend || m.transmission > 0 || alpha < 0.999, texture: m.image != null ? textures[m.image] : null };
    });
    const fallback = { rgba: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.6, emissive: [0, 0, 0], blend: false, doubleSided: true, texture: null };
    const meshes = model.meshes.map((mesh) => mesh.primitives.map((p) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const attr = (loc, acc, def) => {
        if (!acc) { gl.disableVertexAttribArray(loc); gl.vertexAttrib4f(loc, ...def); return; }
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, acc.array instanceof Float32Array ? acc.array : new Float32Array(acc.array), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, acc.size, gl.FLOAT, false, 0, 0);
      };
      attr(0, p.position, [0, 0, 0, 1]);
      attr(1, p.normal, [0, 1, 0, 0]);
      attr(2, p.uv, [0, 0, 0, 0]);
      attr(3, p.color, [1, 1, 1, 1]);
      attr(4, p.joints, [0, 0, 0, 0]);
      attr(5, p.weights, [0, 0, 0, 0]);
      let count = p.position.count, type = null;
      if (p.indices) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
        const arr = p.indices.array instanceof Uint8Array ? new Uint16Array(p.indices.array) : p.indices.array;
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        count = arr.length;
        type = arr instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      }
      gl.bindVertexArray(null);
      return { vao, count, type, mat: mats[p.material] || fallback, skinned: !!p.joints, colored: !!p.color };
    }));
    // 模型の大きさ（休みの姿勢の外接箱）
    return { model, meshes };
  }

  resize() {
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return [w, h];
  }

  /** views: [{ rect: [x, y, w, h]（0..1）, items: [{ gpu }], cam: { eye, target, fov }, floor: { y, center, size, step } }] */
  frame(views) {
    const gl = this.gl;
    const [W, H] = this.resize();
    this.stats = { calls: 0, tris: 0 };
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0.043, 0.051, 0.063, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    for (const view of views) {
      const [rx, ry, rw, rh] = view.rect;
      const x = Math.round(rx * W), y = Math.round(ry * H), w = Math.round(rw * W), h = Math.round(rh * H);
      gl.viewport(x, y, w, h);
      gl.scissor(x, y, w, h);
      const { eye, target, fov } = view.cam;
      const dist = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      const vp = mul(perspective(fov, w / h, dist / 200, dist * 30), lookAt(eye, target));
      this.drawFloor(vp, view.floor);
      this.drawItems(vp, eye, view.items);
    }
    gl.disable(gl.SCISSOR_TEST);
    return this.stats;
  }

  drawFloor(vp, f) {
    if (!f) return;
    const gl = this.gl, g = this.grid;
    gl.useProgram(g.p);
    gl.disable(gl.CULL_FACE); // 前の模型の「裏の面を描かない」設定が残ると、床の板が消える
    gl.uniformMatrix4fv(g.u.u_viewProj, false, vp);
    gl.uniform3fv(g.u.u_center, f.center);
    gl.uniform1f(g.u.u_size, f.size);
    gl.uniform1f(g.u.u_y, f.y);
    gl.uniform1f(g.u.u_step, f.step);
    gl.uniform3fv(g.u.u_line, [0.22, 0.30, 0.36]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  drawItems(vp, eye, items) {
    const gl = this.gl, s = this.main;
    gl.useProgram(s.p);
    gl.uniformMatrix4fv(s.u.u_viewProj, false, vp);
    gl.uniform3fv(s.u.u_eye, eye);
    const sun = [0.48, 0.74, 0.47], fill = [-0.7, 0.25, 0.35];
    const nz = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
    gl.uniform3fv(s.u.u_sun, nz(sun));
    gl.uniform3fv(s.u.u_fill, nz(fill));
    gl.uniform1i(s.u.u_image, 0);
    const later = [];
    for (const { gpu } of items) {
      const { model, meshes } = gpu;
      model.nodes.forEach((node) => {
        if (node.mesh == null) return;
        let joints = null;
        if (node.skin != null) {
          const sk = model.skins[node.skin];
          joints = this.joints;
          sk.joints.forEach((j, k) => {
            if (k >= MAX_JOINTS) return;
            const ib = sk.inverseBind ? sk.inverseBind.subarray(k * 16, k * 16 + 16) : ident();
            joints.set(mul(model.nodes[j].world, ib), k * 16);
          });
        }
        for (const prim of meshes[node.mesh]) {
          const job = { prim, node, joints: joints && prim.skinned ? joints.slice() : null };
          if (prim.mat.blend) later.push(job); else this.drawPrim(job);
        }
      });
    }
    if (later.length) {
      // 半透明は奥から順に描く（ノードの位置で並べる簡単な方法）
      const d = (j) => { const w = j.node.world; return (w[12] - eye[0]) ** 2 + (w[13] - eye[1]) ** 2 + (w[14] - eye[2]) ** 2; };
      later.sort((a, b) => d(b) - d(a));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const job of later) this.drawPrim(job);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  drawPrim({ prim, node, joints }) {
    const gl = this.gl, u = this.main.u, m = prim.mat;
    if (m.doubleSided) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
    gl.uniform1i(u.u_skin, joints ? 1 : 0);
    if (joints) gl.uniformMatrix4fv(u.u_joints, false, joints);
    gl.uniformMatrix4fv(u.u_model, false, node.world);
    gl.uniform4fv(u.u_base, m.rgba);
    gl.uniform1f(u.u_metal, m.metallic);
    gl.uniform1f(u.u_rough, m.roughness);
    gl.uniform3fv(u.u_emit, m.emissive);
    gl.uniform1i(u.u_tex, m.texture ? 1 : 0);
    if (m.texture) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.texture); }
    gl.bindVertexArray(prim.vao);
    if (prim.type) gl.drawElements(gl.TRIANGLES, prim.count, prim.type, 0);
    else gl.drawArrays(gl.TRIANGLES, 0, prim.count);
    this.stats.calls++;
    this.stats.tris += prim.count / 3;
  }

  /** 休みの姿勢の外接箱（世界の座標） */
  static bounds(models) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const model of models) {
      model.nodes.forEach((n) => {
        if (n.mesh == null) return;
        for (const p of model.meshes[n.mesh].primitives) {
          const a = p.position;
          const mn = a.min || [0, 0, 0], mx = a.max || [0, 0, 0];
          const w = n.skin != null ? ident() : n.world;
          for (let k = 0; k < 8; k++) {
            const c = [k & 1 ? mx[0] : mn[0], k & 2 ? mx[1] : mn[1], k & 4 ? mx[2] : mn[2]];
            const x = w[0] * c[0] + w[4] * c[1] + w[8] * c[2] + w[12], y = w[1] * c[0] + w[5] * c[1] + w[9] * c[2] + w[13], z = w[2] * c[0] + w[6] * c[1] + w[10] * c[2] + w[14];
            lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z);
            hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
          }
        }
      });
    }
    return { lo, hi };
  }
}

export { invert };
