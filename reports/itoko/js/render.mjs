// 場面 7 を WebGL2 で描く。時刻 t（秒）を渡すと、その瞬間の 1 コマを描く。
//   場所: Blender で作った形と絵（set.json / set.bin / tex）。太陽の影（影の地図）と、上から見た「空の見え方」で明るさを決める
//   人:   VRM を vrm2js で詰めたデータ。骨の向きは track、髪は揺れもの（VRM 0.x の決まり）で動かす。目は視線の先を見る
//   小道具: 修業証書（文字は canvas で描く）とお手玉 2 つ。障子 1 枚は開け閉めする
// 座標は glTF（VRM 0.x）の軸: +Y が上、人は -Z を向く。
import { cutIndex, clampToCut, sampleVec, sampleQuat, sampleProp, eventAt, voiceAt } from './track.mjs';

const TYPES = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Float32Array };

// ---------------------------------------------------------------- 数の計算
function b64(s) { const r = atob(s), u = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; }
function dequant(q, min, max, k) {
  const out = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) { const a = i % k; out[i] = min[a] + q[i] / 65535 * (max[a] - min[a]); }
  return out;
}
function octDecode(e) {
  const out = new Float32Array(e.length / 2 * 3);
  for (let i = 0, j = 0; i < e.length; i += 2, j += 3) {
    let x = e[i] / 127, y = e[i + 1] / 127; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1); y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1); }
    const l = Math.hypot(x, y, z) || 1; out[j] = x / l; out[j + 1] = y / l; out[j + 2] = z / l;
  }
  return out;
}
function morphInto(dst, base, morphs) {
  dst.set(base);
  for (const { idx, d, scale, w } of morphs) {
    if (!w) continue;
    for (let k = 0; k < idx.length; k++) { const v = idx[k] * 3; dst[v] += d[k * 3] * scale * w; dst[v + 1] += d[k * 3 + 1] * scale * w; dst[v + 2] += d[k * 3 + 2] * scale * w; }
  }
  return dst;
}
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
function qrot(q, v) {
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
}
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function qfromTo(a, b) {
  a = norm3(a); b = norm3(b);
  const d = dot(a, b);
  if (d < -0.999999) return [0, 0, 1, 0];
  const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + d], l = Math.hypot(...q);
  return q.map((v) => v / l);
}
// 揺れもの 1 つ分（VRM 0.x の決まり）
function springStep(s, pos, rest, dt, spheres) {
  const tail = [pos[0] + rest[0] * s.len, pos[1] + rest[1] * s.len, pos[2] + rest[2] * s.len];
  if (!s.cur) { s.cur = tail; s.prev = tail.slice(); }
  let nx = [0, 1, 2].map((c) => s.cur[c] + (s.cur[c] - s.prev[c]) * (1 - s.drag) + rest[c] * s.stiff * dt + s.gdir[c] * s.grav * dt);
  const fix = () => { const d = norm3([nx[0] - pos[0], nx[1] - pos[1], nx[2] - pos[2]]); nx = [pos[0] + d[0] * s.len, pos[1] + d[1] * s.len, pos[2] + d[2] * s.len]; };
  fix();
  for (const c of spheres) {
    const r = s.hit + c.r, d = [nx[0] - c.p[0], nx[1] - c.p[1], nx[2] - c.p[2]], l = Math.hypot(...d);
    if (l < r && l > 1e-6) { nx = [c.p[0] + d[0] / l * r, c.p[1] + d[1] / l * r, c.p[2] + d[2] / l * r]; fix(); }
  }
  s.prev = s.cur; s.cur = nx;
  return qfromTo(rest, [nx[0] - pos[0], nx[1] - pos[1], nx[2] - pos[2]]);
}
// 視線の縮め方（VRM の lookAt の決まり。目は 8〜12 度までしか回さない）
function lookAtMap(a, m) {
  const k = m.curve || [], n = k.length / 4, x = Math.min(1, Math.max(0, a / m.xRange));
  if (n < 2 || x <= k[0]) return (n ? k[1] : x) * m.yRange;
  let j = 0; while (j < n - 2 && x > k[(j + 1) * 4]) j++;
  const [t0, v0, , o0] = k.slice(j * 4, j * 4 + 4), [t1, v1, i1] = k.slice(j * 4 + 4, j * 4 + 7), d = t1 - t0;
  if (x >= t1 || d <= 0) return v1 * m.yRange;
  const s = (x - t0) / d, s2 = s * s, s3 = s2 * s;
  return ((2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * d * o0 + (3 * s2 - 2 * s3) * v1 + (s3 - s2) * d * i1) * m.yRange;
}
function eyeAngles(v, side, la) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1, D2R = Math.PI / 180;
  const yaw = Math.atan2(-v[0], -v[2]) / D2R, pit = Math.asin(Math.max(-1, Math.min(1, v[1] / l))) / D2R;
  const outer = (yaw > 0) === (side === 'left');
  const y = Math.sign(yaw) * lookAtMap(Math.abs(yaw), outer ? la.horizontalOuter : la.horizontalInner);
  const p = Math.sign(pit) * lookAtMap(Math.abs(pit), pit > 0 ? la.verticalUp : la.verticalDown);
  return [y * D2R, p * D2R];
}
function trs(t, r, m = new Float32Array(16)) {
  const [x, y, z, w] = r;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w); m[3] = 0;
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w); m[7] = 0;
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y); m[11] = 0;
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}
function mul(a, b, o = new Float32Array(16)) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function viewMat(p, fwd, up) {
  const f = norm3(fwd), s = norm3(cross(f, up)), u = cross(s, f);
  return Float32Array.of(s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, p), -dot(u, p), dot(f, p), 1);
}
function perspective(fovy, asp, n, f) {
  const k = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
  m[0] = k / asp; m[5] = k; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
  return m;
}
function ortho(l, r, b, t, n, f) {
  const m = new Float32Array(16);
  m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n); m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); m[15] = 1;
  return m;
}
// VRM 0.x の MToon の色と、Blender の頂点の色（空）は sRGB の値。光の計算の前に直線の値へ戻す
const lin = (c) => c.slice(0, 3).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const IDENT = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------------------------------------------------------------- 光（カットの光: 昼と夕方）
const LIGHTS = {
  day: { sun: [1.0, 0.96, 0.9], sunK: 2.4, ambSky: [0.52, 0.62, 0.78], ambGround: [0.34, 0.3, 0.25], indoorMin: 0.48, skyTop: [0.55, 0.72, 0.92], skyHor: [0.93, 0.92, 0.88], skyGain: 1.15, char: [1.0, 0.98, 0.95], haze: 0.006, back: 0.4, expo: 1.0 },
  evening: { sun: [1.0, 0.66, 0.36], sunK: 3.4, ambSky: [0.34, 0.3, 0.38], ambGround: [0.24, 0.17, 0.13], indoorMin: 0.3, skyTop: [0.42, 0.42, 0.62], skyHor: [1.05, 0.7, 0.46], skyGain: 0.95, char: [0.86, 0.72, 0.62], haze: 0.008, back: 0.62, expo: 1.05 },
};
// 暗転（カットの始まりと終わり、秒）
const FADE_IN = { '7-01': 1.2, '7-14': 0.7 }, FADE_OUT = { '7-13': 0.7, '7-14': 2.2 };

