import { cancelMotionFrame, scheduleMotionFrame } from './animations.js';
import { getBackgroundTexture } from './app-background.js';

const KEY = 'fctGlassOptics';
const CHOICES = ['standard', 'enhanced', 'auto'];
const SVG = 'http://www.w3.org/2000/svg';
const MAP_ASPECT = { nav: 5.5, compact: 1, switch: 2.6, railWide: 5, railTall: .27 };
const BASE_SCALE = .23;
const surfaces = new Map();
const maps = new Map();
const pressSources = new WeakMap();

let previousMode;
let supportProbe;
let svg;
let frames;
let photos = [];
let resizeObserver;
let mutationObserver;
let listeners;
let photoDirty;
let photoMoving;
let layoutDirty;
let modal;

function svgElement(name, attributes) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function makeMap(size, shade) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [red, green] = shade((x + .5) / size, (y + .5) / size);
      const index = (y * size + x) * 4;
      image.data[index] = red;
      image.data[index + 1] = green;
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function roundedMap(profile) {
  if (maps.has(profile)) return maps.get(profile);
  const aspect = MAP_ASPECT[profile];
  const width = Math.max(1, aspect);
  const height = Math.max(1, 1 / aspect);
  const radius = .36;
  const map = makeMap(96, (x, y) => {
    const px = (x - .5) * width;
    const py = (y - .5) * height;
    const qx = Math.abs(px) - (width / 2 - radius);
    const qy = Math.abs(py) - (height / 2 - radius);
    const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const distance = corner + Math.min(Math.max(qx, qy), 0) - radius;
    const rim = Math.max(0, 1 - Math.abs(distance) / .33);
    const strength = .46 * rim * rim * (3 - 2 * rim);
    const nx = corner ? Math.max(qx, 0) / corner : Number(qx >= qy);
    const ny = corner ? Math.max(qy, 0) / corner : Number(qy > qx);
    // Pull samples toward the lens center to enlarge the image near the rim.
    return [128 - 255 * Math.sign(px) * nx * strength / width,
      128 - 255 * Math.sign(py) * ny * strength / height];
  });
  maps.set(profile, map);
  return map;
}

async function canDisplaceTexture() {
  if (typeof ResizeObserver !== 'function' || !window.CSS?.supports?.('filter', 'url("#figure-optics-probe")')) return false;
  try {
    const map = makeMap(2, () => [255, 128]);
    if (!map) return false;
    // This is a synthetic 32×12 image, independent of app DOM and user photos.
    const source = `<svg xmlns="${SVG}" width="32" height="12"><defs><filter id="shift" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB"><feImage href="${map}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map"/><feDisplacementMap in="SourceGraphic" in2="map" scale=".25" xChannelSelector="R" yChannelSelector="G"/></filter></defs><g filter="url(#shift)"><rect width="16" height="12" fill="red"/><rect x="16" width="16" height="12" fill="blue"/></g></svg>`;
    const image = new Image();
    image.src = 'data:image/svg+xml,' + encodeURIComponent(source);
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 12;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(7, 6, 7, 1).data;
    return pixels[0] > 200 && pixels[2] < 40 && pixels[24] < 40 && pixels[26] > 200;
  } catch {
    return false;
  }
}

function mountSurface(surface) {
  if (surface.layer) return;
  const id = `figure-optics-${surface.index}`;
  const filter = svgElement('filter', {
    id, x: '-.06', y: '-.06', width: '1.12', height: '1.12',
    'color-interpolation-filters': 'sRGB', primitiveUnits: 'objectBoundingBox'
  });
  surface.map = svgElement('feImage', {
    x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: 'none', result: 'map'
  });
  surface.displacement = svgElement('feDisplacementMap', {
    in: 'SourceGraphic', in2: 'map', scale: BASE_SCALE, xChannelSelector: 'R', yChannelSelector: 'G'
  });
  filter.append(surface.map, surface.displacement);
  svg.append(filter);
  surface.filter = filter;
  surface.profile = null;
  surface.lastScale = BASE_SCALE;

  const layer = document.createElement('span');
  layer.className = 'glass-optics-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  layer.style.setProperty('--optics-filter', `url("#${id}")`);
  const sample = document.createElement('span');
  sample.className = 'glass-optics-sample';
  surface.images = [0, 1].map(() => {
    const node = document.createElement('span');
    node.className = 'glass-optics-photo';
    sample.append(node);
    return node;
  });
  layer.append(sample);
  surface.element.prepend(layer);
  surface.element.dataset.glassOpticsMounted = '';
  surface.layer = layer;
}

