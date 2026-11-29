import { state } from './state.js';
import { getImageUrl, getMediaKind } from './media-storage.js';
import { animateMotion, getMotionQuality } from './animations.js';

let currentBackground = '';
let requestedBackground = '';
let requestVersion = 0;
let readyBackground = null;
let frontIndex = 0;
let fading = false;
let initialized = false;
let pinnedBackground = '';
const PINNED_BACKGROUND_KEY = 'fctPinnedBackground';
const frameTextures = new WeakMap();

export function getBackgroundTexture(frame) {
  return frameTextures.get(frame);
}

export function getProductBackgroundUrls(data = state) {
  const urls = new Set();
  for (const item of [...(data.items || []), ...(data.wishlist || [])]) {
    const entries = [item.imageUrl, item.img, ...(item.imageUrls || []), ...(item.images || []), ...(item.media || [])];
    for (const entry of entries) {
      if (!entry || getMediaKind(entry) !== 'image') continue;
      const url = getImageUrl(entry);
      if (/^https?:\/\//i.test(url) || /^data:image\//i.test(url) || /^blob:/i.test(url)) urls.add(url);
    }
  }
  return [...urls];
}

export function pickProductBackground() {
  const urls = getProductBackgroundUrls();
  const others = urls.filter(url => url !== (requestedBackground || currentBackground));
  const candidates = others.length ? others : urls;
  return candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : '';
}

function preloadBackground(url) {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = async () => {
      try { await image.decode?.(); } catch {}
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => resolve(false);
    image.src = url;
  });
}

function presentBackground() {
  if (fading || readyBackground === null) return;
  const { url: nextUrl, texture } = readyBackground;
  readyBackground = null;
  if (nextUrl === currentBackground) return;
  const frames = [document.getElementById('bg-cover'), document.getElementById('bg-layer')];
  const current = frames[frontIndex];
  const nextIndex = 1 - frontIndex;
  const next = frames[nextIndex];
  if (!current || !next) return;

  if (texture) frameTextures.set(next, texture);
  else frameTextures.delete(next);
  next.style.backgroundImage = nextUrl ? `url(${JSON.stringify(nextUrl)})` : 'none';
  next.style.zIndex = '1';
  next.style.opacity = '1';
  fading = true;
  const finish = () => {
    current.style.opacity = '0';
    current.style.backgroundImage = 'none';
    frameTextures.delete(current);
    next.style.zIndex = '0';
    currentBackground = nextUrl;
    frontIndex = nextIndex;
    fading = false;
    presentBackground();
  };
  if (getMotionQuality() === 'full') {
    animateMotion(next, { opacity: 1 }, { from: { opacity: 0 }, speed: 'slow', onFinish: finish });
  } else {
    finish();
  }
}

export async function applyProductBackground(url) {
  const next = String(url || '');
  if (next === requestedBackground) return;
  requestedBackground = next;
  readyBackground = null;
  const version = ++requestVersion;
  const texture = next ? await preloadBackground(next) : null;
  if (version !== requestVersion || (next && !texture)) return;
  readyBackground = { url: next, texture };
  presentBackground();
}

export function refreshProductBackground() {
  if (!initialized) return;
  if (pinnedBackground) return;
  const selected = requestedBackground || currentBackground;
  if (!getProductBackgroundUrls().includes(selected)) applyProductBackground(pickProductBackground());
}

export function initAppBackground() {
  if (initialized) return;
  try { pinnedBackground = localStorage.getItem(PINNED_BACKGROUND_KEY) || ''; } catch {}
  window.pick = pickProductBackground;
  window.apply = url => {
    if (!url) return;
    pinnedBackground = url;
    try { localStorage.setItem(PINNED_BACKGROUND_KEY, url); } catch {}
    return applyProductBackground(url);
  };
  applyProductBackground(pinnedBackground || pickProductBackground());
  initialized = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !pinnedBackground) applyProductBackground(pickProductBackground());
  });
}
