import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCharacter } from './models/body.js';
import { grounded } from './models/grounded.js';
import { stylized } from './models/stylized.js';
import { createAnatomyModel } from './forge/anatomy.ts';

const ids = ['ren', 'noa', 'isaac', 'kai', 'sana', 'jo', 'yui', 'mio', 'ruru', 'lumi'];
const roster = { ...grounded, ...stylized };
const themes = {
  real: {label:'REALISTIC STUDIES', bg:0x302b2c, floor:0x514448, inspect:'横顔で鼻筋・あご・後頭部。拡大すると、まぶたや髪の生え際の近似が分かる。'},
  graphic: {label:'GRAPHIC FORMS', bg:0x252f38, floor:0x3a5260, inspect:'顔の面の省略、衣装の外形、脇と背中に回り込むディテールに注目。'},
  anime: {label:'ANIME SCULPTS', bg:0x333047, floor:0x504568, inspect:'正面では目と前髪、横顔では目の面と頬の接続。髪の束は裏側からも見られる。'},
  chibi: {label:'MOE / CHIBI', bg:0x3c3140, floor:0x654d67, inspect:'大きな頭、小さな胴、帽子や耳の誇張。頭身の値に帽子・耳は含めない。'},
};
const baseline = {name:'公式8頭身素体', latin:'8 HU / IMG2THREEJS', heads:8, group:'graphic'};
const el = id => document.getElementById(id);
const stage = el('stage'), canvas = el('canvas'), spinButton = el('spin'), compareButton = el('compare');
const selector = el('compare-with'), status = el('status');
const frameButtons = [...document.querySelectorAll('[data-frame]')];
const angleButtons = [...document.querySelectorAll('[data-angle]')];
const filterButtons = [...document.querySelectorAll('[data-filter]')];
const controls = [...frameButtons, ...angleButtons, spinButton, compareButton];
const number = new Intl.NumberFormat('ja-JP');
const mobile = matchMedia('(max-width:570px)');
const reducedMotion = matchMedia('(prefers-reduced-motion:reduce)');
const cache = new Map();
const offset = new T.Vector3();
const norm = new T.Vector3();
let current, counterpart = 'lumi', framing = 'body', filter = 'all', dual = false, spin = false;
let renderer, orbit, primary, secondary, pending = 0, time = 0, previousTime;

function buildRoster() {
  const grid = el('roster');
  return ids.map((id, index) => {
    const data = roster[id];
    const link = document.createElement('a');
    link.className = 'card';
    link.dataset.id = id;
    link.href = `#${id}`;
    const image = document.createElement('img');
    image.src = `images/${id}.webp`;
    image.alt = '';
    image.loading = 'lazy';
    image.width = 320; image.height = 400;
    const tag = document.createElement('div');
    const n = document.createElement('span');
    n.className = 'number';
    n.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('strong'); name.textContent = data.name;
    const style = document.createElement('small'); style.textContent = `${data.style} · ${data.heads}頭身`;
    tag.append(n,name,style);
    link.append(image,tag);
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      el('workbench').scrollIntoView({behavior: reducedMotion.matches ? 'instant' : 'smooth', block:'start'});
    });
    grid.append(link);
    return link;
  });
}
const cards = buildRoster();

function sceneSlot() {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, .025, 90);
  const ground = new T.Mesh(new T.PlaneGeometry(140, 140), new T.MeshStandardMaterial({roughness: .94}));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.115;
  ground.receiveShadow = true;
  const plinth = new T.Mesh(new T.CylinderGeometry(1.04,1.10,.11,72), new T.MeshStandardMaterial({roughness: .62,metalness:.08}));
  plinth.position.y = -.057;
  plinth.receiveShadow = true;
  const sky = new T.HemisphereLight(0xffeee0, 0xa2a9bd, 1.73);
  const key = new T.DirectionalLight(0xffe9cd, 2.75);
  key.position.set(-3.2,6,5);
  key.target.position.set(0,1.7,0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-3.2,right:3.2,top:3.7,bottom:-3.1,near:.1,far:16});
  key.shadow.normalBias = .013;
  key.shadow.bias = -.0003;
  const fill = new T.DirectionalLight(0xccddff, .82);
  fill.position.set(3.8,2.2,4.2);
  const rim = new T.DirectionalLight(0xb4ceff, 1.85);
  rim.position.set(2.5,4,-3);
  scene.add(ground,plinth,sky,key,key.target,fill,rim);
  return {scene,camera,ground,plinth,target:new T.Vector3(),fit:1,rect:[0,0,1,1], model:null};
}

