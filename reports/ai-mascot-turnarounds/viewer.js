import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import studies from './references/studies.json';

const byId = (id) => document.getElementById(id);
const stage = byId('stage');
const canvas = byId('canvas');
const fallback = byId('fallback');
const status = byId('status');
const spinButton = byId('spin');
const studyLinks = document.querySelectorAll('a[data-study]');
const modeButtons = document.querySelectorAll('button[data-mode]');
const angleButtons = document.querySelectorAll('button[data-angle]');
const countFormat = new Intl.NumberFormat('ja-JP');
const percentFormat = new Intl.NumberFormat('ja-JP', { style: 'percent', maximumFractionDigits: 1 });
const angleDirections = {
  front: new THREE.Vector3(0, 0, 1),
  side: new THREE.Vector3(1, 0, 0),
  back: new THREE.Vector3(0, 0, -1),
  'three-quarter': new THREE.Vector3(0.50, 0.21, 0.84).normalize(),
};
const pendingAssets = new Map();
const nativeLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const hasStudy = (id) => Object.hasOwn(studies, id);

function fetchAsset(id) {
  const registered = globalThis.MASCOT_ASSETS?.[id];
  if (registered) return Promise.resolve(registered);
  if (pendingAssets.has(id)) return pendingAssets.get(id);

  // A classic local script works under file://, unlike fetch() or import().
  const script = document.createElement('script');
  script.src = `assets/${id}.js`;
  const load = new Promise((resolve, reject) => {
    script.onload = () => {
      const asset = globalThis.MASCOT_ASSETS?.[id];
      if (asset) resolve(asset);
      else reject(new Error(`Asset did not register: ${id}`));
    };
    script.onerror = () => reject(new Error(`Cannot load asset: ${id}`));
  }).finally(() => {
    pendingAssets.delete(id);
    script.remove();
  });
  pendingAssets.set(id, load);
  document.head.append(script);
  return load;
}

function packedArray(base64, Type) {
  let bytes;
  if (Uint8Array.fromBase64) {
    bytes = Uint8Array.fromBase64(base64);
  } else {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  if (!nativeLittleEndian) {
    for (let i = 0; i < bytes.length; i += 4) {
      const low = bytes[i];
      const next = bytes[i + 1];
      bytes[i] = bytes[i + 3];
      bytes[i + 1] = bytes[i + 2];
      bytes[i + 2] = next;
      bytes[i + 3] = low;
    }
  }
  return new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT);
}

