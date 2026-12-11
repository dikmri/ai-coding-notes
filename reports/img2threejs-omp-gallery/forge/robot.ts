import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ProceduralModelOptions = {
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: 'reference-fidelity' | 'balanced';
};

export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
};

type SculptMaterialSpec = Record<string, any>;

// THREE.CapsuleGeometry duplicates every UV-seam vertex (measured: 194 boundary
// edges on the default radius/segments below) -- same benign pattern as box/
// cylinder/sphere/torus, all of which weld cleanly to 0 given a CORRECT weld.
// (A naive vertex-only mergeVertices() reports 64 'non-manifold' edges here, but
// that is a counting artifact, not a real defect: it double-counts a handful of
// near-pole triangles that become degenerate once two of their three corners
// coincide -- confirmed by replicating subdivideCatmullClark's own degenerate-
// triangle-aware vertex identity, which finds a perfectly ordinary 2-manifold.)
// A capsule is the primary shape for skinned limbs/torso (PLAN_1.5), and skinning
// weight computation is O(vertices x bones), so fewer, guaranteed-simple vertices
// is worth having regardless -- authored as a deterministic, closed-by-
// construction mesh instead: shared pole vertices, and
// the radial index taken `% radialSegments` so the seam is never a duplicate
// vertex in the first place, rather than something to weld away afterward.
// Adapted from forge/stage5_rig/emit_rig.py's buildWatertightCapsule (verified
// there: 0 boundary edges, 0 non-manifold edges, deterministic across repeated
// runs) -- ported here rather than imported because this factory and the rig
// emitter are separate generated-output surfaces with no shared runtime module;
// see forge/tests/test_primitive_watertightness.py for the measured proof, and
// coordinate with the rig owner before changing either copy independently.
function buildWatertightCapsule(
  radius: number,
  cylLength: number,
  capSegments: number,
  radialSegments: number,
  heightSegments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const halfCyl = cylLength / 2;
  const totalSpan = 2 * (Math.PI / 2 * radius) + Math.max(0, cylLength);
  const vOf = (fromBottom: number) => (totalSpan > 0 ? fromBottom / totalSpan : 0);

  const bottomPoleIndex = positions.length / 3;
  positions.push(0, -halfCyl - radius, 0);
  uvs.push(0.5, vOf(0));

  const ringStarts: number[] = [];
  const ringV: number[] = [];
  for (let ring = 1; ring <= capSegments; ring += 1) {
    const phi = (Math.PI / 2) * (ring / capSegments);
    const y = -halfCyl - radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    const start = positions.length / 3;
    ringStarts.push(start);
    ringV.push(vOf(radius * phi));
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const theta = (radial / radialSegments) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
      uvs.push(radial / radialSegments, vOf(radius * phi));
    }
  }

  const cylinderRingStarts: number[] = [];
  if (cylLength > 0) {
    for (let step = 1; step <= heightSegments; step += 1) {
      const y = -halfCyl + (cylLength * step) / heightSegments;
      const start = positions.length / 3;
      cylinderRingStarts.push(start);
      const v = vOf(radius * (Math.PI / 2) + halfCyl + y);
      for (let radial = 0; radial < radialSegments; radial += 1) {
        const theta = (radial / radialSegments) * Math.PI * 2;
        positions.push(radius * Math.cos(theta), y, radius * Math.sin(theta));
        uvs.push(radial / radialSegments, v);
      }
    }
  }

  const topRingStarts: number[] = [];
  for (let ring = capSegments - 1; ring >= 1; ring -= 1) {
    const phi = (Math.PI / 2) * (ring / capSegments);
    const y = halfCyl + radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    const start = positions.length / 3;
    topRingStarts.push(start);
    const v = vOf(radius * (Math.PI / 2) + Math.max(0, cylLength) + radius * (Math.PI / 2 - phi));
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const theta = (radial / radialSegments) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
      uvs.push(radial / radialSegments, v);
    }
  }

  const topPoleIndex = positions.length / 3;
  positions.push(0, halfCyl + radius, 0);
  uvs.push(0.5, vOf(totalSpan));

  const firstBottomRing = ringStarts[0];
  for (let radial = 0; radial < radialSegments; radial += 1) {
    const next = (radial + 1) % radialSegments;
    indices.push(bottomPoleIndex, firstBottomRing + radial, firstBottomRing + next);
  }

  const allRings = [...ringStarts, ...cylinderRingStarts, ...topRingStarts];
  for (let i = 0; i < allRings.length - 1; i += 1) {
    const a = allRings[i];
    const b = allRings[i + 1];
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const next = (radial + 1) % radialSegments;
      indices.push(a + radial, a + next, b + next);
      indices.push(a + radial, b + next, b + radial);
    }
  }

  const lastRing = allRings[allRings.length - 1];
  for (let radial = 0; radial < radialSegments; radial += 1) {
    const next = (radial + 1) % radialSegments;
    indices.push(topPoleIndex, lastRing + next, lastRing + radial);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function readLayerNumber(value: unknown, keys: string[], fallback: number): number {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      if (typeof record[key] === 'number') return record[key] as number;
    }
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex)
    ? '#' + hex.slice(1).split('').map((part) => part + part).join('')
    : hex;
  const value = /^#[0-9a-f]{6}$/i.test(normalized) ? Number.parseInt(normalized.slice(1), 16) : 0x8a7a5f;
  return [clampAlbedoChannel((value >> 16) & 255), clampAlbedoChannel((value >> 8) & 255), clampAlbedoChannel(value & 255)];
}

function materialPalette(spec: SculptMaterialSpec): string[] {
  const palette = spec.colorVariation?.palette;
  if (Array.isArray(palette) && palette.length > 0) return palette.filter((value) => typeof value === 'string');
  const secondary = spec.albedo?.secondary;
  const colors = [spec.baseColor ?? spec.color ?? spec.albedo?.dominant, ...(Array.isArray(secondary) ? secondary : [])];
  return colors.filter((value): value is string => typeof value === 'string' && value.startsWith('#'));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampAlbedoChannel(value: number): number {
  return Math.max(30, Math.min(240, Math.round(value)));
}

function clampPbrF0(value: number): number {
  return Math.max(0.02, Math.min(1, value));
}

function clampPbrIor(value: number): number {
  return Math.max(1, Math.min(2.5, value));
}

function clampPbrMetalness(value: number): number {
  return value >= 0.5 ? 1 : 0;
}

function clampedAlbedoColor(spec: SculptMaterialSpec): THREE.Color {
  const source = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  // setStyle with an explicit SRGBColorSpace, NOT the numeric constructor.
  //
  // `new THREE.Color(r, g, b)` treats its arguments as LINEAR working-space components,
  // while an authored `baseColor` hex is sRGB. Feeding one to the other skipped the
  // transfer function and lifted every dark albedo: #2e2a28, authored as a near-black
  // vinyl, rendered at roughly sRGB 0.46 — a mid grey. The error is largest exactly where
  // it matters most, because the transfer curve is steepest near black.
  return new THREE.Color().setStyle(source, THREE.SRGBColorSpace);
}

function smoothCurve(value: number): number {
  return value * value * (3 - 2 * value);
}

function periodicHash(x: number, y: number, seed: number, periodX: number, periodY: number): number {
  const wrappedX = ((x % periodX) + periodX) % periodX;
  const wrappedY = ((y % periodY) + periodY) % periodY;
  let value = Math.imul(wrappedX + seed * 17, 374761393) ^ Math.imul(wrappedY + seed * 31, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, seed: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothCurve(x - x0);
  const ty = smoothCurve(y - y0);
  const a = periodicHash(x0, y0, seed, periodX, periodY);
  const b = periodicHash(x0 + 1, y0, seed, periodX, periodY);
  const c = periodicHash(x0, y0 + 1, seed, periodX, periodY);
  const d = periodicHash(x0 + 1, y0 + 1, seed, periodX, periodY);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, tx), THREE.MathUtils.lerp(c, d, tx), ty);
}

type SurfaceBand = {
  frequency: number;
  amplitude: number;
  stretchX: number;
  stretchY: number;
  ridge: boolean;
};

function surfaceBands(spec: SculptMaterialSpec): SurfaceBand[] {
  const source = Array.isArray(spec.surfaceFrequencyBands) ? spec.surfaceFrequencyBands : [];
  const parsed = source.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const band = item as Record<string, unknown>;
    const frequency = typeof band.frequency === 'number' ? band.frequency : 0;
    const amplitude = typeof band.amplitude === 'number' ? band.amplitude : 0;
    if (frequency <= 0 || amplitude <= 0) return [];
    const stretch = Array.isArray(band.stretch) ? band.stretch : [1, 1];
    const description = `${String(band.pattern ?? '')} ${String(band.role ?? '')}`.toLowerCase();
    return [{
      frequency,
      amplitude,
      stretchX: typeof stretch[0] === 'number' ? Math.max(0.1, stretch[0]) : 1,
      stretchY: typeof stretch[1] === 'number' ? Math.max(0.1, stretch[1]) : 1,
      ridge: /(ridge|groove|grain|fiber|striated|crack)/.test(description),
    }];
  });
  return parsed.length > 0 ? parsed : [
    { frequency: 2, amplitude: 0.42, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 12, amplitude: 0.22, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 56, amplitude: 0.08, stretchX: 1, stretchY: 1, ridge: false },
  ];
}