function unavailable(message) {
  delete stage.dataset.ready;
  status.textContent = message;
  for (const control of [...controls,selector]) control.disabled = true;
}

function init() {
  try {
    renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference:'low-power'});
  } catch {
    unavailable('WebGL が使えないため、静止画を表示しています。');
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.10;
  renderer.setScissorTest(true);
  primary = sceneSlot(); secondary = sceneSlot();
  orbit = new OrbitControls(primary.camera,canvas);
  orbit.enablePan = false;
  orbit.minPolarAngle = .11;
  orbit.maxPolarAngle = Math.PI*.63;
  orbit.autoRotateSpeed = .8;
  orbit.addEventListener('change',requestRender);
  stage.dataset.ready = 'true';
  for (const control of controls) control.disabled = false;
  canvas.addEventListener('webglcontextlost',event => {
    event.preventDefault();
    setSpin(false);
    unavailable('3D描画が停止しました。ページの再読み込みで再試行できます。');
  });
  new ResizeObserver(layout).observe(stage);
}

function getModel(id) {
  if (cache.has(id)) return cache.get(id);
  const model = id === 'anatomy' ? {root:createAnatomyModel({textureSize:256})} : createCharacter(T,{id,...roster[id]});
  const bounds = new T.Box3().setFromObject(model.root);
  const center = bounds.getCenter(new T.Vector3());
  model.size = bounds.getSize(new T.Vector3());
  model.root.position.x -= center.x;
  model.root.position.y -= bounds.min.y;
  model.root.position.z -= center.z;
  if (id === 'anatomy') {
    model.headUnit = model.size.y / 8;
    model.faceCenter = [0, model.size.y - model.headUnit*.52, 0];
  } else {
    const [x,y,z] = model.faceCenter;
    model.faceCenter = [x-center.x,y-bounds.min.y,z-center.z];
  }
  model.triangles = 0;
  model.root.traverse(node => {
    if (!node.isMesh || !node.visible) return;
    node.castShadow = true;
    node.receiveShadow = true;
    const geom = node.geometry;
    model.triangles += Math.floor((geom.index?.count ?? geom.attributes.position.count) / 3) * (node.isInstancedMesh ? node.count : 1);
  });
  cache.set(id,model);
  return model;
}

function clearSlot(view) {
  if (view.model) view.scene.remove(view.model.root);
  view.model = null;
}

function loadSlot(view,id) {
  const data = roster[id] ?? baseline;
  const style = themes[data.group];
  view.model = getModel(id);
  view.scene.add(view.model.root);
  view.scene.background = new T.Color(style.bg);
  view.ground.material.color.setHex(style.floor);
  if (data.accent) {
    const tint = new T.Color(data.accent);
    view.scene.background.lerp(tint,.038);
    view.ground.material.color.lerp(tint,.03);
  }
  view.scene.fog = new T.FogExp2(view.scene.background,.048);
  view.plinth.material.color.setHex(style.floor).multiplyScalar(.64);
}

function shapeFrame(view) {
  const {model,camera,rect} = view;
  if (!model) return;
  camera.aspect = rect[2] / rect[3];
  camera.updateProjectionMatrix();
  const {x,y,z} = model.size;
  const face = framing === 'face';
  if (face) view.target.fromArray(model.faceCenter);
  else view.target.set(0,y*.51,0);
  const r = face ? model.headUnit*.65 : Math.max(y*.584, Math.hypot(x,z)*.52);
  const vfov = T.MathUtils.degToRad(camera.fov/2);
  const hfov = Math.atan(Math.tan(vfov)*camera.aspect);
  view.fit = r / Math.sin(Math.min(vfov,hfov));
}

