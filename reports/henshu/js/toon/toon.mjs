// キャラを WebGL2 で描く部品。骨の行列と表情の重みは rig.mjs が決め、ここは描くだけ。
// 陰影と輪郭線は図鑑の項目「VRoid のキャラをアニメ調で描く」と同じ（MToon にならう 2 段の塗り、裏返した形の輪郭線）。
// 足した物: 縁の光（rim、逆光のカット用）と、全体の色の掛け合わせ（tint、夕方などの光の色）。
import { dequant, octDecode, morphInto, view } from './core.mjs';

const VS = `#version 300 es
uniform highp sampler2D J; uniform mat4 VP; uniform float outline; uniform sampler2D TW;
in vec3 aP; in vec3 aN; in vec2 aUV; in uvec4 aJ; in vec4 aW;
out vec3 vN; out vec2 vUV; out vec3 vW;
mat4 jm(uint i) { int k = int(i); return mat4(texelFetch(J, ivec2(0, k), 0), texelFetch(J, ivec2(1, k), 0), texelFetch(J, ivec2(2, k), 0), texelFetch(J, ivec2(3, k), 0)); }
void main() {
  mat4 S = jm(aJ.x) * aW.x + jm(aJ.y) * aW.y + jm(aJ.z) * aW.z + jm(aJ.w) * aW.w;
  vec4 p = S * vec4(aP, 1.); vN = normalize(mat3(S) * aN); vUV = aUV;
  if (outline > 0.) p.xyz += vN * outline * texture(TW, aUV).r;
  vW = p.xyz;
  gl_Position = VP * p;
}`;
const FS = `#version 300 es
precision highp float;
uniform sampler2D TM, TA, TS; uniform int mode, isOutline; uniform float cutoff, shadeShift, shadeToony, outlineMix, alphaFromMask, rimPow;
uniform vec3 color, shadeColor, outlineColor, L, camPos, rim, tint;
in vec3 vN; in vec2 vUV; in vec3 vW; out vec4 O;
void main() {
  vec4 m = texture(TM, vUV); float a = alphaFromMask > .5 ? texture(TA, vUV).r : 1.;
  if (mode == 1 && a < cutoff) discard;
  vec3 lit = color * m.rgb, shade = shadeColor * texture(TS, vUV).rgb;
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  float li = dot(N, L) * .5 + .5; li = li * 2. - 1.;
  float hi = mix(1., shadeShift, shadeToony);
  li = clamp((li - shadeShift) / max(1e-4, hi - shadeShift), 0., 1.);
  vec3 col = mix(shade, lit, li) + lit * .1;
  vec3 V = normalize(camPos - vW);
  col += rim * smoothstep(.55, .9, pow(1. - max(dot(N, V), 0.), rimPow) * 1.4);
  col *= tint;
  if (isOutline == 1) col = outlineColor * mix(vec3(1.), col, outlineMix) * tint;
  O = vec4(pow(clamp(col, 0., 1.), vec3(1. / 2.2)), mode == 2 ? a * m.a : 1.);
}`;
const UNIFORMS = ['J', 'VP', 'outline', 'TW', 'TM', 'TA', 'TS', 'mode', 'isOutline', 'cutoff', 'shadeShift', 'shadeToony', 'outlineMix', 'color', 'shadeColor', 'outlineColor', 'L', 'alphaFromMask', 'camPos', 'rim', 'rimPow', 'tint'];