function sampleSurface(u: number, v: number, bands: SurfaceBand[], seed: number): number {
  let value = 0;
  let weight = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    const periodX = Math.max(1, Math.round(band.frequency * band.stretchX));
    const periodY = Math.max(1, Math.round(band.frequency * band.stretchY));
    let sample = periodicValueNoise(u, v, seed + index * 1013, periodX, periodY);
    if (band.ridge) sample = 1 - Math.abs(sample * 2 - 1);
    value += sample * band.amplitude;
    weight += band.amplitude;
  }
  return weight > 0 ? clamp01(value / weight) : 0.5;
}

function mixPalette(colors: [number, number, number][], value: number): [number, number, number] {
  if (colors.length === 1) return colors[0];
  const scaled = clamp01(value) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const a = colors[index];
  const b = colors[index + 1];
  return [
    Math.round(THREE.MathUtils.lerp(a[0], b[0], mix)),
    Math.round(THREE.MathUtils.lerp(a[1], b[1], mix)),
    Math.round(THREE.MathUtils.lerp(a[2], b[2], mix)),
  ];
}

type ColorGradientStop = { offset: number; color: string };
type ColorGradientSpec = {
  type: 'linear' | 'radial';
  axis: [number, number];
  stops: ColorGradientStop[];
};

function parseRgba(value: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
  if (!match) return [138, 122, 95];
  return [clampAlbedoChannel(Number(match[1])), clampAlbedoChannel(Number(match[2])), clampAlbedoChannel(Number(match[3]))];
}

// Analytical per-pixel gradient sample. The extraction schema's colorGradient carries
// exact rgba(...) stop colors (see extract_part_color_recipe.py), so this samples the
// same trend directly in JS math rather than round-tripping through a Canvas 2D
// createLinearGradient/createRadialGradient object — same visual result, and it composes
// directly with the existing noise/height-correlated colorVariation blend below.
function sampleColorGradient(gradient: ColorGradientSpec, u: number, v: number): [number, number, number] {
  const stops = gradient.stops.length >= 2 ? gradient.stops : [{ offset: 0, color: 'rgba(138,122,95,1)' }, { offset: 1, color: 'rgba(138,122,95,1)' }];
  let t: number;
  if (gradient.type === 'radial') {
    const [cx, cy] = gradient.axis;
    const dx = u - cx;
    const dy = v - cy;
    const maxRadius = Math.max(0.001, Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, 1 - cy)));
    t = clamp01(Math.hypot(dx, dy) / maxRadius);
  } else {
    const [ax, ay] = gradient.axis;
    const projection = (u - 0.5) * ax + (v - 0.5) * ay;
    const maxProjection = 0.5 * (Math.abs(ax) + Math.abs(ay)) || 0.5;
    t = clamp01(projection / maxProjection + 0.5);
  }
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.max(0, Math.floor(scaled)));
  const mix = scaled - index;
  const a = parseRgba(stops[index].color);
  const b = parseRgba(stops[index + 1].color);
  return [
    THREE.MathUtils.lerp(a[0], b[0], mix),
    THREE.MathUtils.lerp(a[1], b[1], mix),
    THREE.MathUtils.lerp(a[2], b[2], mix),
  ];
}

function writePixel(data: Uint8ClampedArray, offset: number, red: number, green: number, blue: number): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(red)));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(green)));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(blue)));
  data[offset + 3] = 255;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createMapTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [2, 2];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 2,
    typeof repeat[1] === 'number' ? repeat[1] : 2,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

type ProceduralTextureSet = {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  ao: THREE.Texture;
  source: 'reference-pixel-extraction' | 'procedural';
};

function referenceMapUrl(spec: SculptMaterialSpec, channel: string): string | null {
  const reference = spec.referencePbr;
  if (!reference || typeof reference !== 'object') return null;
  if (reference.usable === false) return null;
  const confidence = typeof reference.confidence === 'number'
    ? reference.confidence
    : (typeof reference.estimatedFidelity === 'number' ? reference.estimatedFidelity : 0);
  const threshold = typeof reference.targetThreshold === 'number' ? reference.targetThreshold : 0.7;
  if (confidence < threshold) return null;
  const maps = reference.maps;
  if (!maps || typeof maps !== 'object') return null;
  const map = (maps as Record<string, unknown>)[channel];
  if (!map || typeof map !== 'object') return null;
  const record = map as Record<string, unknown>;
  const url = typeof record.url === 'string' && record.url.trim() ? record.url : record.path;
  return typeof url === 'string' && url.trim() ? url : null;
}

function createLoadedMapTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [1, 1];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 1,
    typeof repeat[1] === 'number' ? repeat[1] : 1,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

function makeReferenceTextureSet(spec: SculptMaterialSpec, options: ProceduralModelOptions): ProceduralTextureSet | null {
  const albedo = referenceMapUrl(spec, 'albedo');
  const roughness = referenceMapUrl(spec, 'roughness');
  const height = referenceMapUrl(spec, 'height');
  const normal = referenceMapUrl(spec, 'normal');
  const ao = referenceMapUrl(spec, 'ao');
  if (!albedo || !roughness || !height || !normal || !ao) return null;
  return {
    albedo: createLoadedMapTexture(albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createLoadedMapTexture(roughness, THREE.NoColorSpace, spec, options),
    height: createLoadedMapTexture(height, THREE.NoColorSpace, spec, options),
    normal: createLoadedMapTexture(normal, THREE.NoColorSpace, spec, options),
    ao: createLoadedMapTexture(ao, THREE.NoColorSpace, spec, options),
    source: 'reference-pixel-extraction',
  };
}

function makeProceduralTextureSet(
  id: string,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): ProceduralTextureSet | null {
  if (typeof document === 'undefined') return null;
  const qualityFirst = (options.qualityPriority ?? 'reference-fidelity') === 'reference-fidelity';
  const requested = options.textureSize ?? spec.textureResolution;
  const requestedSize = typeof requested === 'number' && Number.isFinite(requested)
    ? requested
    : (qualityFirst ? 1024 : 512);
  const size = Math.max(256, Math.min(2048, 2 ** Math.round(Math.log2(requestedSize))));
  const canvases = {
    albedo: makeCanvas(size),
    roughness: makeCanvas(size),
    height: makeCanvas(size),
    normal: makeCanvas(size),
    ao: makeCanvas(size),
  };
  const contexts = {
    albedo: canvases.albedo.getContext('2d'),
    roughness: canvases.roughness.getContext('2d'),
    height: canvases.height.getContext('2d'),
    normal: canvases.normal.getContext('2d'),
    ao: canvases.ao.getContext('2d'),
  };
  if (!contexts.albedo || !contexts.roughness || !contexts.height || !contexts.normal || !contexts.ao) return null;
  const images = {
    albedo: contexts.albedo.createImageData(size, size),
    roughness: contexts.roughness.createImageData(size, size),
    height: contexts.height.createImageData(size, size),
    normal: contexts.normal.createImageData(size, size),
    ao: contexts.ao.createImageData(size, size),
  };
  const seed = hashString(id);
  const bands = surfaceBands(spec);
  const heightField = new Float32Array(size * size);
  const roughnessField = new Float32Array(size * size);
  const palette = materialPalette(spec);
  const fallback = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  const colors = (palette.length >= 2 ? palette : [fallback, '#6E614B', '#A08F70']).map(hexToRgb);
  const baseRoughness = clamp01(readLayerNumber(spec.roughness, ['base'], 0.76));
  const roughnessVariation = clamp01(readLayerNumber(spec.roughness, ['variation'], 0.18));
  const colorAmplitude = clamp01(readLayerNumber(spec.colorVariation, ['amplitude', 'variation'], 0.18));
  const heightCorrelation = clamp01(readLayerNumber(spec.colorVariation, ['heightCorrelation'], 0.3));
  const colorGradient: ColorGradientSpec | undefined = spec.colorGradient;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const index = y * size + x;
      const height = sampleSurface(u, v, bands, seed + 101);
      const roughNoise = sampleSurface(u, v, bands, seed + 7001);
      const colorNoise = sampleSurface(u, v, bands, seed + 15013);
      heightField[index] = height;
      roughnessField[index] = clamp01(baseRoughness + (roughNoise - 0.5) * roughnessVariation * 2);
      let color: [number, number, number];
      if (colorGradient) {
        // Evidence-derived spatial gradient (Plan 1.3 Workstream C) takes priority
        // over the noise-based palette blend below — it is a measured trend, not a guess.
        color = sampleColorGradient(colorGradient, u, v);
      } else {
        const paletteValue = clamp01(
          0.5 + (colorNoise - 0.5) * colorAmplitude * 2 + (height - 0.5) * heightCorrelation
        );
        color = mixPalette(colors, paletteValue);
      }
      writePixel(images.albedo.data, index * 4, color[0], color[1], color[2]);
    }
  }
  const normalStrength = Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35));
  const aoStrength = clamp01(readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35));
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const index = y * size + x;
      const center = heightField[index];
      const dx = (heightField[y * size + right] - heightField[y * size + left]) * normalStrength * 6;
      const dy = (heightField[down + x] - heightField[up + x]) * normalStrength * 6;
      const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const normalX = -dx * inverseLength;
      const normalY = -dy * inverseLength;
      const normalZ = inverseLength;
      const neighborAverage = (
        heightField[y * size + left] + heightField[y * size + right]
        + heightField[up + x] + heightField[down + x]
      ) * 0.25;
      const cavity = Math.max(0, neighborAverage - center);
      const ao = clamp01(1 - aoStrength * (cavity * 12 + (1 - center) * 0.16));
      const offset = index * 4;
      const heightByte = center * 255;
      const roughnessByte = roughnessField[index] * 255;
      writePixel(images.height.data, offset, heightByte, heightByte, heightByte);
      writePixel(images.roughness.data, offset, roughnessByte, roughnessByte, roughnessByte);
      writePixel(
        images.normal.data, offset,
        (normalX * 0.5 + 0.5) * 255,
        (normalY * 0.5 + 0.5) * 255,
        (normalZ * 0.5 + 0.5) * 255,
      );
      writePixel(images.ao.data, offset, ao * 255, ao * 255, ao * 255);
    }
  }
  contexts.albedo.putImageData(images.albedo, 0, 0);
  contexts.roughness.putImageData(images.roughness, 0, 0);
  contexts.height.putImageData(images.height, 0, 0);
  contexts.normal.putImageData(images.normal, 0, 0);
  contexts.ao.putImageData(images.ao, 0, 0);
  return {
    albedo: createMapTexture(canvases.albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createMapTexture(canvases.roughness, THREE.NoColorSpace, spec, options),
    height: createMapTexture(canvases.height, THREE.NoColorSpace, spec, options),
    normal: createMapTexture(canvases.normal, THREE.NoColorSpace, spec, options),
    ao: createMapTexture(canvases.ao, THREE.NoColorSpace, spec, options),
    source: 'procedural',
  };
}