function unmountSurface(surface) {
  if (!surface.layer) return;
  surface.layer.remove();
  surface.filter.remove();
  delete surface.element.dataset.glassOpticsMounted;
  surface.presses.clear();
  Object.assign(surface, { layer: null, filter: null, map: null, displacement: null, images: null });
}

function syncPhotos() {
  photoMoving = frames.some(frame => frame.getAnimations?.().some(animation => animation.playState === 'running' || animation.pending));
  photos = frames.map(frame => ({
    texture: getBackgroundTexture(frame),
    image: frame.style.backgroundImage,
    opacity: getComputedStyle(frame).opacity,
    order: frame.style.zIndex || '0'
  }));
}

function readSurface(surface, measuring) {
  if (!measuring && !surface.dirty) return;
  surface.dirty = false;
  if (surface.nextGeometry) {
    surface.geometry = surface.nextGeometry;
    surface.nextGeometry = null;
    return;
  }
  const box = surface.element.getBoundingClientRect();
  const { clientLeft, clientTop, clientWidth, clientHeight, offsetWidth, offsetHeight } = surface.element;
  if (!clientWidth || !clientHeight || !box.width || !box.height) {
    surface.geometry = null;
    return;
  }
  // Padding-box origin and the existing spring scale, without computing new physics.
  const sx = box.width / offsetWidth;
  const sy = box.height / offsetHeight;
  const profile = surface.kind === 'rail' ? (clientWidth > clientHeight ? 'railWide' : 'railTall') : surface.kind;
  surface.geometry = { x: box.left + clientLeft * sx, y: box.top + clientTop * sy, sx, sy, profile };
}

function paintSurface(surface, frameBox, anchor, updatePhoto, changed) {
  if (!surface.geometry || !photos.some(photo => photo.texture)) {
    unmountSurface(surface);
    return;
  }
  const mounted = Boolean(surface.layer);
  mountSurface(surface);
  const { x, y, sx, sy, profile } = surface.geometry;
  if (profile !== surface.profile) {
    surface.map.setAttribute('href', roundedMap(profile));
    surface.profile = profile;
  }
  const pressure = Math.max(0, ...surface.presses.values());
  const energy = Math.max(surface.stretch, pressure);
  const scale = +(BASE_SCALE + surface.stretch * .075 + pressure * .06).toFixed(3);
  if (surface.lastScale !== scale) {
    surface.displacement.setAttribute('scale', scale);
    surface.layer.style.setProperty('--optics-energy', energy.toFixed(2));
    surface.lastScale = scale;
  }

  for (const [index, photo] of photos.entries()) {
    const tile = surface.images[index];
    const newImage = tile.style.backgroundImage !== photo.image;
    if (!mounted || updatePhoto) {
      tile.style.opacity = photo.opacity;
      tile.style.zIndex = photo.order;
      if (newImage) tile.style.backgroundImage = photo.image;
    }
    const image = photo.texture;
    if (!image || (mounted && !changed && !newImage)) continue;
    const cover = Math.max(frameBox.width / image.width, frameBox.height / image.height);
    const width = image.width * cover;
    const height = image.height * cover;
    tile.style.backgroundSize = `${(width / sx).toFixed(2)}px ${(height / sy).toFixed(2)}px`;
    tile.style.backgroundPosition = `${((frameBox.left + (frameBox.width - width) * anchor[0] - x) / sx).toFixed(2)}px ${((frameBox.top + (frameBox.height - height) * anchor[1] - y) / sy).toFixed(2)}px`;
  }
}

