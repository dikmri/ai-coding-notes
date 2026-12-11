import './viewer.js';
import studies from './references/studies.json';

const stage = document.getElementById('stage');
const reference = document.getElementById('reference');
const fallback = document.getElementById('fallback');
const cropped = document.getElementById('view-crop');
const caption = document.getElementById('reference-title');
const sheetLink = document.getElementById('sheet');
const download = document.getElementById('mesh-source');
const cropContext = cropped.getContext('2d');
const views = { front: [0, '正面'], side: [1, '左側面'], back: [2, '背面'] };

function updateReference() {
  const id = stage.dataset.study;
  const source = studies[id];
  if (!source) return;
  const imagePath = `references/${id}.webp`;
  const still = `checks/${id}.webp`;
  if (fallback.getAttribute('src') !== still) {
    fallback.src = still;
    fallback.alt = `${source.title}の3D模型の静止画`;
  }
  sheetLink.href = imagePath;
  download.href = `assets/${id}.js`;
  const view = views[stage.dataset.angle];
  if (!view || !cropContext || !reference.complete || !reference.naturalWidth || reference.currentSrc !== new URL(imagePath, location.href).href) {
    caption.textContent = '参照三面図';
    reference.hidden = false;
    cropped.hidden = true;
    return;
  }
  const { rect: [left, top, right, bottom], boundary } = source.views[view[0]];
  const width = right - left, height = bottom - top;
  cropped.width = width;
  cropped.height = height;
  cropContext.fillStyle = source.background === 'dark' ? '#000' : '#fff';
  cropContext.fillRect(0, 0, width, height);
  if (boundary) {
    const path = new Path2D();
    const cuts = [...(boundary.left ?? [[top, left], [bottom, left]]),
      ...(boundary.right ?? [[top, right], [bottom, right]]).toReversed()];
    for (const [y, x] of cuts) path.lineTo(x - left, y - top);
    path.closePath();
    cropContext.clip(path);
  }
  cropContext.drawImage(reference, left, top, width, height, 0, 0, width, height);
  caption.textContent = `参照画 / ${view[1]}`;
  cropped.setAttribute('aria-label', `${source.title}の参照画・${view[1]}`);
  reference.hidden = true;
  cropped.hidden = false;
}

reference.addEventListener('load', updateReference);
new MutationObserver(updateReference).observe(stage, {attributes:true, attributeFilter:['data-study','data-angle']});
for (const link of document.querySelectorAll('.tiles a')) {
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    document.getElementById('turntable').scrollIntoView({block:'start'});
  });
}
updateReference();