function createSculptMaterial(id: string, spec: SculptMaterialSpec, options: ProceduralModelOptions, denseComponent = false): THREE.MeshPhysicalMaterial {
  // A material that declares -- with evidence -- that its subject carries no texture
  // detail gets NO texture set. Synthesising one anyway is not a harmless default: the
  // branch below then forces color to white and roughness to 1 and reads both from the
  // generated maps, so the authored albedo and the reference-derived roughness are both
  // discarded, and the model gains mottling the reference does not have. Measured on the
  // tuxedo cat, whose black fur rendered as speckled grey-and-white from a palette that
  // only ever described two flat regions.
  const textureless = (spec.textureless as { declared?: boolean } | undefined)?.declared === true;
  const textures = textureless
    ? null
    : makeReferenceTextureSet(spec, options) ?? makeProceduralTextureSet(id, spec, options);
  const material = new THREE.MeshPhysicalMaterial({
    color: textures ? 0xffffff : clampedAlbedoColor(spec),
    roughness: textures ? 1 : clamp01(readLayerNumber(spec.roughness, ['base'], 0.76)),
    metalness: clampPbrMetalness(readLayerNumber(spec.metalness, ['base'], 0.0)),
    clearcoat: clamp01(readLayerNumber(spec.clearcoat, ['base', 'amount'], 0)),
    clearcoatRoughness: clamp01(readLayerNumber(spec.clearcoatRoughness, ['base'], 0.25)),
    transmission: clamp01(readLayerNumber(spec.transmission, ['base', 'amount'], 0)),
    ior: clampPbrIor(readLayerNumber(spec.ior, ['base', 'value'], 1.5)),
    thickness: Math.max(0, readLayerNumber(spec.thickness, ['base', 'amount'], 0)),
    attenuationDistance: Math.max(0.001, readLayerNumber(spec.attenuationDistance, ['base', 'value'], Infinity)),
    attenuationColor: new THREE.Color(typeof spec.attenuationColor === 'string' ? spec.attenuationColor : '#ffffff'),
    sheen: clamp01(readLayerNumber(spec.sheen, ['base', 'amount'], 0)),
    sheenColor: new THREE.Color(typeof spec.sheenColor === 'string' ? spec.sheenColor : '#ffffff'),
    sheenRoughness: clamp01(readLayerNumber(spec.sheenRoughness, ['base'], 1.0)),
    iridescence: clamp01(readLayerNumber(spec.iridescence, ['base', 'amount'], 0)),
    iridescenceIOR: clampPbrIor(readLayerNumber(spec.iridescenceIOR, ['base', 'value'], 1.3)),
    anisotropy: clamp01(readLayerNumber(spec.anisotropy, ['base', 'amount'], 0)),
    anisotropyRotation: readLayerNumber(spec.anisotropy, ['rotation'], 0),
    specularIntensity: clampPbrF0(readLayerNumber(spec.specularF0 ?? spec.f0 ?? spec.specularIntensity, ['base', 'value'], 1.0)),
    specularColor: new THREE.Color(typeof spec.specularColor === 'string' ? spec.specularColor : '#ffffff'),
    emissive: new THREE.Color(typeof spec.emissive === 'string' ? spec.emissive : '#000000'),
    emissiveIntensity: Math.max(0, readLayerNumber(spec.emissiveIntensity, ['base'], 1.0)),
    opacity: clamp01(readLayerNumber(spec.opacity, ['base'], 1)),
    transparent: readLayerNumber(spec.transmission, ['base', 'amount'], 0) > 0 || readLayerNumber(spec.opacity, ['base'], 1) < 1,
    alphaTest: Math.max(0, readLayerNumber(spec.alpha, ['cutoff', 'alphaTest'], 0)),
    wireframe: options.wireframe ?? false,
    side: spec.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: spec.flatShading === true,
  });
  if (textures) {
    material.map = textures.albedo;
    material.roughnessMap = textures.roughness;
    material.normalMap = textures.normal;
    material.normalScale.setScalar(Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35)));
    material.aoMap = textures.ao;
    material.aoMap.channel = 0;
    material.aoMapIntensity = readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35);
    const denseMesh = denseComponent || spec.denseMesh === true || spec.geometryDensity === 'dense' || spec.topologyClass === 'dense';
    const bumpScale = Math.max(0, readLayerNumber(spec.bump, ['amplitude', 'strength'], 0));
    const effectiveBumpScale = denseMesh ? Math.max(0.05, bumpScale) : bumpScale;
    if (effectiveBumpScale > 0) {
      material.bumpMap = textures.height;
      material.bumpScale = effectiveBumpScale;
    }
    const displacementScale = Math.max(0, readLayerNumber(spec.displacement, ['amplitude', 'strength'], 0));
    const effectiveDisplacementScale = denseMesh ? Math.max(0.005, displacementScale) : displacementScale;
    if (effectiveDisplacementScale > 0) {
      material.displacementMap = textures.height;
      material.displacementScale = effectiveDisplacementScale;
      material.displacementBias = -effectiveDisplacementScale * 0.5;
    }
  }
  material.envMapIntensity = readLayerNumber(spec, ['envMapIntensity'], 0.8);
  material.userData.sculptMaterial = spec;
  material.userData.proceduralMapsIndependent = true;
  material.userData.pbrConstraints = { albedoRange: [30, 240], binaryMetalness: true, f0Range: [0.02, 1], iorRange: [1, 2.5] };
  material.userData.pbrTextureSource = textures?.source ?? 'flat-fallback';
  material.userData.referencePbr = spec.referencePbr ?? null;
  material.userData.referenceMaterialId = spec.referenceMaterialId ?? spec.materialReference?.profileId ?? null;
  material.userData.materialEvidence = spec.materialEvidence ?? null;
  material.userData.validationViews = spec.materialReference?.validationViews ?? [];
  material.needsUpdate = true;
  return material;
}

type AttachmentEndpoint = {
  start: THREE.Vector3;
  midpoint: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
  baseRadius: number;
  endRadius: number;
};

function readVector3(value: unknown, fallback: [number, number, number]): THREE.Vector3 {
  if (Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === 'number')) {
    return new THREE.Vector3(value[0], value[1], value[2]);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeAttachmentEndpoint(attachment: unknown): AttachmentEndpoint | null {
  if (!attachment || typeof attachment !== 'object') return null;
  const record = attachment as Record<string, unknown>;
  const start = readVector3(record.localStart, [0, 0, 0]);
  const end = readVector3(record.localEnd, [0, 1, 0]);
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length <= 0.0001) return null;
  const direction = delta.clone().normalize();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const baseRadius = Math.max(0.005, readNumber(record.baseRadius, 0.06));
  const endRadius = Math.max(0.003, readNumber(record.endRadius, baseRadius * 0.55));
  return {
    start,
    midpoint: delta.multiplyScalar(0.5),
    quaternion,
    length,
    baseRadius,
    endRadius,
  };
}