// ---------------------------------------------------------------- シェーダー
const LIGHT = `
uniform highp sampler2DShadow SM; uniform highp mat4 LVP; uniform float smTexel;
uniform highp sampler2D SV; uniform highp mat4 SVP;
uniform vec3 sunDir, sunCol, ambSky, ambGround, camPos, hazeCol; uniform float indoorMin, hazeK;
float shadowAt(vec3 w) {
  vec4 p = LVP * vec4(w, 1.); vec3 c = p.xyz * .5 + .5;
  if (c.x <= 0. || c.x >= 1. || c.y <= 0. || c.y >= 1. || c.z >= 1.) return 1.;
  float s = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(SM, vec3(c.xy + vec2(x, y) * smTexel, c.z - .0004));
  return s / 9.;
}
// 空の見え方: 上から見た場所の高さの地図で、まわり 1.4m の 9 か所の上に屋根や軒が無いかを数える
float skyVis(vec3 w) {
  float v = 0.;
  for (int i = 0; i < 9; i++) {
    float a = float(i) * 2.39996, r = i == 0 ? 0. : .3 + .13 * float(i);
    vec4 p = SVP * vec4(w.x + cos(a) * r, w.y + .1, w.z + sin(a) * r, 1.); vec3 c = p.xyz * .5 + .5;
    v += (c.x <= 0. || c.x >= 1. || c.y <= 0. || c.y >= 1.) ? 1. : step(c.z, texture(SV, c.xy).r + .001);
  }
  return v / 9.;
}
vec3 haze(vec3 col, vec3 w) { return mix(col, hazeCol, 1. - exp(-length(w - camPos) * hazeK)); }`;

const VS_STATIC = `#version 300 es
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec2 aUV;
uniform mat4 VP, M;
out vec3 vW, vN; out vec2 vUV;
void main() { vec4 w = M * vec4(aP, 1.); vW = w.xyz; vN = mat3(M) * aN; vUV = aUV; gl_Position = VP * w; }`;

const FS_STATIC = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D TX; uniform int kind; uniform vec3 base, skyTop, skyHor; uniform float skyGain, back;
in vec3 vW, vN; in vec2 vUV; out vec4 O;
void main() {
  if (kind == 2) {                         // 空: 上は薄い青、地平は白っぽい（Blender の空と同じ色）
    vec3 d = normalize(vW - camPos); float k = pow(max(d.y, 0.), .6);
    vec3 c = mix(skyHor, skyTop, k) * skyGain + sunCol * .06 * pow(max(dot(d, sunDir), 0.), 16.);
    O = vec4(c, 1.); return;
  }
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  vec3 a = base;
  if (kind != 3) a *= texture(TX, vUV).rgb;
  if (kind == 4 && !gl_FrontFacing) a = base * .9;   // 証書の裏は無地
  float sh = shadowAt(vW + N * .006), sv = skyVis(vW);
  vec3 amb = mix(ambGround, ambSky, N.y * .5 + .5) * mix(indoorMin, 1., sv);
  vec3 col = a * (amb + sunCol * max(dot(N, sunDir), 0.) * sh);
  // 障子の紙と証書: 反対側から日が当たると、透けて明るくなる。影の地図を紙の向こう側で読むので、人の影が紙に映る
  if (kind == 1 || kind == 4) col += a * sunCol * max(dot(-N, sunDir), 0.) * shadowAt(vW + sunDir * .03) * back;
  O = vec4(haze(col, vW), 1.);
}`;

const VS_SKIN = `#version 300 es
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec2 aUV; layout(location = 3) in uvec4 aJ; layout(location = 4) in vec4 aW;
uniform highp sampler2D J; uniform sampler2D TW; uniform mat4 VP; uniform vec3 camPos; uniform float outline;
out vec3 vN, vW; out vec2 vUV;
mat4 jm(uint i) { int k = int(i); return mat4(texelFetch(J, ivec2(0, k), 0), texelFetch(J, ivec2(1, k), 0), texelFetch(J, ivec2(2, k), 0), texelFetch(J, ivec2(3, k), 0)); }
void main() {
  mat4 S = jm(aJ.x) * aW.x + jm(aJ.y) * aW.y + jm(aJ.z) * aW.z + jm(aJ.w) * aW.w;
  vec4 p = S * vec4(aP, 1.); vec3 n = normalize(mat3(S) * aN);
  // 輪郭線: 遠いほど少し太くして、引いた画面でも線が消えないようにする
  if (outline > 0.) p.xyz += n * outline * texture(TW, aUV).r * clamp(length(p.xyz - camPos) / 1.2, .7, 2.5);
  vN = n; vW = p.xyz; vUV = aUV; gl_Position = VP * p;
}`;

const FS_SKIN = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D TM, TA, TS; uniform int mode, isOutline; uniform float cutoff, shadeShift, shadeToony, outlineMix, alphaFromMask;
uniform vec3 color, shadeColor, outlineColor, Lk, charLight;
in vec3 vN, vW; in vec2 vUV; out vec4 O;
void main() {
  vec4 m = texture(TM, vUV); float a = alphaFromMask > .5 ? texture(TA, vUV).r : 1.;
  if (mode == 1 && a < cutoff) discard;
  vec3 lit = color * m.rgb, shade = shadeColor * texture(TS, vUV).rgb;
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  float sh = shadowAt(vW + N * .02), sv = skyVis(vW);
  float hi = mix(1., shadeShift, shadeToony);
  float li = clamp((dot(N, Lk) - shadeShift) / max(1e-4, hi - shadeShift), 0., 1.) * mix(.8, 1., sh);   // 影の中は陰の色が少し増える（アニメの絵なので、髪の影などで顔を汚さない）
  vec3 col = mix(shade, lit, li) * charLight * mix(.82, 1., sv) * mix(.9, 1., sh);
  vec3 V = normalize(camPos - vW);
  col += sunCol * .04 * pow(1. - max(dot(N, V), 0.), 4.) * sh;
  if (isOutline == 1) col = outlineColor * mix(vec3(1.), col, outlineMix);
  float alpha = mode == 2 ? a * m.a : 1.;
  O = vec4(haze(col, vW), alpha);
}`;

