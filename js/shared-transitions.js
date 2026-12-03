import {
  animateMotion, cancelMotion, createSpring, getElasticProfile, getMotionQuality, onElasticChange, onMotionChange,
  scheduleMotionFrame
} from './animations.js';
import { updateOpticsLayout } from './glass-optics.js';

const NATIVE_NAME = 'figure-shared-photo';
let active;
let initialized = false;
let parkedCard;

export function releaseSharedCard() {
  if (!parkedCard) return;
  const source = parkedCard;
  parkedCard = null;
  unparkCard(source);
}

function unparkCard(source) {
  commitSharedPaint(source);
  delete source.dataset.sharedParked;
}

function commitSharedPaint(element) {
  if (!element.isConnected || document.hidden || element.hasAttribute('data-shared-commit')) return;
  element.dataset.sharedCommit = '';
  // Keep the final paint free of hover/material transitions for one render
  // without forcing layout while the temporary surface is being removed.
  scheduleMotionFrame(() => { delete element.dataset.sharedCommit; });
}

function parkCard(element) {
  if (parkedCard === element) return;
  releaseSharedCard();
  parkedCard = element;
  element.dataset.sharedParked = '';
}

const mix = (a, b, p) => a + (b - a) * p;
const unit = n => Math.min(1, Math.max(0, n));
const limit = (n, maximum) => Math.max(-maximum, Math.min(maximum, n));
const ramp = (p, start, end) => unit((p - start) / (end - start));
const smoothRamp = (p, start, end) => {
  const t = ramp(p, start, end);
  return t * t * (3 - 2 * t);
};
const softLimit = (value, peak) => peak * Math.tanh(value / peak);
const boxOf = ({ left, top, width, height }) => [left, top, width, height];
const px = value => value.toFixed(2) + 'px';
const factor = value => value.toFixed(4);
const mixBox = (first, last, p) => first.map((value, i) => mix(value, last[i], p));
const almost = (a, b, error = .03) => Math.abs(a - b) < error;

function intersect(a, b) {
  const x = Math.max(a[0], b[0]);
  const y = Math.max(a[1], b[1]);
  return [x, y, Math.min(a[0] + a[2], b[0] + b[2]) - x, Math.min(a[1] + a[3], b[1] + b[3]) - y];
}

function visibleBox(element, box) {
  if (!element?.isConnected || element.closest('[hidden], [inert]') ||
      getComputedStyle(element).visibility !== 'visible') return null;
  let visible = intersect(box, [0, 0, document.documentElement.clientWidth, window.innerHeight]);
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (!/auto|scroll|hidden|clip/.test(style.overflowX + style.overflowY)) continue;
    // Use the rendered clip even if the parent is scaled during a press or panel transition.
    visible = intersect(visible, boxOf(parent.getBoundingClientRect()));
  }
  if (visible[2] < 8 || visible[3] < 8) return null;
  return visible;
}

export function rememberSharedSource(element) {
  if (typeof Element === 'undefined' || !(element instanceof Element) || !element.isConnected) return null;
  const { sharedType, sharedId, sharedSource } = element.dataset;
  const scope = element.closest('.view-pane, #globalSearchResults');
  return { element, scope, sharedType, sharedId, sharedSource };
}

export function resolveSharedSource(anchor) {
  if (!anchor) return null;
  if (anchor.element.isConnected) return anchor.element;
  if (!anchor.scope?.isConnected || !anchor.sharedSource) return null;
  return [...anchor.scope.querySelectorAll('[data-shared-source]')].find(({ dataset }) =>
    dataset.sharedType === anchor.sharedType && dataset.sharedId === anchor.sharedId &&
    dataset.sharedSource === anchor.sharedSource) || null;
}

export function sharedCardPhoto(element) {
  if (!element) return null;
  const slider = element.querySelector('.gallery-slide.is-active');
  if (slider) return slider.querySelector('img');
  return element.querySelector('img');
}

function readPosition(value, spare) {
  if (value === 'left' || value === 'top') return 0;
  if (value === 'right' || value === 'bottom') return spare;
  if (value?.endsWith('%')) return spare * (parseFloat(value) / 100);
  if (value?.endsWith('px')) return parseFloat(value);
  return spare / 2;
}