const quadVertex = /* glsl */ `
  varying vec2 uvHere;
  void main() {
    uvHere = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const backdropFragment = /* glsl */ `
  uniform vec3 accent;
  uniform float aspect;
  varying vec2 uvHere;
  void main() {
    vec2 point = (uvHere - vec2(0.50, 0.55)) * vec2(clamp(aspect, 0.9, 2.4), 1.0);
    float halo = exp(-8.8 * dot(point, point));
    vec2 floorPoint = (uvHere - vec2(0.50, 0.16)) * vec2(2.4, 5.5);
    float floorLight = exp(-dot(floorPoint, floorPoint));
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    vec3 color = vec3(0.006, 0.008, 0.014)
      + halo * (vec3(0.012, 0.014, 0.020) + 0.045 * accent)
      + floorLight * vec3(0.008, 0.010, 0.014) + 0.0011 * grain;
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const surfaceVertex = /* glsl */ `
  varying vec3 localPoint;
  varying vec3 localNormal;
  void main() {
    localPoint = position;
    localNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const surfaceFragment = /* glsl */ `
  varying vec3 localPoint;
  varying vec3 localNormal;
  #ifdef ILLUSTRATED
    uniform vec3 viewDirection;
    uniform sampler2D frontMap;
    uniform sampler2D sideMap;
    uniform sampler2D backMap;
    uniform vec4 frontBounds;
    uniform vec4 sideBounds;
    uniform vec4 backBounds;
    vec2 atlasUV(vec2 point, vec4 bounds) {
      return clamp((point - bounds.xy) / (bounds.zw - bounds.xy), 0.0, 1.0);
    }
    vec3 projectionWeights(vec3 normal, vec3 direction) {
      vec3 facing = vec3(max(normal.z, 0.0), abs(normal.x), max(-normal.z, 0.0));
      vec2 horizontal = normalize(direction.xz);
      vec3 cameraFacing = vec3(max(horizontal.y, 0.0), abs(horizontal.x), max(-horizontal.y, 0.0));
      // Whole-view dominance keeps the same eyes and outlines on a single
      // surface as the camera nears a source angle. Normals only soften the transition.
      vec3 weights = pow(cameraFacing, vec3(9.0)) * (0.77 + 0.23 * facing);
      return weights / dot(weights, vec3(1.0));
    }
  #else
    uniform vec3 matte;
  #endif
  void main() {
    vec3 n = normalize(localNormal);
    float key = dot(n, vec3(-0.46, 0.74, 0.49));
    float fill = max(dot(n, vec3(0.71, 0.19, -0.68)), 0.0);
    #ifdef ILLUSTRATED
      vec3 w = projectionWeights(n, viewDirection);
      // Low-pass a stretched projection on grazing surfaces at in-between angles.
      // Exact comparison views keep the source linework.
      float blend = smoothstep(0.03, 0.42, min(abs(viewDirection.x), abs(viewDirection.z)));
      vec2 grazing = 1.0 - abs(n.xz);
      vec2 bias = 4.5 * blend * grazing * grazing;
      vec3 front = texture2D(frontMap, atlasUV(localPoint.xy, frontBounds), bias.y).rgb;
      vec3 side = texture2D(sideMap, atlasUV(vec2(-localPoint.z, localPoint.y), sideBounds), bias.x).rgb;
      vec3 back = texture2D(backMap, atlasUV(vec2(-localPoint.x, localPoint.y), backBounds), bias.y).rgb;
      vec3 color = (w.x * front + w.y * side + w.z * back)
        * (0.94 + 0.093 * key + 0.025 * fill + 0.018 * max(n.y, 0.0));
    #else
      float diffuse = 0.31 + 0.62 * max(key, 0.0) + 0.24 * fill + 0.11 * max(n.y, 0.0);
      vec3 color = matte * diffuse;
    #endif
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const shadowVertex = /* glsl */ `
  varying vec2 uvHere;
  void main() {
    uvHere = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const shadowFragment = /* glsl */ `
  varying vec2 uvHere;
  void main() {
    vec2 delta = 2.0 * uvHere - 1.0;
    float radius2 = dot(delta, delta);
    float opacity = (0.38 * exp(-9.0 * radius2) + 0.21 * exp(-3.9 * radius2))
      * (1.0 - smoothstep(0.50, 1.0, radius2));
    gl_FragColor = vec4(0.0, 0.0, 0.0, opacity);
  }
`;

function showAngle(angle) {
  stage.dataset.angle = angle;
  for (const button of angleButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.angle === angle));
  }
}

function createTurntable() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    return null;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 32);
  const distance = 8;
  const minZoom = 0.74;
  const maxZoom = 3.5;
  camera.position.copy(angleDirections['three-quarter']).multiplyScalar(distance);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.rotateSpeed = 0.77;
  controls.zoomSpeed = 0.83;
  controls.minZoom = minZoom;
  controls.maxZoom = maxZoom;
  controls.minPolarAngle = 0.23;
  controls.maxPolarAngle = Math.PI * 0.64;
  controls.autoRotateSpeed = 0.96;
  if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;

  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: quadVertex,
    fragmentShader: backdropFragment,
    uniforms: { accent: { value: new THREE.Color() }, aspect: { value: 1 } },
    depthTest: false,
    depthWrite: false,
  }));
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -10;
  scene.add(backdrop);

  const viewDirection = new THREE.Vector3().copy(angleDirections['three-quarter']);
  const illustrated = new THREE.ShaderMaterial({
    defines: { ILLUSTRATED: 1 },
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    uniforms: {
      viewDirection: { value: viewDirection },
      frontMap: { value: null }, sideMap: { value: null }, backMap: { value: null },
      frontBounds: { value: new THREE.Vector4() },
      sideBounds: { value: new THREE.Vector4() },
      backBounds: { value: new THREE.Vector4() },
    },
  });
  const clay = new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    uniforms: { matte: { value: new THREE.Color('#c9bab1') } },
  });
  const wireBase = new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    uniforms: { matte: { value: new THREE.Color('#253344') } },
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const wireMaterial = new THREE.MeshBasicMaterial({
    wireframe: true,
    transparent: true,
    opacity: 0.51,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(undefined, illustrated);
  const wire = new THREE.Mesh(mesh.geometry, wireMaterial);
  wire.renderOrder = 2;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: shadowVertex,
    fragmentShader: shadowFragment,
    transparent: true,
    depthWrite: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  scene.add(mesh, wire, shadow);

  const models = new Map();
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const nextDirection = new THREE.Vector3();
  const studioClay = new THREE.Color('#c9bab1');
  const studioWire = new THREE.Color('#c2e4ff');
  const spherical = new THREE.Spherical();
  let currentModel;
  let currentMode = 'illustrated';
  let assetError = false;
  let contextLost = false;
  let settingAngle = false;
  let frame = 0;
  let lastSpinTime = null;
  let width = 0;
  let height = 0;
  let pixelRatio = 0;

  function invalidate() {
    if (!frame && !contextLost) frame = requestAnimationFrame(render);
  }

  function render(time) {
    frame = 0;
    if (contextLost || !width || !height) return;
    if (controls.autoRotate) {
      controls.update(lastSpinTime === null ? 0 : Math.min(0.075, (time - lastSpinTime) * 0.001));
      lastSpinTime = time;
    }
    renderer.render(scene, camera);
    if (mesh.visible && stage.dataset.ready !== 'true') {
      stage.dataset.ready = 'true';
      status.textContent = '3D を表示中';
    }
    if (controls.autoRotate) invalidate();
  }

  function updateProjection() {
    const aspect = width && height ? width / height : 1;
    const halfHeight = currentModel
      ? Math.max(currentModel.height * 0.62, currentModel.span * 0.56 / aspect)
      : 2;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    backdrop.material.uniforms.aspect.value = aspect;
  }

  function resize() {
    const newWidth = canvas.clientWidth || stage.clientWidth;
    const newHeight = canvas.clientHeight || stage.clientHeight;
    const newRatio = Math.min(2, window.devicePixelRatio || 1);
    if (!newWidth || !newHeight || (newWidth === width && newHeight === height && newRatio === pixelRatio)) return;
    width = newWidth;
    height = newHeight;
    if (pixelRatio !== newRatio) {
      pixelRatio = newRatio;
      renderer.setPixelRatio(pixelRatio);
    }
    renderer.setSize(width, height, false);
    updateProjection();
    invalidate();
  }

  function loadTextures(model) {
    if (model.textureJob) return;
    model.textureJob = Promise.allSettled(model.views.map(({ src }) => loader.loadAsync(src).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = true; // The last source row is minY; shader UVs rise with local Y.
      texture.anisotropy = anisotropy;
      return texture;
    }))).then((results) => {
      if (results.every((result) => result.status === 'fulfilled')) {
        model.textures = results.map((result) => result.value);
      } else {
        for (const result of results) if (result.status === 'fulfilled') result.value.dispose();
        model.textureError = true;
      }
      if (currentModel === model) updateAppearance();
    });
  }

  function updateAppearance() {
    const model = currentModel;
    const textured = currentMode === 'illustrated';
    if (textured && model) loadTextures(model);
    const visible = Boolean(model && (!textured || model.textures));
    mesh.visible = shadow.visible = visible;
    wire.visible = visible && currentMode === 'wire';
    controls.enabled = Boolean(model) && !contextLost;
    spinButton.disabled = !visible || contextLost;
    for (const button of modeButtons) button.disabled = !controls.enabled;
    for (const button of angleButtons) button.disabled = contextLost;
    if (!visible && controls.autoRotate) setSpin(false);
    if (!visible || contextLost) stage.dataset.ready = 'false';
    if (contextLost) status.textContent = 'WebGL の接続が失われました。復旧を待っています。';
    else if (assetError) status.textContent = '3D データを読み込めませんでした。';
    else if (textured && model?.textureError) status.textContent = '投影用画像を読み込めませんでした。形状表示は利用できます。';
    else if (stage.dataset.ready !== 'true') status.textContent = '3D を読み込み中…';

    if (visible && textured) {
      const uniforms = illustrated.uniforms;
      [uniforms.frontMap.value, uniforms.sideMap.value, uniforms.backMap.value] = model.textures;
      uniforms.frontBounds.value.fromArray(model.views[0].bounds);
      uniforms.sideBounds.value.fromArray(model.views[1].bounds);
      uniforms.backBounds.value.fromArray(model.views[2].bounds);
      mesh.material = illustrated;
    } else if (visible) {
      mesh.material = currentMode === 'wire' ? wireBase : clay;
    }
    invalidate();
  }

  function modelFor(id, asset) {
    const cached = models.get(id);
    if (cached) return cached;

    const positions = packedArray(asset.positions, Float32Array);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(packedArray(asset.indices, Uint32Array), 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const extentY = max.y - min.y;
    const center = geometry.boundingBox.getCenter(new THREE.Vector3());
    const nearFloor = min.y + 0.08 * extentY;
    let footMinX = Infinity, footMaxX = -Infinity, footMinZ = Infinity, footMaxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i + 1] > nearFloor) continue;
      footMinX = Math.min(footMinX, positions[i]);
      footMaxX = Math.max(footMaxX, positions[i]);
      footMinZ = Math.min(footMinZ, positions[i + 2]);
      footMaxZ = Math.max(footMaxZ, positions[i + 2]);
    }
    const model = {
      geometry, center, views: asset.views,
      height: extentY, span: Math.hypot(max.x - min.x, max.z - min.z),
      shadowX: (footMinX + footMaxX) * 0.5, shadowY: min.y - 0.014, shadowZ: (footMinZ + footMaxZ) * 0.5,
      shadowWidth: Math.max(0.38, (footMaxX - footMinX) * 0.82 + 0.19),
      shadowDepth: Math.max(0.32, (footMaxZ - footMinZ) * 0.82 + 0.17),
    };
    models.set(id, model);
    return model;
  }

  function beginStudy(accent) {
    currentModel = undefined;
    assetError = false;
    stage.dataset.ready = 'false';
    const color = backdrop.material.uniforms.accent.value.set(accent);
    clay.uniforms.matte.value.copy(studioClay).lerp(color, 0.16);
    wireMaterial.color.copy(studioWire).lerp(color, 0.32);
    updateAppearance();
  }

  function useAsset(id, asset) {
    currentModel = modelFor(id, asset);
    mesh.geometry = wire.geometry = currentModel.geometry;
    shadow.position.set(currentModel.shadowX, currentModel.shadowY, currentModel.shadowZ);
    shadow.scale.set(currentModel.shadowWidth, currentModel.shadowDepth, 1);
    camera.position.sub(controls.target).add(currentModel.center);
    controls.target.copy(currentModel.center);
    camera.zoom = 1;
    updateProjection();
    controls.update(0);
    updateAppearance();
  }

  function setSpin(active) {
    controls.autoRotate = active;
    lastSpinTime = null;
    spinButton.setAttribute('aria-pressed', String(active));
    spinButton.textContent = active ? 'Ⅱ 停止' : '▶ 回転';
    if (active) showAngle('free');
    invalidate();
  }

  controls.addEventListener('start', () => {
    if (controls.autoRotate) setSpin(false);
  });
  controls.addEventListener('change', () => {
    nextDirection.copy(camera.position).sub(controls.target).normalize();
    if (nextDirection.distanceToSquared(viewDirection) > 1e-12) {
      viewDirection.copy(nextDirection);
      if (!settingAngle && stage.dataset.angle !== 'free') showAngle('free');
    }
    invalidate();
  });
  canvas.addEventListener('keydown', (event) => {
    if (!controls.enabled || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 0.23 : 0.095;
    let yaw = 0, pitch = 0, zoom = 0;
    switch (event.key) {
      case 'ArrowLeft': yaw = -step; break;
      case 'ArrowRight': yaw = step; break;
      case 'ArrowUp': pitch = -step; break;
      case 'ArrowDown': pitch = step; break;
      case '+': case '=': zoom = 1; break;
      case '-': case '_': zoom = -1; break;
      default: return;
    }
    event.preventDefault();
    if (zoom) {
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * (1.15 ** zoom), minZoom, maxZoom);
      camera.updateProjectionMatrix();
    } else {
      if (controls.autoRotate) setSpin(false);
      spherical.setFromVector3(nextDirection.copy(camera.position).sub(controls.target));
      spherical.theta += yaw;
      spherical.phi = THREE.MathUtils.clamp(spherical.phi + pitch, controls.minPolarAngle, controls.maxPolarAngle);
      camera.position.setFromSpherical(spherical).add(controls.target);
    }
    controls.update(0);
    invalidate();
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    setSpin(false);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    updateAppearance();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    updateAppearance();
  });

  canvas.hidden = false;
  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(canvas);
  sizeObserver.observe(stage);
  window.addEventListener('resize', resize);
  resize();
  updateAppearance();

  return {
    beginStudy,
    useAsset,
    assetFailed() {
      assetError = true;
      updateAppearance();
    },
    setMode(mode) {
      currentMode = mode;
      updateAppearance();
    },
    setAngle(angle) {
      setSpin(false);
      settingAngle = true;
      camera.position.copy(controls.target).addScaledVector(angleDirections[angle], distance);
      controls.update(0);
      settingAngle = false;
    },
    toggleSpin() { if (!contextLost) setSpin(!controls.autoRotate); },
  };
}

const turntable = createTurntable();
if (!turntable) {
  canvas.hidden = true;
  fallback.hidden = false;
  stage.dataset.ready = 'false';
  status.textContent = 'WebGL 2 を利用できないため、静止画を表示しています。';
  spinButton.disabled = true;
  for (const button of modeButtons) button.disabled = true;
  for (const button of angleButtons) button.disabled = false;
}
spinButton.setAttribute('aria-pressed', 'false');
spinButton.addEventListener('click', () => turntable?.toggleSpin());

function selectMode(mode) {
  stage.dataset.mode = mode;
  for (const button of modeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  turntable?.setMode(mode);
}

for (const button of modeButtons) {
  button.addEventListener('click', () => selectMode(button.dataset.mode));
}
for (const button of angleButtons) {
  button.addEventListener('click', () => {
    turntable?.setAngle(button.dataset.angle);
    showAngle(button.dataset.angle);
  });
}
selectMode('illustrated');
turntable?.setAngle('front');
showAngle('front');

let currentStudy;
let selection = 0;
let loadFailed = false;
const reference = byId('reference');
const referenceTitle = byId('reference-title');
const triangles = byId('triangles');
const metrics = byId('metrics');

function selectStudy(id) {
  if (!hasStudy(id) || (currentStudy === id && !loadFailed)) return;
  const request = ++selection;
  currentStudy = id;
  loadFailed = false;
  const study = studies[id];
  stage.dataset.study = id;
  stage.style.setProperty('--study-accent', study.accent);
  byId('title').textContent = study.title;
  byId('tag').textContent = study.tag;
  byId('credit').textContent = study.credit;
  byId('landmarks').textContent = study.landmarks;
  byId('source').href = study.source;
  reference.alt = `${study.title}の参照三面図`;
  reference.src = `references/${id}.webp`;
  if (referenceTitle) referenceTitle.textContent = `${study.title}の参照三面図`;
  for (const link of studyLinks) {
    if (link.dataset.study === id) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  triangles.textContent = '—';
  metrics.textContent = '';
  turntable?.beginStudy(study.accent);
  fetchAsset(id).then((asset) => {
    if (request !== selection) return;
    triangles.textContent = countFormat.format(asset.stats.triangles);
    const { iou } = asset.stats;
    if (iou?.length === 3 && iou.every(Number.isFinite)) {
      const [front, side, back] = iou.map((value) => percentFormat.format(value));
      metrics.textContent = `正面 ${front} ／ 側面 ${side} ／ 背面 ${back}`;
    }
    turntable?.useAsset(id, asset);
  }).catch(() => {
    if (request !== selection) return;
    loadFailed = true;
    turntable?.assetFailed();
  });
}

const firstStudy = Object.keys(studies)[0];
const studyFromHash = () => {
  const fragment = location.hash.slice(1);
  return hasStudy(fragment) ? fragment : firstStudy;
};
for (const link of studyLinks) {
  link.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const id = link.dataset.study;
    if (!hasStudy(id)) return;
    event.preventDefault();
    if (location.hash !== `#${id}`) history.pushState(null, '', `#${id}`);
    selectStudy(id);
  });
}
window.addEventListener('hashchange', () => selectStudy(studyFromHash()));
selectStudy(studyFromHash());
