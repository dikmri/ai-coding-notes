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

function buildLatheGeometry(profile: { points: [number, number][]; segments?: number }): THREE.LatheGeometry {
  const points = profile.points.map(([x, y]) => new THREE.Vector2(Math.max(0.0001, x), y));
  return new THREE.LatheGeometry(points, profile.segments ?? 24);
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

// Generated from ObjectSculptSpec target: Succulent
// Sculpt build pass: blockout
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createSucculentModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "Succulent";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40.0, "aspect": 1.0, "orientation": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}, "positionHint": [0.0, 0.0, 3.0], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {};
  root.userData.materialReferenceRegistry = null;

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["clay"] = createSculptMaterial(
    "clay",
    {"id": "clay", "name": "clay", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#B36B51", "color": "#B36B51", "albedo": {"dominant": "#B36B51", "secondary": ["#A5624B", "#B9775F"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#A5624B", "#B36B51", "#B9775F"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.76, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.02, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.84, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["soil"] = createSculptMaterial(
    "soil",
    {"id": "soil", "name": "soil", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#554138", "color": "#554138", "albedo": {"dominant": "#554138", "secondary": ["#4E3C34", "#635048"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#4E3C34", "#554138", "#635048"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.92, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.95, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["outer"] = createSculptMaterial(
    "outer",
    {"id": "outer", "name": "outer", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#6D9C81", "color": "#6D9C81", "albedo": {"dominant": "#6D9C81", "secondary": ["#649077", "#79A48B"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#649077", "#6D9C81", "#79A48B"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.49, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.02, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.57, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );
  materialMap["inner"] = createSculptMaterial(
    "inner",
    {"id": "inner", "name": "inner", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#ABC9A4", "color": "#ABC9A4", "albedo": {"dominant": "#ABC9A4", "secondary": ["#9DB997", "#B2CDAB"], "samplingNotes": "Use image-observed local color zones, not a single averaged color."}, "colorVariation": {"palette": ["#9DB997", "#ABC9A4", "#B2CDAB"], "pattern": "mottled", "amplitude": 0.12, "heightCorrelation": 0.12}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12.0, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56.0, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.55, "variation": 0.15, "map": "independent-procedural-field", "localResponse": "higher roughness in cavities, lower roughness on worn edges"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24.0, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0.0, "scale": 1.0}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "edge-response", "mask": "edge", "roughness": 0.63, "description": "Authored rim and seam contrast for the next material pass; not reference-derived PBR."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes."},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_pot_0 = makeAttachmentEndpoint(null);
  const node_pot_0 = new THREE.Group();
  node_pot_0.name = "pot__pivot";
  node_pot_0.scale.set(1, 1, 1);
  if (endpoint_pot_0) {
    node_pot_0.position.copy(endpoint_pot_0.start);
    node_pot_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_pot_0.position.set(0.0, 0.49, 0.0);
    node_pot_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_pot_0.userData.sculptComponent = {"id": "pot", "name": "pot", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "lathe", "topologyClass": "assembled-solid", "topologyRationale": "The pot is a separate lathe volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.44, -0.4], [0.49, 0.38], [0.5, 0.5], [0.45, 0.5], [0.45, 0.32]], "segments": 8}}, "parent": null, "attachment": null, "dimensions": {"width": 2.33, "height": 0.98, "depth": 2.15, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.49, 0], "scale": [2.33, 0.98, 2.15], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.33, 0.98, 2.15], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}}, "material": "clay", "materialLayers": ["clay"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "pot-detail-1", "description": "Broad terracotta wall", "evidenceRefs": ["full-object"]}, {"id": "pot-detail-2", "description": "Narrower lower foot", "evidenceRefs": ["full-object"]}, {"id": "pot-detail-3", "description": "Sloping vessel flank", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(179, 107, 81, 1)", "secondaryAlbedo": "rgba(140, 83, 63, 1)", "materialClass": "ceramic", "materialClassConfidence": 0.79, "roughness": 0.76, "evidenceRefs": ["full-object"]}};
  node_pot_0.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.33, 0.98, 2.15], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}};
  (nodes["root"] ?? root).add(node_pot_0);
  nodes["pot"] = node_pot_0;
  const mesh_pot_0Geometry = endpoint_pot_0
    ? new THREE.CylinderGeometry(endpoint_pot_0.endRadius, endpoint_pot_0.baseRadius, endpoint_pot_0.length, 8, 4)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.44, -0.4], [0.49, 0.38], [0.5, 0.5], [0.45, 0.5], [0.45, 0.32]], "segments": 8});
  if (!endpoint_pot_0) {
    mesh_pot_0Geometry.scale(2.33, 0.98, 2.15);
  }
  const mesh_pot_0 = new THREE.Mesh(
    mesh_pot_0Geometry,
    materialMap["clay"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_pot_0.name = "pot";
  if (endpoint_pot_0) {
    mesh_pot_0.position.copy(endpoint_pot_0.midpoint);
    mesh_pot_0.quaternion.copy(endpoint_pot_0.quaternion);
  }
  mesh_pot_0.castShadow = options.castShadow ?? true;
  mesh_pot_0.receiveShadow = options.receiveShadow ?? true;
  mesh_pot_0.userData.sculptComponent = {"id": "pot", "name": "pot", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "lathe", "topologyClass": "assembled-solid", "topologyRationale": "The pot is a separate lathe volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.44, -0.4], [0.49, 0.38], [0.5, 0.5], [0.45, 0.5], [0.45, 0.32]], "segments": 8}}, "parent": null, "attachment": null, "dimensions": {"width": 2.33, "height": 0.98, "depth": 2.15, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.49, 0], "scale": [2.33, 0.98, 2.15], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.33, 0.98, 2.15], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pot", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}}, "material": "clay", "materialLayers": ["clay"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "pot-detail-1", "description": "Broad terracotta wall", "evidenceRefs": ["full-object"]}, {"id": "pot-detail-2", "description": "Narrower lower foot", "evidenceRefs": ["full-object"]}, {"id": "pot-detail-3", "description": "Sloping vessel flank", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(179, 107, 81, 1)", "secondaryAlbedo": "rgba(140, 83, 63, 1)", "materialClass": "ceramic", "materialClassConfidence": 0.79, "roughness": 0.76, "evidenceRefs": ["full-object"]}};
  node_pot_0.add(mesh_pot_0);
  meshes["pot"] = mesh_pot_0;
  colliders["pot"] = {"type": "box", "offset": [0, 0, 0], "scale": [2.33, 0.98, 2.15], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["pot"] ??= [];
  destructionGroups["pot"].push(node_pot_0);

  const endpoint_rim_1 = makeAttachmentEndpoint(null);
  const node_rim_1 = new THREE.Group();
  node_rim_1.name = "rim__pivot";
  node_rim_1.scale.set(1, 1, 1);
  if (endpoint_rim_1) {
    node_rim_1.position.copy(endpoint_rim_1.start);
    node_rim_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_rim_1.position.set(0.0, 0.45, 0.0);
    node_rim_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_rim_1.userData.sculptComponent = {"id": "rim", "name": "rim", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "lathe", "topologyClass": "assembled-solid", "topologyRationale": "The rim is a separate lathe volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0.43, -0.5], [0.49, -0.5], [0.5, 0.25], [0.49, 0.5], [0.43, 0.5], [0.43, -0.5]], "segments": 8}}, "parent": "pot", "attachment": null, "dimensions": {"width": 2.4, "height": 0.18, "depth": 2.2, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.45, 0], "scale": [2.4, 0.18, 2.2], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.4, 0.18, 2.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rim", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}}, "material": "clay", "materialLayers": ["clay"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "rim-detail-1", "description": "Upper terracotta rim", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(179, 107, 81, 1)", "secondaryAlbedo": "rgba(140, 83, 63, 1)", "materialClass": "ceramic", "materialClassConfidence": 0.79, "roughness": 0.76, "evidenceRefs": ["full-object"]}};
  node_rim_1.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.4, 0.18, 2.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rim", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}};
  (nodes["pot"] ?? root).add(node_rim_1);
  nodes["rim"] = node_rim_1;
  const mesh_rim_1Geometry = endpoint_rim_1
    ? new THREE.CylinderGeometry(endpoint_rim_1.endRadius, endpoint_rim_1.baseRadius, endpoint_rim_1.length, 8, 4)
    : buildLatheGeometry({"points": [[0.43, -0.5], [0.49, -0.5], [0.5, 0.25], [0.49, 0.5], [0.43, 0.5], [0.43, -0.5]], "segments": 8});
  if (!endpoint_rim_1) {
    mesh_rim_1Geometry.scale(2.4, 0.18, 2.2);
  }
  const mesh_rim_1 = new THREE.Mesh(
    mesh_rim_1Geometry,
    materialMap["clay"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rim_1.name = "rim";
  if (endpoint_rim_1) {
    mesh_rim_1.position.copy(endpoint_rim_1.midpoint);
    mesh_rim_1.quaternion.copy(endpoint_rim_1.quaternion);
  }
  mesh_rim_1.castShadow = options.castShadow ?? true;
  mesh_rim_1.receiveShadow = options.receiveShadow ?? true;
  mesh_rim_1.userData.sculptComponent = {"id": "rim", "name": "rim", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "lathe", "topologyClass": "assembled-solid", "topologyRationale": "The rim is a separate lathe volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0.43, -0.5], [0.49, -0.5], [0.5, 0.25], [0.49, 0.5], [0.43, 0.5], [0.43, -0.5]], "segments": 8}}, "parent": "pot", "attachment": null, "dimensions": {"width": 2.4, "height": 0.18, "depth": 2.2, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.45, 0], "scale": [2.4, 0.18, 2.2], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [2.4, 0.18, 2.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rim", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "clay"}}, "material": "clay", "materialLayers": ["clay"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "rim-detail-1", "description": "Upper terracotta rim", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(179, 107, 81, 1)", "secondaryAlbedo": "rgba(140, 83, 63, 1)", "materialClass": "ceramic", "materialClassConfidence": 0.79, "roughness": 0.76, "evidenceRefs": ["full-object"]}};
  node_rim_1.add(mesh_rim_1);
  meshes["rim"] = mesh_rim_1;
  colliders["rim"] = {"type": "box", "offset": [0, 0, 0], "scale": [2.4, 0.18, 2.2], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rim"] ??= [];
  destructionGroups["rim"].push(node_rim_1);

  const attachment_growing_medium_2 = null;
  const endpoint_growing_medium_2 = makeAttachmentEndpoint(attachment_growing_medium_2);
  const node_growing_medium_2 = new THREE.Group();
  node_growing_medium_2.name = "growing-medium__pivot";
  node_growing_medium_2.scale.set(1, 1, 1);
  if (endpoint_growing_medium_2) {
    node_growing_medium_2.position.copy(endpoint_growing_medium_2.start);
    node_growing_medium_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_growing_medium_2.position.set(0.0, 0.98, 0.0);
    node_growing_medium_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_growing_medium_2.userData.sculptComponent = {"id": "growing-medium", "name": "growing-medium", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The growing-medium is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 1.9, "height": 0.05, "depth": 1.7, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.98, 0], "scale": [1.9, 0.05, 1.7], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.9, 0.05, 1.7], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "growing-medium", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "soil"}}, "material": "soil", "materialLayers": ["soil"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "growing-medium-detail-1", "description": "Dark growing medium", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 65, 56, 1)", "secondaryAlbedo": "rgba(66, 51, 44, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.92, "evidenceRefs": ["full-object"]}};
  node_growing_medium_2.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.9, 0.05, 1.7], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "growing-medium", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "soil"}};
  (nodes["root"] ?? root).add(node_growing_medium_2);
  nodes["growing-medium"] = node_growing_medium_2;
  const mesh_growing_medium_2Geometry = endpoint_growing_medium_2
    ? new THREE.CylinderGeometry(endpoint_growing_medium_2.endRadius, endpoint_growing_medium_2.baseRadius, endpoint_growing_medium_2.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_growing_medium_2) {
    mesh_growing_medium_2Geometry.scale(1.9, 0.05, 1.7);
  }
  const mesh_growing_medium_2 = new THREE.Mesh(
    mesh_growing_medium_2Geometry,
    materialMap["soil"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_growing_medium_2.name = "growing-medium";
  if (endpoint_growing_medium_2) {
    mesh_growing_medium_2.position.copy(endpoint_growing_medium_2.midpoint);
    mesh_growing_medium_2.quaternion.copy(endpoint_growing_medium_2.quaternion);
  }
  mesh_growing_medium_2.castShadow = options.castShadow ?? true;
  mesh_growing_medium_2.receiveShadow = options.receiveShadow ?? true;
  mesh_growing_medium_2.userData.sculptComponent = {"id": "growing-medium", "name": "growing-medium", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "The growing-medium is a separate cylinder volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 1.9, "height": 0.05, "depth": 1.7, "units": "relative", "confidence": 0.78}, "transform": {"position": [0, 0.98, 0], "scale": [1.9, 0.05, 1.7], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1.9, 0.05, 1.7], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "growing-medium", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "soil"}}, "material": "soil", "materialLayers": ["soil"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "growing-medium-detail-1", "description": "Dark growing medium", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 65, 56, 1)", "secondaryAlbedo": "rgba(66, 51, 44, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.92, "evidenceRefs": ["full-object"]}};
  node_growing_medium_2.add(mesh_growing_medium_2);
  meshes["growing-medium"] = mesh_growing_medium_2;
  colliders["growing-medium"] = {"type": "box", "offset": [0, 0, 0], "scale": [1.9, 0.05, 1.7], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["growing-medium"] ??= [];
  destructionGroups["growing-medium"].push(node_growing_medium_2);

  const endpoint_bud_3 = makeAttachmentEndpoint(null);
  const node_bud_3 = new THREE.Group();
  node_bud_3.name = "bud__pivot";
  node_bud_3.scale.set(1, 1, 1);
  if (endpoint_bud_3) {
    node_bud_3.position.copy(endpoint_bud_3.start);
    node_bud_3.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_bud_3.position.set(-0.38, 1.24, -0.06);
    node_bud_3.rotation.set(0.0, 0.0, 0.0);
  }
  node_bud_3.userData.sculptComponent = {"id": "bud", "name": "bud", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The bud is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.3, "height": 0.5, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.38, 1.24, -0.06], "scale": [0.3, 0.5, 0.3], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.5, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "bud", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "bud-detail-1", "description": "Upright inner bud", "evidenceRefs": ["full-object"]}, {"id": "bud-detail-2", "description": "Light core", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_bud_3.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.5, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "bud", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_bud_3);
  nodes["bud"] = node_bud_3;
  const mesh_bud_3Geometry = endpoint_bud_3
    ? new THREE.CylinderGeometry(endpoint_bud_3.endRadius, endpoint_bud_3.baseRadius, endpoint_bud_3.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_bud_3) {
    mesh_bud_3Geometry.scale(0.3, 0.5, 0.3);
  }
  const mesh_bud_3 = new THREE.Mesh(
    mesh_bud_3Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_bud_3.name = "bud";
  if (endpoint_bud_3) {
    mesh_bud_3.position.copy(endpoint_bud_3.midpoint);
    mesh_bud_3.quaternion.copy(endpoint_bud_3.quaternion);
  }
  mesh_bud_3.castShadow = options.castShadow ?? true;
  mesh_bud_3.receiveShadow = options.receiveShadow ?? true;
  mesh_bud_3.userData.sculptComponent = {"id": "bud", "name": "bud", "level": "macro", "role": "body", "importance": 0.85, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The bud is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.3, "height": 0.5, "depth": 0.3, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.38, 1.24, -0.06], "scale": [0.3, 0.5, 0.3], "rotation": [0.0, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.5, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "bud", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "bud-detail-1", "description": "Upright inner bud", "evidenceRefs": ["full-object"]}, {"id": "bud-detail-2", "description": "Light core", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_bud_3.add(mesh_bud_3);
  meshes["bud"] = mesh_bud_3;
  colliders["bud"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.3, 0.5, 0.3], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["bud"] ??= [];
  destructionGroups["bud"].push(node_bud_3);

  const endpoint_main_outer_leaf_0_4 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_0_4 = new THREE.Group();
  node_main_outer_leaf_0_4.name = "main-outer-leaf-0__pivot";
  node_main_outer_leaf_0_4.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_0_4) {
    node_main_outer_leaf_0_4.position.copy(endpoint_main_outer_leaf_0_4.start);
    node_main_outer_leaf_0_4.rotation.set(1.0821041362364843, 0.0, 0.0);
  } else {
    node_main_outer_leaf_0_4.position.set(-0.38, 0.82, 0.53);
    node_main_outer_leaf_0_4.rotation.set(1.0821041362364843, 0.0, 0.0);
  }
  node_main_outer_leaf_0_4.userData.sculptComponent = {"id": "main-outer-leaf-0", "name": "main-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.38, 0.82, 0.53], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "main-outer-leaf-0-detail-1", "description": "Broad outer leaf", "evidenceRefs": ["full-object"]}, {"id": "main-outer-leaf-0-detail-2", "description": "Low tip profile", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_0_4.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_0_4);
  nodes["main-outer-leaf-0"] = node_main_outer_leaf_0_4;
  const mesh_main_outer_leaf_0_4Geometry = endpoint_main_outer_leaf_0_4
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_0_4.endRadius, endpoint_main_outer_leaf_0_4.baseRadius, endpoint_main_outer_leaf_0_4.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_0_4) {
    mesh_main_outer_leaf_0_4Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_0_4 = new THREE.Mesh(
    mesh_main_outer_leaf_0_4Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_0_4.name = "main-outer-leaf-0";
  if (endpoint_main_outer_leaf_0_4) {
    mesh_main_outer_leaf_0_4.position.copy(endpoint_main_outer_leaf_0_4.midpoint);
    mesh_main_outer_leaf_0_4.quaternion.copy(endpoint_main_outer_leaf_0_4.quaternion);
  }
  mesh_main_outer_leaf_0_4.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_0_4.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_0_4.userData.sculptComponent = {"id": "main-outer-leaf-0", "name": "main-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.38, 0.82, 0.53], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "main-outer-leaf-0-detail-1", "description": "Broad outer leaf", "evidenceRefs": ["full-object"]}, {"id": "main-outer-leaf-0-detail-2", "description": "Low tip profile", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_0_4.add(mesh_main_outer_leaf_0_4);
  meshes["main-outer-leaf-0"] = mesh_main_outer_leaf_0_4;
  colliders["main-outer-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-0"] ??= [];
  destructionGroups["main-outer-leaf-0"].push(node_main_outer_leaf_0_4);

  const endpoint_main_outer_leaf_1_5 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_1_5 = new THREE.Group();
  node_main_outer_leaf_1_5.name = "main-outer-leaf-1__pivot";
  node_main_outer_leaf_1_5.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_1_5) {
    node_main_outer_leaf_1_5.position.copy(endpoint_main_outer_leaf_1_5.start);
    node_main_outer_leaf_1_5.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  } else {
    node_main_outer_leaf_1_5.position.set(-0.00076, 0.82, 0.39197);
    node_main_outer_leaf_1_5.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  }
  node_main_outer_leaf_1_5.userData.sculptComponent = {"id": "main-outer-leaf-1", "name": "main-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.00076, 0.82, 0.39197], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_1_5.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_1_5);
  nodes["main-outer-leaf-1"] = node_main_outer_leaf_1_5;
  const mesh_main_outer_leaf_1_5Geometry = endpoint_main_outer_leaf_1_5
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_1_5.endRadius, endpoint_main_outer_leaf_1_5.baseRadius, endpoint_main_outer_leaf_1_5.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_1_5) {
    mesh_main_outer_leaf_1_5Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_1_5 = new THREE.Mesh(
    mesh_main_outer_leaf_1_5Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_1_5.name = "main-outer-leaf-1";
  if (endpoint_main_outer_leaf_1_5) {
    mesh_main_outer_leaf_1_5.position.copy(endpoint_main_outer_leaf_1_5.midpoint);
    mesh_main_outer_leaf_1_5.quaternion.copy(endpoint_main_outer_leaf_1_5.quaternion);
  }
  mesh_main_outer_leaf_1_5.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_1_5.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_1_5.userData.sculptComponent = {"id": "main-outer-leaf-1", "name": "main-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.00076, 0.82, 0.39197], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_1_5.add(mesh_main_outer_leaf_1_5);
  meshes["main-outer-leaf-1"] = mesh_main_outer_leaf_1_5;
  colliders["main-outer-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-1"] ??= [];
  destructionGroups["main-outer-leaf-1"].push(node_main_outer_leaf_1_5);

  const endpoint_main_outer_leaf_2_6 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_2_6 = new THREE.Group();
  node_main_outer_leaf_2_6.name = "main-outer-leaf-2__pivot";
  node_main_outer_leaf_2_6.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_2_6) {
    node_main_outer_leaf_2_6.position.copy(endpoint_main_outer_leaf_2_6.start);
    node_main_outer_leaf_2_6.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  } else {
    node_main_outer_leaf_2_6.position.set(0.20104, 0.82, 0.04245);
    node_main_outer_leaf_2_6.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  }
  node_main_outer_leaf_2_6.userData.sculptComponent = {"id": "main-outer-leaf-2", "name": "main-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.20104, 0.82, 0.04245], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_2_6.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_2_6);
  nodes["main-outer-leaf-2"] = node_main_outer_leaf_2_6;
  const mesh_main_outer_leaf_2_6Geometry = endpoint_main_outer_leaf_2_6
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_2_6.endRadius, endpoint_main_outer_leaf_2_6.baseRadius, endpoint_main_outer_leaf_2_6.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_2_6) {
    mesh_main_outer_leaf_2_6Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_2_6 = new THREE.Mesh(
    mesh_main_outer_leaf_2_6Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_2_6.name = "main-outer-leaf-2";
  if (endpoint_main_outer_leaf_2_6) {
    mesh_main_outer_leaf_2_6.position.copy(endpoint_main_outer_leaf_2_6.midpoint);
    mesh_main_outer_leaf_2_6.quaternion.copy(endpoint_main_outer_leaf_2_6.quaternion);
  }
  mesh_main_outer_leaf_2_6.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_2_6.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_2_6.userData.sculptComponent = {"id": "main-outer-leaf-2", "name": "main-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.20104, 0.82, 0.04245], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_2_6.add(mesh_main_outer_leaf_2_6);
  meshes["main-outer-leaf-2"] = mesh_main_outer_leaf_2_6;
  colliders["main-outer-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-2"] ??= [];
  destructionGroups["main-outer-leaf-2"].push(node_main_outer_leaf_2_6);

  const endpoint_main_outer_leaf_3_7 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_3_7 = new THREE.Group();
  node_main_outer_leaf_3_7.name = "main-outer-leaf-3__pivot";
  node_main_outer_leaf_3_7.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_3_7) {
    node_main_outer_leaf_3_7.position.copy(endpoint_main_outer_leaf_3_7.start);
    node_main_outer_leaf_3_7.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  } else {
    node_main_outer_leaf_3_7.position.set(0.13095, 0.82, -0.355);
    node_main_outer_leaf_3_7.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  }
  node_main_outer_leaf_3_7.userData.sculptComponent = {"id": "main-outer-leaf-3", "name": "main-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.13095, 0.82, -0.355], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_3_7.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_3_7);
  nodes["main-outer-leaf-3"] = node_main_outer_leaf_3_7;
  const mesh_main_outer_leaf_3_7Geometry = endpoint_main_outer_leaf_3_7
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_3_7.endRadius, endpoint_main_outer_leaf_3_7.baseRadius, endpoint_main_outer_leaf_3_7.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_3_7) {
    mesh_main_outer_leaf_3_7Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_3_7 = new THREE.Mesh(
    mesh_main_outer_leaf_3_7Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_3_7.name = "main-outer-leaf-3";
  if (endpoint_main_outer_leaf_3_7) {
    mesh_main_outer_leaf_3_7.position.copy(endpoint_main_outer_leaf_3_7.midpoint);
    mesh_main_outer_leaf_3_7.quaternion.copy(endpoint_main_outer_leaf_3_7.quaternion);
  }
  mesh_main_outer_leaf_3_7.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_3_7.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_3_7.userData.sculptComponent = {"id": "main-outer-leaf-3", "name": "main-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.13095, 0.82, -0.355], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_3_7.add(mesh_main_outer_leaf_3_7);
  meshes["main-outer-leaf-3"] = mesh_main_outer_leaf_3_7;
  colliders["main-outer-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-3"] ??= [];
  destructionGroups["main-outer-leaf-3"].push(node_main_outer_leaf_3_7);

  const endpoint_main_outer_leaf_4_8 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_4_8 = new THREE.Group();
  node_main_outer_leaf_4_8.name = "main-outer-leaf-4__pivot";
  node_main_outer_leaf_4_8.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_4_8) {
    node_main_outer_leaf_4_8.position.copy(endpoint_main_outer_leaf_4_8.start);
    node_main_outer_leaf_4_8.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  } else {
    node_main_outer_leaf_4_8.position.set(-0.17821, 0.82, -0.61442);
    node_main_outer_leaf_4_8.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  }
  node_main_outer_leaf_4_8.userData.sculptComponent = {"id": "main-outer-leaf-4", "name": "main-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.17821, 0.82, -0.61442], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_4_8.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_4_8);
  nodes["main-outer-leaf-4"] = node_main_outer_leaf_4_8;
  const mesh_main_outer_leaf_4_8Geometry = endpoint_main_outer_leaf_4_8
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_4_8.endRadius, endpoint_main_outer_leaf_4_8.baseRadius, endpoint_main_outer_leaf_4_8.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_4_8) {
    mesh_main_outer_leaf_4_8Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_4_8 = new THREE.Mesh(
    mesh_main_outer_leaf_4_8Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_4_8.name = "main-outer-leaf-4";
  if (endpoint_main_outer_leaf_4_8) {
    mesh_main_outer_leaf_4_8.position.copy(endpoint_main_outer_leaf_4_8.midpoint);
    mesh_main_outer_leaf_4_8.quaternion.copy(endpoint_main_outer_leaf_4_8.quaternion);
  }
  mesh_main_outer_leaf_4_8.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_4_8.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_4_8.userData.sculptComponent = {"id": "main-outer-leaf-4", "name": "main-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.17821, 0.82, -0.61442], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_4_8.add(mesh_main_outer_leaf_4_8);
  meshes["main-outer-leaf-4"] = mesh_main_outer_leaf_4_8;
  colliders["main-outer-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-4"] ??= [];
  destructionGroups["main-outer-leaf-4"].push(node_main_outer_leaf_4_8);

  const endpoint_main_outer_leaf_5_9 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_5_9 = new THREE.Group();
  node_main_outer_leaf_5_9.name = "main-outer-leaf-5__pivot";
  node_main_outer_leaf_5_9.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_5_9) {
    node_main_outer_leaf_5_9.position.copy(endpoint_main_outer_leaf_5_9.start);
    node_main_outer_leaf_5_9.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  } else {
    node_main_outer_leaf_5_9.position.set(-0.58179, 0.82, -0.61442);
    node_main_outer_leaf_5_9.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  }
  node_main_outer_leaf_5_9.userData.sculptComponent = {"id": "main-outer-leaf-5", "name": "main-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.58179, 0.82, -0.61442], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_5_9.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_5_9);
  nodes["main-outer-leaf-5"] = node_main_outer_leaf_5_9;
  const mesh_main_outer_leaf_5_9Geometry = endpoint_main_outer_leaf_5_9
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_5_9.endRadius, endpoint_main_outer_leaf_5_9.baseRadius, endpoint_main_outer_leaf_5_9.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_5_9) {
    mesh_main_outer_leaf_5_9Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_5_9 = new THREE.Mesh(
    mesh_main_outer_leaf_5_9Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_5_9.name = "main-outer-leaf-5";
  if (endpoint_main_outer_leaf_5_9) {
    mesh_main_outer_leaf_5_9.position.copy(endpoint_main_outer_leaf_5_9.midpoint);
    mesh_main_outer_leaf_5_9.quaternion.copy(endpoint_main_outer_leaf_5_9.quaternion);
  }
  mesh_main_outer_leaf_5_9.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_5_9.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_5_9.userData.sculptComponent = {"id": "main-outer-leaf-5", "name": "main-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.58179, 0.82, -0.61442], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_5_9.add(mesh_main_outer_leaf_5_9);
  meshes["main-outer-leaf-5"] = mesh_main_outer_leaf_5_9;
  colliders["main-outer-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-5"] ??= [];
  destructionGroups["main-outer-leaf-5"].push(node_main_outer_leaf_5_9);

  const endpoint_main_outer_leaf_6_10 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_6_10 = new THREE.Group();
  node_main_outer_leaf_6_10.name = "main-outer-leaf-6__pivot";
  node_main_outer_leaf_6_10.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_6_10) {
    node_main_outer_leaf_6_10.position.copy(endpoint_main_outer_leaf_6_10.start);
    node_main_outer_leaf_6_10.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  } else {
    node_main_outer_leaf_6_10.position.set(-0.89095, 0.82, -0.355);
    node_main_outer_leaf_6_10.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  }
  node_main_outer_leaf_6_10.userData.sculptComponent = {"id": "main-outer-leaf-6", "name": "main-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.89095, 0.82, -0.355], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_6_10.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_6_10);
  nodes["main-outer-leaf-6"] = node_main_outer_leaf_6_10;
  const mesh_main_outer_leaf_6_10Geometry = endpoint_main_outer_leaf_6_10
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_6_10.endRadius, endpoint_main_outer_leaf_6_10.baseRadius, endpoint_main_outer_leaf_6_10.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_6_10) {
    mesh_main_outer_leaf_6_10Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_6_10 = new THREE.Mesh(
    mesh_main_outer_leaf_6_10Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_6_10.name = "main-outer-leaf-6";
  if (endpoint_main_outer_leaf_6_10) {
    mesh_main_outer_leaf_6_10.position.copy(endpoint_main_outer_leaf_6_10.midpoint);
    mesh_main_outer_leaf_6_10.quaternion.copy(endpoint_main_outer_leaf_6_10.quaternion);
  }
  mesh_main_outer_leaf_6_10.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_6_10.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_6_10.userData.sculptComponent = {"id": "main-outer-leaf-6", "name": "main-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.89095, 0.82, -0.355], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_6_10.add(mesh_main_outer_leaf_6_10);
  meshes["main-outer-leaf-6"] = mesh_main_outer_leaf_6_10;
  colliders["main-outer-leaf-6"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-6"] ??= [];
  destructionGroups["main-outer-leaf-6"].push(node_main_outer_leaf_6_10);

  const endpoint_main_outer_leaf_7_11 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_7_11 = new THREE.Group();
  node_main_outer_leaf_7_11.name = "main-outer-leaf-7__pivot";
  node_main_outer_leaf_7_11.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_7_11) {
    node_main_outer_leaf_7_11.position.copy(endpoint_main_outer_leaf_7_11.start);
    node_main_outer_leaf_7_11.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  } else {
    node_main_outer_leaf_7_11.position.set(-0.96104, 0.82, 0.04245);
    node_main_outer_leaf_7_11.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  }
  node_main_outer_leaf_7_11.userData.sculptComponent = {"id": "main-outer-leaf-7", "name": "main-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.96104, 0.82, 0.04245], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_7_11.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_7_11);
  nodes["main-outer-leaf-7"] = node_main_outer_leaf_7_11;
  const mesh_main_outer_leaf_7_11Geometry = endpoint_main_outer_leaf_7_11
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_7_11.endRadius, endpoint_main_outer_leaf_7_11.baseRadius, endpoint_main_outer_leaf_7_11.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_7_11) {
    mesh_main_outer_leaf_7_11Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_7_11 = new THREE.Mesh(
    mesh_main_outer_leaf_7_11Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_7_11.name = "main-outer-leaf-7";
  if (endpoint_main_outer_leaf_7_11) {
    mesh_main_outer_leaf_7_11.position.copy(endpoint_main_outer_leaf_7_11.midpoint);
    mesh_main_outer_leaf_7_11.quaternion.copy(endpoint_main_outer_leaf_7_11.quaternion);
  }
  mesh_main_outer_leaf_7_11.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_7_11.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_7_11.userData.sculptComponent = {"id": "main-outer-leaf-7", "name": "main-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.96104, 0.82, 0.04245], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_7_11.add(mesh_main_outer_leaf_7_11);
  meshes["main-outer-leaf-7"] = mesh_main_outer_leaf_7_11;
  colliders["main-outer-leaf-7"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-7"] ??= [];
  destructionGroups["main-outer-leaf-7"].push(node_main_outer_leaf_7_11);

  const endpoint_main_outer_leaf_8_12 = makeAttachmentEndpoint(null);
  const node_main_outer_leaf_8_12 = new THREE.Group();
  node_main_outer_leaf_8_12.name = "main-outer-leaf-8__pivot";
  node_main_outer_leaf_8_12.scale.set(1, 1, 1);
  if (endpoint_main_outer_leaf_8_12) {
    node_main_outer_leaf_8_12.position.copy(endpoint_main_outer_leaf_8_12.start);
    node_main_outer_leaf_8_12.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  } else {
    node_main_outer_leaf_8_12.position.set(-0.75924, 0.82, 0.39197);
    node_main_outer_leaf_8_12.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  }
  node_main_outer_leaf_8_12.userData.sculptComponent = {"id": "main-outer-leaf-8", "name": "main-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.75924, 0.82, 0.39197], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_8_12.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_main_outer_leaf_8_12);
  nodes["main-outer-leaf-8"] = node_main_outer_leaf_8_12;
  const mesh_main_outer_leaf_8_12Geometry = endpoint_main_outer_leaf_8_12
    ? new THREE.CylinderGeometry(endpoint_main_outer_leaf_8_12.endRadius, endpoint_main_outer_leaf_8_12.baseRadius, endpoint_main_outer_leaf_8_12.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_outer_leaf_8_12) {
    mesh_main_outer_leaf_8_12Geometry.scale(0.44, 1.01, 0.24);
  }
  const mesh_main_outer_leaf_8_12 = new THREE.Mesh(
    mesh_main_outer_leaf_8_12Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_outer_leaf_8_12.name = "main-outer-leaf-8";
  if (endpoint_main_outer_leaf_8_12) {
    mesh_main_outer_leaf_8_12.position.copy(endpoint_main_outer_leaf_8_12.midpoint);
    mesh_main_outer_leaf_8_12.quaternion.copy(endpoint_main_outer_leaf_8_12.quaternion);
  }
  mesh_main_outer_leaf_8_12.castShadow = options.castShadow ?? true;
  mesh_main_outer_leaf_8_12.receiveShadow = options.receiveShadow ?? true;
  mesh_main_outer_leaf_8_12.userData.sculptComponent = {"id": "main-outer-leaf-8", "name": "main-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 1.01, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.75924, 0.82, 0.39197], "scale": [0.44, 1.01, 0.24], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_main_outer_leaf_8_12.add(mesh_main_outer_leaf_8_12);
  meshes["main-outer-leaf-8"] = mesh_main_outer_leaf_8_12;
  colliders["main-outer-leaf-8"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 1.01, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-outer-leaf-8"] ??= [];
  destructionGroups["main-outer-leaf-8"].push(node_main_outer_leaf_8_12);

  const endpoint_main_inner_leaf_0_13 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_0_13 = new THREE.Group();
  node_main_inner_leaf_0_13.name = "main-inner-leaf-0__pivot";
  node_main_inner_leaf_0_13.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_0_13) {
    node_main_inner_leaf_0_13.position.copy(endpoint_main_inner_leaf_0_13.start);
    node_main_inner_leaf_0_13.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  } else {
    node_main_inner_leaf_0_13.position.set(-0.25391, 1.11, 0.2232);
    node_main_inner_leaf_0_13.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  }
  node_main_inner_leaf_0_13.userData.sculptComponent = {"id": "main-inner-leaf-0", "name": "main-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.25391, 1.11, 0.2232], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "main-inner-leaf-0-detail-1", "description": "Steep inner leaf", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_0_13.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_0_13);
  nodes["main-inner-leaf-0"] = node_main_inner_leaf_0_13;
  const mesh_main_inner_leaf_0_13Geometry = endpoint_main_inner_leaf_0_13
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_0_13.endRadius, endpoint_main_inner_leaf_0_13.baseRadius, endpoint_main_inner_leaf_0_13.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_0_13) {
    mesh_main_inner_leaf_0_13Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_0_13 = new THREE.Mesh(
    mesh_main_inner_leaf_0_13Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_0_13.name = "main-inner-leaf-0";
  if (endpoint_main_inner_leaf_0_13) {
    mesh_main_inner_leaf_0_13.position.copy(endpoint_main_inner_leaf_0_13.midpoint);
    mesh_main_inner_leaf_0_13.quaternion.copy(endpoint_main_inner_leaf_0_13.quaternion);
  }
  mesh_main_inner_leaf_0_13.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_0_13.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_0_13.userData.sculptComponent = {"id": "main-inner-leaf-0", "name": "main-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.25391, 1.11, 0.2232], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "main-inner-leaf-0-detail-1", "description": "Steep inner leaf", "evidenceRefs": ["full-object"]}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_0_13.add(mesh_main_inner_leaf_0_13);
  meshes["main-inner-leaf-0"] = mesh_main_inner_leaf_0_13;
  colliders["main-inner-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-0"] ??= [];
  destructionGroups["main-inner-leaf-0"].push(node_main_inner_leaf_0_13);

  const endpoint_main_inner_leaf_1_14 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_1_14 = new THREE.Group();
  node_main_inner_leaf_1_14.name = "main-inner-leaf-1__pivot";
  node_main_inner_leaf_1_14.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_1_14) {
    node_main_inner_leaf_1_14.position.copy(endpoint_main_inner_leaf_1_14.start);
    node_main_inner_leaf_1_14.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  } else {
    node_main_inner_leaf_1_14.position.set(-0.0717, 1.11, -0.0276);
    node_main_inner_leaf_1_14.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  }
  node_main_inner_leaf_1_14.userData.sculptComponent = {"id": "main-inner-leaf-1", "name": "main-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.0717, 1.11, -0.0276], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_1_14.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_1_14);
  nodes["main-inner-leaf-1"] = node_main_inner_leaf_1_14;
  const mesh_main_inner_leaf_1_14Geometry = endpoint_main_inner_leaf_1_14
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_1_14.endRadius, endpoint_main_inner_leaf_1_14.baseRadius, endpoint_main_inner_leaf_1_14.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_1_14) {
    mesh_main_inner_leaf_1_14Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_1_14 = new THREE.Mesh(
    mesh_main_inner_leaf_1_14Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_1_14.name = "main-inner-leaf-1";
  if (endpoint_main_inner_leaf_1_14) {
    mesh_main_inner_leaf_1_14.position.copy(endpoint_main_inner_leaf_1_14.midpoint);
    mesh_main_inner_leaf_1_14.quaternion.copy(endpoint_main_inner_leaf_1_14.quaternion);
  }
  mesh_main_inner_leaf_1_14.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_1_14.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_1_14.userData.sculptComponent = {"id": "main-inner-leaf-1", "name": "main-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.0717, 1.11, -0.0276], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_1_14.add(mesh_main_inner_leaf_1_14);
  meshes["main-inner-leaf-1"] = mesh_main_inner_leaf_1_14;
  colliders["main-inner-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-1"] ??= [];
  destructionGroups["main-inner-leaf-1"].push(node_main_inner_leaf_1_14);

  const endpoint_main_inner_leaf_2_15 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_2_15 = new THREE.Group();
  node_main_inner_leaf_2_15.name = "main-inner-leaf-2__pivot";
  node_main_inner_leaf_2_15.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_2_15) {
    node_main_inner_leaf_2_15.position.copy(endpoint_main_inner_leaf_2_15.start);
    node_main_inner_leaf_2_15.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  } else {
    node_main_inner_leaf_2_15.position.set(-0.19779, 1.11, -0.3108);
    node_main_inner_leaf_2_15.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  }
  node_main_inner_leaf_2_15.userData.sculptComponent = {"id": "main-inner-leaf-2", "name": "main-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.19779, 1.11, -0.3108], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_2_15.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_2_15);
  nodes["main-inner-leaf-2"] = node_main_inner_leaf_2_15;
  const mesh_main_inner_leaf_2_15Geometry = endpoint_main_inner_leaf_2_15
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_2_15.endRadius, endpoint_main_inner_leaf_2_15.baseRadius, endpoint_main_inner_leaf_2_15.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_2_15) {
    mesh_main_inner_leaf_2_15Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_2_15 = new THREE.Mesh(
    mesh_main_inner_leaf_2_15Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_2_15.name = "main-inner-leaf-2";
  if (endpoint_main_inner_leaf_2_15) {
    mesh_main_inner_leaf_2_15.position.copy(endpoint_main_inner_leaf_2_15.midpoint);
    mesh_main_inner_leaf_2_15.quaternion.copy(endpoint_main_inner_leaf_2_15.quaternion);
  }
  mesh_main_inner_leaf_2_15.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_2_15.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_2_15.userData.sculptComponent = {"id": "main-inner-leaf-2", "name": "main-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.19779, 1.11, -0.3108], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_2_15.add(mesh_main_inner_leaf_2_15);
  meshes["main-inner-leaf-2"] = mesh_main_inner_leaf_2_15;
  colliders["main-inner-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-2"] ??= [];
  destructionGroups["main-inner-leaf-2"].push(node_main_inner_leaf_2_15);

  const endpoint_main_inner_leaf_3_16 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_3_16 = new THREE.Group();
  node_main_inner_leaf_3_16.name = "main-inner-leaf-3__pivot";
  node_main_inner_leaf_3_16.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_3_16) {
    node_main_inner_leaf_3_16.position.copy(endpoint_main_inner_leaf_3_16.start);
    node_main_inner_leaf_3_16.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  } else {
    node_main_inner_leaf_3_16.position.set(-0.50609, 1.11, -0.3432);
    node_main_inner_leaf_3_16.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  }
  node_main_inner_leaf_3_16.userData.sculptComponent = {"id": "main-inner-leaf-3", "name": "main-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.50609, 1.11, -0.3432], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_3_16.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_3_16);
  nodes["main-inner-leaf-3"] = node_main_inner_leaf_3_16;
  const mesh_main_inner_leaf_3_16Geometry = endpoint_main_inner_leaf_3_16
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_3_16.endRadius, endpoint_main_inner_leaf_3_16.baseRadius, endpoint_main_inner_leaf_3_16.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_3_16) {
    mesh_main_inner_leaf_3_16Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_3_16 = new THREE.Mesh(
    mesh_main_inner_leaf_3_16Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_3_16.name = "main-inner-leaf-3";
  if (endpoint_main_inner_leaf_3_16) {
    mesh_main_inner_leaf_3_16.position.copy(endpoint_main_inner_leaf_3_16.midpoint);
    mesh_main_inner_leaf_3_16.quaternion.copy(endpoint_main_inner_leaf_3_16.quaternion);
  }
  mesh_main_inner_leaf_3_16.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_3_16.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_3_16.userData.sculptComponent = {"id": "main-inner-leaf-3", "name": "main-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.50609, 1.11, -0.3432], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_3_16.add(mesh_main_inner_leaf_3_16);
  meshes["main-inner-leaf-3"] = mesh_main_inner_leaf_3_16;
  colliders["main-inner-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-3"] ??= [];
  destructionGroups["main-inner-leaf-3"].push(node_main_inner_leaf_3_16);

  const endpoint_main_inner_leaf_4_17 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_4_17 = new THREE.Group();
  node_main_inner_leaf_4_17.name = "main-inner-leaf-4__pivot";
  node_main_inner_leaf_4_17.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_4_17) {
    node_main_inner_leaf_4_17.position.copy(endpoint_main_inner_leaf_4_17.start);
    node_main_inner_leaf_4_17.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  } else {
    node_main_inner_leaf_4_17.position.set(-0.6883, 1.11, -0.0924);
    node_main_inner_leaf_4_17.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  }
  node_main_inner_leaf_4_17.userData.sculptComponent = {"id": "main-inner-leaf-4", "name": "main-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.6883, 1.11, -0.0924], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_4_17.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_4_17);
  nodes["main-inner-leaf-4"] = node_main_inner_leaf_4_17;
  const mesh_main_inner_leaf_4_17Geometry = endpoint_main_inner_leaf_4_17
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_4_17.endRadius, endpoint_main_inner_leaf_4_17.baseRadius, endpoint_main_inner_leaf_4_17.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_4_17) {
    mesh_main_inner_leaf_4_17Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_4_17 = new THREE.Mesh(
    mesh_main_inner_leaf_4_17Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_4_17.name = "main-inner-leaf-4";
  if (endpoint_main_inner_leaf_4_17) {
    mesh_main_inner_leaf_4_17.position.copy(endpoint_main_inner_leaf_4_17.midpoint);
    mesh_main_inner_leaf_4_17.quaternion.copy(endpoint_main_inner_leaf_4_17.quaternion);
  }
  mesh_main_inner_leaf_4_17.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_4_17.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_4_17.userData.sculptComponent = {"id": "main-inner-leaf-4", "name": "main-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.6883, 1.11, -0.0924], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_4_17.add(mesh_main_inner_leaf_4_17);
  meshes["main-inner-leaf-4"] = mesh_main_inner_leaf_4_17;
  colliders["main-inner-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-4"] ??= [];
  destructionGroups["main-inner-leaf-4"].push(node_main_inner_leaf_4_17);

  const endpoint_main_inner_leaf_5_18 = makeAttachmentEndpoint(null);
  const node_main_inner_leaf_5_18 = new THREE.Group();
  node_main_inner_leaf_5_18.name = "main-inner-leaf-5__pivot";
  node_main_inner_leaf_5_18.scale.set(1, 1, 1);
  if (endpoint_main_inner_leaf_5_18) {
    node_main_inner_leaf_5_18.position.copy(endpoint_main_inner_leaf_5_18.start);
    node_main_inner_leaf_5_18.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  } else {
    node_main_inner_leaf_5_18.position.set(-0.56221, 1.11, 0.1908);
    node_main_inner_leaf_5_18.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  }
  node_main_inner_leaf_5_18.userData.sculptComponent = {"id": "main-inner-leaf-5", "name": "main-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.56221, 1.11, 0.1908], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_5_18.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_main_inner_leaf_5_18);
  nodes["main-inner-leaf-5"] = node_main_inner_leaf_5_18;
  const mesh_main_inner_leaf_5_18Geometry = endpoint_main_inner_leaf_5_18
    ? new THREE.CylinderGeometry(endpoint_main_inner_leaf_5_18.endRadius, endpoint_main_inner_leaf_5_18.baseRadius, endpoint_main_inner_leaf_5_18.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_main_inner_leaf_5_18) {
    mesh_main_inner_leaf_5_18Geometry.scale(0.44, 0.86, 0.24);
  }
  const mesh_main_inner_leaf_5_18 = new THREE.Mesh(
    mesh_main_inner_leaf_5_18Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_main_inner_leaf_5_18.name = "main-inner-leaf-5";
  if (endpoint_main_inner_leaf_5_18) {
    mesh_main_inner_leaf_5_18.position.copy(endpoint_main_inner_leaf_5_18.midpoint);
    mesh_main_inner_leaf_5_18.quaternion.copy(endpoint_main_inner_leaf_5_18.quaternion);
  }
  mesh_main_inner_leaf_5_18.castShadow = options.castShadow ?? true;
  mesh_main_inner_leaf_5_18.receiveShadow = options.receiveShadow ?? true;
  mesh_main_inner_leaf_5_18.userData.sculptComponent = {"id": "main-inner-leaf-5", "name": "main-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The main-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.44, "height": 0.86, "depth": 0.24, "units": "relative", "confidence": 0.78}, "transform": {"position": [-0.56221, 1.11, 0.1908], "scale": [0.44, 0.86, 0.24], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "main-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_main_inner_leaf_5_18.add(mesh_main_inner_leaf_5_18);
  meshes["main-inner-leaf-5"] = mesh_main_inner_leaf_5_18;
  colliders["main-inner-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.44, 0.86, 0.24], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["main-inner-leaf-5"] ??= [];
  destructionGroups["main-inner-leaf-5"].push(node_main_inner_leaf_5_18);

  const endpoint_rear_outer_leaf_0_19 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_0_19 = new THREE.Group();
  node_rear_outer_leaf_0_19.name = "rear-outer-leaf-0__pivot";
  node_rear_outer_leaf_0_19.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_0_19) {
    node_rear_outer_leaf_0_19.position.copy(endpoint_rear_outer_leaf_0_19.start);
    node_rear_outer_leaf_0_19.rotation.set(1.0821041362364843, 0.0, 0.0);
  } else {
    node_rear_outer_leaf_0_19.position.set(0.48, 0.697, 0.0181);
    node_rear_outer_leaf_0_19.rotation.set(1.0821041362364843, 0.0, 0.0);
  }
  node_rear_outer_leaf_0_19.userData.sculptComponent = {"id": "rear-outer-leaf-0", "name": "rear-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.48, 0.697, 0.0181], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_0_19.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_0_19);
  nodes["rear-outer-leaf-0"] = node_rear_outer_leaf_0_19;
  const mesh_rear_outer_leaf_0_19Geometry = endpoint_rear_outer_leaf_0_19
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_0_19.endRadius, endpoint_rear_outer_leaf_0_19.baseRadius, endpoint_rear_outer_leaf_0_19.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_0_19) {
    mesh_rear_outer_leaf_0_19Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_0_19 = new THREE.Mesh(
    mesh_rear_outer_leaf_0_19Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_0_19.name = "rear-outer-leaf-0";
  if (endpoint_rear_outer_leaf_0_19) {
    mesh_rear_outer_leaf_0_19.position.copy(endpoint_rear_outer_leaf_0_19.midpoint);
    mesh_rear_outer_leaf_0_19.quaternion.copy(endpoint_rear_outer_leaf_0_19.quaternion);
  }
  mesh_rear_outer_leaf_0_19.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_0_19.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_0_19.userData.sculptComponent = {"id": "rear-outer-leaf-0", "name": "rear-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.48, 0.697, 0.0181], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_0_19.add(mesh_rear_outer_leaf_0_19);
  meshes["rear-outer-leaf-0"] = mesh_rear_outer_leaf_0_19;
  colliders["rear-outer-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-0"] ??= [];
  destructionGroups["rear-outer-leaf-0"].push(node_rear_outer_leaf_0_19);

  const endpoint_rear_outer_leaf_1_20 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_1_20 = new THREE.Group();
  node_rear_outer_leaf_1_20.name = "rear-outer-leaf-1__pivot";
  node_rear_outer_leaf_1_20.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_1_20) {
    node_rear_outer_leaf_1_20.position.copy(endpoint_rear_outer_leaf_1_20.start);
    node_rear_outer_leaf_1_20.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  } else {
    node_rear_outer_leaf_1_20.position.set(0.70375, 0.697, -0.06334);
    node_rear_outer_leaf_1_20.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  }
  node_rear_outer_leaf_1_20.userData.sculptComponent = {"id": "rear-outer-leaf-1", "name": "rear-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.70375, 0.697, -0.06334], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_1_20.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_1_20);
  nodes["rear-outer-leaf-1"] = node_rear_outer_leaf_1_20;
  const mesh_rear_outer_leaf_1_20Geometry = endpoint_rear_outer_leaf_1_20
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_1_20.endRadius, endpoint_rear_outer_leaf_1_20.baseRadius, endpoint_rear_outer_leaf_1_20.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_1_20) {
    mesh_rear_outer_leaf_1_20Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_1_20 = new THREE.Mesh(
    mesh_rear_outer_leaf_1_20Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_1_20.name = "rear-outer-leaf-1";
  if (endpoint_rear_outer_leaf_1_20) {
    mesh_rear_outer_leaf_1_20.position.copy(endpoint_rear_outer_leaf_1_20.midpoint);
    mesh_rear_outer_leaf_1_20.quaternion.copy(endpoint_rear_outer_leaf_1_20.quaternion);
  }
  mesh_rear_outer_leaf_1_20.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_1_20.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_1_20.userData.sculptComponent = {"id": "rear-outer-leaf-1", "name": "rear-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.70375, 0.697, -0.06334], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_1_20.add(mesh_rear_outer_leaf_1_20);
  meshes["rear-outer-leaf-1"] = mesh_rear_outer_leaf_1_20;
  colliders["rear-outer-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-1"] ??= [];
  destructionGroups["rear-outer-leaf-1"].push(node_rear_outer_leaf_1_20);

  const endpoint_rear_outer_leaf_2_21 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_2_21 = new THREE.Group();
  node_rear_outer_leaf_2_21.name = "rear-outer-leaf-2__pivot";
  node_rear_outer_leaf_2_21.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_2_21) {
    node_rear_outer_leaf_2_21.position.copy(endpoint_rear_outer_leaf_2_21.start);
    node_rear_outer_leaf_2_21.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  } else {
    node_rear_outer_leaf_2_21.position.set(0.82281, 0.697, -0.26955);
    node_rear_outer_leaf_2_21.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  }
  node_rear_outer_leaf_2_21.userData.sculptComponent = {"id": "rear-outer-leaf-2", "name": "rear-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.82281, 0.697, -0.26955], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_2_21.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_2_21);
  nodes["rear-outer-leaf-2"] = node_rear_outer_leaf_2_21;
  const mesh_rear_outer_leaf_2_21Geometry = endpoint_rear_outer_leaf_2_21
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_2_21.endRadius, endpoint_rear_outer_leaf_2_21.baseRadius, endpoint_rear_outer_leaf_2_21.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_2_21) {
    mesh_rear_outer_leaf_2_21Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_2_21 = new THREE.Mesh(
    mesh_rear_outer_leaf_2_21Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_2_21.name = "rear-outer-leaf-2";
  if (endpoint_rear_outer_leaf_2_21) {
    mesh_rear_outer_leaf_2_21.position.copy(endpoint_rear_outer_leaf_2_21.midpoint);
    mesh_rear_outer_leaf_2_21.quaternion.copy(endpoint_rear_outer_leaf_2_21.quaternion);
  }
  mesh_rear_outer_leaf_2_21.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_2_21.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_2_21.userData.sculptComponent = {"id": "rear-outer-leaf-2", "name": "rear-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.82281, 0.697, -0.26955], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_2_21.add(mesh_rear_outer_leaf_2_21);
  meshes["rear-outer-leaf-2"] = mesh_rear_outer_leaf_2_21;
  colliders["rear-outer-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-2"] ??= [];
  destructionGroups["rear-outer-leaf-2"].push(node_rear_outer_leaf_2_21);

  const endpoint_rear_outer_leaf_3_22 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_3_22 = new THREE.Group();
  node_rear_outer_leaf_3_22.name = "rear-outer-leaf-3__pivot";
  node_rear_outer_leaf_3_22.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_3_22) {
    node_rear_outer_leaf_3_22.position.copy(endpoint_rear_outer_leaf_3_22.start);
    node_rear_outer_leaf_3_22.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  } else {
    node_rear_outer_leaf_3_22.position.set(0.78146, 0.697, -0.50405);
    node_rear_outer_leaf_3_22.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  }
  node_rear_outer_leaf_3_22.userData.sculptComponent = {"id": "rear-outer-leaf-3", "name": "rear-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.78146, 0.697, -0.50405], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_3_22.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_3_22);
  nodes["rear-outer-leaf-3"] = node_rear_outer_leaf_3_22;
  const mesh_rear_outer_leaf_3_22Geometry = endpoint_rear_outer_leaf_3_22
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_3_22.endRadius, endpoint_rear_outer_leaf_3_22.baseRadius, endpoint_rear_outer_leaf_3_22.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_3_22) {
    mesh_rear_outer_leaf_3_22Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_3_22 = new THREE.Mesh(
    mesh_rear_outer_leaf_3_22Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_3_22.name = "rear-outer-leaf-3";
  if (endpoint_rear_outer_leaf_3_22) {
    mesh_rear_outer_leaf_3_22.position.copy(endpoint_rear_outer_leaf_3_22.midpoint);
    mesh_rear_outer_leaf_3_22.quaternion.copy(endpoint_rear_outer_leaf_3_22.quaternion);
  }
  mesh_rear_outer_leaf_3_22.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_3_22.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_3_22.userData.sculptComponent = {"id": "rear-outer-leaf-3", "name": "rear-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.78146, 0.697, -0.50405], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_3_22.add(mesh_rear_outer_leaf_3_22);
  meshes["rear-outer-leaf-3"] = mesh_rear_outer_leaf_3_22;
  colliders["rear-outer-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-3"] ??= [];
  destructionGroups["rear-outer-leaf-3"].push(node_rear_outer_leaf_3_22);

  const endpoint_rear_outer_leaf_4_23 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_4_23 = new THREE.Group();
  node_rear_outer_leaf_4_23.name = "rear-outer-leaf-4__pivot";
  node_rear_outer_leaf_4_23.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_4_23) {
    node_rear_outer_leaf_4_23.position.copy(endpoint_rear_outer_leaf_4_23.start);
    node_rear_outer_leaf_4_23.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  } else {
    node_rear_outer_leaf_4_23.position.set(0.59906, 0.697, -0.65711);
    node_rear_outer_leaf_4_23.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  }
  node_rear_outer_leaf_4_23.userData.sculptComponent = {"id": "rear-outer-leaf-4", "name": "rear-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.59906, 0.697, -0.65711], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_4_23.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_4_23);
  nodes["rear-outer-leaf-4"] = node_rear_outer_leaf_4_23;
  const mesh_rear_outer_leaf_4_23Geometry = endpoint_rear_outer_leaf_4_23
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_4_23.endRadius, endpoint_rear_outer_leaf_4_23.baseRadius, endpoint_rear_outer_leaf_4_23.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_4_23) {
    mesh_rear_outer_leaf_4_23Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_4_23 = new THREE.Mesh(
    mesh_rear_outer_leaf_4_23Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_4_23.name = "rear-outer-leaf-4";
  if (endpoint_rear_outer_leaf_4_23) {
    mesh_rear_outer_leaf_4_23.position.copy(endpoint_rear_outer_leaf_4_23.midpoint);
    mesh_rear_outer_leaf_4_23.quaternion.copy(endpoint_rear_outer_leaf_4_23.quaternion);
  }
  mesh_rear_outer_leaf_4_23.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_4_23.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_4_23.userData.sculptComponent = {"id": "rear-outer-leaf-4", "name": "rear-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.59906, 0.697, -0.65711], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_4_23.add(mesh_rear_outer_leaf_4_23);
  meshes["rear-outer-leaf-4"] = mesh_rear_outer_leaf_4_23;
  colliders["rear-outer-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-4"] ??= [];
  destructionGroups["rear-outer-leaf-4"].push(node_rear_outer_leaf_4_23);

  const endpoint_rear_outer_leaf_5_24 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_5_24 = new THREE.Group();
  node_rear_outer_leaf_5_24.name = "rear-outer-leaf-5__pivot";
  node_rear_outer_leaf_5_24.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_5_24) {
    node_rear_outer_leaf_5_24.position.copy(endpoint_rear_outer_leaf_5_24.start);
    node_rear_outer_leaf_5_24.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  } else {
    node_rear_outer_leaf_5_24.position.set(0.36094, 0.697, -0.65711);
    node_rear_outer_leaf_5_24.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  }
  node_rear_outer_leaf_5_24.userData.sculptComponent = {"id": "rear-outer-leaf-5", "name": "rear-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.36094, 0.697, -0.65711], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_5_24.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_5_24);
  nodes["rear-outer-leaf-5"] = node_rear_outer_leaf_5_24;
  const mesh_rear_outer_leaf_5_24Geometry = endpoint_rear_outer_leaf_5_24
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_5_24.endRadius, endpoint_rear_outer_leaf_5_24.baseRadius, endpoint_rear_outer_leaf_5_24.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_5_24) {
    mesh_rear_outer_leaf_5_24Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_5_24 = new THREE.Mesh(
    mesh_rear_outer_leaf_5_24Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_5_24.name = "rear-outer-leaf-5";
  if (endpoint_rear_outer_leaf_5_24) {
    mesh_rear_outer_leaf_5_24.position.copy(endpoint_rear_outer_leaf_5_24.midpoint);
    mesh_rear_outer_leaf_5_24.quaternion.copy(endpoint_rear_outer_leaf_5_24.quaternion);
  }
  mesh_rear_outer_leaf_5_24.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_5_24.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_5_24.userData.sculptComponent = {"id": "rear-outer-leaf-5", "name": "rear-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.36094, 0.697, -0.65711], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_5_24.add(mesh_rear_outer_leaf_5_24);
  meshes["rear-outer-leaf-5"] = mesh_rear_outer_leaf_5_24;
  colliders["rear-outer-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-5"] ??= [];
  destructionGroups["rear-outer-leaf-5"].push(node_rear_outer_leaf_5_24);

  const endpoint_rear_outer_leaf_6_25 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_6_25 = new THREE.Group();
  node_rear_outer_leaf_6_25.name = "rear-outer-leaf-6__pivot";
  node_rear_outer_leaf_6_25.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_6_25) {
    node_rear_outer_leaf_6_25.position.copy(endpoint_rear_outer_leaf_6_25.start);
    node_rear_outer_leaf_6_25.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  } else {
    node_rear_outer_leaf_6_25.position.set(0.17854, 0.697, -0.50405);
    node_rear_outer_leaf_6_25.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  }
  node_rear_outer_leaf_6_25.userData.sculptComponent = {"id": "rear-outer-leaf-6", "name": "rear-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17854, 0.697, -0.50405], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_6_25.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_6_25);
  nodes["rear-outer-leaf-6"] = node_rear_outer_leaf_6_25;
  const mesh_rear_outer_leaf_6_25Geometry = endpoint_rear_outer_leaf_6_25
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_6_25.endRadius, endpoint_rear_outer_leaf_6_25.baseRadius, endpoint_rear_outer_leaf_6_25.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_6_25) {
    mesh_rear_outer_leaf_6_25Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_6_25 = new THREE.Mesh(
    mesh_rear_outer_leaf_6_25Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_6_25.name = "rear-outer-leaf-6";
  if (endpoint_rear_outer_leaf_6_25) {
    mesh_rear_outer_leaf_6_25.position.copy(endpoint_rear_outer_leaf_6_25.midpoint);
    mesh_rear_outer_leaf_6_25.quaternion.copy(endpoint_rear_outer_leaf_6_25.quaternion);
  }
  mesh_rear_outer_leaf_6_25.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_6_25.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_6_25.userData.sculptComponent = {"id": "rear-outer-leaf-6", "name": "rear-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.17854, 0.697, -0.50405], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_6_25.add(mesh_rear_outer_leaf_6_25);
  meshes["rear-outer-leaf-6"] = mesh_rear_outer_leaf_6_25;
  colliders["rear-outer-leaf-6"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-6"] ??= [];
  destructionGroups["rear-outer-leaf-6"].push(node_rear_outer_leaf_6_25);

  const endpoint_rear_outer_leaf_7_26 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_7_26 = new THREE.Group();
  node_rear_outer_leaf_7_26.name = "rear-outer-leaf-7__pivot";
  node_rear_outer_leaf_7_26.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_7_26) {
    node_rear_outer_leaf_7_26.position.copy(endpoint_rear_outer_leaf_7_26.start);
    node_rear_outer_leaf_7_26.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  } else {
    node_rear_outer_leaf_7_26.position.set(0.13719, 0.697, -0.26955);
    node_rear_outer_leaf_7_26.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  }
  node_rear_outer_leaf_7_26.userData.sculptComponent = {"id": "rear-outer-leaf-7", "name": "rear-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.13719, 0.697, -0.26955], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_7_26.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_7_26);
  nodes["rear-outer-leaf-7"] = node_rear_outer_leaf_7_26;
  const mesh_rear_outer_leaf_7_26Geometry = endpoint_rear_outer_leaf_7_26
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_7_26.endRadius, endpoint_rear_outer_leaf_7_26.baseRadius, endpoint_rear_outer_leaf_7_26.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_7_26) {
    mesh_rear_outer_leaf_7_26Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_7_26 = new THREE.Mesh(
    mesh_rear_outer_leaf_7_26Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_7_26.name = "rear-outer-leaf-7";
  if (endpoint_rear_outer_leaf_7_26) {
    mesh_rear_outer_leaf_7_26.position.copy(endpoint_rear_outer_leaf_7_26.midpoint);
    mesh_rear_outer_leaf_7_26.quaternion.copy(endpoint_rear_outer_leaf_7_26.quaternion);
  }
  mesh_rear_outer_leaf_7_26.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_7_26.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_7_26.userData.sculptComponent = {"id": "rear-outer-leaf-7", "name": "rear-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.13719, 0.697, -0.26955], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_7_26.add(mesh_rear_outer_leaf_7_26);
  meshes["rear-outer-leaf-7"] = mesh_rear_outer_leaf_7_26;
  colliders["rear-outer-leaf-7"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-7"] ??= [];
  destructionGroups["rear-outer-leaf-7"].push(node_rear_outer_leaf_7_26);

  const endpoint_rear_outer_leaf_8_27 = makeAttachmentEndpoint(null);
  const node_rear_outer_leaf_8_27 = new THREE.Group();
  node_rear_outer_leaf_8_27.name = "rear-outer-leaf-8__pivot";
  node_rear_outer_leaf_8_27.scale.set(1, 1, 1);
  if (endpoint_rear_outer_leaf_8_27) {
    node_rear_outer_leaf_8_27.position.copy(endpoint_rear_outer_leaf_8_27.start);
    node_rear_outer_leaf_8_27.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  } else {
    node_rear_outer_leaf_8_27.position.set(0.25625, 0.697, -0.06334);
    node_rear_outer_leaf_8_27.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  }
  node_rear_outer_leaf_8_27.userData.sculptComponent = {"id": "rear-outer-leaf-8", "name": "rear-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.25625, 0.697, -0.06334], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_8_27.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_rear_outer_leaf_8_27);
  nodes["rear-outer-leaf-8"] = node_rear_outer_leaf_8_27;
  const mesh_rear_outer_leaf_8_27Geometry = endpoint_rear_outer_leaf_8_27
    ? new THREE.CylinderGeometry(endpoint_rear_outer_leaf_8_27.endRadius, endpoint_rear_outer_leaf_8_27.baseRadius, endpoint_rear_outer_leaf_8_27.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_outer_leaf_8_27) {
    mesh_rear_outer_leaf_8_27Geometry.scale(0.2596, 0.5959, 0.14159999999999998);
  }
  const mesh_rear_outer_leaf_8_27 = new THREE.Mesh(
    mesh_rear_outer_leaf_8_27Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_outer_leaf_8_27.name = "rear-outer-leaf-8";
  if (endpoint_rear_outer_leaf_8_27) {
    mesh_rear_outer_leaf_8_27.position.copy(endpoint_rear_outer_leaf_8_27.midpoint);
    mesh_rear_outer_leaf_8_27.quaternion.copy(endpoint_rear_outer_leaf_8_27.quaternion);
  }
  mesh_rear_outer_leaf_8_27.castShadow = options.castShadow ?? true;
  mesh_rear_outer_leaf_8_27.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_outer_leaf_8_27.userData.sculptComponent = {"id": "rear-outer-leaf-8", "name": "rear-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5959, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.25625, 0.697, -0.06334], "scale": [0.2596, 0.5959, 0.14159999999999998], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_rear_outer_leaf_8_27.add(mesh_rear_outer_leaf_8_27);
  meshes["rear-outer-leaf-8"] = mesh_rear_outer_leaf_8_27;
  colliders["rear-outer-leaf-8"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5959, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-outer-leaf-8"] ??= [];
  destructionGroups["rear-outer-leaf-8"].push(node_rear_outer_leaf_8_27);

  const endpoint_rear_inner_leaf_0_28 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_0_28 = new THREE.Group();
  node_rear_inner_leaf_0_28.name = "rear-inner-leaf-0__pivot";
  node_rear_inner_leaf_0_28.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_0_28) {
    node_rear_inner_leaf_0_28.position.copy(endpoint_rear_inner_leaf_0_28.start);
    node_rear_inner_leaf_0_28.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  } else {
    node_rear_inner_leaf_0_28.position.set(0.55439, 0.8681, -0.16291);
    node_rear_inner_leaf_0_28.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  }
  node_rear_inner_leaf_0_28.userData.sculptComponent = {"id": "rear-inner-leaf-0", "name": "rear-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.55439, 0.8681, -0.16291], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_0_28.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_0_28);
  nodes["rear-inner-leaf-0"] = node_rear_inner_leaf_0_28;
  const mesh_rear_inner_leaf_0_28Geometry = endpoint_rear_inner_leaf_0_28
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_0_28.endRadius, endpoint_rear_inner_leaf_0_28.baseRadius, endpoint_rear_inner_leaf_0_28.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_0_28) {
    mesh_rear_inner_leaf_0_28Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_0_28 = new THREE.Mesh(
    mesh_rear_inner_leaf_0_28Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_0_28.name = "rear-inner-leaf-0";
  if (endpoint_rear_inner_leaf_0_28) {
    mesh_rear_inner_leaf_0_28.position.copy(endpoint_rear_inner_leaf_0_28.midpoint);
    mesh_rear_inner_leaf_0_28.quaternion.copy(endpoint_rear_inner_leaf_0_28.quaternion);
  }
  mesh_rear_inner_leaf_0_28.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_0_28.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_0_28.userData.sculptComponent = {"id": "rear-inner-leaf-0", "name": "rear-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.55439, 0.8681, -0.16291], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_0_28.add(mesh_rear_inner_leaf_0_28);
  meshes["rear-inner-leaf-0"] = mesh_rear_inner_leaf_0_28;
  colliders["rear-inner-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-0"] ??= [];
  destructionGroups["rear-inner-leaf-0"].push(node_rear_inner_leaf_0_28);

  const endpoint_rear_inner_leaf_1_29 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_1_29 = new THREE.Group();
  node_rear_inner_leaf_1_29.name = "rear-inner-leaf-1__pivot";
  node_rear_inner_leaf_1_29.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_1_29) {
    node_rear_inner_leaf_1_29.position.copy(endpoint_rear_inner_leaf_1_29.start);
    node_rear_inner_leaf_1_29.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  } else {
    node_rear_inner_leaf_1_29.position.set(0.6619, 0.8681, -0.31088);
    node_rear_inner_leaf_1_29.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  }
  node_rear_inner_leaf_1_29.userData.sculptComponent = {"id": "rear-inner-leaf-1", "name": "rear-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.6619, 0.8681, -0.31088], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_1_29.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_1_29);
  nodes["rear-inner-leaf-1"] = node_rear_inner_leaf_1_29;
  const mesh_rear_inner_leaf_1_29Geometry = endpoint_rear_inner_leaf_1_29
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_1_29.endRadius, endpoint_rear_inner_leaf_1_29.baseRadius, endpoint_rear_inner_leaf_1_29.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_1_29) {
    mesh_rear_inner_leaf_1_29Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_1_29 = new THREE.Mesh(
    mesh_rear_inner_leaf_1_29Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_1_29.name = "rear-inner-leaf-1";
  if (endpoint_rear_inner_leaf_1_29) {
    mesh_rear_inner_leaf_1_29.position.copy(endpoint_rear_inner_leaf_1_29.midpoint);
    mesh_rear_inner_leaf_1_29.quaternion.copy(endpoint_rear_inner_leaf_1_29.quaternion);
  }
  mesh_rear_inner_leaf_1_29.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_1_29.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_1_29.userData.sculptComponent = {"id": "rear-inner-leaf-1", "name": "rear-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.6619, 0.8681, -0.31088], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_1_29.add(mesh_rear_inner_leaf_1_29);
  meshes["rear-inner-leaf-1"] = mesh_rear_inner_leaf_1_29;
  colliders["rear-inner-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-1"] ??= [];
  destructionGroups["rear-inner-leaf-1"].push(node_rear_inner_leaf_1_29);

  const endpoint_rear_inner_leaf_2_30 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_2_30 = new THREE.Group();
  node_rear_inner_leaf_2_30.name = "rear-inner-leaf-2__pivot";
  node_rear_inner_leaf_2_30.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_2_30) {
    node_rear_inner_leaf_2_30.position.copy(endpoint_rear_inner_leaf_2_30.start);
    node_rear_inner_leaf_2_30.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  } else {
    node_rear_inner_leaf_2_30.position.set(0.58751, 0.8681, -0.47797);
    node_rear_inner_leaf_2_30.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  }
  node_rear_inner_leaf_2_30.userData.sculptComponent = {"id": "rear-inner-leaf-2", "name": "rear-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.58751, 0.8681, -0.47797], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_2_30.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_2_30);
  nodes["rear-inner-leaf-2"] = node_rear_inner_leaf_2_30;
  const mesh_rear_inner_leaf_2_30Geometry = endpoint_rear_inner_leaf_2_30
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_2_30.endRadius, endpoint_rear_inner_leaf_2_30.baseRadius, endpoint_rear_inner_leaf_2_30.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_2_30) {
    mesh_rear_inner_leaf_2_30Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_2_30 = new THREE.Mesh(
    mesh_rear_inner_leaf_2_30Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_2_30.name = "rear-inner-leaf-2";
  if (endpoint_rear_inner_leaf_2_30) {
    mesh_rear_inner_leaf_2_30.position.copy(endpoint_rear_inner_leaf_2_30.midpoint);
    mesh_rear_inner_leaf_2_30.quaternion.copy(endpoint_rear_inner_leaf_2_30.quaternion);
  }
  mesh_rear_inner_leaf_2_30.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_2_30.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_2_30.userData.sculptComponent = {"id": "rear-inner-leaf-2", "name": "rear-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.58751, 0.8681, -0.47797], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_2_30.add(mesh_rear_inner_leaf_2_30);
  meshes["rear-inner-leaf-2"] = mesh_rear_inner_leaf_2_30;
  colliders["rear-inner-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-2"] ??= [];
  destructionGroups["rear-inner-leaf-2"].push(node_rear_inner_leaf_2_30);

  const endpoint_rear_inner_leaf_3_31 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_3_31 = new THREE.Group();
  node_rear_inner_leaf_3_31.name = "rear-inner-leaf-3__pivot";
  node_rear_inner_leaf_3_31.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_3_31) {
    node_rear_inner_leaf_3_31.position.copy(endpoint_rear_inner_leaf_3_31.start);
    node_rear_inner_leaf_3_31.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  } else {
    node_rear_inner_leaf_3_31.position.set(0.40561, 0.8681, -0.49709);
    node_rear_inner_leaf_3_31.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  }
  node_rear_inner_leaf_3_31.userData.sculptComponent = {"id": "rear-inner-leaf-3", "name": "rear-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.40561, 0.8681, -0.49709], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_3_31.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_3_31);
  nodes["rear-inner-leaf-3"] = node_rear_inner_leaf_3_31;
  const mesh_rear_inner_leaf_3_31Geometry = endpoint_rear_inner_leaf_3_31
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_3_31.endRadius, endpoint_rear_inner_leaf_3_31.baseRadius, endpoint_rear_inner_leaf_3_31.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_3_31) {
    mesh_rear_inner_leaf_3_31Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_3_31 = new THREE.Mesh(
    mesh_rear_inner_leaf_3_31Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_3_31.name = "rear-inner-leaf-3";
  if (endpoint_rear_inner_leaf_3_31) {
    mesh_rear_inner_leaf_3_31.position.copy(endpoint_rear_inner_leaf_3_31.midpoint);
    mesh_rear_inner_leaf_3_31.quaternion.copy(endpoint_rear_inner_leaf_3_31.quaternion);
  }
  mesh_rear_inner_leaf_3_31.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_3_31.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_3_31.userData.sculptComponent = {"id": "rear-inner-leaf-3", "name": "rear-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.40561, 0.8681, -0.49709], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_3_31.add(mesh_rear_inner_leaf_3_31);
  meshes["rear-inner-leaf-3"] = mesh_rear_inner_leaf_3_31;
  colliders["rear-inner-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-3"] ??= [];
  destructionGroups["rear-inner-leaf-3"].push(node_rear_inner_leaf_3_31);

  const endpoint_rear_inner_leaf_4_32 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_4_32 = new THREE.Group();
  node_rear_inner_leaf_4_32.name = "rear-inner-leaf-4__pivot";
  node_rear_inner_leaf_4_32.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_4_32) {
    node_rear_inner_leaf_4_32.position.copy(endpoint_rear_inner_leaf_4_32.start);
    node_rear_inner_leaf_4_32.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  } else {
    node_rear_inner_leaf_4_32.position.set(0.2981, 0.8681, -0.34912);
    node_rear_inner_leaf_4_32.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  }
  node_rear_inner_leaf_4_32.userData.sculptComponent = {"id": "rear-inner-leaf-4", "name": "rear-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.2981, 0.8681, -0.34912], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_4_32.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_4_32);
  nodes["rear-inner-leaf-4"] = node_rear_inner_leaf_4_32;
  const mesh_rear_inner_leaf_4_32Geometry = endpoint_rear_inner_leaf_4_32
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_4_32.endRadius, endpoint_rear_inner_leaf_4_32.baseRadius, endpoint_rear_inner_leaf_4_32.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_4_32) {
    mesh_rear_inner_leaf_4_32Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_4_32 = new THREE.Mesh(
    mesh_rear_inner_leaf_4_32Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_4_32.name = "rear-inner-leaf-4";
  if (endpoint_rear_inner_leaf_4_32) {
    mesh_rear_inner_leaf_4_32.position.copy(endpoint_rear_inner_leaf_4_32.midpoint);
    mesh_rear_inner_leaf_4_32.quaternion.copy(endpoint_rear_inner_leaf_4_32.quaternion);
  }
  mesh_rear_inner_leaf_4_32.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_4_32.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_4_32.userData.sculptComponent = {"id": "rear-inner-leaf-4", "name": "rear-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.2981, 0.8681, -0.34912], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_4_32.add(mesh_rear_inner_leaf_4_32);
  meshes["rear-inner-leaf-4"] = mesh_rear_inner_leaf_4_32;
  colliders["rear-inner-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-4"] ??= [];
  destructionGroups["rear-inner-leaf-4"].push(node_rear_inner_leaf_4_32);

  const endpoint_rear_inner_leaf_5_33 = makeAttachmentEndpoint(null);
  const node_rear_inner_leaf_5_33 = new THREE.Group();
  node_rear_inner_leaf_5_33.name = "rear-inner-leaf-5__pivot";
  node_rear_inner_leaf_5_33.scale.set(1, 1, 1);
  if (endpoint_rear_inner_leaf_5_33) {
    node_rear_inner_leaf_5_33.position.copy(endpoint_rear_inner_leaf_5_33.start);
    node_rear_inner_leaf_5_33.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  } else {
    node_rear_inner_leaf_5_33.position.set(0.37249, 0.8681, -0.18203);
    node_rear_inner_leaf_5_33.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  }
  node_rear_inner_leaf_5_33.userData.sculptComponent = {"id": "rear-inner-leaf-5", "name": "rear-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.37249, 0.8681, -0.18203], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_5_33.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_rear_inner_leaf_5_33);
  nodes["rear-inner-leaf-5"] = node_rear_inner_leaf_5_33;
  const mesh_rear_inner_leaf_5_33Geometry = endpoint_rear_inner_leaf_5_33
    ? new THREE.CylinderGeometry(endpoint_rear_inner_leaf_5_33.endRadius, endpoint_rear_inner_leaf_5_33.baseRadius, endpoint_rear_inner_leaf_5_33.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_rear_inner_leaf_5_33) {
    mesh_rear_inner_leaf_5_33Geometry.scale(0.2596, 0.5074, 0.14159999999999998);
  }
  const mesh_rear_inner_leaf_5_33 = new THREE.Mesh(
    mesh_rear_inner_leaf_5_33Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_rear_inner_leaf_5_33.name = "rear-inner-leaf-5";
  if (endpoint_rear_inner_leaf_5_33) {
    mesh_rear_inner_leaf_5_33.position.copy(endpoint_rear_inner_leaf_5_33.midpoint);
    mesh_rear_inner_leaf_5_33.quaternion.copy(endpoint_rear_inner_leaf_5_33.quaternion);
  }
  mesh_rear_inner_leaf_5_33.castShadow = options.castShadow ?? true;
  mesh_rear_inner_leaf_5_33.receiveShadow = options.receiveShadow ?? true;
  mesh_rear_inner_leaf_5_33.userData.sculptComponent = {"id": "rear-inner-leaf-5", "name": "rear-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The rear-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.2596, "height": 0.5074, "depth": 0.14159999999999998, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.37249, 0.8681, -0.18203], "scale": [0.2596, 0.5074, 0.14159999999999998], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "rear-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_rear_inner_leaf_5_33.add(mesh_rear_inner_leaf_5_33);
  meshes["rear-inner-leaf-5"] = mesh_rear_inner_leaf_5_33;
  colliders["rear-inner-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.2596, 0.5074, 0.14159999999999998], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["rear-inner-leaf-5"] ??= [];
  destructionGroups["rear-inner-leaf-5"].push(node_rear_inner_leaf_5_33);

  const endpoint_front_outer_leaf_0_34 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_0_34 = new THREE.Group();
  node_front_outer_leaf_0_34.name = "front-outer-leaf-0__pivot";
  node_front_outer_leaf_0_34.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_0_34) {
    node_front_outer_leaf_0_34.position.copy(endpoint_front_outer_leaf_0_34.start);
    node_front_outer_leaf_0_34.rotation.set(1.0821041362364843, 0.0, 0.0);
  } else {
    node_front_outer_leaf_0_34.position.set(0.55, 0.655, 0.6355);
    node_front_outer_leaf_0_34.rotation.set(1.0821041362364843, 0.0, 0.0);
  }
  node_front_outer_leaf_0_34.userData.sculptComponent = {"id": "front-outer-leaf-0", "name": "front-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.55, 0.655, 0.6355], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_0_34.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_0_34);
  nodes["front-outer-leaf-0"] = node_front_outer_leaf_0_34;
  const mesh_front_outer_leaf_0_34Geometry = endpoint_front_outer_leaf_0_34
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_0_34.endRadius, endpoint_front_outer_leaf_0_34.baseRadius, endpoint_front_outer_leaf_0_34.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_0_34) {
    mesh_front_outer_leaf_0_34Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_0_34 = new THREE.Mesh(
    mesh_front_outer_leaf_0_34Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_0_34.name = "front-outer-leaf-0";
  if (endpoint_front_outer_leaf_0_34) {
    mesh_front_outer_leaf_0_34.position.copy(endpoint_front_outer_leaf_0_34.midpoint);
    mesh_front_outer_leaf_0_34.quaternion.copy(endpoint_front_outer_leaf_0_34.quaternion);
  }
  mesh_front_outer_leaf_0_34.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_0_34.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_0_34.userData.sculptComponent = {"id": "front-outer-leaf-0", "name": "front-outer-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.55, 0.655, 0.6355], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 0.0, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_0_34.add(mesh_front_outer_leaf_0_34);
  meshes["front-outer-leaf-0"] = mesh_front_outer_leaf_0_34;
  colliders["front-outer-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-0"] ??= [];
  destructionGroups["front-outer-leaf-0"].push(node_front_outer_leaf_0_34);

  const endpoint_front_outer_leaf_1_35 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_1_35 = new THREE.Group();
  node_front_outer_leaf_1_35.name = "front-outer-leaf-1__pivot";
  node_front_outer_leaf_1_35.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_1_35) {
    node_front_outer_leaf_1_35.position.copy(endpoint_front_outer_leaf_1_35.start);
    node_front_outer_leaf_1_35.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  } else {
    node_front_outer_leaf_1_35.position.set(0.72066, 0.655, 0.57338);
    node_front_outer_leaf_1_35.rotation.set(1.0821041362364843, 0.6981317007977318, 0.0);
  }
  node_front_outer_leaf_1_35.userData.sculptComponent = {"id": "front-outer-leaf-1", "name": "front-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.72066, 0.655, 0.57338], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_1_35.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_1_35);
  nodes["front-outer-leaf-1"] = node_front_outer_leaf_1_35;
  const mesh_front_outer_leaf_1_35Geometry = endpoint_front_outer_leaf_1_35
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_1_35.endRadius, endpoint_front_outer_leaf_1_35.baseRadius, endpoint_front_outer_leaf_1_35.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_1_35) {
    mesh_front_outer_leaf_1_35Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_1_35 = new THREE.Mesh(
    mesh_front_outer_leaf_1_35Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_1_35.name = "front-outer-leaf-1";
  if (endpoint_front_outer_leaf_1_35) {
    mesh_front_outer_leaf_1_35.position.copy(endpoint_front_outer_leaf_1_35.midpoint);
    mesh_front_outer_leaf_1_35.quaternion.copy(endpoint_front_outer_leaf_1_35.quaternion);
  }
  mesh_front_outer_leaf_1_35.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_1_35.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_1_35.userData.sculptComponent = {"id": "front-outer-leaf-1", "name": "front-outer-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.72066, 0.655, 0.57338], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 0.6981317007977318, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_1_35.add(mesh_front_outer_leaf_1_35);
  meshes["front-outer-leaf-1"] = mesh_front_outer_leaf_1_35;
  colliders["front-outer-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-1"] ??= [];
  destructionGroups["front-outer-leaf-1"].push(node_front_outer_leaf_1_35);

  const endpoint_front_outer_leaf_2_36 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_2_36 = new THREE.Group();
  node_front_outer_leaf_2_36.name = "front-outer-leaf-2__pivot";
  node_front_outer_leaf_2_36.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_2_36) {
    node_front_outer_leaf_2_36.position.copy(endpoint_front_outer_leaf_2_36.start);
    node_front_outer_leaf_2_36.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  } else {
    node_front_outer_leaf_2_36.position.set(0.81147, 0.655, 0.4161);
    node_front_outer_leaf_2_36.rotation.set(1.0821041362364843, 1.3962634015954636, 0.0);
  }
  node_front_outer_leaf_2_36.userData.sculptComponent = {"id": "front-outer-leaf-2", "name": "front-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.81147, 0.655, 0.4161], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_2_36.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_2_36);
  nodes["front-outer-leaf-2"] = node_front_outer_leaf_2_36;
  const mesh_front_outer_leaf_2_36Geometry = endpoint_front_outer_leaf_2_36
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_2_36.endRadius, endpoint_front_outer_leaf_2_36.baseRadius, endpoint_front_outer_leaf_2_36.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_2_36) {
    mesh_front_outer_leaf_2_36Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_2_36 = new THREE.Mesh(
    mesh_front_outer_leaf_2_36Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_2_36.name = "front-outer-leaf-2";
  if (endpoint_front_outer_leaf_2_36) {
    mesh_front_outer_leaf_2_36.position.copy(endpoint_front_outer_leaf_2_36.midpoint);
    mesh_front_outer_leaf_2_36.quaternion.copy(endpoint_front_outer_leaf_2_36.quaternion);
  }
  mesh_front_outer_leaf_2_36.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_2_36.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_2_36.userData.sculptComponent = {"id": "front-outer-leaf-2", "name": "front-outer-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.81147, 0.655, 0.4161], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 1.3962634015954636, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_2_36.add(mesh_front_outer_leaf_2_36);
  meshes["front-outer-leaf-2"] = mesh_front_outer_leaf_2_36;
  colliders["front-outer-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-2"] ??= [];
  destructionGroups["front-outer-leaf-2"].push(node_front_outer_leaf_2_36);

  const endpoint_front_outer_leaf_3_37 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_3_37 = new THREE.Group();
  node_front_outer_leaf_3_37.name = "front-outer-leaf-3__pivot";
  node_front_outer_leaf_3_37.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_3_37) {
    node_front_outer_leaf_3_37.position.copy(endpoint_front_outer_leaf_3_37.start);
    node_front_outer_leaf_3_37.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  } else {
    node_front_outer_leaf_3_37.position.set(0.77993, 0.655, 0.23725);
    node_front_outer_leaf_3_37.rotation.set(1.0821041362364843, 2.0943951023931953, 0.0);
  }
  node_front_outer_leaf_3_37.userData.sculptComponent = {"id": "front-outer-leaf-3", "name": "front-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.77993, 0.655, 0.23725], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_3_37.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_3_37);
  nodes["front-outer-leaf-3"] = node_front_outer_leaf_3_37;
  const mesh_front_outer_leaf_3_37Geometry = endpoint_front_outer_leaf_3_37
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_3_37.endRadius, endpoint_front_outer_leaf_3_37.baseRadius, endpoint_front_outer_leaf_3_37.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_3_37) {
    mesh_front_outer_leaf_3_37Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_3_37 = new THREE.Mesh(
    mesh_front_outer_leaf_3_37Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_3_37.name = "front-outer-leaf-3";
  if (endpoint_front_outer_leaf_3_37) {
    mesh_front_outer_leaf_3_37.position.copy(endpoint_front_outer_leaf_3_37.midpoint);
    mesh_front_outer_leaf_3_37.quaternion.copy(endpoint_front_outer_leaf_3_37.quaternion);
  }
  mesh_front_outer_leaf_3_37.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_3_37.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_3_37.userData.sculptComponent = {"id": "front-outer-leaf-3", "name": "front-outer-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.77993, 0.655, 0.23725], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 2.0943951023931953, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_3_37.add(mesh_front_outer_leaf_3_37);
  meshes["front-outer-leaf-3"] = mesh_front_outer_leaf_3_37;
  colliders["front-outer-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-3"] ??= [];
  destructionGroups["front-outer-leaf-3"].push(node_front_outer_leaf_3_37);

  const endpoint_front_outer_leaf_4_38 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_4_38 = new THREE.Group();
  node_front_outer_leaf_4_38.name = "front-outer-leaf-4__pivot";
  node_front_outer_leaf_4_38.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_4_38) {
    node_front_outer_leaf_4_38.position.copy(endpoint_front_outer_leaf_4_38.start);
    node_front_outer_leaf_4_38.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  } else {
    node_front_outer_leaf_4_38.position.set(0.64081, 0.655, 0.12051);
    node_front_outer_leaf_4_38.rotation.set(1.0821041362364843, 2.792526803190927, 0.0);
  }
  node_front_outer_leaf_4_38.userData.sculptComponent = {"id": "front-outer-leaf-4", "name": "front-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.64081, 0.655, 0.12051], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_4_38.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_4_38);
  nodes["front-outer-leaf-4"] = node_front_outer_leaf_4_38;
  const mesh_front_outer_leaf_4_38Geometry = endpoint_front_outer_leaf_4_38
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_4_38.endRadius, endpoint_front_outer_leaf_4_38.baseRadius, endpoint_front_outer_leaf_4_38.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_4_38) {
    mesh_front_outer_leaf_4_38Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_4_38 = new THREE.Mesh(
    mesh_front_outer_leaf_4_38Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_4_38.name = "front-outer-leaf-4";
  if (endpoint_front_outer_leaf_4_38) {
    mesh_front_outer_leaf_4_38.position.copy(endpoint_front_outer_leaf_4_38.midpoint);
    mesh_front_outer_leaf_4_38.quaternion.copy(endpoint_front_outer_leaf_4_38.quaternion);
  }
  mesh_front_outer_leaf_4_38.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_4_38.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_4_38.userData.sculptComponent = {"id": "front-outer-leaf-4", "name": "front-outer-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.64081, 0.655, 0.12051], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 2.792526803190927, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_4_38.add(mesh_front_outer_leaf_4_38);
  meshes["front-outer-leaf-4"] = mesh_front_outer_leaf_4_38;
  colliders["front-outer-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-4"] ??= [];
  destructionGroups["front-outer-leaf-4"].push(node_front_outer_leaf_4_38);

  const endpoint_front_outer_leaf_5_39 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_5_39 = new THREE.Group();
  node_front_outer_leaf_5_39.name = "front-outer-leaf-5__pivot";
  node_front_outer_leaf_5_39.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_5_39) {
    node_front_outer_leaf_5_39.position.copy(endpoint_front_outer_leaf_5_39.start);
    node_front_outer_leaf_5_39.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  } else {
    node_front_outer_leaf_5_39.position.set(0.45919, 0.655, 0.12051);
    node_front_outer_leaf_5_39.rotation.set(1.0821041362364843, 3.490658503988659, 0.0);
  }
  node_front_outer_leaf_5_39.userData.sculptComponent = {"id": "front-outer-leaf-5", "name": "front-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.45919, 0.655, 0.12051], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_5_39.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_5_39);
  nodes["front-outer-leaf-5"] = node_front_outer_leaf_5_39;
  const mesh_front_outer_leaf_5_39Geometry = endpoint_front_outer_leaf_5_39
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_5_39.endRadius, endpoint_front_outer_leaf_5_39.baseRadius, endpoint_front_outer_leaf_5_39.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_5_39) {
    mesh_front_outer_leaf_5_39Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_5_39 = new THREE.Mesh(
    mesh_front_outer_leaf_5_39Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_5_39.name = "front-outer-leaf-5";
  if (endpoint_front_outer_leaf_5_39) {
    mesh_front_outer_leaf_5_39.position.copy(endpoint_front_outer_leaf_5_39.midpoint);
    mesh_front_outer_leaf_5_39.quaternion.copy(endpoint_front_outer_leaf_5_39.quaternion);
  }
  mesh_front_outer_leaf_5_39.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_5_39.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_5_39.userData.sculptComponent = {"id": "front-outer-leaf-5", "name": "front-outer-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.45919, 0.655, 0.12051], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 3.490658503988659, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_5_39.add(mesh_front_outer_leaf_5_39);
  meshes["front-outer-leaf-5"] = mesh_front_outer_leaf_5_39;
  colliders["front-outer-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-5"] ??= [];
  destructionGroups["front-outer-leaf-5"].push(node_front_outer_leaf_5_39);

  const endpoint_front_outer_leaf_6_40 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_6_40 = new THREE.Group();
  node_front_outer_leaf_6_40.name = "front-outer-leaf-6__pivot";
  node_front_outer_leaf_6_40.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_6_40) {
    node_front_outer_leaf_6_40.position.copy(endpoint_front_outer_leaf_6_40.start);
    node_front_outer_leaf_6_40.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  } else {
    node_front_outer_leaf_6_40.position.set(0.32007, 0.655, 0.23725);
    node_front_outer_leaf_6_40.rotation.set(1.0821041362364843, 4.1887902047863905, 0.0);
  }
  node_front_outer_leaf_6_40.userData.sculptComponent = {"id": "front-outer-leaf-6", "name": "front-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.32007, 0.655, 0.23725], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_6_40.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_6_40);
  nodes["front-outer-leaf-6"] = node_front_outer_leaf_6_40;
  const mesh_front_outer_leaf_6_40Geometry = endpoint_front_outer_leaf_6_40
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_6_40.endRadius, endpoint_front_outer_leaf_6_40.baseRadius, endpoint_front_outer_leaf_6_40.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_6_40) {
    mesh_front_outer_leaf_6_40Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_6_40 = new THREE.Mesh(
    mesh_front_outer_leaf_6_40Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_6_40.name = "front-outer-leaf-6";
  if (endpoint_front_outer_leaf_6_40) {
    mesh_front_outer_leaf_6_40.position.copy(endpoint_front_outer_leaf_6_40.midpoint);
    mesh_front_outer_leaf_6_40.quaternion.copy(endpoint_front_outer_leaf_6_40.quaternion);
  }
  mesh_front_outer_leaf_6_40.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_6_40.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_6_40.userData.sculptComponent = {"id": "front-outer-leaf-6", "name": "front-outer-leaf-6", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-6 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.32007, 0.655, 0.23725], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 4.1887902047863905, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-6", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_6_40.add(mesh_front_outer_leaf_6_40);
  meshes["front-outer-leaf-6"] = mesh_front_outer_leaf_6_40;
  colliders["front-outer-leaf-6"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-6"] ??= [];
  destructionGroups["front-outer-leaf-6"].push(node_front_outer_leaf_6_40);

  const endpoint_front_outer_leaf_7_41 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_7_41 = new THREE.Group();
  node_front_outer_leaf_7_41.name = "front-outer-leaf-7__pivot";
  node_front_outer_leaf_7_41.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_7_41) {
    node_front_outer_leaf_7_41.position.copy(endpoint_front_outer_leaf_7_41.start);
    node_front_outer_leaf_7_41.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  } else {
    node_front_outer_leaf_7_41.position.set(0.28853, 0.655, 0.4161);
    node_front_outer_leaf_7_41.rotation.set(1.0821041362364843, 4.886921905584122, 0.0);
  }
  node_front_outer_leaf_7_41.userData.sculptComponent = {"id": "front-outer-leaf-7", "name": "front-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.28853, 0.655, 0.4161], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_7_41.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_7_41);
  nodes["front-outer-leaf-7"] = node_front_outer_leaf_7_41;
  const mesh_front_outer_leaf_7_41Geometry = endpoint_front_outer_leaf_7_41
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_7_41.endRadius, endpoint_front_outer_leaf_7_41.baseRadius, endpoint_front_outer_leaf_7_41.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_7_41) {
    mesh_front_outer_leaf_7_41Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_7_41 = new THREE.Mesh(
    mesh_front_outer_leaf_7_41Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_7_41.name = "front-outer-leaf-7";
  if (endpoint_front_outer_leaf_7_41) {
    mesh_front_outer_leaf_7_41.position.copy(endpoint_front_outer_leaf_7_41.midpoint);
    mesh_front_outer_leaf_7_41.quaternion.copy(endpoint_front_outer_leaf_7_41.quaternion);
  }
  mesh_front_outer_leaf_7_41.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_7_41.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_7_41.userData.sculptComponent = {"id": "front-outer-leaf-7", "name": "front-outer-leaf-7", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-7 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.28853, 0.655, 0.4161], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 4.886921905584122, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-7", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_7_41.add(mesh_front_outer_leaf_7_41);
  meshes["front-outer-leaf-7"] = mesh_front_outer_leaf_7_41;
  colliders["front-outer-leaf-7"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-7"] ??= [];
  destructionGroups["front-outer-leaf-7"].push(node_front_outer_leaf_7_41);

  const endpoint_front_outer_leaf_8_42 = makeAttachmentEndpoint(null);
  const node_front_outer_leaf_8_42 = new THREE.Group();
  node_front_outer_leaf_8_42.name = "front-outer-leaf-8__pivot";
  node_front_outer_leaf_8_42.scale.set(1, 1, 1);
  if (endpoint_front_outer_leaf_8_42) {
    node_front_outer_leaf_8_42.position.copy(endpoint_front_outer_leaf_8_42.start);
    node_front_outer_leaf_8_42.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  } else {
    node_front_outer_leaf_8_42.position.set(0.37934, 0.655, 0.57338);
    node_front_outer_leaf_8_42.rotation.set(1.0821041362364843, 5.585053606381854, 0.0);
  }
  node_front_outer_leaf_8_42.userData.sculptComponent = {"id": "front-outer-leaf-8", "name": "front-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.37934, 0.655, 0.57338], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_8_42.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}};
  (nodes["pot"] ?? root).add(node_front_outer_leaf_8_42);
  nodes["front-outer-leaf-8"] = node_front_outer_leaf_8_42;
  const mesh_front_outer_leaf_8_42Geometry = endpoint_front_outer_leaf_8_42
    ? new THREE.CylinderGeometry(endpoint_front_outer_leaf_8_42.endRadius, endpoint_front_outer_leaf_8_42.baseRadius, endpoint_front_outer_leaf_8_42.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_outer_leaf_8_42) {
    mesh_front_outer_leaf_8_42Geometry.scale(0.198, 0.4545, 0.108);
  }
  const mesh_front_outer_leaf_8_42 = new THREE.Mesh(
    mesh_front_outer_leaf_8_42Geometry,
    materialMap["outer"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_outer_leaf_8_42.name = "front-outer-leaf-8";
  if (endpoint_front_outer_leaf_8_42) {
    mesh_front_outer_leaf_8_42.position.copy(endpoint_front_outer_leaf_8_42.midpoint);
    mesh_front_outer_leaf_8_42.quaternion.copy(endpoint_front_outer_leaf_8_42.quaternion);
  }
  mesh_front_outer_leaf_8_42.castShadow = options.castShadow ?? true;
  mesh_front_outer_leaf_8_42.receiveShadow = options.receiveShadow ?? true;
  mesh_front_outer_leaf_8_42.userData.sculptComponent = {"id": "front-outer-leaf-8", "name": "front-outer-leaf-8", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-outer-leaf-8 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.4545, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.37934, 0.655, 0.57338], "scale": [0.198, 0.4545, 0.108], "rotation": [1.0821041362364843, 5.585053606381854, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-outer-leaf-8", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "outer"}}, "material": "outer", "materialLayers": ["outer"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(109, 156, 129, 1)", "secondaryAlbedo": "rgba(85, 122, 101, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.49, "evidenceRefs": ["full-object"]}};
  node_front_outer_leaf_8_42.add(mesh_front_outer_leaf_8_42);
  meshes["front-outer-leaf-8"] = mesh_front_outer_leaf_8_42;
  colliders["front-outer-leaf-8"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.4545, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-outer-leaf-8"] ??= [];
  destructionGroups["front-outer-leaf-8"].push(node_front_outer_leaf_8_42);

  const endpoint_front_inner_leaf_0_43 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_0_43 = new THREE.Group();
  node_front_inner_leaf_0_43.name = "front-inner-leaf-0__pivot";
  node_front_inner_leaf_0_43.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_0_43) {
    node_front_inner_leaf_0_43.position.copy(endpoint_front_inner_leaf_0_43.start);
    node_front_inner_leaf_0_43.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  } else {
    node_front_inner_leaf_0_43.position.set(0.60674, 0.7855, 0.49744);
    node_front_inner_leaf_0_43.rotation.set(0.6632251157578453, 0.4188790204786392, 0.0);
  }
  node_front_inner_leaf_0_43.userData.sculptComponent = {"id": "front-inner-leaf-0", "name": "front-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.60674, 0.7855, 0.49744], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_0_43.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_0_43);
  nodes["front-inner-leaf-0"] = node_front_inner_leaf_0_43;
  const mesh_front_inner_leaf_0_43Geometry = endpoint_front_inner_leaf_0_43
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_0_43.endRadius, endpoint_front_inner_leaf_0_43.baseRadius, endpoint_front_inner_leaf_0_43.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_0_43) {
    mesh_front_inner_leaf_0_43Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_0_43 = new THREE.Mesh(
    mesh_front_inner_leaf_0_43Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_0_43.name = "front-inner-leaf-0";
  if (endpoint_front_inner_leaf_0_43) {
    mesh_front_inner_leaf_0_43.position.copy(endpoint_front_inner_leaf_0_43.midpoint);
    mesh_front_inner_leaf_0_43.quaternion.copy(endpoint_front_inner_leaf_0_43.quaternion);
  }
  mesh_front_inner_leaf_0_43.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_0_43.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_0_43.userData.sculptComponent = {"id": "front-inner-leaf-0", "name": "front-inner-leaf-0", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-0 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.60674, 0.7855, 0.49744], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 0.4188790204786392, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_0_43.add(mesh_front_inner_leaf_0_43);
  meshes["front-inner-leaf-0"] = mesh_front_inner_leaf_0_43;
  colliders["front-inner-leaf-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-0"] ??= [];
  destructionGroups["front-inner-leaf-0"].push(node_front_inner_leaf_0_43);

  const endpoint_front_inner_leaf_1_44 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_1_44 = new THREE.Group();
  node_front_inner_leaf_1_44.name = "front-inner-leaf-1__pivot";
  node_front_inner_leaf_1_44.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_1_44) {
    node_front_inner_leaf_1_44.position.copy(endpoint_front_inner_leaf_1_44.start);
    node_front_inner_leaf_1_44.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  } else {
    node_front_inner_leaf_1_44.position.set(0.68874, 0.7855, 0.38458);
    node_front_inner_leaf_1_44.rotation.set(0.6632251157578453, 1.4660765716752369, 0.0);
  }
  node_front_inner_leaf_1_44.userData.sculptComponent = {"id": "front-inner-leaf-1", "name": "front-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.68874, 0.7855, 0.38458], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_1_44.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_1_44);
  nodes["front-inner-leaf-1"] = node_front_inner_leaf_1_44;
  const mesh_front_inner_leaf_1_44Geometry = endpoint_front_inner_leaf_1_44
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_1_44.endRadius, endpoint_front_inner_leaf_1_44.baseRadius, endpoint_front_inner_leaf_1_44.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_1_44) {
    mesh_front_inner_leaf_1_44Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_1_44 = new THREE.Mesh(
    mesh_front_inner_leaf_1_44Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_1_44.name = "front-inner-leaf-1";
  if (endpoint_front_inner_leaf_1_44) {
    mesh_front_inner_leaf_1_44.position.copy(endpoint_front_inner_leaf_1_44.midpoint);
    mesh_front_inner_leaf_1_44.quaternion.copy(endpoint_front_inner_leaf_1_44.quaternion);
  }
  mesh_front_inner_leaf_1_44.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_1_44.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_1_44.userData.sculptComponent = {"id": "front-inner-leaf-1", "name": "front-inner-leaf-1", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-1 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.68874, 0.7855, 0.38458], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 1.4660765716752369, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_1_44.add(mesh_front_inner_leaf_1_44);
  meshes["front-inner-leaf-1"] = mesh_front_inner_leaf_1_44;
  colliders["front-inner-leaf-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-1"] ??= [];
  destructionGroups["front-inner-leaf-1"].push(node_front_inner_leaf_1_44);

  const endpoint_front_inner_leaf_2_45 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_2_45 = new THREE.Group();
  node_front_inner_leaf_2_45.name = "front-inner-leaf-2__pivot";
  node_front_inner_leaf_2_45.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_2_45) {
    node_front_inner_leaf_2_45.position.copy(endpoint_front_inner_leaf_2_45.start);
    node_front_inner_leaf_2_45.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  } else {
    node_front_inner_leaf_2_45.position.set(0.632, 0.7855, 0.25714);
    node_front_inner_leaf_2_45.rotation.set(0.6632251157578453, 2.5132741228718345, 0.0);
  }
  node_front_inner_leaf_2_45.userData.sculptComponent = {"id": "front-inner-leaf-2", "name": "front-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.632, 0.7855, 0.25714], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_2_45.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_2_45);
  nodes["front-inner-leaf-2"] = node_front_inner_leaf_2_45;
  const mesh_front_inner_leaf_2_45Geometry = endpoint_front_inner_leaf_2_45
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_2_45.endRadius, endpoint_front_inner_leaf_2_45.baseRadius, endpoint_front_inner_leaf_2_45.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_2_45) {
    mesh_front_inner_leaf_2_45Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_2_45 = new THREE.Mesh(
    mesh_front_inner_leaf_2_45Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_2_45.name = "front-inner-leaf-2";
  if (endpoint_front_inner_leaf_2_45) {
    mesh_front_inner_leaf_2_45.position.copy(endpoint_front_inner_leaf_2_45.midpoint);
    mesh_front_inner_leaf_2_45.quaternion.copy(endpoint_front_inner_leaf_2_45.quaternion);
  }
  mesh_front_inner_leaf_2_45.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_2_45.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_2_45.userData.sculptComponent = {"id": "front-inner-leaf-2", "name": "front-inner-leaf-2", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-2 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.632, 0.7855, 0.25714], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 2.5132741228718345, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_2_45.add(mesh_front_inner_leaf_2_45);
  meshes["front-inner-leaf-2"] = mesh_front_inner_leaf_2_45;
  colliders["front-inner-leaf-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-2"] ??= [];
  destructionGroups["front-inner-leaf-2"].push(node_front_inner_leaf_2_45);

  const endpoint_front_inner_leaf_3_46 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_3_46 = new THREE.Group();
  node_front_inner_leaf_3_46.name = "front-inner-leaf-3__pivot";
  node_front_inner_leaf_3_46.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_3_46) {
    node_front_inner_leaf_3_46.position.copy(endpoint_front_inner_leaf_3_46.start);
    node_front_inner_leaf_3_46.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  } else {
    node_front_inner_leaf_3_46.position.set(0.49326, 0.7855, 0.24256);
    node_front_inner_leaf_3_46.rotation.set(0.6632251157578453, 3.5604716740684323, 0.0);
  }
  node_front_inner_leaf_3_46.userData.sculptComponent = {"id": "front-inner-leaf-3", "name": "front-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.49326, 0.7855, 0.24256], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_3_46.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_3_46);
  nodes["front-inner-leaf-3"] = node_front_inner_leaf_3_46;
  const mesh_front_inner_leaf_3_46Geometry = endpoint_front_inner_leaf_3_46
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_3_46.endRadius, endpoint_front_inner_leaf_3_46.baseRadius, endpoint_front_inner_leaf_3_46.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_3_46) {
    mesh_front_inner_leaf_3_46Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_3_46 = new THREE.Mesh(
    mesh_front_inner_leaf_3_46Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_3_46.name = "front-inner-leaf-3";
  if (endpoint_front_inner_leaf_3_46) {
    mesh_front_inner_leaf_3_46.position.copy(endpoint_front_inner_leaf_3_46.midpoint);
    mesh_front_inner_leaf_3_46.quaternion.copy(endpoint_front_inner_leaf_3_46.quaternion);
  }
  mesh_front_inner_leaf_3_46.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_3_46.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_3_46.userData.sculptComponent = {"id": "front-inner-leaf-3", "name": "front-inner-leaf-3", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-3 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.49326, 0.7855, 0.24256], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 3.5604716740684323, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_3_46.add(mesh_front_inner_leaf_3_46);
  meshes["front-inner-leaf-3"] = mesh_front_inner_leaf_3_46;
  colliders["front-inner-leaf-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-3"] ??= [];
  destructionGroups["front-inner-leaf-3"].push(node_front_inner_leaf_3_46);

  const endpoint_front_inner_leaf_4_47 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_4_47 = new THREE.Group();
  node_front_inner_leaf_4_47.name = "front-inner-leaf-4__pivot";
  node_front_inner_leaf_4_47.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_4_47) {
    node_front_inner_leaf_4_47.position.copy(endpoint_front_inner_leaf_4_47.start);
    node_front_inner_leaf_4_47.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  } else {
    node_front_inner_leaf_4_47.position.set(0.41126, 0.7855, 0.35542);
    node_front_inner_leaf_4_47.rotation.set(0.6632251157578453, 4.60766922526503, 0.0);
  }
  node_front_inner_leaf_4_47.userData.sculptComponent = {"id": "front-inner-leaf-4", "name": "front-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.41126, 0.7855, 0.35542], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_4_47.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_4_47);
  nodes["front-inner-leaf-4"] = node_front_inner_leaf_4_47;
  const mesh_front_inner_leaf_4_47Geometry = endpoint_front_inner_leaf_4_47
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_4_47.endRadius, endpoint_front_inner_leaf_4_47.baseRadius, endpoint_front_inner_leaf_4_47.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_4_47) {
    mesh_front_inner_leaf_4_47Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_4_47 = new THREE.Mesh(
    mesh_front_inner_leaf_4_47Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_4_47.name = "front-inner-leaf-4";
  if (endpoint_front_inner_leaf_4_47) {
    mesh_front_inner_leaf_4_47.position.copy(endpoint_front_inner_leaf_4_47.midpoint);
    mesh_front_inner_leaf_4_47.quaternion.copy(endpoint_front_inner_leaf_4_47.quaternion);
  }
  mesh_front_inner_leaf_4_47.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_4_47.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_4_47.userData.sculptComponent = {"id": "front-inner-leaf-4", "name": "front-inner-leaf-4", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-4 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.41126, 0.7855, 0.35542], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 4.60766922526503, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_4_47.add(mesh_front_inner_leaf_4_47);
  meshes["front-inner-leaf-4"] = mesh_front_inner_leaf_4_47;
  colliders["front-inner-leaf-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-4"] ??= [];
  destructionGroups["front-inner-leaf-4"].push(node_front_inner_leaf_4_47);

  const endpoint_front_inner_leaf_5_48 = makeAttachmentEndpoint(null);
  const node_front_inner_leaf_5_48 = new THREE.Group();
  node_front_inner_leaf_5_48.name = "front-inner-leaf-5__pivot";
  node_front_inner_leaf_5_48.scale.set(1, 1, 1);
  if (endpoint_front_inner_leaf_5_48) {
    node_front_inner_leaf_5_48.position.copy(endpoint_front_inner_leaf_5_48.start);
    node_front_inner_leaf_5_48.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  } else {
    node_front_inner_leaf_5_48.position.set(0.468, 0.7855, 0.48286);
    node_front_inner_leaf_5_48.rotation.set(0.6632251157578453, 5.654866776461628, 0.0);
  }
  node_front_inner_leaf_5_48.userData.sculptComponent = {"id": "front-inner-leaf-5", "name": "front-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.468, 0.7855, 0.48286], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_5_48.userData.actionProfile = {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}};
  (nodes["pot"] ?? root).add(node_front_inner_leaf_5_48);
  nodes["front-inner-leaf-5"] = node_front_inner_leaf_5_48;
  const mesh_front_inner_leaf_5_48Geometry = endpoint_front_inner_leaf_5_48
    ? new THREE.CylinderGeometry(endpoint_front_inner_leaf_5_48.endRadius, endpoint_front_inner_leaf_5_48.baseRadius, endpoint_front_inner_leaf_5_48.length, 8, 4)
    : new THREE.SphereGeometry(0.5, 16, 10);
  if (!endpoint_front_inner_leaf_5_48) {
    mesh_front_inner_leaf_5_48Geometry.scale(0.198, 0.387, 0.108);
  }
  const mesh_front_inner_leaf_5_48 = new THREE.Mesh(
    mesh_front_inner_leaf_5_48Geometry,
    materialMap["inner"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_front_inner_leaf_5_48.name = "front-inner-leaf-5";
  if (endpoint_front_inner_leaf_5_48) {
    mesh_front_inner_leaf_5_48.position.copy(endpoint_front_inner_leaf_5_48.midpoint);
    mesh_front_inner_leaf_5_48.quaternion.copy(endpoint_front_inner_leaf_5_48.quaternion);
  }
  mesh_front_inner_leaf_5_48.castShadow = options.castShadow ?? true;
  mesh_front_inner_leaf_5_48.receiveShadow = options.receiveShadow ?? true;
  mesh_front_inner_leaf_5_48.userData.sculptComponent = {"id": "front-inner-leaf-5", "name": "front-inner-leaf-5", "level": "meso", "role": "body", "importance": 0.65, "confidence": 0.82, "primitive": "ellipsoid", "topologyClass": "continuous-sculpt", "topologyRationale": "The front-inner-leaf-5 is a separate ellipsoid volume read from the illustration; its initial shell omits sub-part surface relief.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "pot", "attachment": null, "dimensions": {"width": 0.198, "height": 0.387, "depth": 0.108, "units": "relative", "confidence": 0.78}, "transform": {"position": [0.468, 0.7855, 0.48286], "scale": [0.198, 0.387, 0.108], "rotation": [0.6632251157578453, 5.654866776461628, 0.0]}, "actionProfile": {"animationRole": "rigid-prop", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "front-inner-leaf-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "inner"}}, "material": "inner", "materialLayers": ["inner"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 201, 164, 1)", "secondaryAlbedo": "rgba(133, 157, 128, 1)", "materialClass": "unknown", "materialClassConfidence": 0.5, "roughness": 0.55, "evidenceRefs": ["full-object"]}};
  node_front_inner_leaf_5_48.add(mesh_front_inner_leaf_5_48);
  meshes["front-inner-leaf-5"] = mesh_front_inner_leaf_5_48;
  colliders["front-inner-leaf-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [0.198, 0.387, 0.108], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["front-inner-leaf-5"] ??= [];
  destructionGroups["front-inner-leaf-5"].push(node_front_inner_leaf_5_48);

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": false, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "The input is authored SVG line art. Paint color is visible; physical roughness, normal, and height maps are not observable."}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createSucculentLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "Succulent look-dev lights";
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
export function createSucculentEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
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
export function frameSucculentCamera(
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
export function createSucculentPresentationComposer(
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

export function configureSucculentRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createSucculentInspectControls(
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
