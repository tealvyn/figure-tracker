import {
  cancelMotionFrame, createSpring, getElasticProfile, getMotionQuality, isMotionVisible,
  onElasticChange, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { captureSharedActor } from './shared-transitions.js';

const MOBILE = '(max-width: 1024px)';
const HAPTICS_KEY = 'fctGestureHaptics';
const INTENT_PX = 8;
const FLICK_SPEED = .8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const point = event => ({ x: event.clientX, y: event.clientY, time: event.timeStamp });

function direction(x, y) {
  if (Math.abs(x) > Math.max(INTENT_PX, Math.abs(y) * 1.2)) return 'x';
  if (Math.abs(y) > Math.max(INTENT_PX, Math.abs(x) * 1.2)) return 'y';
  return null;
}

function pulse() {
  try {
    if (navigator.vibrate && localStorage.getItem(HAPTICS_KEY) === '1') navigator.vibrate(8);
  } catch {}
}

function frameWriter(paint) {
  let latest;
  const draw = () => { paint(latest); };
  return {
    queue(value) {
      latest = value;
      scheduleMotionFrame(draw);
    },
    clear() { cancelMotionFrame(draw); }
  };
}

// All completions share the motion queue. Only the full mode uses the spring solver.
function settle(from, to, paint, finish, velocity, physics) {
  const quality = getMotionQuality();
  if (quality === 'off' || from.every((value, index) => value === to[index])) {
    paint(to);
    finish();
    return null;
  }
  if (quality === 'full') {
    const spring = createSpring((values, _speed, moving) => {
      paint(values);
      if (!moving && atTarget) finish();
    }, { positionTolerance: .005, velocityTolerance: .2 });
    let atTarget = false;
    spring.snap(from);
    atTarget = true;
    spring.moveTo(to, velocity, physics);
    return () => spring.stop();
  }
  let remaining = .12;
  const advance = dt => {
    remaining = Math.max(0, remaining - dt);
    paint(from.map((value, index) => to[index] + (value - to[index]) * (remaining / .12)));
    if (!remaining) finish();
    return Boolean(remaining);
  };
  scheduleMotionFrame(advance);
  return () => cancelMotionFrame(advance);
}

// Capture only after an axis or a pinch has been accepted. A passive candidate
// leaves scrolling and ordinary activation to the browser.
function trackPointers(controllers) {
  let tracker;
  let suppressClick = false;
  const pointers = new Map();

  function capture() {
    for (const [id, entry] of pointers) {
      // Touch already has implicit capture in most browsers.
      if (!entry.target.hasPointerCapture(id)) {
        try { entry.target.setPointerCapture(id); } catch {}
      }
    }
  }

  function abort() {
    const previous = tracker;
    tracker = null;
    for (const [id, entry] of pointers) {
      if (entry.target.hasPointerCapture(id)) entry.target.releasePointerCapture(id);
    }
    pointers.clear();
    previous?.cancel();
  }

  document.addEventListener('pointerdown', event => {
    if (!pointers.size) suppressClick = false;
    if (event.button !== 0 || event.pointerType === 'mouse') return;
    if (!pointers.size) {
      for (const controller of controllers) {
        tracker = controller.start(event, point(event));
        if (tracker) break;
      }
      if (!tracker) return;
    } else if (pointers.size > 1 || !tracker?.canPinch?.(event)) {
      abort();
      return;
    }
    const first = point(event);
    pointers.set(event.pointerId, { target: event.target, first, current: first, samples: [first] });
    if (pointers.size === 2) {
      tracker.pinch([...pointers.values()].map(entry => entry.current));
      suppressClick = true;
      capture();
    }
  });

  function update(entry, event) {
    const next = point(event);
    entry.samples.push(next);
    entry.samples = entry.samples.filter(sample => next.time - sample.time <= 100);
    entry.current = next;
    const [recent] = entry.samples;
    const elapsed = Math.max(1, next.time - recent.time);
    return {
      ...next, dx: next.x - entry.first.x, dy: next.y - entry.first.y,
      vx: (next.x - recent.x) / elapsed, vy: (next.y - recent.y) / elapsed
    };
  }

  document.addEventListener('pointermove', event => {
    const entry = pointers.get(event.pointerId);
    if (!entry) return;
    const sample = update(entry, event);
    if (tracker.move(sample, [...pointers.values()].map(pointer => pointer.current))) {
      if (!suppressClick) capture();
      suppressClick = true;
    }
  }, { passive: true });

  document.addEventListener('pointerup', event => {
    const entry = pointers.get(event.pointerId);
    if (!entry) return;
    const sample = update(entry, event);
    pointers.delete(event.pointerId);
    const [remaining] = pointers.values();
    if (remaining) {
      remaining.first = remaining.current;
      remaining.samples = [remaining.current];
    }
    const previous = tracker;
    if (!remaining) tracker = null;
    suppressClick = previous.end(sample, remaining?.current) || suppressClick;
  });

  const cancelPointer = event => { if (pointers.has(event.pointerId)) abort(); };
  document.addEventListener('pointercancel', cancelPointer);
  document.addEventListener('lostpointercapture', cancelPointer);
  document.addEventListener('click', event => {
    if (event.detail && suppressClick) {
      suppressClick = false;
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  }, true);
  return abort;
}

export function bindDetailDrag(overlay, close) {
  const panel = overlay.querySelector('.modal-wrap');
  const box = panel.querySelector('.modal-box');
  let drag;
  let stop;
  let displayed = 0;
  let dim = 1;
  let height = 1;
  let scale = 1;
  let strain = 0;
  let skin;
  let finishDismiss;
  const writer = frameWriter(([y, contour]) => paint(y, contour));

  function paint(y, contour = 0) {
    const quality = getMotionQuality();
    if (quality === 'off') return;
    displayed = y;
    const progress = clamp(y / height, 0, 1);
    scale = quality === 'full' ? 1 - .14 * progress : 1;
    dim = 1 - .8 * progress;
    overlay.dataset.detailDrag = '';
    overlay.style.setProperty('--detail-y', `${y}px`);
    overlay.style.setProperty('--detail-scale', scale);
    overlay.style.setProperty('--detail-dim', dim);
    const profile = quality === 'full' && getElasticProfile()?.morph;
    if (!profile || (!contour && !skin)) return;
    if (!skin) {
      skin = captureSharedActor(box)?.shell;
      if (!skin) return;
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = box;
      panel.style.setProperty('--detail-morph-width', `${offsetWidth}px`);
      panel.style.setProperty('--detail-morph-height', `${offsetHeight}px`);
      panel.style.setProperty('--detail-morph-left', `${offsetLeft}px`);
      panel.style.setProperty('--detail-morph-top', `${offsetTop}px`);
      panel.style.setProperty('--detail-morph-fill', `${skin.image} ${skin.background}`);
      panel.style.setProperty('--detail-morph-border', skin.border);
      panel.style.setProperty('--detail-morph-shadow', skin.shadow);
      panel.style.setProperty('--detail-morph-filter', skin.filter || 'none');
      panel.style.setProperty('--detail-morph-radius', `${skin.radius}px`);
      overlay.dataset.detailMorph = '';
    }
    strain = clamp(contour, -profile.drag * .5, profile.drag);
    panel.style.setProperty('--detail-morph-strain', `${strain}px`);
  }

  function clear() {
    stop?.();
    stop = drag = null;
    writer.clear();
    displayed = 0;
    dim = 1;
    scale = 1;
    strain = 0;
    skin = null;
    delete overlay.dataset.detailDrag;
    delete overlay.dataset.detailMorph;
    for (const prop of ['--detail-y', '--detail-scale', '--detail-dim']) overlay.style.removeProperty(prop);
    for (const name of ['width', 'height', 'left', 'top', 'fill', 'border', 'shadow', 'filter', 'radius', 'strain']) {
      panel.style.removeProperty(`--detail-morph-${name}`);
    }
    const finish = finishDismiss;
    finishDismiss = null;
    finish?.();
  }

  function returnToRest(velocity = 0) {
    writer.clear();
    const profile = skin && getElasticProfile()?.morph;
    stop = settle([displayed, strain], [0, 0], ([y, contour]) => paint(Math.max(0, y), contour),
      clear, [velocity * 1000, profile ? clamp(velocity * 22, -30, 30) : 0],
      profile ? [profile.spring] : undefined);
  }

  function start(event) {
    if (!event.target.closest('#detailDragHandle') || !isMotionVisible(overlay) ||
        overlay.dataset.motionPhase || !matchMedia(MOBILE).matches) return null;
    stop?.();
    stop = null;
    const startY = displayed;
    height = box.offsetHeight;
    drag = { y: displayed, intent: null, ticked: false };
    const current = drag;

    return {
      move({ dx, dy, vy }) {
        if (drag !== current) return false;
        current.intent ||= direction(dx, dy);
        if (current.intent !== 'y' || (dy < 0 && !current.y)) return false;
        current.y = Math.max(0, startY + dy);
        const profile = getMotionQuality() === 'full' && getElasticProfile()?.morph;
        current.contour = profile ? clamp(current.y * .04 + vy * profile.leadTime * 420,
          -profile.drag * .5, profile.drag) : 0;
        writer.queue([current.y, current.contour]);
        if (!current.ticked && current.y >= height * .25) {
          current.ticked = true;
          pulse();
        }
        return true;
      },
      end({ vy }) {
        if (drag !== current) return false;
        const dismiss = current.intent === 'y' && (current.y >= height * .25 || (current.y > 12 && vy >= FLICK_SPEED));
        drag = null;
        if (dismiss) {
          if (!displayed) paint(current.y, current.contour);
          pulse();
          close(skin ? vy : Math.max(0, vy));
        } else returnToRest(vy);
        return Boolean(current.intent && current.y);
      },
      cancel() { if (drag === current) { drag = null; returnToRest(); } }
    };
  }

  onElasticChange(() => { if (skin) clear(); });
  return {
    start, clear,
    take(velocity = 0) {
      return displayed ? { dim, velocity, y: displayed, scale, skin, strain,
        sides: [0, strain * scale * .22, 0, strain * scale] } : null;
    },
    dismiss({ y, velocity, dim: startDim, strain: startContour }, finish) {
      finishDismiss = finish;
      stop = settle([y, startDim, startContour], [innerHeight, 0, 0], ([offset, opacity, contour]) => {
        paint(offset, contour);
        dim = clamp(opacity, 0, 1);
        overlay.style.setProperty('--detail-dim', dim);
      }, clear, [velocity * 1000, 0, 0]);
    }
  };
}

export function bindLightboxDrag(overlay, adjacent, navigate) {
  let stop;
  let media;
  let bounds;
  let lastTap;
  let lastTouchZoom = -Infinity;
  let preview;
  let previewDirection;
  let slide = 0;
  let zoom = [1, 0, 0];
  const writer = frameWriter(({ offset, view }) => {
    if (view) paintZoom(view);
    else paintSlide(offset);
  });

  function measure() {
    media = overlay.querySelector('#lightboxImg');
    const rect = media.getBoundingClientRect();
    bounds = {
      width: rect.width / zoom[0], height: rect.height / zoom[0],
      x: rect.left + rect.width / 2 - zoom[1] - slide,
      y: rect.top + rect.height / 2 - zoom[2],
      viewportWidth: overlay.clientWidth, viewportHeight: overlay.clientHeight
    };
  }

  function removePreview() {
    preview?.remove();
    preview = previewDirection = null;
  }

  function clear() {
    stop?.();
    stop = null;
    writer.clear();
    media?.style.removeProperty('transform');
    removePreview();
    slide = 0;
    zoom = [1, 0, 0];
    lastTap = media = null;
  }

  function paintSlide(offset) {
    if (getMotionQuality() === 'off' || !media?.isConnected) return;
    offset = clamp(offset, -bounds.viewportWidth, bounds.viewportWidth);
    slide = offset;
    media.style.transform = offset ? `translate3d(${offset}px,0,0)` : '';
    if (!offset) {
      removePreview();
      return;
    }
    const dir = offset < 0 ? 1 : -1;
    if (dir !== previewDirection) {
      removePreview();
      previewDirection = dir;
      const next = adjacent(dir);
      if (!next) return;
      preview = document.createElement('div');
      preview.className = 'lightbox-gesture-preview';
      preview.setAttribute('aria-hidden', 'true');
      if (next.src) {
        const image = document.createElement('img');
        image.alt = '';
        image.src = next.src;
        preview.append(image);
      } else preview.textContent = '▶';
      overlay.prepend(preview);
    }
    if (preview) preview.style.transform = `translate3d(${dir * bounds.viewportWidth + offset}px,0,0)`;
  }

  function paintZoom(view) {
    if (!media?.isConnected) return;
    zoom = view;
    const [scale, x, y] = zoom;
    media.style.transform = scale === 1 && !x && !y ? '' : `translate3d(${x}px,${y}px,0) scale(${scale})`;
  }

  function constrained([scale, x, y], relax = false) {
    const extra = (size, viewport) => Math.max(0, (size * scale - viewport) / 2);
    const constrain = (value, limit) => {
      const limited = clamp(value, -limit, limit);
      return relax ? limited + clamp((value - limited) * .25, -45, 45) : limited;
    };
    return [scale, constrain(x, extra(bounds.width, bounds.viewportWidth)),
      constrain(y, extra(bounds.height, bounds.viewportHeight))];
  }

  function zoomAround(x, y, factor, initial, origin = { x, y }) {
    const scale = clamp(initial[0] * factor, 1, 4);
    const ratio = scale / initial[0];
    return [scale, x - bounds.x - (origin.x - bounds.x - initial[1]) * ratio,
      y - bounds.y - (origin.y - bounds.y - initial[2]) * ratio];
  }

  function switchZoom(tap) {
    stop?.();
    const view = zoom[0] > 1.02 ? [1, 0, 0] : constrained(zoomAround(tap.x, tap.y, 2.5, zoom));
    stop = settle(zoom, view, paintZoom, () => { stop = null; });
  }

  function start(event, first) {
    const target = event.target;
    const blocked = 'button, a, input, textarea, select, .app-video-wrap, [data-no-lightbox-close]:not(.lightbox-animation)';
    if (!overlay.contains(target) || !isMotionVisible(overlay) || overlay.dataset.motionPhase ||
        target.closest(blocked) || first.x < 24 || first.x > innerWidth - 24) return null;
    measure();
    const isImage = media.matches('img, .lightbox-animation');
    const isOnImage = isImage && media.contains(target);
    const relaxed = getMotionQuality() === 'full';
    let mode;
    let initialZoom = zoom;
    let startSlide = slide;
    let pinchStart;
    let offset = slide;
    let view = zoom;
    const midpoint = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const distance = ([a, b]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

    function stopAtPose() {
      stop?.();
      stop = null;
      startSlide = slide;
      initialZoom = zoom;
    }

    function returnZoom(vx = 0, vy = 0) {
      const target = constrained([view[0], view[1] + (relaxed ? clamp(vx * 70, -100, 100) : 0),
        view[2] + (relaxed ? clamp(vy * 70, -100, 100) : 0)]);
      stop = settle(zoom, target, values => paintZoom(constrained(values, relaxed)), () => { stop = null; },
        [0, vx * 1000, vy * 1000]);
    }

    function releaseSlide(dir, vx = 0) {
      const destination = dir ? -dir * bounds.viewportWidth : 0;
      stop = settle([slide], [destination], ([value]) => paintSlide(value), () => {
        const image = preview?.querySelector('img');
        clear();
        if (dir) navigate(dir, image);
      }, [clamp(vx * 1000, -2600, 2600)]);
    }

    return {
      canPinch: second => isOnImage && overlay.contains(second.target) && !second.target.closest(blocked),
      pinch(points) {
        stopAtPose();
        writer.clear();
        mode = 'pinch';
        lastTap = null;
        pinchStart = { center: midpoint(points), distance: distance(points) };
        initialZoom = [zoom[0], zoom[1] + slide, zoom[2]];
        slide = 0;
        removePreview();
        view = initialZoom;
      },
      move({ dx, dy }, points) {
        if (!isMotionVisible(overlay) || !media) return false;
        if (!mode) {
          if (!direction(dx, dy)) return false;
          mode = isImage && zoom[0] > 1.01 ? 'pan' : direction(dx, dy);
          stopAtPose();
          lastTap = null;
        }
        if (mode === 'pinch') {
          const center = midpoint(points);
          view = constrained(zoomAround(center.x, center.y, distance(points) / pinchStart.distance, initialZoom, pinchStart.center), relaxed);
          writer.queue({ view });
        } else if (mode === 'pan') {
          view = constrained([initialZoom[0], initialZoom[1] + dx, initialZoom[2] + dy], relaxed);
          writer.queue({ view });
        } else if (mode === 'x') {
          const desired = clamp(startSlide + dx, -bounds.viewportWidth, bounds.viewportWidth);
          offset = adjacent(desired < 0 ? 1 : -1) ? desired : desired * (relaxed ? .24 : .15);
          writer.queue({ offset });
        } else return false;
        return true;
      },
      end(sample, remaining) {
        if (!media) return false;
        writer.clear();
        if (remaining) {
          mode = 'pan';
          initialZoom = view;
          paintZoom(view);
          return true;
        }
        if (mode === 'pan' || mode === 'pinch') returnZoom(sample.vx, sample.vy);
        if (mode === 'x') {
          const dir = offset < 0 ? 1 : -1;
          const advance = adjacent(dir) && (Math.abs(offset) > bounds.viewportWidth * .20 ||
            (Math.abs(offset) > 18 && sample.vx * -dir > .6));
          if (advance) pulse();
          releaseSlide(advance ? dir : 0, sample.vx);
        }
        if (!mode && isOnImage && Math.hypot(sample.dx, sample.dy) <= INTENT_PX) {
          if (lastTap && sample.time - lastTap.time < 320 && Math.hypot(sample.x - lastTap.x, sample.y - lastTap.y) < 32) {
            switchZoom(sample);
            lastTouchZoom = sample.time;
            lastTap = null;
            return true;
          }
          lastTap = sample;
        }
        return Boolean(mode === 'x' || mode === 'pan' || mode === 'pinch');
      },
      cancel() {
        writer.clear();
        lastTap = null;
        if (!media) return;
        if (mode === 'pan' || mode === 'pinch') returnZoom();
        if (mode === 'x') releaseSlide(0);
      }
    };
  }

  overlay.addEventListener('dblclick', event => {
    if (event.timeStamp - lastTouchZoom < 500 || !event.target.matches('#lightboxImg:is(img, .lightbox-animation)') ||
        overlay.dataset.motionPhase) return;
    measure();
    switchZoom(point(event));
  });
  return { start, clear, isMoved: () => slide !== 0 || zoom[0] !== 1 };
}

export function initPointerGestures(controllers) {
  const settings = document.getElementById('sGestureHaptics');
  try { settings.checked = localStorage.getItem(HAPTICS_KEY) === '1'; } catch {}
  settings.addEventListener('change', () => {
    try { localStorage.setItem(HAPTICS_KEY, settings.checked ? '1' : '0'); } catch {}
  });
  const abort = trackPointers(controllers);
  function reset() {
    abort();
    for (const controller of controllers) controller.clear();
  }
  window.addEventListener('resize', reset, { passive: true });
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
  onMotionChange(reset);
}