function placeOrbit(direction,zoom) {
  orbit.target.copy(primary.target);
  primary.camera.position.copy(direction).multiplyScalar(primary.fit*zoom).add(primary.target);
  orbit.minDistance = primary.fit*.42;
  orbit.maxDistance = primary.fit*3;
  orbit.update(0);
}

function layout(resetZoom = false) {
  if (!stage.dataset.ready || !primary.model) return;
  const {clientWidth:w,clientHeight:h} = stage;
  if (!w || !h) return;
  offset.copy(primary.camera.position).sub(orbit.target);
  const oldZoom = offset.length()/primary.fit;
  if (oldZoom < .001) offset.set(.43,.08,1);
  offset.normalize();
  renderer.setSize(w,h,false);
  if (!dual) primary.rect = [0,0,w,h];
  else if (mobile.matches) {
    const half = Math.floor(h/2);
    primary.rect = [0,half,w,h-half]; secondary.rect = [0,0,w,half];
  } else {
    const half = Math.floor(w/2);
    primary.rect = [0,0,half,h]; secondary.rect = [half,0,w-half,h];
  }
  shapeFrame(primary);
  if (dual) shapeFrame(secondary);
  placeOrbit(offset,resetZoom === true || oldZoom < .001 ? 1 : oldZoom);
  requestRender();
}

function draw(view) {
  renderer.setViewport(...view.rect);
  renderer.setScissor(...view.rect);
  renderer.render(view.scene,view.camera);
}

function requestRender() {
  if (!pending && stage.dataset.ready) pending = requestAnimationFrame(render);
}

function render(at) {
  pending = 0;
  if (!stage.dataset.ready || !primary.model) return;
  if (spin) {
    const delta = previousTime === undefined ? 0 : Math.min(.05,(at-previousTime)/1000);
    previousTime = at;
    time += delta;
    primary.model.pose?.(time);
    if (dual) secondary.model.pose?.(time);
    orbit.update(delta);
  }
  draw(primary);
  if (dual) {
    norm.copy(primary.camera.position).sub(orbit.target).multiplyScalar(secondary.fit/primary.fit);
    secondary.camera.position.copy(secondary.target).add(norm);
    secondary.camera.lookAt(secondary.target);
    draw(secondary);
  }
  if (spin) requestRender();
}

function setSpin(value) {
  spin = value;
  previousTime = undefined;
  if (orbit) orbit.autoRotate = value;
  spinButton.textContent = value ? 'Ⅱ 停止' : '▶ 回転';
  spinButton.setAttribute('aria-pressed',String(value));
  requestRender();
}

function angle(name) {
  setSpin(false);
  const views = {front:0, side:Math.PI/2, back:Math.PI, reset:.47};
  const phi = name === 'reset' && framing === 'body' ? 1.46 : Math.PI/2;
  norm.setFromSphericalCoords(1,phi,views[name]);
  offset.copy(primary.camera.position).sub(orbit.target);
  placeOrbit(norm,name === 'reset' ? 1 : offset.length()/primary.fit);
  if (name === 'reset') {
    time = 0;
    primary.model.pose?.(0);
    if (dual) secondary.model.pose?.(0);
  }
  requestRender();
}

function updateOptions() {
  const items = [...ids.filter(id => id!==current),'anatomy'];
  if (counterpart === current) counterpart = current === 'lumi' ? 'ren' : 'lumi';
  selector.replaceChildren(...items.map(id => {
    const option = document.createElement('option');
    option.value = id; option.textContent = (roster[id] ?? baseline).name;
    return option;
  }));
  selector.value = counterpart;
}

