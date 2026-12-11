import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createModel as lamp } from './models/lamp.js';
import { createModel as succulent } from './models/succulent.js';
import { createModel as lighthouse } from './models/lighthouse.js';
import { createModel as robot } from './models/robot.js';
import { createLampModel } from './forge/lamp.ts';
import { createSucculentModel } from './forge/succulent.ts';
import { createLighthouseModel } from './forge/lighthouse.ts';
import { createRobotModel } from './forge/robot.ts';

const objects = {
  lamp: { no: '01', category: 'MECHANISM', name: '関節ランプ', mood: 0x332c29, floor: 0x514039, finish: lamp, block: createLampModel,
    description: '朱色のシェードと二段アーム。台座は固定し、軸を中心にシェードが傾く。細い金属ばねと内側の反射板も別部品。' },
  succulent: { no: '02', category: 'BOTANICAL', name: 'エケベリア', mood: 0x263732, floor: 0x415b50, finish: succulent, block: createSucculentModel,
    description: '肉厚の葉を中心から何段も重ねたロゼット。葉先の赤み、土の小石、テラコッタの鉢を別々に造形した。' },
  lighthouse: { no: '03', category: 'ARCHITECTURE', name: '岬の灯台', mood: 0x2b3a48, floor: 0x42596b, finish: lighthouse, block: createLighthouseModel,
    description: '玄武岩の小島に立つ紅白の灯台。張り出した回廊、細い手すり、青緑の灯室。回転中は灯室のレンズも回る。' },
  robot: { no: '04', category: 'TOY', name: 'ブリキロボット', mood: 0x3a3426, floor: 0x62543a, finish: robot, block: createRobotModel,
    description: 'マスタード色の外装と紺の関節、丸いミント色の目。回転させると、短い腕と頭も関節からゆっくり動く。' },
};
const el = id => document.getElementById(id);
const stage = el('stage');
const canvas = el('canvas');
const play = el('play');
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const viewButtons = [...document.querySelectorAll('[data-view]')];
const links = [...document.querySelectorAll('[data-model]')];
const status = el('viewer-status');
const number = new Intl.NumberFormat('ja-JP');
const cache = new Map();
let id, mode = 'finished', renderer, scene, camera, orbit, floor, displayed;
let playing = false, pending = 0, elapsed = 0, lastTime;
let frameRadius, targetY;

function showUnavailable(message) {
  delete stage.dataset.ready;
  status.textContent = message;
  for (const button of [...modeButtons, ...viewButtons, play]) button.disabled = true;
}

function init() {
  try {
    renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  } catch {
    showUnavailable('WebGL を利用できないため、参照画を表示しています。');
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.23;
  scene = new T.Scene();
  camera = new T.PerspectiveCamera(34, 1, .05, 80);
  orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.minPolarAngle = .20;
  orbit.maxPolarAngle = Math.PI * .53;
  orbit.autoRotateSpeed = .75;
  orbit.addEventListener('change', requestRender);

  floor = new T.Mesh(new T.PlaneGeometry(140, 140), new T.MeshStandardMaterial({ roughness: .92 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.016;
  floor.receiveShadow = true;
  scene.add(floor, new T.HemisphereLight(0xfff4e4, 0x7894ab, 2.0));
  const key = new T.DirectionalLight(0xffe7ca, 3.25);
  key.position.set(-3.5, 7, 4.8);
  key.target.position.y = 1.1;
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: .1, far: 15 });
  key.shadow.normalBias = .022;
  const rim = new T.DirectionalLight(0xc4deff, 2.15);
  rim.position.set(4, 4, -4);
  scene.add(key, key.target, rim);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    setPlaying(false);
    showUnavailable('WebGL の描画が停止しました。再読み込みすると再試行できます。');
  });
  new ResizeObserver(resize).observe(stage);
  for (const button of [...modeButtons, ...viewButtons, play]) button.disabled = false;
  stage.dataset.ready = 'true';
  status.textContent = '';
}

function getModel(kind) {
  const key = `${id}/${kind}`;
  if (cache.has(key)) return cache.get(key);
  const item = objects[id];
  const model = kind === 'finished' ? item.finish(T) : { root: item.block({ textureSize: 256 }) };
  const bounds = new T.Box3().setFromObject(model.root);
  const center = bounds.getCenter(new T.Vector3());
  const holder = new T.Group();
  holder.add(model.root);
  model.root.position.x -= center.x;
  model.root.position.y -= bounds.min.y;
  model.root.position.z -= center.z;
  model.size = bounds.getSize(new T.Vector3());
  model.holder = holder;
  model.meshes = 0;
  model.triangles = 0;
  model.root.traverse(node => {
    if (!node.isMesh || !node.visible) return;
    node.castShadow = true;
    node.receiveShadow = true;
    const geometry = node.geometry;
    const instances = node.isInstancedMesh ? node.count : 1;
    model.meshes++;
    model.triangles += Math.floor((geometry.index?.count ?? geometry.attributes.position.count) / 3) * instances;
  });
  cache.set(key, model);
  return model;
}

function fitDistance() {
  const vfov = T.MathUtils.degToRad(camera.fov / 2);
  const hfov = Math.atan(Math.tan(vfov) * camera.aspect);
  return frameRadius / Math.sin(Math.min(vfov, hfov));
}