const FS_DEPTH = `#version 300 es
precision mediump float;
void main() {}`;
const FS_DEPTH_SKIN = `#version 300 es
precision mediump float;
uniform sampler2D TM, TA; uniform int mode; uniform float alphaFromMask;
in vec2 vUV;
void main() { if (mode != 0) { float a = alphaFromMask > .5 ? texture(TA, vUV).r : texture(TM, vUV).a; if (a < .5) discard; } }`;

const VS_FULL = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;
const FS_POST = `#version 300 es
precision highp float;
uniform sampler2D C; uniform vec2 R; uniform float fade, expo, T; out vec4 O;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  vec3 col = texture(C, uv).rgb * expo;
  vec3 bl = (textureLod(C, uv, 3.).rgb * .5 + textureLod(C, uv, 5.).rgb * .3 + textureLod(C, uv, 6.5).rgb * .2) * expo;
  col += max(bl - .9, 0.) * .3;                                   // 明るい紙や空のにじみ
  col = col * (2.51 * col + .03) / (col * (2.43 * col + .59) + .14);
  col *= .62 + .38 * pow(16. * uv.x * uv.y * (1. - uv.x) * (1. - uv.y), .2);
  col = pow(clamp(col, 0., 1.), vec3(1. / 2.2)) + (hash(gl_FragCoord.xy + fract(T * 7.) * 517.) - .5) * .012;
  O = vec4(col * fade, 1.);
}`;