function updateDual() {
  if (!stage.dataset.ready) return;
  clearSlot(secondary);
  if (dual) {
    stage.dataset.duo = 'true';
    loadSlot(secondary,counterpart);
    el('stage-b').textContent = `B / ${(roster[counterpart] ?? baseline).latin.toUpperCase()}`;
  } else delete stage.dataset.duo;
  el('stage-b').hidden = !dual;
  compareButton.setAttribute('aria-pressed',String(dual));
  compareButton.textContent = dual ? '− 比較を閉じる' : '＋ 2体を比較';
  selector.disabled = !dual;
  layout();
}

function applyFilter(key) {
  filter = key;
  for (const button of filterButtons) button.setAttribute('aria-pressed',String(button.dataset.filter === key));
  for (const link of cards) link.hidden = key !== 'all' && roster[link.dataset.id].group !== key;
}

function select(id) {
  if (current === id) return;
  current = id;
  const data = roster[id];
  const theme = themes[data.group];
  stage.dataset.character = id;
  el('stage-a').textContent = `A / ${data.latin.toUpperCase()}`;
  el('plate-idx').textContent = `${String(ids.indexOf(id)+1).padStart(2,'0')} / ${theme.label}`;
  el('character-name').textContent = data.name;
  el('latin').textContent = data.latin.toUpperCase();
  el('description').textContent = data.description;
  el('heads').textContent = String(data.heads);
  el('look-note').textContent = theme.inspect;
  el('fallback').src = `images/${id}.webp`;
  el('fallback').alt = `${data.name}の3Dプレビュー画像`;
  if (filter!=='all' && data.group!==filter) applyFilter('all');
  for (const card of cards) {
    if (card.dataset.id === id) card.setAttribute('aria-current','true');
    else card.removeAttribute('aria-current');
  }
  updateOptions();
  if (!stage.dataset.ready) return;
  setSpin(false);
  clearSlot(primary); clearSlot(secondary);
  loadSlot(primary,id);
  el('triangles').textContent = number.format(primary.model.triangles);
  time = 0;
  primary.model.pose?.(0);
  updateDual();
  layout(true);
  angle('reset');
}

function fromHash() {
  const id = location.hash.slice(1);
  if (ids.includes(id)) select(id);
  else if (!current || !id) select('ren');
}

for (const button of frameButtons) button.addEventListener('click',() => {
  framing = button.dataset.frame;
  stage.dataset.frame = framing;
  for (const candidate of frameButtons) candidate.setAttribute('aria-pressed',String(candidate === button));
  layout(true);
});
for (const button of angleButtons) button.addEventListener('click',() => angle(button.dataset.angle));
for (const button of filterButtons) button.addEventListener('click',() => {
  applyFilter(button.dataset.filter);
  if (filter !== 'all' && roster[current].group !== filter) location.hash = ids.find(id => roster[id].group === filter);
});
spinButton.addEventListener('click',() => setSpin(!spin));
compareButton.addEventListener('click',() => {dual = !dual; updateDual();});
selector.addEventListener('change',() => {counterpart = selector.value; updateDual();});
canvas.addEventListener('keydown',event => {
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','0'].includes(event.key)) return;
  event.preventDefault();
  setSpin(false);
  if (event.key === '0') {angle('reset'); return;}
  offset.copy(primary.camera.position).sub(orbit.target);
  const s = new T.Spherical().setFromVector3(offset);
  if (event.key==='ArrowLeft') s.theta -= .14;
  if (event.key==='ArrowRight') s.theta += .14;
  if (event.key==='ArrowUp') s.phi -= .11;
  if (event.key==='ArrowDown') s.phi += .11;
  if (event.key==='+' || event.key==='=') s.radius *= .89;
  if (event.key==='-') s.radius /= .89;
  s.phi = T.MathUtils.clamp(s.phi,orbit.minPolarAngle,orbit.maxPolarAngle);
  s.radius = T.MathUtils.clamp(s.radius,orbit.minDistance,orbit.maxDistance);
  primary.camera.position.setFromSpherical(s).add(orbit.target);
  orbit.update(0);
  requestRender();
});
window.addEventListener('hashchange',fromHash);
init();
fromHash();