let backgroundGeometry;
function paintOptics() {
  if (!svg) return false;
  const updatePhoto = photoDirty || photoMoving;
  if (updatePhoto) syncPhotos();
  photoDirty = false;
  // FLIP owns the rail's geometry and invalidates it when the pose changes.
  const modalMoving = Boolean(modal?.dataset.motionPhase && !modal.hasAttribute('data-shared-flight'));
  const needed = [];
  for (const surface of surfaces.values()) {
    const measuring = layoutDirty || (modalMoving && modal?.contains(surface.element));
    const changed = measuring || surface.dirty;
    readSurface(surface, measuring);
    if (changed || updatePhoto || surface.pressDirty) needed.push({ surface, changed });
    surface.pressDirty = false;
  }
  if (needed.length) {
    if (!backgroundGeometry || layoutDirty || updatePhoto) {
      const frameBox = frames[0].getBoundingClientRect();
      const position = getComputedStyle(frames[0]).backgroundPosition.split(' ');
      const anchor = [0, 1].map(index => position[index]?.endsWith('%') ? parseFloat(position[index]) / 100 : .5);
      backgroundGeometry = { frameBox, anchor };
    }
    const { frameBox, anchor } = backgroundGeometry;
    for (const { surface, changed } of needed) paintSurface(surface, frameBox, anchor, updatePhoto, changed);
  }
  layoutDirty = false;
  return photoMoving || modalMoving;
}

function startOptics() {
  if (svg) return;
  frames = [...document.querySelectorAll('.background-frame')];
  if (frames.length !== 2) return;
  const sidebar = document.getElementById('appSidebar');
  modal = document.getElementById('modalOverlay');
  svg = svgElement('svg', { width: 0, height: 0, 'aria-hidden': 'true', focusable: 'false', class: 'glass-optics-definitions' });
  document.body.append(svg);
  listeners = new AbortController();
  const layoutChanged = () => {
    layoutDirty = true;
    scheduleMotionFrame(paintOptics, true);
  };
  const options = { passive: true, signal: listeners.signal };
  window.addEventListener('resize', layoutChanged, options);
  window.addEventListener('fct:language-change', layoutChanged, options);
  document.addEventListener('scroll', event => {
    if (event.target instanceof Element) invalidateOpticsWithin(event.target);
  }, { ...options, capture: true });
  // Width changes already notify the observer. Polling a paused width transition
  // would keep the frame scheduler alive even while its geometry is constant.
  resizeObserver = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const surface = surfaces.get(target);
      if (surface) surface.dirty = true;
      else if (target === sidebar) layoutDirty = true;
      else invalidateOpticsWithin(target);
    }
    scheduleMotionFrame(paintOptics, true);
  });
  document.querySelectorAll('[data-glass-lens]').forEach((element, index) => {
    surfaces.set(element, { element, kind: element.dataset.glassLens, index, stretch: 0, presses: new Map(), dirty: true });
    resizeObserver.observe(element);
    // Header collapse can move a scrollport with no change to the lens size.
    const scrollport = element.closest('[data-workspace-scroll]');
    if (scrollport) resizeObserver.observe(scrollport);
  });
  if (sidebar) resizeObserver.observe(sidebar);
  mutationObserver = new MutationObserver(records => {
    for (const { target } of records) {
      if (frames.includes(target)) photoDirty = true;
      else layoutDirty = true;
    }
    scheduleMotionFrame(paintOptics, true);
  });
  for (const frame of frames) mutationObserver.observe(frame, { attributes: true, attributeFilter: ['style'] });
  if (sidebar) mutationObserver.observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  if (modal) mutationObserver.observe(modal, { attributes: true, attributeFilter: ['style', 'data-motion-phase'] });
  photoDirty = layoutDirty = true;
  scheduleMotionFrame(paintOptics, true);
}