export function createToon(gl, D, bytes) {
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const u = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(prog, n)]));

  const white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  async function tex(url, srgb) {
    const im = new Image(); im.src = url; await im.decode();
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, im);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  const texColor = {}, texAlpha = {};
  const ready = Promise.all(Object.entries(D.images).map(async ([k, im]) => { texColor[k] = await tex(im.color, true); if (im.alpha) texAlpha[k] = await tex(im.alpha, false); }));

  // 形を GPU へ
  const draws = [], faces = [];
  for (const m of D.meshes) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = (data, name, size, type, norm, kind) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, kind === 'dyn' ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(loc);
      if (kind === 'int') gl.vertexAttribIPointer(loc, size, type, 0, 0); else gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
      return b;
    };
    const pos = dequant(view(bytes, m.pos), m.pos.min, m.pos.max, 3);
    const posBuf = buf(pos, 'aP', 3, gl.FLOAT, false, m.morphs.length ? 'dyn' : '');
    buf(octDecode(view(bytes, m.nrm)), 'aN', 3, gl.FLOAT, false);
    buf(dequant(view(bytes, m.uv), m.uv.min, m.uv.max, 2), 'aUV', 2, gl.FLOAT, false);
    buf(view(bytes, m.jnt), 'aJ', 4, gl.UNSIGNED_BYTE, false, 'int');
    buf(view(bytes, m.wgt), 'aW', 4, gl.UNSIGNED_BYTE, true);
    if (m.morphs.length) faces.push({ mi: D.meshes.indexOf(m), base: pos, cur: new Float32Array(pos), buf: posBuf, morphs: m.morphs.map((x) => ({ idx: view(bytes, x.idx), d: view(bytes, x.d), scale: x.scale, w: 0 })) });
    for (const p of m.prims) {
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, view(bytes, p.idx), gl.STATIC_DRAW);
      draws.push({ vao, ib, count: p.idx.n, mat: D.materials[p.mat] });
    }
  }
  gl.bindVertexArray(null);
  draws.sort((a, b) => a.mat.queue - b.mat.queue);

  const jtex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  function applyMorph(w) {
    for (const f of faces) {
      let changed = false;
      f.morphs.forEach((mo, k) => { const v = w.get(f.mi + '/' + k) || 0; if (Math.abs(mo.w - v) > 1e-4) { mo.w = v; changed = true; } });
      if (changed) { morphInto(f.cur, f.base, f.morphs); gl.bindBuffer(gl.ARRAY_BUFFER, f.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.cur); }
    }
  }

  // pose は rig.evaluate の返り値。o: { VP, L, camPos, rim, rimPow, tint, outlineScale }
  function draw(pose, o) {
    applyMorph(pose.morph);
    gl.bindTexture(gl.TEXTURE_2D, jtex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, pose.joints.length / 16, 0, gl.RGBA, gl.FLOAT, pose.joints);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.useProgram(prog); gl.uniformMatrix4fv(u.VP, false, o.VP); gl.uniform3fv(u.L, o.L);
    gl.uniform3fv(u.camPos, o.camPos); gl.uniform3fv(u.rim, o.rim || [0, 0, 0]); gl.uniform1f(u.rimPow, o.rimPow || 2); gl.uniform3fv(u.tint, o.tint || [1, 1, 1]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, jtex); gl.uniform1i(u.J, 0);
    const ow = o.outlineScale ?? 1;
    for (const pass of [0, 1]) for (const d of draws) {
      const m = d.mat;
      if (pass === 1 && !(m.outlineWidth > 0 && ow > 0)) continue;
      const blend = m.mode === 'blend';
      gl.depthMask(!blend);
      if (blend) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
      if (pass === 1) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); } else if (m.cull === 2) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); } else gl.disable(gl.CULL_FACE);
      const bind = (unit, name, t2) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t2 || white); gl.uniform1i(u[name], unit); };
      bind(1, 'TM', texColor[m.tex.main]); bind(2, 'TA', texAlpha[m.tex.main]); bind(3, 'TS', texColor[m.tex.shade]); bind(4, 'TW', texColor[m.tex.outline]);
      gl.uniform1f(u.alphaFromMask, texAlpha[m.tex.main] ? 1 : 0); gl.uniform1i(u.mode, { opaque: 0, cutout: 1, blend: 2 }[m.mode]); gl.uniform1i(u.isOutline, pass);
      gl.uniform1f(u.outline, pass ? m.outlineWidth * ow : 0); gl.uniform1f(u.cutoff, m.cutoff); gl.uniform1f(u.shadeShift, m.shadeShift); gl.uniform1f(u.shadeToony, m.shadeToony); gl.uniform1f(u.outlineMix, m.outlineMix);
      gl.uniform3fv(u.color, m.color.slice(0, 3)); gl.uniform3fv(u.shadeColor, m.shadeColor.slice(0, 3)); gl.uniform3fv(u.outlineColor, m.outlineColor.slice(0, 3));
      gl.bindVertexArray(d.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ib); gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
  }

  return { ready, draw };
}