// ---------------------------------------------------------------- 本体
export function createRenderer(canvas, A, { log = () => {}, capture = false } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: capture, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 が使えません');
  const HDR = !!gl.getExtension('EXT_color_buffer_float');
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const T = A.track;

  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  function program(vs, fs) {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, nm); }
    return { p, u };
  }
  const P = {
    stat: program(VS_STATIC, FS_STATIC), skin: program(VS_SKIN, FS_SKIN),
    depth: program(VS_STATIC, FS_DEPTH), depthSkin: program(VS_SKIN, FS_DEPTH_SKIN), post: program(VS_FULL, FS_POST),
  };
  // 画像の番号: 0 影の地図、1 空の見え方、2〜5 材質の絵、6 骨
  for (const pr of [P.stat, P.skin, P.depthSkin]) {
    gl.useProgram(pr.p);
    for (const [n, unit] of [['SM', 0], ['SV', 1], ['TX', 2], ['TM', 2], ['TA', 3], ['TS', 4], ['TW', 5], ['J', 6]]) if (pr.u[n]) gl.uniform1i(pr.u[n], unit);
  }
  gl.useProgram(P.post.p); gl.uniform1i(P.post.u.C, 0);

  // ---- 絵 ----
  const white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  function upload(src, { srgb = true, flip = false } = {}) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  async function image(url, opt) { const im = new Image(); im.src = url; await im.decode(); return upload(im, opt); }

  // ---- 場所 ----
  const setParts = [], setMats = {};
  const sbuf = A.set ? A.sbin : null;
  const sview = (r) => new TYPES[r.t](sbuf, r.o, r.n);
  const jobs = [];
  for (const [name, m] of Object.entries(A.set.materials)) {
    const kind = { lit: 0, paper: 1, sky: 2, plain: 3 }[m.kind] ?? 0;
    const mat = { name, kind, base: m.color || [1, 1, 1], tex: white };
    if (kind === 0 || kind === 1) mat.base = [1, 1, 1];
    if (m.file) jobs.push(image(A.base + 'data/' + m.file, { flip: true }).then((t) => {
      mat.tex = t; gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    }));
    setMats[name] = mat;
  }
  function staticMesh(pos, nrm, nrmNorm, uv, idx) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const attr = (data, loc, size, type, normd) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, normd, 0, 0); };
    attr(pos, 0, 3, gl.FLOAT, false);
    attr(nrm, 1, 3, nrm instanceof Int8Array ? gl.BYTE : gl.FLOAT, nrmNorm);
    attr(uv, 2, 2, gl.FLOAT, false);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: idx.length, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
  }
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const part of A.set.parts) {
    const pos = sview(part.pos);
    const mesh = staticMesh(pos, sview(part.nrm), true, sview(part.uv), sview(part.idx));
    const mat = setMats[part.mat];
    setParts.push({ ...mesh, mat, node: part.node });
    if (mat.kind !== 2 && !part.node) for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { bounds[c] = Math.min(bounds[c], pos[i + c]); bounds[c + 3] = Math.max(bounds[c + 3], pos[i + c]); }
  }

  // ---- 小道具 ----
  // 証書: Blender の形（横 30cm・縦 22cm、+Z が表）を glTF の軸へ。お手玉: 半径 2.8cm、縦を 0.75 倍
  const C3 = (v) => [-v[0], v[2], v[1]];
  const certTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 600; cv.height = 440;
    const g = cv.getContext('2d');
    g.fillStyle = '#efe8d4'; g.fillRect(0, 0, 600, 440);
    g.strokeStyle = '#6b5a3e'; g.lineWidth = 6; g.strokeRect(22, 22, 556, 396); g.lineWidth = 2; g.strokeRect(34, 34, 532, 372);
    g.fillStyle = '#2a2018'; g.font = '700 46px "Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    [...'修業証書'].forEach((ch, i) => g.fillText(ch, 520, 92 + i * 58));
    // 本文は読めない細い線（縦書きの行）にする
    g.fillStyle = '#4a3d30';
    for (let col = 0; col < 9; col++) {
      const x = 452 - col * 42, n = 4 + Math.floor(hash1(col) * 6);
      for (let k = 0; k < n; k++) { const y = 80 + k * 30 + hash1(col * 7 + k) * 6; g.fillRect(x - 9, y, 18 - hash1(k + col) * 6, 3 + hash1(col + k * 3) * 3); }
    }
    g.fillStyle = '#b8322a'; g.globalAlpha = .85; g.fillRect(70, 300, 64, 64); g.globalAlpha = 1;
    g.strokeStyle = '#efe8d4'; g.lineWidth = 3; g.strokeRect(78, 308, 48, 48);
    return upload(cv, { flip: true });
  })();
  const certMat = { name: 'cert', kind: 4, base: [1, 1, 1], tex: certTex };
  const cert = (() => {
    const w = 0.30, h = 0.22, B = [[-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0]];
    return staticMesh(Float32Array.from(B.flatMap(C3)), Float32Array.from([0, 1, 2, 3].flatMap(() => C3([0, 0, 1]))), false,
      Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1), Uint16Array.of(0, 1, 2, 0, 2, 3));
  })();
  const ball = (() => {
    const P2 = [], N2 = [], U2 = [], I2 = [], S = 12, R = 0.028;
    for (let i = 0; i <= S; i++) for (let j = 0; j <= S * 2; j++) {
      const th = i / S * Math.PI, ph = j / (S * 2) * Math.PI * 2, n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      P2.push(n[0] * R, n[1] * R * 0.75, n[2] * R); const nn = norm3([n[0], n[1] / 0.75, n[2]]); N2.push(...nn); U2.push(j / (S * 2), i / S);
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < S * 2; j++) { const a = i * (S * 2 + 1) + j, b = a + S * 2 + 1; I2.push(a, a + 1, b, a + 1, b + 1, b); }
    return staticMesh(Float32Array.from(P2), Float32Array.from(N2), false, Float32Array.from(U2), Uint16Array.from(I2));
  })();
  const ballMats = [{ name: 'otedama0', kind: 3, base: [0.75, 0.15, 0.2], tex: white }, { name: 'otedama1', kind: 3, base: [0.2, 0.35, 0.65], tex: white }];

  // ---- 動きのデータ ----
  const tview = (r) => new TYPES[r.t](A.tbin, r.o, r.n);
  const chan = (c) => ({ f: tview(c.f), v: c.v ? tview(c.v) : null, q: c.q ? tview(c.q) : null, m: c.m ? tview(c.m) : null });
  const camT = Object.fromEntries(Object.entries(T.cam).map(([k, c]) => [k, chan(c)]));
  const propT = Object.fromEntries(Object.entries(T.props).map(([k, c]) => [k, chan(c)]));
  const shojiT = chan(T.shoji0);
  const mouthOf = Object.fromEntries(Object.entries(A.mouth.mouth).map(([k, s]) => [k, b64(s)]));

  // ---- 人 ----
  const chars = Object.entries(A.chars).map(([key, D], ci) => makeChar(key, D, T.chars[key], ci));
  function makeChar(key, D, TC, ci) {
    const bytes = b64(D.bin);
    const view = (r) => new TYPES[r.t](bytes.buffer, bytes.byteOffset + r.o, r.n);
    const texColor = {}, texAlpha = {};
    for (const [k, im] of Object.entries(D.images)) {
      jobs.push(image(im.color).then((t) => { texColor[k] = t; }));
      if (im.alpha) jobs.push(image(im.alpha, { srgb: false }).then((t) => { texAlpha[k] = t; }));
    }
    const draws = [], faces = [];
    D.meshes.forEach((m, mi) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const attr = (data, loc, size, type, normd, int, dyn) => {
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); gl.enableVertexAttribArray(loc);
        if (int) gl.vertexAttribIPointer(loc, size, type, 0, 0); else gl.vertexAttribPointer(loc, size, type, normd, 0, 0);
        return b;
      };
      const pos = dequant(view(m.pos), m.pos.min, m.pos.max, 3);
      const posBuf = attr(pos, 0, 3, gl.FLOAT, false, false, m.morphs.length > 0);
      attr(octDecode(view(m.nrm)), 1, 3, gl.FLOAT, false);
      attr(dequant(view(m.uv), m.uv.min, m.uv.max, 2), 2, 2, gl.FLOAT, false);
      attr(view(m.jnt), 3, 4, gl.UNSIGNED_BYTE, false, true);
      attr(view(m.wgt), 4, 4, gl.UNSIGNED_BYTE, true);
      if (m.morphs.length) faces.push({ mi, base: pos, cur: new Float32Array(pos), buf: posBuf, morphs: m.morphs.map((x) => ({ idx: view(x.idx), d: view(x.d), scale: x.scale, w: 0 })) });
      const hakama = /_hakama_stand/.test(m.name) ? 'stand' : /_hakama_seiza/.test(m.name) ? 'seiza' : null;
      for (const p of m.prims) {
        const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); const idx = view(p.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
        draws.push({ vao, ib, count: p.idx.n, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mat: D.materials[p.mat], hakama });
      }
    });
    gl.bindVertexArray(null);
    draws.sort((a, b) => a.mat.queue - b.mat.queue);

    const N = D.nodes, H = D.humanoid, kids = N.map(() => []);
    N.forEach((n, i) => { if (n.parent >= 0) kids[n.parent].push(i); });
    const order = [];
    N.forEach((n, i) => { if (n.parent < 0) (function walk(j) { order.push(j); kids[j].forEach(walk); })(i); });
    const nodeOf = Object.fromEntries(N.map((n, i) => [n.name, i]));
    const LIN = [0, 0, 0, 1, 1, 1, 1, 0];
    const LOOK = D.lookAt?.verticalUp ? D.lookAt : { horizontalInner: { curve: LIN, xRange: 90, yRange: 8 }, horizontalOuter: { curve: LIN, xRange: 90, yRange: 12 }, verticalDown: { curve: LIN, xRange: 90, yRange: 10 }, verticalUp: { curve: LIN, xRange: 90, yRange: 10 } };
    // 揺れもの: 髪だけ（胸・スカート・フードの揺れものは使わない。衣装はそれらの骨を使っていない）
    const springs = new Map();
    for (const g of D.springs) {
      if (/bust|skirt|hood/i.test(g.comment || '')) continue;
      const setup = (n) => {
        const ch = kids[n], local = ch.length ? N[ch[0]].t : (() => { const t = N[n].t, l = Math.hypot(...t) || 1; return t.map((v) => v / l * 0.07); })();
        springs.set(n, { axis: norm3(local), len: Math.hypot(...local), stiff: g.stiffness, grav: g.gravityPower, gdir: g.gravityDir.slice(), drag: g.drag, hit: g.hitRadius, cols: g.colliderGroups, cur: null, prev: null });
        ch.forEach(setup);
      };
      g.bones.forEach(setup);
    }
    const flipZ = (v) => [v[0], v[1], -v[2]];
    let spheres = D.colliders.map(() => []);
    // 表情: 名前（部品の組は小文字の名前、ほかは preset）→ 形のキー
    const exprOf = {};
    for (const e of D.expressions) exprOf[e.preset !== 'unknown' ? e.preset : (e.name || '').toLowerCase()] = e.binds;
    // 骨の動き
    const boneCh = TC.bones.map((b) => ({ node: nodeOf[b], ...chan(TC.chan[b]) })).filter((c) => c.node !== undefined);
    const hipsT = chan(TC.hips), posT = chan(TC.pos), rootT = chan(TC.root), faceT = chan(TC.face), lookT = chan(TC.look);
    const skin = D.skins[0], ibm = view(skin.ibm);
    const jtex = gl.createTexture(), jdata = new Float32Array(16 * skin.joints.length);
    gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const local = N.map((n) => n.r.slice()), Wp = N.map(() => [0, 0, 0]), Wq = N.map(() => [0, 0, 0, 1]);
    const tmpQ = [0, 0, 0, 1], tmpV = [0, 0, 0], faceV = new Float32Array(TC.faces.length), mouth = [0, 0, 0, 0, 0], jm = new Float32Array(16);
    const st = { key, ci, draws, faces, texColor, texAlpha, jtex, show: null, hipsW: [0, 0, 0], speaking: false };

    // 1 コマの姿勢: 骨の向き（track）→ 世界の位置 → 髪の揺れもの → 目線
    st.pose = (F, dt, steps = 1) => {
      sampleVec(posT.f, posT.v, 3, F, tmpV); const pos = tmpV.slice();
      sampleQuat(rootT.f, rootT.q, 1, F, tmpQ); const root = tmpQ.slice();
      for (const c of boneCh) local[c.node] = sampleQuat(c.f, c.q, 1 / 32767, F, [0, 0, 0, 1]);
      const hips = sampleVec(hipsT.f, hipsT.v, 3, F, [0, 0, 0]);
      sampleVec(lookT.f, lookT.v, 3, F, tmpV); const look = Math.hypot(...tmpV) > 1e-4 ? tmpV.slice() : null;
      for (let s = 0; s < steps; s++) {
        for (const i of order) {
          const n = N[i], par = n.parent, t2 = i === H.hips ? hips : n.t;
          const pp = par >= 0 ? Wp[par] : pos, pq = par >= 0 ? Wq[par] : root;
          const d = qrot(pq, t2); Wp[i] = [pp[0] + d[0], pp[1] + d[1], pp[2] + d[2]];
          const sp = springs.get(i);
          if (sp && dt > 0) {
            const restDir = qrot(pq, sp.axis), sph = [];
            for (const g of sp.cols) for (const c2 of spheres[g]) sph.push(c2);
            Wq[i] = qmul(springStep(sp, Wp[i], restDir, dt, sph), pq);
          } else if (sp && sp.cur) {
            Wq[i] = qmul(qfromTo(qrot(pq, sp.axis), [sp.cur[0] - Wp[i][0], sp.cur[1] - Wp[i][1], sp.cur[2] - Wp[i][2]]), pq);   // 止めている間は、前の揺れの形のまま
          } else if (look && (i === H.leftEye || i === H.rightEye)) {
            const v = qrot(qconj(pq), [look[0] - Wp[i][0], look[1] - Wp[i][1], look[2] - Wp[i][2]]);
            const [yaw, pit] = eyeAngles(v, i === H.leftEye ? 'left' : 'right', LOOK);
            Wq[i] = qmul(pq, qmul(qaxis([0, 1, 0], yaw), qaxis([1, 0, 0], pit)));
          } else Wq[i] = qmul(pq, local[i]);
        }
        spheres = D.colliders.map((cg) => cg.colliders.map((k) => { const o = qrot(Wq[cg.node], flipZ(k.offset)); return { p: [Wp[cg.node][0] + o[0], Wp[cg.node][1] + o[1], Wp[cg.node][2] + o[2]], r: k.radius }; }));
      }
      skin.joints.forEach((n, j) => { trs(Wp[n], Wq[n], jm); mul(jm, ibm.subarray(j * 16, j * 16 + 16), jdata.subarray(j * 16, j * 16 + 16)); });
      gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, skin.joints.length, 0, gl.RGBA, gl.FLOAT, jdata);
      st.hipsW = Wp[H.hips]; st.headW = Wp[H.head];
    };
    st.resetSprings = () => { for (const s of springs.values()) s.cur = s.prev = null; };
    // 表情: 眉・目・口の部品（track）、話している間の口の形（あいうえお）、まばたき
    st.face = (F, t, dt) => {
      sampleVec(faceT.f, faceT.v, TC.faces.length, F, faceV);
      const w = Object.fromEntries(TC.faces.map((n, k) => [n, faceV[k]]));
      const v = voiceAt(T.voices, t), mine = v && v.voice.who === key && mouthOf[v.voice.name];
      let want = [0, 0, 0, 0, 0];
      if (mine) {
        const f = Math.floor(v.into * A.mouth.tick);
        if (f >= 0 && f < mine.length) { const b = mine[f], s = b >> 5; if (s >= 1 && s <= 5) want[s - 1] = Math.min(1, (b & 31) / 31 * 1.15); }
      }
      st.speaking = !!mine;
      for (let k = 0; k < 5; k++) mouth[k] = dt > 0 && dt < 0.2 ? mouth[k] + (want[k] - mouth[k]) * Math.min(1, dt * 30) : want[k];
      const open = Math.max(...mouth);
      // まばたき: 時刻で決める（同じ時刻なら同じ絵になる）。笑って目を細めている間はしない
      const bt = t + ci * 1.37, k = Math.floor(bt / 4.1), ph = bt - k * 4.1 - hash1(k + ci * 31) * 2.4;
      const blink = (ph > 0 && ph < 0.16 ? Math.sin(ph / 0.16 * Math.PI) : 0) * (1 - Math.min(1, (w.eye_joy || 0) * 1.6));
      const acc = new Map(), add = (name, k2) => { if (!(k2 > 1e-3)) return; for (const b of exprOf[name] || []) { const kk = b.mesh + '/' + b.morph; acc.set(kk, Math.min(1, (acc.get(kk) || 0) + b.weight * k2)); } };
      for (const [n, x] of Object.entries(w)) add(n, n.startsWith('mth_') ? x * (1 - open * 0.7) : x);   // 話している間は口の部品を弱め、あいうえお の形を見せる
      ['a', 'i', 'u', 'e', 'o'].forEach((p, k2) => add(p, mouth[k2]));
      add('blink', blink);
      for (const f of faces) {
        let changed = false;
        f.morphs.forEach((mo, k2) => { const x = acc.get(f.mi + '/' + k2) || 0; if (Math.abs(mo.w - x) > 1e-3) { mo.w = x; changed = true; } });
        if (changed) { morphInto(f.cur, f.base, f.morphs); gl.bindBuffer(gl.ARRAY_BUFFER, f.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.cur); }
      }
    };
    st.springCount = springs.size;
    st.showEv = TC.show;
    return st;
  }

  // ---- 描く入れ物 ----
  const FMT = HDR ? gl.RGBA16F : gl.RGBA8;
  const SAMPLES = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, FMT, gl.SAMPLES)?.[0] || 0);
  const scene = { w: 0, h: 0, ms: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), fb: gl.createFramebuffer(), tex: gl.createTexture() };
  function sizeScene(w, h) {
    if (scene.w === w && scene.h === h) return;
    scene.w = w; scene.h = h;
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, FMT, w, h, 0, gl.RGBA, HDR ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene.tex, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, scene.color);
    if (SAMPLES) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, FMT, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, FMT, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.ms); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, scene.color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, scene.depth);
    if (SAMPLES) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, gl.DEPTH_COMPONENT24, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, scene.depth);
  }
  function depthTarget(w, h, compare) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
    const f = compare ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (compare) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); }
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    return { tex: t, fb, w, h };
  }
  const SMS = 2048, smap = depthTarget(SMS, SMS, true);
  // 空の見え方の地図: 動かない場所を真上から 1 回だけ描く
  const svW = Math.max(1, bounds[3] - bounds[0]), svD = Math.max(1, bounds[5] - bounds[2]), svS = 2048 / Math.max(svW, svD);
  const svmap = depthTarget(Math.ceil(svW * svS), Math.ceil(svD * svS), false);
  const SVP = mul(ortho(bounds[0], bounds[3], -bounds[5], -bounds[2], 0.1, bounds[4] - bounds[1] + 20.2), viewMat([0, bounds[4] + 10, 0], [0, -1, 0], [0, 0, -1]));
  // viewMat([0, top, 0], 下向き, 上は -Z): 画面の右 = +X、上 = -Z。ortho の上下は -Z の範囲
  (function bakeSky() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, svmap.fb); gl.viewport(0, 0, svmap.w, svmap.h);
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
    gl.useProgram(P.depth.p); gl.uniformMatrix4fv(P.depth.u.VP, false, SVP); gl.uniformMatrix4fv(P.depth.u.M, false, IDENT);
    for (const p of setParts) if (p.mat.kind !== 2 && !p.node) { gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.count, p.type, 0); }
    gl.bindVertexArray(null);
  })();

  // ---------------------------------------------------------------- 1 コマを描く
  let lastCut = -1, lastT = -1;
  const shojiBase = A.set.nodes.shoji0 || [0, 0, 0];
  const camV = { pos: [0, 0, 0], fwd: [0, 0, -1], up: [0, 1, 0], fov: [0.6] };
  const propM = { cert: new Float32Array(16), otedama0: new Float32Array(16), otedama1: new Float32Array(16) };
  const stats = { draws: 0 };

  function state(t) {
    const F0 = t * T.fps, ci = cutIndex(T.cuts, F0), cut = T.cuts[ci], F = clampToCut(cut, F0);
    for (const k of ['pos', 'fwd', 'up']) sampleVec(camT[k].f, camT[k].v, 3, F, camV[k]);
    sampleVec(camT.fov.f, camT.fov.v, 1, F, camV.fov);
    const props = {};
    for (const [k, c] of Object.entries(propT)) { const m = sampleProp(c.f, c.m, F, propM[k]); if (m) props[k] = m; }
    const shoji = sampleVec(shojiT.f, shojiT.v, 1, F, [0])[0];
    const into = (F0 - cut.f0) / T.fps, left = (cut.f1 - F0) / T.fps;
    let fade = 1;
    if (FADE_IN[cut.id]) fade = Math.min(fade, Math.max(0, into / FADE_IN[cut.id]));
    if (FADE_OUT[cut.id]) fade = Math.min(fade, Math.max(0, left / FADE_OUT[cut.id]));
    return { F0, F, ci, cut, props, shoji, fade: fade * fade * (3 - 2 * fade) };
  }

  function drawStatic(prog, mesh, mat, M, main) {
    if (main) {
      gl.uniform1i(prog.u.kind, mat.kind); gl.uniform3fv(prog.u.base, mat.base);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, mat.tex);
    }
    gl.uniformMatrix4fv(prog.u.M, false, M);
    gl.bindVertexArray(mesh.vao); gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    stats.draws++;
  }
  function eachStatic(fn, withSky) {
    const shojiM = trs([shojiBase[0] + cur.shoji, shojiBase[1], shojiBase[2]], [0, 0, 0, 1]);
    for (const p of setParts) { if (p.mat.kind === 2 && !withSky) continue; fn(p, p.mat, p.node ? shojiM : IDENT); }
    if (cur.props.cert) fn(cert, certMat, cur.props.cert);
    ['otedama0', 'otedama1'].forEach((k, i) => { if (cur.props[k]) fn(ball, ballMats[i], cur.props[k]); });
  }
  function bindCharMat(prog, c, m, outlinePass) {
    const bind = (unit, t2) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t2 || white); };
    bind(2, c.texColor[m.tex.main]); bind(3, c.texAlpha[m.tex.main]);
    gl.uniform1f(prog.u.alphaFromMask, c.texAlpha[m.tex.main] ? 1 : 0); gl.uniform1i(prog.u.mode, { opaque: 0, cutout: 1, blend: 2 }[m.mode]);
    if (prog === P.depthSkin) return;
    bind(4, c.texColor[m.tex.shade]); bind(5, c.texColor[m.tex.outline]);
    gl.uniform1i(prog.u.isOutline, outlinePass ? 1 : 0); gl.uniform1f(prog.u.outline, outlinePass ? m.outlineWidth : 0);
    gl.uniform1f(prog.u.cutoff, m.cutoff); gl.uniform1f(prog.u.shadeShift, m.shadeShift); gl.uniform1f(prog.u.shadeToony, m.shadeToony); gl.uniform1f(prog.u.outlineMix, m.outlineMix);
    gl.uniform3fv(prog.u.color, m.linColor ||= lin(m.color)); gl.uniform3fv(prog.u.shadeColor, m.linShade ||= lin(m.shadeColor)); gl.uniform3fv(prog.u.outlineColor, m.linOutline ||= lin(m.outlineColor));
  }
  function drawChar(prog, c, filter, outlinePass) {
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, c.jtex);
    for (const d of c.draws) {
      if (d.hakama && d.hakama !== c.show) continue;
      if (!filter(d.mat)) continue;
      bindCharMat(prog, c, d.mat, outlinePass);
      if (prog !== P.depthSkin) {
        if (outlinePass) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); } else if (d.mat.cull === 2) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); } else gl.disable(gl.CULL_FACE);
      }
      gl.bindVertexArray(d.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ib); gl.drawElements(gl.TRIANGLES, d.count, d.type, 0);
      stats.draws++;
    }
  }

  let cur = null;
  // still: 止めている間の絵。暗転（フェード）を掛けない（0 秒や最後で止めても真っ黒にしない）
  function render(t, dt, { width, height, still = false }) {
    stats.draws = 0;
    cur = state(t);
    const L = LIGHTS[cur.cut.light] || LIGHTS.day, sunDir = norm3(T.sun[cur.cut.light] || T.sun.day);
    const jump = cur.ci !== lastCut || Math.abs(t - lastT) > 0.5 || dt <= 0 && lastT < 0;
    // 人: カットが変わったときと飛んだときは、髪の揺れを休みの形から作り直す（同じ姿勢で 40 回動かして落ち着かせる）
    for (const c of chars) {
      const show = eventAt(c.showEv, cur.F);
      const appeared = show && !c.show;
      c.show = show;
      if (!show) continue;
      if (jump || appeared) { c.resetSprings(); c.pose(cur.F, 1 / 60, 40); }
      else c.pose(cur.F, Math.min(dt, 1 / 20), dt > 1 / 50 ? 2 : 1);
      c.face(cur.F, t, jump ? 0 : dt);
    }
    lastCut = cur.ci; lastT = t;

    // カメラ
    const asp = width / height;
    const V = viewMat(camV.pos, camV.fwd, camV.up), Pm = perspective(camV.fov[0], asp, 0.04, 400), VP = mul(Pm, V);
    // 太陽の影の地図: カメラの 3m 先を中心に 11m 四方。1 画素の幅に合わせて中心をそろえ、動いても影の縁がちらつかないようにする
    const fwd = norm3(camV.fwd), ctr = [camV.pos[0] + fwd[0] * 3, camV.pos[1] + fwd[1] * 3, camV.pos[2] + fwd[2] * 3];
    const upL = Math.abs(sunDir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0], LV = viewMat([0, 0, 0], [-sunDir[0], -sunDir[1], -sunDir[2]], upL);
    const HALF = 5.5, tex = HALF * 2 / SMS;
    const cx = Math.round((LV[0] * ctr[0] + LV[4] * ctr[1] + LV[8] * ctr[2]) / tex) * tex, cy = Math.round((LV[1] * ctr[0] + LV[5] * ctr[1] + LV[9] * ctr[2]) / tex) * tex;
    const cz = LV[2] * ctr[0] + LV[6] * ctr[1] + LV[10] * ctr[2];
    const LVP = mul(ortho(cx - HALF, cx + HALF, cy - HALF, cy + HALF, -cz - 30, -cz + 30), LV);

    // 1. 影の地図
    gl.bindFramebuffer(gl.FRAMEBUFFER, smap.fb); gl.viewport(0, 0, SMS, SMS);
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
    gl.useProgram(P.depth.p); gl.uniformMatrix4fv(P.depth.u.VP, false, LVP);
    eachStatic((mesh, mat, M) => drawStatic(P.depth, mesh, mat, M, false), false);
    gl.useProgram(P.depthSkin.p); gl.uniformMatrix4fv(P.depthSkin.u.VP, false, LVP);
    for (const c of chars) if (c.show) drawChar(P.depthSkin, c, (m) => m.mode !== 'blend' || m.queue < 3100, false);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 2. 場面（明るさの幅の広い絵、1 画素を 4 か所で調べて描く）
    sizeScene(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, SAMPLES ? scene.ms : scene.fb); gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const sunCol = L.sun.map((v) => v * L.sunK), hazeCol = lin(L.skyHor).map((v) => v * L.skyGain);
    const common = (pr) => {
      const u = pr.u;
      gl.uniformMatrix4fv(u.VP, false, VP); gl.uniformMatrix4fv(u.LVP, false, LVP); gl.uniformMatrix4fv(u.SVP, false, SVP);
      gl.uniform1f(u.smTexel, 1 / SMS); gl.uniform3fv(u.sunDir, sunDir); gl.uniform3fv(u.sunCol, sunCol);
      gl.uniform3fv(u.ambSky, L.ambSky); gl.uniform3fv(u.ambGround, L.ambGround); gl.uniform1f(u.indoorMin, L.indoorMin);
      gl.uniform3fv(u.camPos, camV.pos); gl.uniform3fv(u.hazeCol, hazeCol); gl.uniform1f(u.hazeK, L.haze);
    };
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, smap.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, svmap.tex);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(P.stat.p); common(P.stat);
    gl.uniform3fv(P.stat.u.skyTop, lin(L.skyTop)); gl.uniform3fv(P.stat.u.skyHor, lin(L.skyHor)); gl.uniform1f(P.stat.u.skyGain, L.skyGain); gl.uniform1f(P.stat.u.back, L.back);
    eachStatic((mesh, mat, M) => drawStatic(P.stat, mesh, mat, M, true), true);
    // 人: 光は太陽と、カメラの側から少し（顔が暗くなりすぎないように）
    gl.useProgram(P.skin.p); common(P.skin);
    const Lk = norm3([sunDir[0] * 0.55 - fwd[0] * 0.45, sunDir[1] * 0.55 - fwd[1] * 0.45 + 0.25, sunDir[2] * 0.55 - fwd[2] * 0.45]);
    gl.uniform3fv(P.skin.u.Lk, Lk); gl.uniform3fv(P.skin.u.charLight, L.char);
    const vis = chars.filter((c) => c.show);
    for (const c of vis) drawChar(P.skin, c, (m) => m.mode !== 'blend', false);
    for (const c of vis) drawChar(P.skin, c, (m) => m.outlineWidth > 0 && m.mode !== 'blend', true);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (const c of vis) drawChar(P.skin, c, (m) => m.mode === 'blend', false);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.bindVertexArray(null);
    if (SAMPLES) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fb); gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST); }
    gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.generateMipmap(gl.TEXTURE_2D);

    // 3. 仕上げ（明るさの調子・にじみ・周辺の暗さ・暗転）
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(P.post.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    const fade = still ? 1 : cur.fade;
    gl.uniform2f(P.post.u.R, width, height); gl.uniform1f(P.post.u.fade, fade); gl.uniform1f(P.post.u.expo, L.expo); gl.uniform1f(P.post.u.T, t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { cut: cur.cut.id, frame: Math.round(cur.F0), fade, speaking: chars.filter((c) => c.speaking).map((c) => c.key), draws: stats.draws };
  }

  const ready = Promise.all(jobs).then(() => {
    const info = { hdr: HDR, samples: SAMPLES, renderer: gl.getParameter(gl.RENDERER), setParts: setParts.length, springs: Object.fromEntries(chars.map((c) => [c.key, c.springCount])), skyMap: `${svmap.w}x${svmap.h}` };
    log('render.ready', info);
    return info;
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); log('render.context_lost', {}, 'error context lost'); });
  return { ready, render, duration: T.frames / T.fps, cuts: T.cuts.map((c) => ({ id: c.id, start: c.f0 / T.fps, end: c.f1 / T.fps, light: c.light })) };
}
