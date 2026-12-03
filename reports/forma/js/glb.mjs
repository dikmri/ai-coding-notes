// glb（glTF 2.0 のバイナリ）を読む。このレポートの 2 つの道具が書き出す範囲だけを扱う:
// 位置・法線・UV・頂点の色・骨の番号と重み・添え字、材質（基本の色・金属・粗さ・画像・半透明・透過・発光）、
// ノードの木、骨組み（skin）、動き（LINEAR・STEP。CUBICSPLINE は値の点だけを LINEAR として読む）。
import { ident, mul, trs, slerp } from './mat4.mjs';

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export async function loadGlb(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  onBytes?.(buf.byteLength);
  return parseGlb(buf, url);
}

export async function parseGlb(buf, name = 'glb') {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error(`${name}: glb の印がありません`);
  let off = 12, json = null, bin = null;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off + 8, len)));
    else if (type === 0x004e4942) bin = new Uint8Array(buf, off + 8, len);
    off += 8 + len;
  }
  if (!json) throw new Error(`${name}: JSON の塊がありません`);

  const accessor = (i, asFloat = false) => {
    const a = json.accessors[i];
    const bv = json.bufferViews[a.bufferView];
    const T = COMP[a.componentType], n = SIZE[a.type], el = n * T.BYTES_PER_ELEMENT;
    const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const stride = bv.byteStride && bv.byteStride !== el ? bv.byteStride : el;
    let arr;
    if (stride === el) arr = new T(bin.slice(start, start + a.count * el).buffer);
    else {
      arr = new T(a.count * n);
      for (let k = 0; k < a.count; k++) arr.set(new T(bin.slice(start + k * stride, start + k * stride + el).buffer), k * n);
    }
    if ((a.normalized || asFloat) && T !== Float32Array) {
      const f = new Float32Array(arr.length), d = a.normalized ? NORM[a.componentType] : 1;
      for (let k = 0; k < arr.length; k++) f[k] = Math.max(arr[k] / d, -1);
      arr = f;
    }
    return { array: arr, size: n, count: a.count, min: a.min, max: a.max };
  };

  const images = await Promise.all((json.images || []).map(async (im) => {
    const bv = json.bufferViews[im.bufferView];
    const bytes = bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    return createImageBitmap(new Blob([bytes], { type: im.mimeType || 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }));

  const materials = (json.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness || {};
    const ext = m.extensions || {};
    const texIndex = p.baseColorTexture?.index;
    return {
      name: m.name || '',
      base: p.baseColorFactor || [1, 1, 1, 1],
      metallic: p.metallicFactor ?? 1,
      roughness: p.roughnessFactor ?? 1,
      image: texIndex != null ? json.textures[texIndex].source : null,
      blend: m.alphaMode === 'BLEND',
      doubleSided: !!m.doubleSided,
      transmission: ext.KHR_materials_transmission?.transmissionFactor || 0,
      emissive: (m.emissiveFactor || [0, 0, 0]).map((v) => v * (ext.KHR_materials_emissive_strength?.emissiveStrength || 1)),
    };
  });

  const meshes = (json.meshes || []).map((m) => ({
    name: m.name,
    primitives: m.primitives.map((p) => {
      const at = p.attributes;
      return {
        position: accessor(at.POSITION),
        normal: at.NORMAL != null ? accessor(at.NORMAL) : null,
        uv: at.TEXCOORD_0 != null ? accessor(at.TEXCOORD_0, true) : null,
        color: at.COLOR_0 != null ? accessor(at.COLOR_0, true) : null,
        joints: at.JOINTS_0 != null ? accessor(at.JOINTS_0, true) : null,
        weights: at.WEIGHTS_0 != null ? accessor(at.WEIGHTS_0, true) : null,
        indices: p.indices != null ? accessor(p.indices) : null,
        material: p.material ?? -1,
      };
    }),
  }));

  const nodes = (json.nodes || []).map((n) => ({
    name: n.name || '',
    t: n.translation ? [...n.translation] : [0, 0, 0],
    r: n.rotation ? [...n.rotation] : [0, 0, 0, 1],
    s: n.scale ? [...n.scale] : [1, 1, 1],
    matrix: n.matrix ? new Float32Array(n.matrix) : null,
    children: n.children || [],
    mesh: n.mesh ?? null,
    skin: n.skin ?? null,
    parent: -1,
    local: ident(),
    world: ident(),
  }));
  nodes.forEach((n, i) => n.children.forEach((c) => { nodes[c].parent = i; }));
  const rest = nodes.map((n) => ({ t: [...n.t], r: [...n.r], s: [...n.s] }));

  const skins = (json.skins || []).map((s) => ({
    joints: s.joints,
    inverseBind: s.inverseBindMatrices != null ? accessor(s.inverseBindMatrices).array : null,
  }));

  const animations = (json.animations || []).map((a) => {
    let t0 = Infinity, t1 = -Infinity;
    const channels = a.channels.map((c) => {
      const sm = a.samplers[c.sampler];
      const input = accessor(sm.input).array, output = accessor(sm.output, true);
      t0 = Math.min(t0, input[0]); t1 = Math.max(t1, input[input.length - 1]);
      const cubic = sm.interpolation === 'CUBICSPLINE';
      return { node: c.target.node, path: c.target.path, times: input, values: output.array, size: output.size, step: sm.interpolation === 'STEP', cubic };
    });
    return { name: a.name || '', channels, start: t0, end: t1 };
  });

  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene ? scene.nodes : nodes.map((n, i) => (n.parent < 0 ? i : -1)).filter((i) => i >= 0);
  return { name, bytes: buf.byteLength, json, nodes, rest, roots, meshes, materials, images, skins, animations };
}

/** 動きを時刻 t（秒）で取り出してノードの値へ入れる。t は動きの始まりからの時間で、周期で回す */
export function sampleAnimation(model, t) {
  model.nodes.forEach((n, i) => { const r = model.rest[i]; n.t = [...r.t]; n.r = [...r.r]; n.s = [...r.s]; });
  for (const anim of model.animations) {
    const span = anim.end - anim.start;
    const tt = anim.start + (span > 0 ? ((t % span) + span) % span : 0);
    for (const ch of anim.channels) {
      const { times, values } = ch;
      const n = ch.path === 'rotation' ? 4 : 3;
      const stride = ch.cubic ? n * 3 : n, off = ch.cubic ? n : 0;
      let k = 0;
      while (k < times.length - 2 && times[k + 1] <= tt) k++;
      const ta = times[k], tb = times[Math.min(k + 1, times.length - 1)];
      const u = ch.step || tb <= ta ? 0 : Math.min(1, Math.max(0, (tt - ta) / (tb - ta)));
      const va = Array.from(values.subarray(k * stride + off, k * stride + off + n));
      const vb = Array.from(values.subarray(Math.min(k + 1, times.length - 1) * stride + off, Math.min(k + 1, times.length - 1) * stride + off + n));
      const node = model.nodes[ch.node];
      if (ch.path === 'rotation') node.r = slerp(va, vb, u);
      else if (ch.path === 'translation') node.t = va.map((v, j) => v + (vb[j] - v) * u);
      else if (ch.path === 'scale') node.s = va.map((v, j) => v + (vb[j] - v) * u);
    }
  }
}

/** ノードの世界の行列を計算する（root は全体へ掛ける行列、Forma の部品の動きに使う） */
export function updateWorld(model, root = ident()) {
  const visit = (i, parent) => {
    const n = model.nodes[i];
    n.local = n.matrix || trs(n.t, n.r, n.s);
    n.world = mul(parent, n.local);
    n.children.forEach((c) => visit(c, n.world));
  };
  model.roots.forEach((i) => visit(i, root));
}
