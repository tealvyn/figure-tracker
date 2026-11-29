// This function is serialized into the test document before application startup.
module.exports = function installProbe() {
  if (location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
  const raf = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const frames = new Map();
  const frameCalls = {};
  const timers = new Map();
  const on = EventTarget.prototype.addEventListener;
  const off = EventTarget.prototype.removeEventListener;
  const registrations = new Set();
  const byTarget = new WeakMap();
  const capture = options => Boolean(typeof options === 'boolean' ? options : options?.capture);
  const group = (rows, key) => {
    const counts = {};
    for (const row of rows) counts[key(row)] = (counts[key(row)] || 0) + 1;
    return counts;
  };

  window.requestAnimationFrame = callback => {
    const label = callback.name || '(anonymous)';
    const id = raf(time => {
      frames.delete(id);
      frameCalls[label] = (frameCalls[label] || 0) + 1;
      callback(time);
    });
    frames.set(id, label);
    return id;
  };
  window.cancelAnimationFrame = id => { frames.delete(id); nativeCancel(id); };

  for (const [start, clear, recurring] of [['setTimeout', 'clearTimeout', false], ['setInterval', 'clearInterval', true]]) {
    const schedule = window[start].bind(window);
    const cancel = window[clear].bind(window);
    window[start] = (callback, delay, ...args) => {
      const id = schedule(typeof callback === 'function' ? function (...values) {
        if (!recurring) timers.delete(id);
        callback.apply(this, values);
      } : callback, delay, ...args);
      timers.set(id, { recurring, delay: Number(delay) || 0 });
      return id;
    };
    window[clear] = id => { timers.delete(id); cancel(id); };
  }

  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (!listener || (typeof listener !== 'function' && typeof listener !== 'object') || options?.signal?.aborted) {
      return on.call(this, type, listener, options);
    }
    let keys = byTarget.get(this);
    if (!keys) byTarget.set(this, keys = new Map());
    const key = type + ':' + capture(options);
    let listeners = keys.get(key);
    if (!listeners) keys.set(key, listeners = new WeakMap());
    if (listeners.has(listener)) return;
    const row = { target: new WeakRef(this), type, signal: options?.signal && new WeakRef(options.signal) };
    const callback = options?.once ? function (event) {
      registrations.delete(row);
      listeners.delete(listener);
      if (typeof listener === 'function') listener.call(this, event);
      else listener.handleEvent(event);
    } : listener;
    on.call(this, type, callback, options);
    listeners.set(listener, { row, callback });
    registrations.add(row);
  };
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    const listeners = byTarget.get(this)?.get(type + ':' + capture(options));
    const entry = listeners?.get(listener);
    off.call(this, type, entry?.callback || listener, options);
    if (entry) {
      registrations.delete(entry.row);
      listeners.delete(listener);
    }
  };

  const observers = new Set();
  for (const name of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver']) {
    const api = window[name]?.prototype;
    if (!api) continue;
    const instances = new WeakMap();
    const observe = api.observe;
    const disconnect = api.disconnect;
    const unobserve = api.unobserve;
    api.observe = function (target, ...args) {
      observe.call(this, target, ...args);
      let row = instances.get(this);
      if (!row) instances.set(this, row = { type: name, observer: new WeakRef(this), targets: new Set() });
      for (const targetRef of row.targets) if (targetRef.deref() === target) return;
      row.targets.add(new WeakRef(target));
      observers.add(row);
    };
    api.disconnect = function () {
      disconnect.call(this);
      const row = instances.get(this);
      if (row) {
        row.targets.clear();
        observers.delete(row);
      }
    };
    if (unobserve) api.unobserve = function (target) {
      unobserve.call(this, target);
      const row = instances.get(this);
      if (!row) return;
      for (const ref of row.targets) if (ref.deref() === target) row.targets.delete(ref);
      if (!row.targets.size) observers.delete(row);
    };
  }

  const blobs = { created: 0, released: 0 };
  const allocated = new Set();
  const createBlob = URL.createObjectURL.bind(URL);
  const revokeBlob = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = object => {
    const url = createBlob(object);
    allocated.add(url);
    blobs.created++;
    return url;
  };
  URL.revokeObjectURL = url => {
    if (allocated.delete(url)) blobs.released++;
    return revokeBlob(url);
  };
  // The isolated fixture uses only the test server for media and API responses.
  const fetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(input?.url || input, location.href);
    return url.origin === location.origin ? fetch(input, options) : Promise.resolve(new Response('{}', { status: 503 }));
  };
  if (navigator.serviceWorker) navigator.serviceWorker.register = async () => ({});

  function lightweight() {
    const count = selector => document.querySelectorAll(selector).length;
    const playing = [...document.querySelectorAll('video')].filter(video => !video.paused && !video.ended);
    return {
      raf: frames.size, rafSources: group(frames.values(), name => name), timers: timers.size,
      animations: document.getAnimations().filter(item => item.playState === 'running' || item.pending).length,
      flip: count('.shared-stage, .shared-scrim, .lightbox-gesture-preview'), svg: count('svg filter'),
      opticTiles: count('.glass-optics-photo'), videos: count('video'), playing: playing.length,
      domElements: count('*'), blobs: { ...blobs, live: allocated.size },
      history: history.length, listenerRecords: registrations.size, observerRecords: observers.size,
      internal: Object.fromEntries(Object.entries(window.__perfInternals || {}).map(([name, read]) => [name, read()]))
    };
  }

  function inspect() {
    const connected = [];
    const detached = [];
    for (const row of registrations) {
      const target = row.target.deref();
      if (!target || row.signal?.deref()?.aborted) {
        registrations.delete(row);
        continue;
      }
      (target instanceof Node && !target.isConnected ? detached : connected).push(row);
    }
    const observed = [];
    for (const row of observers) {
      if (row.observer.deref() && [...row.targets].some(target => target.deref())) observed.push(row);
      else observers.delete(row);
    }
    return {
      ...lightweight(), handlers: connected.length + detached.length,
      connectedHandlers: connected.length, detachedHandlers: detached.length,
      handlersByType: group(connected, entry => entry.type),
      observers: observed.length, observersByType: group(observed, entry => entry.type),
      activeTimers: [...timers.values()], frameCalls: { ...frameCalls },
      nativeHeap: performance.memory?.usedJSHeapSize ?? null
    };
  }

  const ticks = count => new Promise(resolve => {
    const next = () => --count ? raf(next) : resolve();
    raf(next);
  });
  async function measure(task) {
    const samples = [];
    let previous;
    let id;
    let finished = false;
    const take = time => {
      if (previous !== undefined) samples.push(time - previous);
      previous = time;
      if (!finished) id = raf(take);
    };
    id = raf(take);
    const before = { ...frameCalls };
    try {
      await task();
    } finally {
      finished = true;
      nativeCancel(id);
    }
    return {
      samples,
      frameCalls: Object.fromEntries(Object.entries(frameCalls).map(([name, count]) => [name, count - (before[name] || 0)]))
    };
  }

  window.__performanceProbe = { inspect, lightweight, ticks, measure };
};