function photoSnapshot(element, reference, clipped) {
  if (element?.tagName !== 'IMG' || !element.isConnected) return null;
  const src = element.currentSrc || element.src;
  if (!src || /(?:\.gif(?:[?#]|$)|^data:image\/gif)/i.test(src)) return null;
  const width = element.naturalWidth || (reference?.src === src ? reference.width : 0);
  const height = element.naturalHeight || (reference?.src === src ? reference.height : 0);
  if (!width || !height) return null;
  const css = getComputedStyle(element);
  const box = boxOf(element.getBoundingClientRect());
  if (box[2] < 8 || box[3] < 8) return null;
  const [x, y, w, h] = box;
  const rx = w / width;
  const ry = h / height;
  const contain = Math.min(rx, ry);
  const scale = css.objectFit === 'cover' ? Math.max(rx, ry)
    : css.objectFit === 'none' ? 1
    : css.objectFit === 'scale-down' ? Math.min(1, contain) : contain;
  const pw = css.objectFit === 'fill' ? w : width * scale;
  const ph = css.objectFit === 'fill' ? h : height * scale;
  const [posX, posY] = css.objectPosition.split(/\s+/);
  const picture = [x + readPosition(posX, w - pw), y + readPosition(posY, h - ph), pw, ph];
  let frame = intersect(box, picture);
  if (clipped) frame = visibleBox(element, frame);
  if (!frame || frame[2] < 8 || frame[3] < 8) return null;
  return { element, src, width, height, frame, picture, radius: parseFloat(css.borderTopLeftRadius) || 0 };
}

export function captureSharedActor(element, image, { reference, clipped = false, clipPhoto = clipped, photoOnly = false } = {}) {
  if (!element?.isConnected) return null;
  const box = boxOf(element.getBoundingClientRect());
  const shown = clipped ? visibleBox(element, box) : box;
  if (!shown || shown[2] < 8 || shown[3] < 8 || (clipped &&
      (shown[2] / box[2] < .65 || shown[3] / box[3] < .65))) return null;
  const photo = photoSnapshot(image, reference, clipPhoto);
  if (photoOnly) return photo ? { photo } : null;
  const css = getComputedStyle(element);
  return {
    shell: { element, box: shown, radius: parseFloat(css.borderTopLeftRadius) || 0,
      background: css.backgroundColor, image: css.backgroundImage, border: css.borderTop, shadow: css.boxShadow,
      filter: css.backdropFilter },
    photo
  };
}

function layer(parent, className) {
  const element = document.createElement('div');
  element.className = className;
  parent.append(element);
  return element;
}

function frameNode(parent, className, box) {
  const frame = layer(parent, className);
  const [x, y, w, h] = box;
  Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  return frame;
}

function paintFrame(node, base, box, radius) {
  const sx = box[2] / base[2];
  const sy = box[3] / base[3];
  node.style.transform = `translate3d(${px(box[0] - base[0])},${px(box[1] - base[1])},0) scale(${factor(sx)},${factor(sy)})`;
  node.style.borderRadius = `${px(radius / sx)} / ${px(radius / sy)}`;
  return [sx, sy];
}

// Rebuild only the painted card. Interactive attributes, duplicate IDs and live players
// never enter the stage. The media placeholder reserves the exact space in the text layout.
function copyCardNode(node, sharedImages) {
  if (node.nodeType === Node.TEXT_NODE) return node.cloneNode();
  if (!(node instanceof HTMLElement) || node.matches('script, style, .glass-optics-layer')) return null;
  const css = getComputedStyle(node);
  if (css.display === 'none' || node.matches('.gallery-slide:not(.is-active)')) return null;
  let copy;
  if (sharedImages.has(node) || node.matches('video, iframe, audio, canvas')) {
    copy = document.createElement('span');
    if (node.matches('video') && node.readyState >= 2) {
      copy = document.createElement('canvas');
      copy.width = Math.max(1, node.clientWidth);
      copy.height = Math.max(1, node.clientHeight);
      copy.getContext('2d')?.drawImage(node, 0, 0, copy.width, copy.height);
    }
    Object.assign(copy.style, { display: css.display, width: css.width, height: css.height,
      borderRadius: css.borderRadius, flex: css.flex });
    if (sharedImages.has(node)) copy.style.setProperty('visibility', 'hidden', 'important');
  } else if (node.matches('img')) {
    copy = document.createElement('img');
    copy.alt = '';
    copy.src = node.currentSrc || node.src;
  } else {
    copy = document.createElement(node.localName);
    copy.style.cssText = node.style.cssText;
    for (const child of node.childNodes) {
      const visual = copyCardNode(child, sharedImages);
      if (visual) copy.append(visual);
    }
  }
  copy.className = node.className;
  if (node.hasAttribute('data-thumb-count')) copy.dataset.thumbCount = node.dataset.thumbCount;
  copy.classList.remove('animate-in', 'fade-in', 'transition');
  for (const property of ['font', 'color', 'line-height', 'letter-spacing', 'text-align']) {
    copy.style.setProperty(property, css.getPropertyValue(property));
  }
  if ([...sharedImages].some(image => node.contains(image))) copy.style.setProperty('background', 'none', 'important');
  return copy;
}

function styleSkin(material, skin) {
  Object.assign(material.style, { backgroundColor: skin.background, backgroundImage: skin.image,
    border: skin.border, boxShadow: skin.shadow, backdropFilter: skin.filter });
}

// A single spring carries the shared progress and the remaining momentum when
// a gesture or a reversed flight gives the surface a new destination.
function geometryMorph(from, to, previous) {
  const profile = getElasticProfile()?.morph;
  if (!profile) return null;
  const [dx, dy, dw, dh] = to.map((value, i) => value - from[i]);
  const path = [dx + dw / 2, dy + dh / 2, dw, dh];
  const incoming = previous?.velocity ?? [0, 0, 0, 0];
  const distance = path[0] ** 2 + path[1] ** 2 + (dw ** 2 + dh ** 2) / 4;
  const speed = limit((path[0] * incoming[0] + path[1] * incoming[1] +
    (dw * incoming[2] + dh * incoming[3]) / 4) / (distance || 1), 8);
  const span = profile.stretch;
  const edges = [-dx, -dy, dx + dw, dy + dh];
  const extent = Math.max(1, ...edges.map(Math.abs));
  const sides = previous?.sides ?? [0, 0, 0, 0];
  const edgeSpeed = previous?.edgeSpeed ?? [0, 0, 0, 0];
  let lastSides = sides;
  let lastEdgeSpeed = edgeSpeed;

  return {
    tolerances: {
      positionTolerance: [Math.min(.0015, .15 / extent), ...Array(6).fill(.15 / span)],
      velocityTolerance: [Math.min(.025, 4 / extent), ...Array(6).fill(4 / span)]
    },
    start(spring) {
      spring.snap([0, 0, 0, ...sides.map(px => px / span)]);
      spring.moveTo([1, 0, 0, 0, 0, 0, 0], [
        speed, ...incoming.slice(0, 2).map((v, i) => limit(v - path[i] * speed, 1800) / span),
        ...edgeSpeed.map(v => limit(v / span, 12))
      ], [profile.spring]);
    },
    frame([value, ox, oy, ...carried], speedNow, moving, dt) {
      const progress = unit(value);
      const handoff = previous ? smoothRamp(Math.abs(value), 0, .16) : 1;
      const tail = ramp(value, .91, 1);
      const retarget = value < 0 ? softLimit(value, .06) :
        value <= .91 ? value : .91 + .09 * (tail + tail * tail * (1 - tail));
      const slope = value < 0 ? 1 - (retarget / .06) ** 2 : 1 + 2 * tail - 3 * tail * tail;
      const offset = [softLimit(ox * span, 24), softLimit(oy * span, 24)];
      const box = mixBox(from, to, retarget);
      box[0] += offset[0];
      box[1] += offset[1];
      box[2] = Math.max(8, box[2]);
      box[3] = Math.max(8, box[3]);
      const progressSpeed = speedNow[0] * slope;
      const velocity = !moving && value === 0 ? incoming : path.map((axis, i) =>
        axis * progressSpeed + (i < 2 ? speedNow[i + 1] * span * (1 - (offset[i] / 24) ** 2) : 0));
      const [vx, vy] = velocity;
      const speedLength = Math.hypot(vx, vy);
      const lead = softLimit(speedLength * profile.leadTime, span) * handoff;
      const expandX = softLimit(Math.abs(velocity[2]) * profile.leadTime * .22, span * .36) * handoff;
      const expandY = softLimit(Math.abs(velocity[3]) * profile.leadTime * .22, span * .36) * handoff;
      const x = lead * vx / (speedLength || 1);
      const y = lead * vy / (speedLength || 1);
      const rebound = Math.max(0, value - 1);
      const recoil = rebound * smoothRamp(rebound, 0, .002);
      const stretch = [expandX + Math.max(-x, x * .22), expandY + Math.max(-y, y * .22),
        expandX + Math.max(x, -x * .22), expandY + Math.max(y, -y * .22)];
      const sides = moving
        ? stretch.map((amount, i) => carried[i] * span + amount * (1 - smoothRamp(progress, .87, 1)) +
          softLimit(edges[i] * recoil, profile.rebound))
        : carried.map(part => part * span);
      if (dt > 0) lastEdgeSpeed = sides.map((edge, i) => (edge - lastSides[i]) / dt);
      lastSides = sides;
      return { box, progress, retarget, offset, deformation: { sides, velocity, edgeSpeed: lastEdgeSpeed },
        rebound: smoothRamp(rebound, 0, .018) };
    }
  };
}

function paintMorphSkin(node, sides, radius, sx, sy, box) {
  const [left, top, right, bottom] = sides.map((value, i) => Math.max(value, -box[i % 2 + 2] * .18));
  const stretchX = (box[2] + left + right) / box[2];
  const stretchY = (box[3] + top + bottom) / box[3];
  node.style.transform = `translate3d(${px(-left / sx)},${px(-top / sy)},0) scale(${factor(stretchX)},${factor(stretchY)})`;
  const corners = [left + top, right + top, right + bottom, left + bottom].map(amount =>
    Math.min(Math.min(box[2], box[3]) * .49, Math.max(2, radius + amount * .46)));
  node.style.borderRadius = `${corners.map(value => px(value / (sx * stretchX))).join(' ')} / ${corners.map(value => px(value / (sy * stretchY))).join(' ')}`;
}

function morphSkin(parent, before, bounds, skin) {
  const origin = boxOf(parent.getBoundingClientRect());
  const local = [bounds[0] - origin[0], bounds[1] - origin[1], bounds[2], bounds[3]];
  const frame = frameNode(parent, 'shared-frame shared-morph-skin', local);
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  parent.insertBefore(frame, before);
  const material = layer(frame, 'shared-skin');
  styleSkin(material, skin);
  return {
    frame,
    paint(box, radius, sides) {
      const localBox = [box[0] - origin[0], box[1] - origin[1], box[2], box[3]];
      const [sx, sy] = paintFrame(frame, local, localBox, radius);
      paintMorphSkin(material, sides, radius, sx, sy, box);
    }
  };
}

function fitContent(box, bounds) {
  const scale = Math.min(box[2] / bounds[2], box[3] / bounds[3]);
  const x = box[0] - bounds[0] + (box[2] - bounds[2] * scale) / 2;
  const y = box[1] - bounds[1];
  return { scale, transform: `translate3d(${px(x)},${px(y)},0) scale(${factor(scale)})` };
}

function makeCardSurface(stage, source, skin, sharedImages) {
  const rect = source.getBoundingClientRect();
  const base = [rect.left, rect.top, source.offsetWidth, source.offsetHeight];
  const shell = frameNode(stage, 'shared-frame shared-shell', base);
  const material = layer(shell, 'shared-skin');
  styleSkin(material, skin);
  const clip = layer(shell, 'shared-card-clip');
  const mediaSpace = layer(clip, 'shared-media-space');
  const face = copyCardNode(source, sharedImages);
  face.classList.add('shared-card-face');
  face.style.width = source.offsetWidth + 'px';
  face.style.height = source.offsetHeight + 'px';
  clip.append(face);
  const glare = getComputedStyle(source);
  for (const name of ['--mouse-x', '--mouse-y', '--glass-glare-strength']) {
    face.style.setProperty(name, glare.getPropertyValue(name));
  }
  // Keep glyph proportions while their blocks move with the changing card bounds.
  const labels = [...face.children].filter(child => child.textContent.trim() && !child.querySelector('.gallery-overlay'));
  labels.push(...face.querySelectorAll('.gallery-overlay'));
  for (const label of labels) label.style.transformOrigin = '0 0';
  return { shell, material, mediaSpace, face, labels, base };
}

function paintCardSurface(surface, box, radius, progress, sides) {
  const [sx, sy] = paintFrame(surface.shell, surface.base, box, radius);
  if (sides) paintMorphSkin(surface.material, sides, radius, sx, sy, box);
  surface.face.style.opacity = 1 - (sides ? smoothRamp(progress, .25, .79) : ramp(progress, .25, .79));
  const uniform = Math.min(sx, sy, 1.22);
  for (const label of surface.labels) {
    label.style.transform = `scale(${factor(uniform / sx)},${factor(uniform / sy)})`;
  }
  surface.mediaSpace.style.transform = `scale(${factor(1 / sx)},${factor(1 / sy)}) translate(${px(-box[0])},${px(-box[1])})`;
}

function makePhoto(stage, from, to, previousImage) {
  const frame = frameNode(stage, 'shared-frame shared-photo', to.frame);
  const image = previousImage?.src === from.src ? previousImage : document.createElement('img');
  image.alt = '';
  image.className = 'shared-image';
  if (image.src !== from.src) image.src = from.src;
  image.style.width = `${to.picture[2]}px`;
  image.style.height = `${to.picture[3]}px`;
  frame.append(image);
  return { frame, image };
}

function paintPhoto(nodes, base, photo) {
  const [sx, sy] = paintFrame(nodes.frame, base.frame, photo.frame, photo.radius);
  const [x, y, w, h] = photo.picture;
  nodes.image.style.transform = `translate3d(${px((x - photo.frame[0]) / sx)},${px((y - photo.frame[1]) / sy)},0)
    scale(${factor(w / base.picture[2] / sx)},${factor(h / base.picture[3] / sy)})`;
}

function movedPhoto(from, to, p, offset) {
  if (p < 0) {
    for (const key of ['frame', 'picture']) {
      for (const i of [2, 3]) {
        const growth = to[key][i] - from[key][i];
        if (growth > 0) p = Math.max(p, (1 - from[key][i]) / growth);
      }
    }
  }
  const frame = mixBox(from.frame, to.frame, p);
  const picture = mixBox(from.picture, to.picture, p);
  if (offset) {
    frame[0] += offset[0];
    picture[0] += offset[0];
    frame[1] += offset[1];
    picture[1] += offset[1];
  }
  return { ...to, frame, picture, radius: mix(from.radius, to.radius, unit(p)) };
}

function nativeSuitable(from, to) {
  return typeof document.startViewTransition === 'function' &&
    [from, to].every(photo => photo.frame.every((value, i) => almost(value, photo.picture[i], 1.2))) &&
    almost(from.frame[2] / from.frame[3], to.frame[2] / to.frame[3]);
}

function nativeFrame(photo) {
  const css = getComputedStyle(document.documentElement, `::view-transition-group(${NATIVE_NAME})`);
  const width = parseFloat(css.width);
  const height = parseFloat(css.height);
  if (!width || !height || !css.transform || css.transform === 'none') return null;
  if (typeof DOMMatrixReadOnly !== 'function') return null;
  const matrix = new DOMMatrixReadOnly(css.transform);
  const frame = [matrix.m41, matrix.m42, width * matrix.a, height * matrix.d];
  const pair = getComputedStyle(document.documentElement, `::view-transition-image-pair(${NATIVE_NAME})`);
  return { ...photo, frame, picture: [...frame], radius: parseFloat(pair.borderTopLeftRadius) || 0 };
}

export function interruptSharedTransition(overlay) {
  if (!active || (overlay && active.overlay !== overlay)) return null;
  const run = active;
  const current = run.snapshot();
  run.finish();
  return current;
}

export function initSharedTransitions() {
  if (initialized) return;
  initialized = true;
  const settle = () => interruptSharedTransition();
  window.addEventListener('resize', settle, { passive: true });
  window.visualViewport?.addEventListener('resize', settle, { passive: true });
  document.addEventListener('scroll', event => {
    if (!active || !active.overlay.contains(event.target)) return;
    const moved = active.didScroll ? active.didScroll(event.target) : event.target.scrollTop > 0;
    if (moved) settle();
  }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) settle(); });
  onMotionChange(quality => {
    settle();
    if (quality !== 'full') releaseSharedCard();
  });
  onElasticChange(() => { if (active?.elastic) settle(); });
}

// The order viewport keeps its own scrolling and event handlers during FLIP.
// Its glass and thumbnails share the same FLIP surface and frame loop as entity detail.
export function playOrderTransition({ workspace, home, panel, source, card, pose, closing, onFinish }) {
  if (getMotionQuality() !== 'full' || !card) return false;
  const panelBox = boxOf(panel.getBoundingClientRect());
  if (panelBox[2] < 8 || panelBox[3] < 8) return false;
  const header = captureSharedActor(panel.querySelector('.detail-header'))?.shell;
  if (!header) return false;
  interruptSharedTransition();
  const scrollOrigins = new Map([[home, home.scrollTop], [panel, panel.scrollTop]]);

  const orderImages = new Map([...panel.querySelectorAll('.figure-card')].map(node => [node.dataset.sharedId, sharedCardPhoto(node)]));
  const pairs = [];
  for (const image of source.querySelectorAll('img[data-order-media]')) {
    const thumb = photoSnapshot(image, null, true);
    const full = photoSnapshot(orderImages.get(image.dataset.orderMedia), thumb, true);
    if (thumb && full?.src === thumb.src) pairs.push({ id: image.dataset.orderMedia, thumb, full });
  }
  const stage = layer(document.body, 'shared-stage shared-stage-order');
  stage.inert = true;
  stage.setAttribute('aria-hidden', 'true');
  const surface = makeCardSurface(stage, source, card.shell, new Set(pairs.map(pair => pair.thumb.element)));
  const initial = pose?.progress ?? Number(closing);
  const fromBox = pose?.box ?? (closing ? panelBox : card.shell.box);
  const toBox = closing ? card.shell.box : panelBox;
  const fromRadius = pose?.radius ?? (closing ? header.radius : card.shell.radius);
  const toRadius = closing ? card.shell.radius : header.radius;
  const morph = geometryMorph(fromBox, toBox, pose?.deformation);
  const material = morph && captureSharedActor(panel.querySelector('.order-breakdown'))?.shell;
  const elasticSkin = morph && morphSkin(workspace, panel, panelBox, { ...(material || header), filter: 'none' });
  let targetSkin;
  if (!elasticSkin) {
    targetSkin = layer(surface.shell, 'shared-skin shared-order-skin');
    surface.shell.insertBefore(targetSkin, surface.shell.querySelector('.shared-card-clip'));
    styleSkin(targetSkin, { ...header, filter: 'none' });
  }
  if (elasticSkin) elasticSkin.frame.style.opacity = '0';

  for (const pair of pairs) {
    const previous = pose?.photos.get(pair.id);
    pair.from = previous?.photo ?? (closing ? pair.full : pair.thumb);
    pair.to = closing ? pair.thumb : pair.full;
    pair.nodes = makePhoto(surface.mediaSpace, pair.from, pair.to, previous?.image);
    pair.photo = pair.from;
  }

  let ended = false;
  let parked = false;
  let visual = { box: fromBox, radius: fromRadius, progress: initial, deformation: pose?.deformation };
  const observer = new MutationObserver(() => { if (!source.isConnected || !panel.contains(header.element)) finish(); });
  observer.observe(workspace, { childList: true, subtree: true });
  const spring = createSpring((position, velocity, moving, dt) => {
    const shape = morph?.frame(position, velocity, moving, dt);
    const p = shape?.progress ?? unit(position[0]);
    const progress = mix(initial, closing ? 0 : 1, p);
    const box = shape?.box ?? mixBox(fromBox, toBox, p);
    const radius = mix(fromRadius, toRadius, p);
    const sides = shape?.deformation.sides;
    visual = { box, radius, progress, deformation: shape?.deformation };
    paintCardSurface(surface, box, radius, progress, sides);
    const fade = shape ? smoothRamp : ramp;
    const content = fade(progress, .14, .77);
    surface.material.style.opacity = 1 - content;
    const baseAlpha = fade(progress, .10, .57) * (1 - fade(progress, .58, 1));
    if (elasticSkin) {
      const alpha = unit(baseAlpha + (!closing ? shape.rebound * .14 : 0));
      visual.skinAlpha = mix(pose?.skinAlpha ?? alpha, alpha, smoothRamp(Math.abs(position[0]), 0, .22));
      elasticSkin.frame.style.opacity = visual.skinAlpha;
      elasticSkin.paint(box, Math.max(radius, progress * (material?.radius || 18)), sides);
    } else targetSkin.style.opacity = baseAlpha;
    panel.style.opacity = content;
    home.style.opacity = 1 - ramp(progress, .12, .93);
    if (shape) {
      const { transform, scale } = fitContent(box, panelBox);
      panel.style.transform = transform;
      panel.style.clipPath = `inset(0 round ${radius / scale}px)`;
    } else {
      const sx = box[2] / panelBox[2];
      const sy = box[3] / panelBox[3];
      panel.style.transform = `translate3d(${box[0] - panelBox[0]}px,${box[1] - panelBox[1]}px,0) scale(${sx},${sy})`;
      panel.style.clipPath = `inset(0 round ${radius / sx}px / ${radius / sy}px)`;
    }
    for (const pair of pairs) {
      pair.photo = movedPhoto(pair.from, pair.to, shape?.retarget ?? p, shape?.offset);
      paintPhoto(pair.nodes, pair.to, pair.photo);
    }
    if (!moving && p === 1) finish();
  }, morph?.tolerances ?? { positionTolerance: .0015, velocityTolerance: .025 });

  function finish() {
    if (ended) return;
    ended = true;
    active = null;
    spring.stop();
    observer.disconnect();
    for (const pair of pairs) delete pair.full.element.dataset.sharedHidden;
    if (parked) unparkCard(source);
    for (const property of ['transform', 'clip-path', 'opacity']) panel.style.removeProperty(property);
    home.style.removeProperty('opacity');
    delete workspace.dataset.orderFlight;
    elasticSkin?.frame.remove();
    stage.remove();
    onFinish();
  }

  active = {
    overlay: workspace,
    elastic: Boolean(morph),
    finish,
    // A scroll event can be delivered after the already-scrolled card was measured.
    didScroll: target => scrollOrigins.has(target) && target.scrollTop !== scrollOrigins.get(target),
    snapshot: () => ({ ...visual, photos: new Map(pairs.map(pair =>
      [pair.id, { photo: pair.photo, image: pair.nodes.image }])) })
  };
  workspace.dataset.orderFlight = closing ? 'closing' : 'opening';
  const take = () => {
    if (ended) return;
    parked = true;
    source.dataset.sharedParked = '';
    for (const pair of pairs) pair.full.element.dataset.sharedHidden = '';
    stage.style.removeProperty('visibility');
    if (morph) morph.start(spring);
    else {
      spring.snap([0]);
      spring.moveTo([1]);
    }
  };
  const pending = pairs.filter(({ nodes: { image } }) => !image.complete || !image.naturalWidth);
  if (pending.length) {
    stage.style.visibility = 'hidden';
    if (!closing) panel.style.opacity = 0;
    else home.style.opacity = 0;
    Promise.all(pending.map(({ nodes }) => nodes.image.decode())).then(take, finish);
  } else take();
  return true;
}

export function playSharedTransition({ overlay, panel, from, to, source, closing = false, onFinish, allowNative = false }) {
  if (getMotionQuality() !== 'full' || !from || !to) return false;
  const shellPair = from.shell && to.shell;
  if (shellPair && !source?.isConnected) return false;
  const photoPair = from.photo && to.photo && from.photo.src === to.photo.src;
  if (!shellPair && !photoPair) return false;
  interruptSharedTransition();

  const kind = shellPair ? 'detail' : 'lightbox';
  const scrim = document.createElement('div');
  scrim.className = 'shared-scrim';
  scrim.inert = true;
  const backdrop = getComputedStyle(overlay);
  scrim.style.backgroundColor = backdrop.backgroundColor;
  scrim.style.backdropFilter = backdrop.backdropFilter;
  overlay.prepend(scrim);
  overlay.dataset.sharedFlight = kind;
  const fixedBackdrop = Boolean(from.gesture || from.fixedBackdrop);
  if (fixedBackdrop) {
    overlay.style.setProperty('--shared-overlay-filter', scrim.style.backdropFilter || 'none');
    scrim.style.backdropFilter = 'none';
  }
  const content = (panel ? [panel] : [...overlay.querySelectorAll('.lightbox-close, .lightbox-arrow, .lightbox-counter')])
    .map(element => ({ element, opacity: element.style.opacity }));
  const stage = layer(document.body, `shared-stage shared-stage-${kind}`);
  stage.setAttribute('aria-hidden', 'true');
  stage.inert = true;

  const hidden = new Set();
  function conceal(element) {
    if (!element?.isConnected) return;
    hidden.add(element);
    element.dataset.sharedHidden = '';
  }
  if (!shellPair && photoPair) {
    conceal(from.photo.element);
    conceal(to.photo.element);
  }
  const anchor = shellPair ? rememberSharedSource(source) : null;
  let sourceObserver;
  if (anchor?.scope && typeof MutationObserver === 'function') {
    sourceObserver = new MutationObserver(() => {
      // The endpoint was measured on this node. A real render can replace or move it.
      if (!anchor.element.isConnected) finish();
    });
    sourceObserver.observe(anchor.scope, { childList: true, subtree: true });
  }

  const visual = { shell: from.shell, photo: from.photo, progress: from.progress,
    dim: from.dim ?? (closing ? 1 : 0), content: from.content ?? (closing ? 1 : 0) };
  const detailBox = shellPair && overlay.querySelector('.modal-box');
  const actionRail = shellPair && panel?.querySelector('.modal-side-actions');
  const railOpacity = actionRail && actionRail.style.opacity;
  const railTransform = actionRail && actionRail.style.transform;
  const railOrigin = actionRail && actionRail.style.transformOrigin;
  const railStart = from.gesture?.rail;
  const railEnd = railStart && actionRail?.getBoundingClientRect();
  const detailBounds = detailBox && boxOf(detailBox.getBoundingClientRect());
  const carried = from.deformation || (from.gesture && {
    sides: from.gesture.sides, velocity: [0, from.gesture.velocity * 1000, 0, 0]
  });
  const morph = shellPair && geometryMorph(from.shell.box, to.shell.box, carried);
  const detailSkin = morph && (from.detailSkin || (closing ? from.gesture?.skin || from.shell : to.shell));
  const elasticSkin = morph && morphSkin(overlay, panel, detailBounds, detailSkin);
  if (elasticSkin) {
    elasticSkin.frame.style.opacity = '0';
    visual.detailSkin = detailSkin;
    visual.deformation = carried;
  }
  const cardSkin = shellPair && (from.cardSkin || (closing ? to.shell : from.shell));
  const surface = shellPair && makeCardSurface(stage, source, cardSkin, new Set(photoPair ? [sharedCardPhoto(source)] : []));
  const photo = photoPair ? makePhoto(surface ? surface.mediaSpace : stage, from.photo, to.photo, from.sharedImage) : null;
  if (surface) visual.cardSkin = cardSkin;
  let spring;
  let native;
  let nativeRunning = false;
  let ended = false;

  function finish() {
    if (ended) return;
    ended = true;
    active = null;
    spring?.stop();
    sourceObserver?.disconnect();
    native?.skipTransition();
    cancelMotion(scrim);
    if (native) {
      delete document.documentElement.dataset.sharedNative;
      document.documentElement.style.removeProperty('--shared-radius-first');
      document.documentElement.style.removeProperty('--shared-radius-last');
    }
    for (const element of hidden) delete element.dataset.sharedHidden;
    if (detailBox) {
      commitSharedPaint(detailBox);
      delete detailBox.dataset.sharedDetailBox;
      delete detailBox.dataset.sharedMorphBox;
      detailBox.style.removeProperty('--shared-detail-transform');
      detailBox.style.removeProperty('--shared-detail-radius');
    }
    if (actionRail) {
      actionRail.style.opacity = railOpacity;
      actionRail.style.transform = railTransform;
      actionRail.style.transformOrigin = railOrigin;
      if (railStart) updateOpticsLayout(actionRail);
    }
    delete overlay.dataset.sharedFlight;
    if (fixedBackdrop) overlay.style.removeProperty('--shared-overlay-filter');
    for (const { element, opacity } of content) {
      cancelMotion(element);
      element.style.opacity = opacity;
    }
    scrim.remove();
    elasticSkin?.frame.remove();
    stage.remove();
    onFinish();
  }

  const initialDim = visual.dim;
  const initialContent = visual.content;
  const initialProgress = visual.progress ?? initialDim;
  function paint(position, velocity, moving, dt) {
    const shape = morph && morph.frame(position, velocity, moving, dt);
    const p = shape ? shape.progress : unit(position[0]);
    visual.dim = mix(initialDim, closing ? 0 : 1, p);
    visual.progress = mix(initialProgress, closing ? 0 : 1, p);
    const fade = shape ? smoothRamp : ramp;
    visual.content = surface ? fade(visual.progress, .15, .79) :
      closing ? mix(initialContent, 0, ramp(p, 0, .40)) : mix(initialContent, 1, ramp(p, .51, 1));
    scrim.style.opacity = visual.dim;
    for (const { element } of content) element.style.opacity = visual.content;
    if (surface) {
      visual.shell = { ...to.shell, box: shape ? shape.box : mixBox(from.shell.box, to.shell.box, p),
        radius: mix(from.shell.radius, to.shell.radius, p) };
      const box = visual.shell.box;
      const sides = shape ? shape.deformation.sides : null;
      paintCardSurface(surface, box, visual.shell.radius, visual.progress, sides);
      surface.material.style.opacity = 1 - visual.content;
      if (elasticSkin) {
        visual.deformation = shape.deformation;
        elasticSkin.paint(box, visual.shell.radius, sides);
        elasticSkin.frame.style.opacity = visual.content;
      }
      if (actionRail) actionRail.style.opacity = fade(visual.progress, .76, 1);
      if (railEnd?.width && railEnd.height) {
        const transform = `translate(${px((railStart.left - railEnd.left) * (1 - p))},${px((railStart.top - railEnd.top) * (1 - p))})
          scale(${factor(mix(railStart.width / railEnd.width, 1, p))},${factor(mix(railStart.height / railEnd.height, 1, p))})`;
        actionRail.style.transformOrigin = '0 0';
        if (p < 1 || actionRail.style.transform !== 'none') {
          actionRail.style.transform = p < 1 ? transform : 'none';
          updateOpticsLayout(actionRail);
        }
      }
      if (shape) {
        const { transform, scale } = fitContent(box, detailBounds);
        detailBox.style.setProperty('--shared-detail-transform', transform);
        detailBox.style.setProperty('--shared-detail-radius', px(visual.shell.radius / scale));
      } else {
        const dx = box[2] / detailBounds[2];
        const dy = box[3] / detailBounds[3];
        detailBox.style.setProperty('--shared-detail-transform',
          `translate(${box[0]-detailBounds[0]}px,${box[1]-detailBounds[1]}px) scale(${dx},${dy})`);
        detailBox.style.setProperty('--shared-detail-radius', `${visual.shell.radius / dx}px / ${visual.shell.radius / dy}px`);
      }
    }
    if (photo) {
      visual.photo = movedPhoto(from.photo, to.photo, shape ? shape.retarget : p, shape ? shape.offset : undefined);
      paintPhoto(photo, to.photo, visual.photo);
    }
    if (!moving && p === 1) finish();
  }
  function startFlip() {
    nativeRunning = false;
    delete document.documentElement.dataset.sharedNative;
    if (photo) photo.frame.style.viewTransitionName = '';
    spring = createSpring(paint, morph?.tolerances ?? { positionTolerance: .0015, velocityTolerance: .025 });
    if (morph) {
      morph.start(spring);
      return;
    }
    spring.snap([0]);
    const distance = from.gesture && Math.hypot(to.shell.box[0] - from.shell.box[0],
      to.shell.box[1] - from.shell.box[1], to.shell.box[2] - from.shell.box[2]);
    spring.moveTo([1], distance ? [Math.min(8, from.gesture.velocity * 1000 / distance)] : undefined);
  }

  active = { overlay, elastic: Boolean(morph), finish, snapshot: () => {
    if (nativeRunning) {
      const current = nativeFrame(from.photo);
      if (current) return { ...visual, photo: current, dim: Number(getComputedStyle(scrim).opacity),
        content: content.length ? Number(getComputedStyle(content[0].element).opacity) : visual.content };
    }
    return { ...visual, fixedBackdrop, sharedImage: photo?.image };
  } };

  if (allowNative && !surface && photo && nativeSuitable(from.photo, to.photo)) {
    const root = document.documentElement;
    root.dataset.sharedNative = '';
    root.style.setProperty('--shared-radius-first', `${from.photo.radius}px`);
    root.style.setProperty('--shared-radius-last', `${to.photo.radius}px`);
    photo.frame.style.viewTransitionName = NATIVE_NAME;
    paint([0], [], true);
    try {
      native = document.startViewTransition(() => {
        if (!ended && root.hasAttribute('data-shared-native')) paintPhoto(photo, to.photo, to.photo);
      });
      native.ready.then(() => {
        if (ended) return;
        nativeRunning = true;
        animateMotion(scrim, { opacity: closing ? 0 : 1 }, { from: { opacity: initialDim } });
        for (const { element } of content) {
          const opacity = closing ? 0 : 1;
          element.style.opacity = opacity;
          animateMotion(element, { opacity }, { from: { opacity: initialContent }, speed: 'fast' });
        }
      }, () => { if (!ended) startFlip(); });
      native.finished.then(() => { if (nativeRunning) finish(); }, () => {
        if (!ended && nativeRunning) finish();
      });
    } catch {
      startFlip();
    }
  } else if (surface) {
    const takeCard = () => {
      if (ended) return;
      parkCard(source);
      if (photo) conceal(overlay.querySelector('#modalImg'));
      detailBox.dataset.sharedDetailBox = '';
      if (morph) detailBox.dataset.sharedMorphBox = '';
      stage.style.visibility = '';
      startFlip();
    };
    if (photo && !(photo.image.complete && photo.image.naturalWidth)) {
      // Keep the current endpoint painted until the decorative image can own its pixels.
      stage.style.visibility = 'hidden';
      scrim.style.opacity = initialDim;
      for (const { element } of content) element.style.opacity = initialContent;
      photo.image.decode().then(takeCard, () => { if (!ended) finish(); });
    } else {
      takeCard();
    }
  } else {
    startFlip();
  }
  return true;
}