function resize() {
  if (!renderer || !frameRadius) return;
  const oldFit = fitDistance();
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  camera.position.sub(orbit.target).multiplyScalar(fitDistance() / oldFit).add(orbit.target);
  updateZoomLimits();
  orbit.update();
  requestRender();
}

function updateZoomLimits() {
  orbit.minDistance = fitDistance() * .38;
  orbit.maxDistance = fitDistance() * 2.65;
}

function view(name) {
  if (!orbit) return;
  const angle = name === 'rear' ? Math.PI : name === 'front' ? 0 : .63;
  const polar = name === 'reset' ? 1.30 : 1.47;
  orbit.target.set(0, targetY, 0);
  camera.position.setFromSphericalCoords(fitDistance(), polar, angle).add(orbit.target);
  orbit.update();
  requestRender();
}

function requestRender() {
  if (!pending && stage.dataset.ready) pending = requestAnimationFrame(render);
}

function render(time) {
  pending = 0;
  if (!stage.dataset.ready || !displayed) return;
  if (playing) {
    const delta = lastTime === undefined ? 0 : Math.min(.05, (time - lastTime) / 1000);
    lastTime = time;
    elapsed += delta;
    displayed.animate?.(elapsed);
    orbit.update(delta);
  }
  renderer.render(scene, camera);
  if (playing) requestRender();
}

function setPlaying(value) {
  playing = value;
  lastTime = undefined;
  if (orbit) orbit.autoRotate = value;
  play.setAttribute('aria-pressed', String(value));
  play.textContent = value ? 'Ⅱ 停止' : '▶ 回転';
  requestRender();
}

function showMode(kind) {
  mode = kind;
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  el('phase-label').textContent = mode === 'finished' ? '仕上げ版' : '初期形状 / BLOCKOUT';
  if (!stage.dataset.ready) return;
  if (displayed) scene.remove(displayed.holder);
  displayed = getModel(mode);
  displayed.animate?.(elapsed);
  scene.add(displayed.holder);
  el('mesh-count').textContent = number.format(displayed.meshes);
  el('triangle-count').textContent = number.format(displayed.triangles);
  requestRender();
}

function selectModel(next) {
  if (id === next) return;
  id = next;
  const item = objects[id];
  stage.dataset.exhibit = id;
  for (const link of links) {
    if (link.dataset.model === id) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  el('catalog-id').textContent = `PLATE ${item.no} / ${item.category}`;
  el('serial').textContent = item.no;
  el('object-title').textContent = item.name;
  el('object-description').textContent = item.description;
  for (const img of [el('reference'), el('fallback')]) {
    img.src = `references/${id}.svg`;
    img.alt = `${item.name}の参照画`;
  }
  el('source-link').href = `models/${id}.js`;
  el('spec-link').href = `forge/${id}.json`;
  el('factory-link').href = `forge/${id}.ts`;
  if (!stage.dataset.ready) return;
  scene.background = new T.Color(item.mood);
  scene.fog = new T.FogExp2(item.mood, .045);
  floor.material.color.setHex(item.floor);
  const { x, y, z } = getModel('finished').size;
  targetY = y / 2;
  frameRadius = Math.max(y * .60, Math.hypot(x, z) * .48);
  setPlaying(false);
  elapsed = 0;
  resize();
  view('reset');
  showMode(mode);
}

function fromHash() {
  const key = location.hash.slice(1);
  if (Object.hasOwn(objects, key)) selectModel(key);
  else if (!id || key === '') selectModel('lamp');
}
for (const button of modeButtons) button.addEventListener('click', () => showMode(button.dataset.mode));
for (const button of viewButtons) button.addEventListener('click', () => {
  setPlaying(false);
  if (button.dataset.view === 'reset') {
    elapsed = 0;
    displayed?.animate?.(0);
  }
  view(button.dataset.view);
});
play.addEventListener('click', () => setPlaying(!playing));
canvas.addEventListener('keydown', event => {
  if (!orbit || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', '0'].includes(event.key)) return;
  event.preventDefault();
  setPlaying(false);
  if (event.key === '0') { view('reset'); return; }
  const offset = camera.position.clone().sub(orbit.target);
  const spherical = new T.Spherical().setFromVector3(offset);
  if (event.key === 'ArrowLeft') spherical.theta -= .13;
  if (event.key === 'ArrowRight') spherical.theta += .13;
  if (event.key === 'ArrowUp') spherical.phi -= .11;
  if (event.key === 'ArrowDown') spherical.phi += .11;
  if (event.key === '+' || event.key === '=') spherical.radius *= .9;
  if (event.key === '-') spherical.radius /= .9;
  spherical.phi = T.MathUtils.clamp(spherical.phi, orbit.minPolarAngle, orbit.maxPolarAngle);
  spherical.radius = T.MathUtils.clamp(spherical.radius, orbit.minDistance, orbit.maxDistance);
  camera.position.setFromSpherical(spherical).add(orbit.target);
  orbit.update();
  requestRender();
});
window.addEventListener('hashchange', fromHash);
init();
fromHash();