// Generated from ObjectSculptSpec target: Robot
// Sculpt build pass: blockout
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createRobotModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "Robot";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40.0, "aspect": 1.0, "orientation": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}, "positionHint": [0.0, 0.0, 3.0], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {};
  root.userData.materialReferenceRegistry = null;

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["enamel"] = createSculptMaterial(
    "enamel",
    {"id": "enamel", "name": "enamel", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#D49A38", "color": "#D49A38", "albedo": {"dominant": "#D49A38", "secondary": ["#C38E34", "#D7A248"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#C38E34", "#D49A38", "#D7A248"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.42, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.16, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.5, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["navy"] = createSculptMaterial(
    "navy",
    {"id": "navy", "name": "navy", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#2F4656", "color": "#2F4656", "albedo": {"dominant": "#2F4656", "secondary": ["#2B404F", "#405564"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#2B404F", "#2F4656", "#405564"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.53, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.23, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.61, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["mint"] = createSculptMaterial(
    "mint",
    {"id": "mint", "name": "mint", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#92CBB4", "color": "#92CBB4", "albedo": {"dominant": "#92CBB4", "secondary": ["#86BBA6", "#9BCFBA"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#86BBA6", "#92CBB4", "#9BCFBA"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.4, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.07, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.48000000000000004, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["coral"] = createSculptMaterial(
    "coral",
    {"id": "coral", "name": "coral", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#CC674E", "color": "#CC674E", "albedo": {"dominant": "#CC674E", "secondary": ["#BC5F48", "#D0735C"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#BC5F48", "#CC674E", "#D0735C"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.53, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.06, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.61, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_chassis_0 = makeAttachmentEndpoint(null);
  const node_chassis_0 = new THREE.Group();
  node_chassis_0.name = "chassis__pivot";
  node_chassis_0.scale.set(1, 1, 1);
  if (endpoint_chassis_0) {
    node_chassis_0.position.copy(endpoint_chassis_0.start);
    node_chassis_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_chassis_0.position.set(0.0, 1.35, 0.0);
    node_chassis_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_chassis_0.userData.sculptComponent = {"id": "chassis", "name": "chassis", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The chassis is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 1.28, "height": 1.0, "depth": 0.81, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.35, 0], "scale": [1.28, 1.0, 0.81], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.28, 1.0, 0.81], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "chassis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "chassis-detail-1", "description": "Mustard enamel front", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_chassis_0.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.28, 1.0, 0.81], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "chassis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["root"] ?? root).add(node_chassis_0);
  nodes["chassis"] = node_chassis_0;
  const mesh_chassis_0Geometry = endpoint_chassis_0
    ? new THREE.CylinderGeometry(endpoint_chassis_0.endRadius, endpoint_chassis_0.baseRadius, endpoint_chassis_0.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_chassis_0) {
    mesh_chassis_0Geometry.scale(1.28, 1.0, 0.81);
  }
  const mesh_chassis_0 = new THREE.Mesh(
    mesh_chassis_0Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_chassis_0.name = "chassis";
  if (endpoint_chassis_0) {
    mesh_chassis_0.position.copy(endpoint_chassis_0.midpoint);
    mesh_chassis_0.quaternion.copy(endpoint_chassis_0.quaternion);
  }
  mesh_chassis_0.castShadow = options.castShadow ?? true;
  mesh_chassis_0.receiveShadow = options.receiveShadow ?? true;
  mesh_chassis_0.userData.sculptComponent = {"id": "chassis", "name": "chassis", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The chassis is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 1.28, "height": 1.0, "depth": 0.81, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.35, 0], "scale": [1.28, 1.0, 0.81], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.28, 1.0, 0.81], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "chassis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "chassis-detail-1", "description": "Mustard enamel front", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_chassis_0.add(mesh_chassis_0);
  meshes["chassis"] = mesh_chassis_0;
  colliders["chassis"] = {"type": "box", "offset": [0, 0, 0], "scale": [1.28, 1.0, 0.81], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["chassis"] ??= [];
  destructionGroups["chassis"].push(node_chassis_0);

  const attachment_neck_1 = null;
  const endpoint_neck_1 = makeAttachmentEndpoint(attachment_neck_1);
  const node_neck_1 = new THREE.Group();
  node_neck_1.name = "neck__pivot";
  node_neck_1.scale.set(1, 1, 1);
  if (endpoint_neck_1) {
    node_neck_1.position.copy(endpoint_neck_1.start);
    node_neck_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_neck_1.position.set(0.0, 1.9, 0.0);
    node_neck_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_neck_1.userData.sculptComponent = {"id": "neck", "name": "neck", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The neck is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.42, "height": 0.23, "depth": 0.42, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.9, 0], "scale": [0.42, 0.23, 0.42], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.42, 0.23, 0.42], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "neck-detail-1", "description": "Spacer below visor", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_neck_1.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.42, 0.23, 0.42], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["root"] ?? root).add(node_neck_1);
  nodes["neck"] = node_neck_1;
  const mesh_neck_1Geometry = endpoint_neck_1
    ? new THREE.CylinderGeometry(endpoint_neck_1.endRadius, endpoint_neck_1.baseRadius, endpoint_neck_1.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_neck_1) {
    mesh_neck_1Geometry.scale(0.42, 0.23, 0.42);
  }
  const mesh_neck_1 = new THREE.Mesh(
    mesh_neck_1Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_neck_1.name = "neck";
  if (endpoint_neck_1) {
    mesh_neck_1.position.copy(endpoint_neck_1.midpoint);
    mesh_neck_1.quaternion.copy(endpoint_neck_1.quaternion);
  }
  mesh_neck_1.castShadow = options.castShadow ?? true;
  mesh_neck_1.receiveShadow = options.receiveShadow ?? true;
  mesh_neck_1.userData.sculptComponent = {"id": "neck", "name": "neck", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The neck is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.42, "height": 0.23, "depth": 0.42, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.9, 0], "scale": [0.42, 0.23, 0.42], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.42, 0.23, 0.42], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "neck-detail-1", "description": "Spacer below visor", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_neck_1.add(mesh_neck_1);
  meshes["neck"] = mesh_neck_1;
  colliders["neck"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.42, 0.23, 0.42], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["neck"] ??= [];
  destructionGroups["neck"].push(node_neck_1);

  const endpoint_head_shell_2 = makeAttachmentEndpoint(null);
  const node_head_shell_2 = new THREE.Group();
  node_head_shell_2.name = "head-shell__pivot";
  node_head_shell_2.scale.set(1, 1, 1);
  if (endpoint_head_shell_2) {
    node_head_shell_2.position.copy(endpoint_head_shell_2.start);
    node_head_shell_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_head_shell_2.position.set(0.0, 1.0, 0.025);
    node_head_shell_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_head_shell_2.userData.sculptComponent = {"id": "head-shell", "name": "head-shell", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The head-shell is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 1.59, "height": 0.88, "depth": 0.86, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.0, 0.025], "scale": [1.59, 0.88, 0.86], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.59, 0.88, 0.86], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head-shell", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_head_shell_2.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.59, 0.88, 0.86], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head-shell", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["chassis"] ?? root).add(node_head_shell_2);
  nodes["head-shell"] = node_head_shell_2;
  const mesh_head_shell_2Geometry = endpoint_head_shell_2
    ? new THREE.CylinderGeometry(endpoint_head_shell_2.endRadius, endpoint_head_shell_2.baseRadius, endpoint_head_shell_2.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_head_shell_2) {
    mesh_head_shell_2Geometry.scale(1.59, 0.88, 0.86);
  }
  const mesh_head_shell_2 = new THREE.Mesh(
    mesh_head_shell_2Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_head_shell_2.name = "head-shell";
  if (endpoint_head_shell_2) {
    mesh_head_shell_2.position.copy(endpoint_head_shell_2.midpoint);
    mesh_head_shell_2.quaternion.copy(endpoint_head_shell_2.quaternion);
  }
  mesh_head_shell_2.castShadow = options.castShadow ?? true;
  mesh_head_shell_2.receiveShadow = options.receiveShadow ?? true;
  mesh_head_shell_2.userData.sculptComponent = {"id": "head-shell", "name": "head-shell", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The head-shell is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 1.59, "height": 0.88, "depth": 0.86, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.0, 0.025], "scale": [1.59, 0.88, 0.86], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.59, 0.88, 0.86], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head-shell", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_head_shell_2.add(mesh_head_shell_2);
  meshes["head-shell"] = mesh_head_shell_2;
  colliders["head-shell"] = {"type": "box", "offset": [0, 0, 0], "scale": [1.59, 0.88, 0.86], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["head-shell"] ??= [];
  destructionGroups["head-shell"].push(node_head_shell_2);

  const endpoint_visor_3 = makeAttachmentEndpoint(null);
  const node_visor_3 = new THREE.Group();
  node_visor_3.name = "visor__pivot";
  node_visor_3.scale.set(1, 1, 1);
  if (endpoint_visor_3) {
    node_visor_3.position.copy(endpoint_visor_3.start);
    node_visor_3.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_visor_3.position.set(0.0, 1.01, 0.435);
    node_visor_3.rotation.set(0.0, 0.0, 0.0);
  }
  node_visor_3.userData.sculptComponent = {"id": "visor", "name": "visor", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The visor is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 1.35, "height": 0.67, "depth": 0.14, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.01, 0.435], "scale": [1.35, 0.67, 0.14], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.35, 0.67, 0.14], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "visor", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "visor-detail-1", "description": "Navy face casing", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_visor_3.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.35, 0.67, 0.14], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "visor", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["chassis"] ?? root).add(node_visor_3);
  nodes["visor"] = node_visor_3;
  const mesh_visor_3Geometry = endpoint_visor_3
    ? new THREE.CylinderGeometry(endpoint_visor_3.endRadius, endpoint_visor_3.baseRadius, endpoint_visor_3.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_visor_3) {
    mesh_visor_3Geometry.scale(1.35, 0.67, 0.14);
  }
  const mesh_visor_3 = new THREE.Mesh(
    mesh_visor_3Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_visor_3.name = "visor";
  if (endpoint_visor_3) {
    mesh_visor_3.position.copy(endpoint_visor_3.midpoint);
    mesh_visor_3.quaternion.copy(endpoint_visor_3.quaternion);
  }
  mesh_visor_3.castShadow = options.castShadow ?? true;
  mesh_visor_3.receiveShadow = options.receiveShadow ?? true;
  mesh_visor_3.userData.sculptComponent = {"id": "visor", "name": "visor", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The visor is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 1.35, "height": 0.67, "depth": 0.14, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 1.01, 0.435], "scale": [1.35, 0.67, 0.14], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.35, 0.67, 0.14], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "visor", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "visor-detail-1", "description": "Navy face casing", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_visor_3.add(mesh_visor_3);
  meshes["visor"] = mesh_visor_3;
  colliders["visor"] = {"type": "box", "offset": [0, 0, 0], "scale": [1.35, 0.67, 0.14], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["visor"] ??= [];
  destructionGroups["visor"].push(node_visor_3);

  const attachment_antenna_mast_4 = null;
  const endpoint_antenna_mast_4 = makeAttachmentEndpoint(attachment_antenna_mast_4);
  const node_antenna_mast_4 = new THREE.Group();
  node_antenna_mast_4.name = "antenna-mast__pivot";
  node_antenna_mast_4.scale.set(1, 1, 1);
  if (endpoint_antenna_mast_4) {
    node_antenna_mast_4.position.copy(endpoint_antenna_mast_4.start);
    node_antenna_mast_4.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_antenna_mast_4.position.set(0.17, 2.94, 0.0);
    node_antenna_mast_4.rotation.set(0.0, 0.0, 0.0);
  }
  node_antenna_mast_4.userData.sculptComponent = {"id": "antenna-mast", "name": "antenna-mast", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The antenna-mast is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.11, "height": 0.33, "depth": 0.11, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17, 2.94, 0.0], "scale": [0.11, 0.33, 0.11], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.11, 0.33, 0.11], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-mast", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "antenna-mast-detail-1", "description": "Short mast above head", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_antenna_mast_4.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.11, 0.33, 0.11], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-mast", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["root"] ?? root).add(node_antenna_mast_4);
  nodes["antenna-mast"] = node_antenna_mast_4;
  const mesh_antenna_mast_4Geometry = endpoint_antenna_mast_4
    ? new THREE.CylinderGeometry(endpoint_antenna_mast_4.endRadius, endpoint_antenna_mast_4.baseRadius, endpoint_antenna_mast_4.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_antenna_mast_4) {
    mesh_antenna_mast_4Geometry.scale(0.11, 0.33, 0.11);
  }
  const mesh_antenna_mast_4 = new THREE.Mesh(
    mesh_antenna_mast_4Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_antenna_mast_4.name = "antenna-mast";
  if (endpoint_antenna_mast_4) {
    mesh_antenna_mast_4.position.copy(endpoint_antenna_mast_4.midpoint);
    mesh_antenna_mast_4.quaternion.copy(endpoint_antenna_mast_4.quaternion);
  }
  mesh_antenna_mast_4.castShadow = options.castShadow ?? true;
  mesh_antenna_mast_4.receiveShadow = options.receiveShadow ?? true;
  mesh_antenna_mast_4.userData.sculptComponent = {"id": "antenna-mast", "name": "antenna-mast", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The antenna-mast is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.11, "height": 0.33, "depth": 0.11, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17, 2.94, 0.0], "scale": [0.11, 0.33, 0.11], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.11, 0.33, 0.11], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-mast", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "antenna-mast-detail-1", "description": "Short mast above head", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_antenna_mast_4.add(mesh_antenna_mast_4);
  meshes["antenna-mast"] = mesh_antenna_mast_4;
  colliders["antenna-mast"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.11, 0.33, 0.11], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["antenna-mast"] ??= [];
  destructionGroups["antenna-mast"].push(node_antenna_mast_4);

  const endpoint_antenna_tip_5 = makeAttachmentEndpoint(null);
  const node_antenna_tip_5 = new THREE.Group();
  node_antenna_tip_5.name = "antenna-tip__pivot";
  node_antenna_tip_5.scale.set(1, 1, 1);
  if (endpoint_antenna_tip_5) {
    node_antenna_tip_5.position.copy(endpoint_antenna_tip_5.start);
    node_antenna_tip_5.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_antenna_tip_5.position.set(0.17, 1.78, 0.0);
    node_antenna_tip_5.rotation.set(0.0, 0.0, 0.0);
  }
  node_antenna_tip_5.userData.sculptComponent = {"id": "antenna-tip", "name": "antenna-tip", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "The antenna-tip is a separate sphere volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.2, "height": 0.2, "depth": 0.2, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17, 1.78, 0], "scale": [0.2, 0.2, 0.2], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2, 0.2, 0.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-tip", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "coral"}}, "material": "coral", "materialLayers": ["coral"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "antenna-tip-detail-1", "description": "Ball at aerial tip", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(204, 103, 78, 1)", "secondaryAlbedo": "rgba(159, 80, 61, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_antenna_tip_5.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2, 0.2, 0.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-tip", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "coral"}};
  (nodes["chassis"] ?? root).add(node_antenna_tip_5);
  nodes["antenna-tip"] = node_antenna_tip_5;
  const mesh_antenna_tip_5Geometry = endpoint_antenna_tip_5
    ? new THREE.CylinderGeometry(endpoint_antenna_tip_5.endRadius, endpoint_antenna_tip_5.baseRadius, endpoint_antenna_tip_5.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_antenna_tip_5) {
    mesh_antenna_tip_5Geometry.scale(0.2, 0.2, 0.2);
  }
  const mesh_antenna_tip_5 = new THREE.Mesh(
    mesh_antenna_tip_5Geometry,
    materialMap["coral"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_antenna_tip_5.name = "antenna-tip";
  if (endpoint_antenna_tip_5) {
    mesh_antenna_tip_5.position.copy(endpoint_antenna_tip_5.midpoint);
    mesh_antenna_tip_5.quaternion.copy(endpoint_antenna_tip_5.quaternion);
  }
  mesh_antenna_tip_5.castShadow = options.castShadow ?? true;
  mesh_antenna_tip_5.receiveShadow = options.receiveShadow ?? true;
  mesh_antenna_tip_5.userData.sculptComponent = {"id": "antenna-tip", "name": "antenna-tip", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "The antenna-tip is a separate sphere volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.2, "height": 0.2, "depth": 0.2, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17, 1.78, 0], "scale": [0.2, 0.2, 0.2], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2, 0.2, 0.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-tip", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "coral"}}, "material": "coral", "materialLayers": ["coral"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "antenna-tip-detail-1", "description": "Ball at aerial tip", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(204, 103, 78, 1)", "secondaryAlbedo": "rgba(159, 80, 61, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_antenna_tip_5.add(mesh_antenna_tip_5);
  meshes["antenna-tip"] = mesh_antenna_tip_5;
  colliders["antenna-tip"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2, 0.2, 0.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["antenna-tip"] ??= [];
  destructionGroups["antenna-tip"].push(node_antenna_tip_5);

  const attachment_left_lens_6 = null;
  const endpoint_left_lens_6 = makeAttachmentEndpoint(attachment_left_lens_6);
  const node_left_lens_6 = new THREE.Group();
  node_left_lens_6.name = "left-lens__pivot";
  node_left_lens_6.scale.set(1, 1, 1);
  if (endpoint_left_lens_6) {
    node_left_lens_6.position.copy(endpoint_left_lens_6.start);
    node_left_lens_6.rotation.set(1.5707963267948966, 0.0, 0.0);
  } else {
    node_left_lens_6.position.set(-0.31, 2.42, 0.53);
    node_left_lens_6.rotation.set(1.5707963267948966, 0.0, 0.0);
  }
  node_left_lens_6.userData.sculptComponent = {"id": "left-lens", "name": "left-lens", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The left-lens is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.3, "height": 0.105, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.31, 2.42, 0.53], "scale": [0.3, 0.105, 0.3], "rotation": [1.5707963267948966, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}}, "material": "mint", "materialLayers": ["mint"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "left-lens-detail-1", "description": "Round mint disk", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(146, 203, 180, 1)", "secondaryAlbedo": "rgba(114, 158, 140, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.4, "evidenceRefs": ["full-object"]}};
  node_left_lens_6.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}};
  (nodes["root"] ?? root).add(node_left_lens_6);
  nodes["left-lens"] = node_left_lens_6;
  const mesh_left_lens_6Geometry = endpoint_left_lens_6
    ? new THREE.CylinderGeometry(endpoint_left_lens_6.endRadius, endpoint_left_lens_6.baseRadius, endpoint_left_lens_6.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_left_lens_6) {
    mesh_left_lens_6Geometry.scale(0.3, 0.105, 0.3);
  }
  const mesh_left_lens_6 = new THREE.Mesh(
    mesh_left_lens_6Geometry,
    materialMap["mint"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_left_lens_6.name = "left-lens";
  if (endpoint_left_lens_6) {
    mesh_left_lens_6.position.copy(endpoint_left_lens_6.midpoint);
    mesh_left_lens_6.quaternion.copy(endpoint_left_lens_6.quaternion);
  }
  mesh_left_lens_6.castShadow = options.castShadow ?? true;
  mesh_left_lens_6.receiveShadow = options.receiveShadow ?? true;
  mesh_left_lens_6.userData.sculptComponent = {"id": "left-lens", "name": "left-lens", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The left-lens is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.3, "height": 0.105, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.31, 2.42, 0.53], "scale": [0.3, 0.105, 0.3], "rotation": [1.5707963267948966, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}}, "material": "mint", "materialLayers": ["mint"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "left-lens-detail-1", "description": "Round mint disk", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(146, 203, 180, 1)", "secondaryAlbedo": "rgba(114, 158, 140, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.4, "evidenceRefs": ["full-object"]}};
  node_left_lens_6.add(mesh_left_lens_6);
  meshes["left-lens"] = mesh_left_lens_6;
  colliders["left-lens"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["left-lens"] ??= [];
  destructionGroups["left-lens"].push(node_left_lens_6);

  const attachment_right_lens_7 = null;
  const endpoint_right_lens_7 = makeAttachmentEndpoint(attachment_right_lens_7);
  const node_right_lens_7 = new THREE.Group();
  node_right_lens_7.name = "right-lens__pivot";
  node_right_lens_7.scale.set(1, 1, 1);
  if (endpoint_right_lens_7) {
    node_right_lens_7.position.copy(endpoint_right_lens_7.start);
    node_right_lens_7.rotation.set(1.5707963267948966, 0.0, 0.0);
  } else {
    node_right_lens_7.position.set(0.31, 2.42, 0.53);
    node_right_lens_7.rotation.set(1.5707963267948966, 0.0, 0.0);
  }
  node_right_lens_7.userData.sculptComponent = {"id": "right-lens", "name": "right-lens", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The right-lens is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.3, "height": 0.105, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.31, 2.42, 0.53], "scale": [0.3, 0.105, 0.3], "rotation": [1.5707963267948966, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}}, "material": "mint", "materialLayers": ["mint"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "right-lens-detail-1", "description": "Mirrored round mint disk", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(146, 203, 180, 1)", "secondaryAlbedo": "rgba(114, 158, 140, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.4, "evidenceRefs": ["full-object"]}};
  node_right_lens_7.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}};
  (nodes["root"] ?? root).add(node_right_lens_7);
  nodes["right-lens"] = node_right_lens_7;
  const mesh_right_lens_7Geometry = endpoint_right_lens_7
    ? new THREE.CylinderGeometry(endpoint_right_lens_7.endRadius, endpoint_right_lens_7.baseRadius, endpoint_right_lens_7.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_right_lens_7) {
    mesh_right_lens_7Geometry.scale(0.3, 0.105, 0.3);
  }
  const mesh_right_lens_7 = new THREE.Mesh(
    mesh_right_lens_7Geometry,
    materialMap["mint"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_right_lens_7.name = "right-lens";
  if (endpoint_right_lens_7) {
    mesh_right_lens_7.position.copy(endpoint_right_lens_7.midpoint);
    mesh_right_lens_7.quaternion.copy(endpoint_right_lens_7.quaternion);
  }
  mesh_right_lens_7.castShadow = options.castShadow ?? true;
  mesh_right_lens_7.receiveShadow = options.receiveShadow ?? true;
  mesh_right_lens_7.userData.sculptComponent = {"id": "right-lens", "name": "right-lens", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The right-lens is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.3, "height": 0.105, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.31, 2.42, 0.53], "scale": [0.3, 0.105, 0.3], "rotation": [1.5707963267948966, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-lens", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "mint"}}, "material": "mint", "materialLayers": ["mint"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "right-lens-detail-1", "description": "Mirrored round mint disk", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(146, 203, 180, 1)", "secondaryAlbedo": "rgba(114, 158, 140, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.4, "evidenceRefs": ["full-object"]}};
  node_right_lens_7.add(mesh_right_lens_7);
  meshes["right-lens"] = mesh_right_lens_7;
  colliders["right-lens"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.105, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["right-lens"] ??= [];
  destructionGroups["right-lens"].push(node_right_lens_7);

  const endpoint_instrument_panel_8 = makeAttachmentEndpoint(null);
  const node_instrument_panel_8 = new THREE.Group();
  node_instrument_panel_8.name = "instrument-panel__pivot";
  node_instrument_panel_8.scale.set(1, 1, 1);
  if (endpoint_instrument_panel_8) {
    node_instrument_panel_8.position.copy(endpoint_instrument_panel_8.start);
    node_instrument_panel_8.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_instrument_panel_8.position.set(0.0, 0.03, 0.42);
    node_instrument_panel_8.rotation.set(0.0, 0.0, 0.0);
  }
  node_instrument_panel_8.userData.sculptComponent = {"id": "instrument-panel", "name": "instrument-panel", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The instrument-panel is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.72, "height": 0.42, "depth": 0.1, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.03, 0.42], "scale": [0.72, 0.42, 0.1], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.72, 0.42, 0.1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "instrument-panel", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "instrument-panel-detail-1", "description": "Front panel inset tone", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_instrument_panel_8.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.72, 0.42, 0.1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "instrument-panel", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["chassis"] ?? root).add(node_instrument_panel_8);
  nodes["instrument-panel"] = node_instrument_panel_8;
  const mesh_instrument_panel_8Geometry = endpoint_instrument_panel_8
    ? new THREE.CylinderGeometry(endpoint_instrument_panel_8.endRadius, endpoint_instrument_panel_8.baseRadius, endpoint_instrument_panel_8.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_instrument_panel_8) {
    mesh_instrument_panel_8Geometry.scale(0.72, 0.42, 0.1);
  }
  const mesh_instrument_panel_8 = new THREE.Mesh(
    mesh_instrument_panel_8Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_instrument_panel_8.name = "instrument-panel";
  if (endpoint_instrument_panel_8) {
    mesh_instrument_panel_8.position.copy(endpoint_instrument_panel_8.midpoint);
    mesh_instrument_panel_8.quaternion.copy(endpoint_instrument_panel_8.quaternion);
  }
  mesh_instrument_panel_8.castShadow = options.castShadow ?? true;
  mesh_instrument_panel_8.receiveShadow = options.receiveShadow ?? true;
  mesh_instrument_panel_8.userData.sculptComponent = {"id": "instrument-panel", "name": "instrument-panel", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The instrument-panel is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.72, "height": 0.42, "depth": 0.1, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.03, 0.42], "scale": [0.72, 0.42, 0.1], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.72, 0.42, 0.1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "instrument-panel", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "instrument-panel-detail-1", "description": "Front panel inset tone", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_instrument_panel_8.add(mesh_instrument_panel_8);
  meshes["instrument-panel"] = mesh_instrument_panel_8;
  colliders["instrument-panel"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.72, 0.42, 0.1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["instrument-panel"] ??= [];
  destructionGroups["instrument-panel"].push(node_instrument_panel_8);

  const attachment_left_drive_9 = null;
  const endpoint_left_drive_9 = makeAttachmentEndpoint(attachment_left_drive_9);
  const node_left_drive_9 = new THREE.Group();
  node_left_drive_9.name = "left-drive__pivot";
  node_left_drive_9.scale.set(1, 1, 1);
  if (endpoint_left_drive_9) {
    node_left_drive_9.position.copy(endpoint_left_drive_9.start);
    node_left_drive_9.rotation.set(0.0, 0.0, -0.22689280275926285);
  } else {
    node_left_drive_9.position.set(-0.87, 1.32, 0.0);
    node_left_drive_9.rotation.set(0.0, 0.0, -0.22689280275926285);
  }
  node_left_drive_9.userData.sculptComponent = {"id": "left-drive", "name": "left-drive", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "The left-drive is a separate capsule volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.36, "height": 0.67, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.87, 1.32, 0], "scale": [0.36, 0.67, 0.36], "rotation": [0.0, 0.0, -0.22689280275926285]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "left-drive-detail-1", "description": "Bulging left side drive", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_left_drive_9.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["root"] ?? root).add(node_left_drive_9);
  nodes["left-drive"] = node_left_drive_9;
  const mesh_left_drive_9Geometry = endpoint_left_drive_9
    ? new THREE.CylinderGeometry(endpoint_left_drive_9.endRadius, endpoint_left_drive_9.baseRadius, endpoint_left_drive_9.length, 8, 4)
    : buildWatertightCapsule(0.35, 0.7, 4, 8, 1);
  if (!endpoint_left_drive_9) {
    mesh_left_drive_9Geometry.scale(0.36, 0.67, 0.36);
  }
  const mesh_left_drive_9 = new THREE.Mesh(
    mesh_left_drive_9Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_left_drive_9.name = "left-drive";
  if (endpoint_left_drive_9) {
    mesh_left_drive_9.position.copy(endpoint_left_drive_9.midpoint);
    mesh_left_drive_9.quaternion.copy(endpoint_left_drive_9.quaternion);
  }
  mesh_left_drive_9.castShadow = options.castShadow ?? true;
  mesh_left_drive_9.receiveShadow = options.receiveShadow ?? true;
  mesh_left_drive_9.userData.sculptComponent = {"id": "left-drive", "name": "left-drive", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "The left-drive is a separate capsule volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.36, "height": 0.67, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.87, 1.32, 0], "scale": [0.36, 0.67, 0.36], "rotation": [0.0, 0.0, -0.22689280275926285]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "left-drive-detail-1", "description": "Bulging left side drive", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_left_drive_9.add(mesh_left_drive_9);
  meshes["left-drive"] = mesh_left_drive_9;
  colliders["left-drive"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["left-drive"] ??= [];
  destructionGroups["left-drive"].push(node_left_drive_9);

  const attachment_right_drive_10 = null;
  const endpoint_right_drive_10 = makeAttachmentEndpoint(attachment_right_drive_10);
  const node_right_drive_10 = new THREE.Group();
  node_right_drive_10.name = "right-drive__pivot";
  node_right_drive_10.scale.set(1, 1, 1);
  if (endpoint_right_drive_10) {
    node_right_drive_10.position.copy(endpoint_right_drive_10.start);
    node_right_drive_10.rotation.set(0.0, 0.0, 0.22689280275926285);
  } else {
    node_right_drive_10.position.set(0.87, 1.32, 0.0);
    node_right_drive_10.rotation.set(0.0, 0.0, 0.22689280275926285);
  }
  node_right_drive_10.userData.sculptComponent = {"id": "right-drive", "name": "right-drive", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "The right-drive is a separate capsule volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.36, "height": 0.67, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.87, 1.32, 0], "scale": [0.36, 0.67, 0.36], "rotation": [0.0, 0.0, 0.22689280275926285]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_right_drive_10.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["root"] ?? root).add(node_right_drive_10);
  nodes["right-drive"] = node_right_drive_10;
  const mesh_right_drive_10Geometry = endpoint_right_drive_10
    ? new THREE.CylinderGeometry(endpoint_right_drive_10.endRadius, endpoint_right_drive_10.baseRadius, endpoint_right_drive_10.length, 8, 4)
    : buildWatertightCapsule(0.35, 0.7, 4, 8, 1);
  if (!endpoint_right_drive_10) {
    mesh_right_drive_10Geometry.scale(0.36, 0.67, 0.36);
  }
  const mesh_right_drive_10 = new THREE.Mesh(
    mesh_right_drive_10Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_right_drive_10.name = "right-drive";
  if (endpoint_right_drive_10) {
    mesh_right_drive_10.position.copy(endpoint_right_drive_10.midpoint);
    mesh_right_drive_10.quaternion.copy(endpoint_right_drive_10.quaternion);
  }
  mesh_right_drive_10.castShadow = options.castShadow ?? true;
  mesh_right_drive_10.receiveShadow = options.receiveShadow ?? true;
  mesh_right_drive_10.userData.sculptComponent = {"id": "right-drive", "name": "right-drive", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "The right-drive is a separate capsule volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.36, "height": 0.67, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.87, 1.32, 0], "scale": [0.36, 0.67, 0.36], "rotation": [0.0, 0.0, 0.22689280275926285]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-drive", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_right_drive_10.add(mesh_right_drive_10);
  meshes["right-drive"] = mesh_right_drive_10;
  colliders["right-drive"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.36, 0.67, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["right-drive"] ??= [];
  destructionGroups["right-drive"].push(node_right_drive_10);

  const endpoint_left_leg_11 = makeAttachmentEndpoint(null);
  const node_left_leg_11 = new THREE.Group();
  node_left_leg_11.name = "left-leg__pivot";
  node_left_leg_11.scale.set(1, 1, 1);
  if (endpoint_left_leg_11) {
    node_left_leg_11.position.copy(endpoint_left_leg_11.start);
    node_left_leg_11.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_left_leg_11.position.set(-0.4, -0.8, 0.02);
    node_left_leg_11.rotation.set(0.0, 0.0, 0.0);
  }
  node_left_leg_11.userData.sculptComponent = {"id": "left-leg", "name": "left-leg", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The left-leg is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": {"parentId": "chassis", "contactType": "socket-joint", "localStart": [-0.4, -0.47500000000000003, 0.02], "localEnd": [-0.4, -1.125, 0.02], "embedDepth": 0.025, "gapTolerance": 0.04, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.3, "height": 0.65, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.4, -0.8, 0.02], "scale": [0.3, 0.65, 0.36], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_left_leg_11.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["chassis"] ?? root).add(node_left_leg_11);
  nodes["left-leg"] = node_left_leg_11;
  const mesh_left_leg_11Geometry = endpoint_left_leg_11
    ? new THREE.CylinderGeometry(endpoint_left_leg_11.endRadius, endpoint_left_leg_11.baseRadius, endpoint_left_leg_11.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_left_leg_11) {
    mesh_left_leg_11Geometry.scale(0.3, 0.65, 0.36);
  }
  const mesh_left_leg_11 = new THREE.Mesh(
    mesh_left_leg_11Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_left_leg_11.name = "left-leg";
  if (endpoint_left_leg_11) {
    mesh_left_leg_11.position.copy(endpoint_left_leg_11.midpoint);
    mesh_left_leg_11.quaternion.copy(endpoint_left_leg_11.quaternion);
  }
  mesh_left_leg_11.castShadow = options.castShadow ?? true;
  mesh_left_leg_11.receiveShadow = options.receiveShadow ?? true;
  mesh_left_leg_11.userData.sculptComponent = {"id": "left-leg", "name": "left-leg", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The left-leg is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": {"parentId": "chassis", "contactType": "socket-joint", "localStart": [-0.4, -0.47500000000000003, 0.02], "localEnd": [-0.4, -1.125, 0.02], "embedDepth": 0.025, "gapTolerance": 0.04, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.3, "height": 0.65, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.4, -0.8, 0.02], "scale": [0.3, 0.65, 0.36], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_left_leg_11.add(mesh_left_leg_11);
  meshes["left-leg"] = mesh_left_leg_11;
  colliders["left-leg"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["left-leg"] ??= [];
  destructionGroups["left-leg"].push(node_left_leg_11);

  const endpoint_right_leg_12 = makeAttachmentEndpoint(null);
  const node_right_leg_12 = new THREE.Group();
  node_right_leg_12.name = "right-leg__pivot";
  node_right_leg_12.scale.set(1, 1, 1);
  if (endpoint_right_leg_12) {
    node_right_leg_12.position.copy(endpoint_right_leg_12.start);
    node_right_leg_12.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_right_leg_12.position.set(0.4, -0.8, 0.02);
    node_right_leg_12.rotation.set(0.0, 0.0, 0.0);
  }
  node_right_leg_12.userData.sculptComponent = {"id": "right-leg", "name": "right-leg", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The right-leg is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": {"parentId": "chassis", "contactType": "socket-joint", "localStart": [0.4, -0.47500000000000003, 0.02], "localEnd": [0.4, -1.125, 0.02], "embedDepth": 0.025, "gapTolerance": 0.04, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.3, "height": 0.65, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.4, -0.8, 0.02], "scale": [0.3, 0.65, 0.36], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_right_leg_12.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}};
  (nodes["chassis"] ?? root).add(node_right_leg_12);
  nodes["right-leg"] = node_right_leg_12;
  const mesh_right_leg_12Geometry = endpoint_right_leg_12
    ? new THREE.CylinderGeometry(endpoint_right_leg_12.endRadius, endpoint_right_leg_12.baseRadius, endpoint_right_leg_12.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_right_leg_12) {
    mesh_right_leg_12Geometry.scale(0.3, 0.65, 0.36);
  }
  const mesh_right_leg_12 = new THREE.Mesh(
    mesh_right_leg_12Geometry,
    materialMap["navy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_right_leg_12.name = "right-leg";
  if (endpoint_right_leg_12) {
    mesh_right_leg_12.position.copy(endpoint_right_leg_12.midpoint);
    mesh_right_leg_12.quaternion.copy(endpoint_right_leg_12.quaternion);
  }
  mesh_right_leg_12.castShadow = options.castShadow ?? true;
  mesh_right_leg_12.receiveShadow = options.receiveShadow ?? true;
  mesh_right_leg_12.userData.sculptComponent = {"id": "right-leg", "name": "right-leg", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The right-leg is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": {"parentId": "chassis", "contactType": "socket-joint", "localStart": [0.4, -0.47500000000000003, 0.02], "localEnd": [0.4, -1.125, 0.02], "embedDepth": 0.025, "gapTolerance": 0.04, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.3, "height": 0.65, "depth": 0.36, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.4, -0.8, 0.02], "scale": [0.3, 0.65, 0.36], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-leg", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "navy"}}, "material": "navy", "materialLayers": ["navy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(47, 70, 86, 1)", "secondaryAlbedo": "rgba(37, 55, 67, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.53, "evidenceRefs": ["full-object"]}};
  node_right_leg_12.add(mesh_right_leg_12);
  meshes["right-leg"] = mesh_right_leg_12;
  colliders["right-leg"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.65, 0.36], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["right-leg"] ??= [];
  destructionGroups["right-leg"].push(node_right_leg_12);

  const endpoint_left_boot_13 = makeAttachmentEndpoint(null);
  const node_left_boot_13 = new THREE.Group();
  node_left_boot_13.name = "left-boot__pivot";
  node_left_boot_13.scale.set(1, 1, 1);
  if (endpoint_left_boot_13) {
    node_left_boot_13.position.copy(endpoint_left_boot_13.start);
    node_left_boot_13.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_left_boot_13.position.set(-0.4, -1.19, 0.15);
    node_left_boot_13.rotation.set(0.0, 0.0, 0.0);
  }
  node_left_boot_13.userData.sculptComponent = {"id": "left-boot", "name": "left-boot", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The left-boot is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.54, "height": 0.32, "depth": 0.69, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.4, -1.19, 0.15], "scale": [0.54, 0.32, 0.69], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_left_boot_13.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["chassis"] ?? root).add(node_left_boot_13);
  nodes["left-boot"] = node_left_boot_13;
  const mesh_left_boot_13Geometry = endpoint_left_boot_13
    ? new THREE.CylinderGeometry(endpoint_left_boot_13.endRadius, endpoint_left_boot_13.baseRadius, endpoint_left_boot_13.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_left_boot_13) {
    mesh_left_boot_13Geometry.scale(0.54, 0.32, 0.69);
  }
  const mesh_left_boot_13 = new THREE.Mesh(
    mesh_left_boot_13Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_left_boot_13.name = "left-boot";
  if (endpoint_left_boot_13) {
    mesh_left_boot_13.position.copy(endpoint_left_boot_13.midpoint);
    mesh_left_boot_13.quaternion.copy(endpoint_left_boot_13.quaternion);
  }
  mesh_left_boot_13.castShadow = options.castShadow ?? true;
  mesh_left_boot_13.receiveShadow = options.receiveShadow ?? true;
  mesh_left_boot_13.userData.sculptComponent = {"id": "left-boot", "name": "left-boot", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The left-boot is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.54, "height": 0.32, "depth": 0.69, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.4, -1.19, 0.15], "scale": [0.54, 0.32, 0.69], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "left-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_left_boot_13.add(mesh_left_boot_13);
  meshes["left-boot"] = mesh_left_boot_13;
  colliders["left-boot"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["left-boot"] ??= [];
  destructionGroups["left-boot"].push(node_left_boot_13);

  const endpoint_right_boot_14 = makeAttachmentEndpoint(null);
  const node_right_boot_14 = new THREE.Group();
  node_right_boot_14.name = "right-boot__pivot";
  node_right_boot_14.scale.set(1, 1, 1);
  if (endpoint_right_boot_14) {
    node_right_boot_14.position.copy(endpoint_right_boot_14.start);
    node_right_boot_14.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_right_boot_14.position.set(0.4, -1.19, 0.15);
    node_right_boot_14.rotation.set(0.0, 0.0, 0.0);
  }
  node_right_boot_14.userData.sculptComponent = {"id": "right-boot", "name": "right-boot", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The right-boot is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.54, "height": 0.32, "depth": 0.69, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.4, -1.19, 0.15], "scale": [0.54, 0.32, 0.69], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "right-boot-detail-1", "description": "Wide lower foot", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_right_boot_14.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}};
  (nodes["chassis"] ?? root).add(node_right_boot_14);
  nodes["right-boot"] = node_right_boot_14;
  const mesh_right_boot_14Geometry = endpoint_right_boot_14
    ? new THREE.CylinderGeometry(endpoint_right_boot_14.endRadius, endpoint_right_boot_14.baseRadius, endpoint_right_boot_14.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_right_boot_14) {
    mesh_right_boot_14Geometry.scale(0.54, 0.32, 0.69);
  }
  const mesh_right_boot_14 = new THREE.Mesh(
    mesh_right_boot_14Geometry,
    materialMap["enamel"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_right_boot_14.name = "right-boot";
  if (endpoint_right_boot_14) {
    mesh_right_boot_14.position.copy(endpoint_right_boot_14.midpoint);
    mesh_right_boot_14.quaternion.copy(endpoint_right_boot_14.quaternion);
  }
  mesh_right_boot_14.castShadow = options.castShadow ?? true;
  mesh_right_boot_14.receiveShadow = options.receiveShadow ?? true;
  mesh_right_boot_14.userData.sculptComponent = {"id": "right-boot", "name": "right-boot", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "The right-boot is a separate box volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "chassis", "attachment": null, "dimensions": {"width": 0.54, "height": 0.32, "depth": 0.69, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.4, -1.19, 0.15], "scale": [0.54, 0.32, 0.69], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "right-boot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "enamel"}}, "material": "enamel", "materialLayers": ["enamel"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "right-boot-detail-1", "description": "Wide lower foot", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(212, 154, 56, 1)", "secondaryAlbedo": "rgba(165, 120, 44, 1)", "materialClass": "metal", "materialClassConfidence": 0.79, "roughness": 0.42, "evidenceRefs": ["full-object"]}};
  node_right_boot_14.add(mesh_right_boot_14);
  meshes["right-boot"] = mesh_right_boot_14;
  colliders["right-boot"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.54, 0.32, 0.69], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["right-boot"] ??= [];
  destructionGroups["right-boot"].push(node_right_boot_14);

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": false, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "The input is authored SVG line art. Paint color is visible; physical roughness, normal, and height maps are not observable."}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createRobotLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "Robot look-dev lights";
  const hemi = new THREE.HemisphereLight(
    mode === 'reference' ? 0xfff0d6 : 0xf2f4ff,
    0x363b42,
    mode === 'grazing' ? 0.28 : mode === 'reference' ? 0.72 : 0.85,
  );
  lights.add(hemi);
  const key = new THREE.DirectionalLight(
    mode === 'reference' ? 0xffcf8a : 0xfff4e8,
    mode === 'grazing' ? 4.2 : mode === 'reference' ? 2.6 : 2.15,
  );
  if (mode === 'grazing') key.position.set(7.5, 1.1, 4.0);
  else if (mode === 'reference') key.position.set(-4.5, 7.5, 5.0);
  else key.position.set(-4.0, 6.0, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 7;
  key.shadow.blurSamples = 24;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -2.6;
  key.shadow.camera.right = 2.6;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.updateProjectionMatrix();
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xa8c4ff, mode === 'grazing' ? 0.12 : 0.42);
  fill.position.set(4.0, 3.0, 3.5);
  lights.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1c4, mode === 'grazing' ? 0.28 : 0.85);
  rim.position.set(0.5, 4.5, -6.0);
  lights.add(rim);
  lights.userData.reviewMode = mode;
  lights.userData.lightingFromPhoto = ["Stylized key: upper camera-left, warm tone with ACES exposure.", "Soft overhead fill, cooler than the key; maintain a visible shadow side.", "Cool rear rim, with a contact shadow on the ground under the model."];
  lights.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": false, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "The input is authored SVG line art. Paint color is visible; physical roughness, normal, and height maps are not observable."}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  return lights;
}

// PBR materials (clearcoat/iridescence/transmission/anisotropy) need an environment
// map to visually behave as intended — call this once per renderer and assign the
// result to scene.environment before rendering. No external HDR asset required.
export function createRobotEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

// Plan 1.3 §3.2 — auto-framing by bounding box. The Divine Eye can only compare a
// render to the reference if the object is FRAMED consistently (an object framed
// differently scores as wrong even when its shape is right). This positions the camera
// deterministically from the object's bounding box so it fills the frame at a stable
// margin, and sets near/far to the object scale. Call after adding the model to the
// scene, and again on resize (after updating camera.aspect).
export function frameRobotCamera(
  camera: THREE.PerspectiveCamera,
  object: THREE.Object3D,
  options: { margin?: number; azimuthDeg?: number; elevationDeg?: number } = {},
): void {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const margin = options.margin ?? 1.15;
  const maxDim = Math.max(size.x, size.y, size.z) * margin;
  const fov = (camera.fov * Math.PI) / 180;
  // distance so the largest object dimension fits vertically in the frame
  const distance = (maxDim / 2) / Math.tan(fov / 2);
  const az = ((options.azimuthDeg ?? 0) * Math.PI) / 180;
  const el = ((options.elevationDeg ?? 0) * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  );
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.near = Math.max(0.01, distance - maxDim);
  camera.far = distance + maxDim * 2;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

// Plan 1.3 §3.2c — PRESENTATION composer (DOF + bloom). CRITICAL (R-POSTFX): this is
// for the showcase/hero render ONLY. The Divine Eye's EVALUATION render MUST use a
// plain renderer with NO composer — bloom blows highlights and DOF blurs edges, which
// would corrupt the deterministic IoU/DCD/edge/blowout signals. Enable dof/bloom ONLY
// when the reference photo actually exhibits them (detect_reference_effects.py authorizes).
export function createRobotPresentationComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { dof?: boolean; bloom?: boolean; bloomStrength?: number; dofFocus?: number; dofAperture?: number } = {},
): EffectComposer {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (options.dof) {
    composer.addPass(new BokehPass(scene, camera, {
      focus: options.dofFocus ?? 10.0,
      aperture: options.dofAperture ?? 0.0002,
      maxblur: 0.01,
    }));
  }
  if (options.bloom) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    composer.addPass(new UnrealBloomPass(size, options.bloomStrength ?? 0.4, 0.4, 0.85));
  }
  return composer;
}

export function configureRobotRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createRobotInspectControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
): OrbitControls {
  // View-dependent finishes only read correctly once the user orbits — their color
  // comes from the environment reflection, not albedo, so free rotation matters here.
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.minDistance = 1.0;
  controls.maxDistance = 8.0;
  controls.autoRotate = false;
  return controls;
}