function stopOptics() {
  if (!svg) return;
  listeners.abort();
  resizeObserver.disconnect();
  mutationObserver.disconnect();
  cancelMotionFrame(paintOptics);
  for (const surface of surfaces.values()) unmountSurface(surface);
  surfaces.clear();
  svg.remove();
  svg = null;
  photos = [];
  photoMoving = false;
  backgroundGeometry = null;
}

export function updateOpticsStretch(element, amount, geometry) {
  const surface = surfaces.get(element);
  if (!surface) return;
  surface.stretch = amount;
  surface.nextGeometry = geometry;
  surface.dirty = true;
  scheduleMotionFrame(paintOptics, true);
}

export function updateOpticsLayout(element) {
  const surface = surfaces.get(element);
  if (!surface) return;
  surface.dirty = true;
  scheduleMotionFrame(paintOptics, true);
}

export function invalidateOpticsWithin(container) {
  let affected = false;
  for (const surface of surfaces.values()) {
    if (!container.contains(surface.element)) continue;
    surface.dirty = true;
    affected = true;
  }
  if (affected) scheduleMotionFrame(paintOptics, true);
}

export function updateOpticsPress(control, scale, movesControl = false) {
  if (!svg) return;
  let target = pressSources.get(control);
  if (scale >= .9995) pressSources.delete(control);
  else if (!pressSources.has(control)) {
    target = control.closest('[data-glass-lens]');
    if (!target && control.matches('.nav-tab.active')) target = document.getElementById('liquidNavIndicator');
    pressSources.set(control, target);
  }
  const surface = surfaces.get(target);
  if (!surface) return;
  const pressure = scale >= .9995 ? 0 : Math.min(1, (1 - scale) / .03);
  if (pressure === (surface.presses.get(control) || 0) && !movesControl) return;
  if (pressure) surface.presses.set(control, pressure);
  else surface.presses.delete(control);
  if (movesControl && control === surface.element) surface.dirty = true;
  surface.pressDirty = true;
  scheduleMotionFrame(paintOptics, true);
}

export function initGlassOptics() {
  const select = document.getElementById('sGlassOptics');
  if (!select) return;
  const note = document.getElementById('glassOpticsFallback');
  const forcedColors = window.matchMedia('(forced-colors: active)');
  let choice = 'auto';
  let revision = 0;
  try {
    const saved = localStorage.getItem(KEY);
    if (CHOICES.includes(saved)) choice = saved;
  } catch {}
  select.value = choice;

  async function applyChoice() {
    const version = ++revision;
    // Keep automatic mode conservative on devices reporting very few logical cores.
    const allowed = !forcedColors.matches && (choice === 'enhanced' || (choice === 'auto' && navigator.hardwareConcurrency >= 4));
    if (allowed) supportProbe ||= canDisplaceTexture();
    const enhanced = allowed && await supportProbe;
    if (revision !== version) return;
    const mode = enhanced ? 'enhanced' : 'standard';
    if (mode !== previousMode) {
      if (enhanced) startOptics();
      else stopOptics();
      document.body.dataset.glassOptics = mode;
      previousMode = mode;
    }
    if (note) {
      note.hidden = choice !== 'enhanced' || enhanced;
      if (note.hidden) select.removeAttribute('aria-describedby');
      else select.setAttribute('aria-describedby', note.id);
    }
  }

  select.addEventListener('change', () => {
    if (!CHOICES.includes(select.value)) return;
    choice = select.value;
    try { localStorage.setItem(KEY, choice); } catch {}
    applyChoice();
  });
  if (forcedColors.addEventListener) forcedColors.addEventListener('change', applyChoice);
  else forcedColors.addListener?.(applyChoice);
  document.body.dataset.glassOptics = 'standard';
  applyChoice();
}
