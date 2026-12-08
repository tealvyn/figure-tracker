const assert = require('node:assert/strict');
const { startServer, floorp } = require('./performance-stress.cjs');
const installProbe = require('./performance-probe.cjs');

async function seed() {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let n = 0; !window.switchTab || !document.body.dataset.motion; n++) {
    if (n === 100) throw Error('App startup timed out');
    await pause(50);
  }
  const next = () => new Promise(requestAnimationFrame);
  const el = selector => {
    const node = document.querySelector(selector);
    if (!node) throw Error('Missing fixture control ' + selector);
    return node;
  };
  const choose = (id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('change'));
  };
  const touch = (target, kind, x, y) => {
    const point = { identifier: 15, clientX: x, clientY: y, target };
    const event = new Event('touch' + kind, { bubbles: true });
    Object.defineProperties(event, {
      touches: { value: ['end', 'cancel'].includes(kind) ? [] : [point] },
      changedTouches: { value: [point] }
    });
    target.dispatchEvent(event);
  };
  const pointer = (target, kind, x, y, id = 15) => target.dispatchEvent(new PointerEvent('pointer' + kind, {
    bubbles: true, isPrimary: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0
  }));
  const scroll = (target, top) => target.scrollTo({ top, behavior: 'instant' });
  const jobs = () => __perfInternals['js/animations.js']();
  const idle = async () => {
    for (let n = 0; n < 180; n++) {
      const { jobs: frames, effects, popovers } = jobs();
      if (!frames && !effects && !popovers && !document.querySelector('.shared-stage, [data-rubber-band]')) {
        await next();
        if (!jobs().jobs && !jobs().effects && !jobs().popovers) return;
      }
      await next();
    }
    throw Error('Motion did not settle: ' + JSON.stringify(jobs()));
  };
  const image = name => location.origin + '/icons/' + name;
  const photos = ['icon-512.png', 'maskable-512.png', 'icon-192.png'].map(image);
  state.ratesAt = Date.now();
  state.items = Array.from({ length: 270 }, (_, index) => ({
    id: 'final-' + index, name: 'Figure fixture ' + index, store: 'Fixture shop',
    orderNumber: index < 3 ? 'FT-PRIMARY' : 'FT-' + index, orderName: 'Order fixture ' + index,
    priceOriginal: 30 + index, currency: 'EUR', status: index > 170 ? 'Получено' : 'В пути',
    imageUrl: photos[index % photos.length], imageUrls: photos, createdAt: Date.now() - index * 1000
  }));
  state.wishlist = state.items.slice(12, 42).map(item => ({ ...item, id: 'wish-' + item.id, priority: 'mid' }));
  state.settings.eventThemes = { mode: 'halloween', decorations: 'full' };
  const importMap = JSON.parse(el('script[type="importmap"]').textContent).imports;
  const eventTheme = await import(new URL(importMap['./js/event-themes.js'], location.origin).href);
  eventTheme.refreshEventTheme();
  applyUiTheme('dark');
  setGlassStyle('frosted');
  choose('sGlassOptics', 'enhanced');
  await apply(photos[0]);
  renderAll();
  switchTab('collection', { animate: false });
  const card = () => el('#ordersGrid [data-shared-id="FT-PRIMARY"]');
  const order = () => openOrder('FT-PRIMARY', card());
  const figure = () => openEntityDetail('collection', 'final-0', el('#orderDetailPane [data-shared-id="final-0"]'));
  await Promise.allSettled([...card().querySelectorAll('img')].map(img => {
    img.loading = 'eager';
    return img.decode();
  }));
  await pause(180);
  await idle();
  window.qa = { pause, next, el, choose, touch, pointer, scroll, idle, order, figure, photos };
  return { optics: document.body.dataset.glassOptics, event: document.body.dataset.eventArt, width: innerWidth };
}

async function opticsChecks() {
  const { el, touch, pointer, scroll, next, idle, pause } = qa;
  switchTab('cancelled', { animate: false });
  await idle();
  const lens = el('.archive-indicator');
  const pane = el('#cancelledPane');
  const registration = () => {
    const tile = [...lens.querySelectorAll('.glass-optics-photo')].find(tile => tile.style.opacity === '1');
    return lens.getBoundingClientRect().top + parseFloat(tile.style.backgroundPosition.split(' ')[1]);
  };
  const origin = registration();
  scroll(pane, 64);
  await pause(245);
  const scrollError = registration() - origin;
  scroll(pane, 0);
  await pause(245);
  const before = registration();
  touch(pane, 'start', 180, 400);
  touch(pane, 'move', 180, 500);
  await next();
  await next();
  const rubberError = registration() - before;
  const pull = parseFloat(pane.querySelector(':scope > [data-rubber-content]').style.getPropertyValue('--rubber-band-offset'));
  touch(pane, 'cancel', 180, 500);
  await idle();
  switchTab('collection', { animate: false });
  await idle();

  const stationary = el('#filterToggle');
  const bounds = stationary.getBoundingClientRect();
  const originalRead = stationary.getBoundingClientRect;
  let geometryReads = 0;
  stationary.getBoundingClientRect = function () {
    if (new Error().stack.includes('readSurface')) geometryReads++;
    return originalRead.call(this);
  };
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  pointer(stationary, 'down', x, y);
  await pause(350);
  const energy = Number(el('#filterToggle .glass-optics-layer').style.getPropertyValue('--optics-energy'));
  pointer(stationary, 'up', x, y);
  await idle();
  delete stationary.getBoundingClientRect;
  switchTab('collection', { animate: false });
  await idle();
  return { scrollError, rubberError, pull, geometryReads, energy };
}

async function chunk(index, cycles, mobile) {
  const { el, next, pause, scroll, touch, pointer, order, figure, idle } = qa;
  let interactions = 0;
  const peaks = { springs: 0, stages: 0, opticalFilters: 0 };
  async function block(label, work) {
    const key = `fct:${index}:${label}:${interactions}`;
    performance.mark(key + ':start');
    await work();
    performance.mark(key + ':end');
  }
  async function step(action, gap) {
    action();
    interactions++;
    if (gap) await pause(gap);
    peaks.springs = Math.max(peaks.springs, __perfActiveSprings());
    peaks.stages = Math.max(peaks.stages, document.querySelectorAll('.shared-stage, .shared-morph-skin').length);
    peaks.opticalFilters = Math.max(peaks.opticalFilters, document.querySelectorAll('.glass-optics-definitions filter').length);
  }
  const waitTransition = () => pause(260);
  const tab = name => () => switchTab(name);
  const filter = () => el('#filterToggle').click();
  await idle();
  const measured = await __performanceProbe.measure(async () => {
    for (let cycle = 0; cycle < cycles; cycle++) {
      await block('navigation', async () => {
        const nav = el('#mainTabs [data-tab="gallery"]');
        await step(() => { pointer(nav, 'down', 130, 780); pointer(nav, 'up', 130, 780); switchTab('gallery'); }, 55);
        await step(tab('wishlist'), 48);
        await step(tab('collection'), 265);
      });
      await block('order', async () => {
        await step(order, 135);
        await step(backToOrders, 185);
        await step(order, 180);
        await step(backToOrders, 310);
      });
      await block('nested', async () => {
        await step(order, 360);
        await step(figure, 455);
        await step(() => el('#modalImg').click(), 320);
        await step(() => lightboxNav(1), 165);
        await step(closeLightbox, 345);
        if (mobile) {
          const handle = el('#detailDragHandle');
          await step(() => { pointer(handle, 'down', 155, 25); pointer(handle, 'move', 155, 84); }, 40);
          await step(() => pointer(handle, 'cancel', 155, 84), 235);
        }
        await step(closeEntityDetail, 330);
        await step(backToOrders, 375);
        await waitTransition();
      });
      await block('menu', async () => {
        await step(filter, 75);
        await step(filter, 70);
        await step(filter, 140);
        await step(filter, 305);
      });
      await block('scroll', async () => {
        const pane = el('#detailPane');
        await step(() => scroll(pane, 0));
        await step(() => {
          pane.scrollTo({ top: Math.min(5200, pane.scrollHeight), behavior: 'smooth' });
        }, 525);
        await step(() => scroll(pane, pane.scrollHeight), 65);
      });
      if (mobile) {
        await block('rubber', async () => {
          const pane = el('#detailPane');
          await step(() => { touch(pane, 'start', 170, 635); touch(pane, 'move', 170, 510); }, 65);
          if (!pane.hasAttribute('data-rubber-band')) throw Error('Expected rubber band at lower edge');
          await step(() => touch(pane, cycle % 2 ? 'end' : 'cancel', 170, 510), 62);
          await step(() => {
            touch(pane, 'start', 170, 510); touch(pane, 'move', 170, 545);
          }, 42);
          await step(() => touch(pane, 'end', 170, 545), 380);
        });
      }
      scroll(el('#detailPane'), 0);
      await next();
    }
  });
  await idle();
  return { interactions, peaks, samples: measured.samples };
}

function snapshot() {
  const { domElements, handlers, connectedHandlers, detachedHandlers, observers, raf, flip, svg, blobs } =
    __performanceProbe.inspect();
  return { domElements, handlers, connectedHandlers, detachedHandlers, observers, raf, flip, svg, blobs: blobs.live,
    jobs: __perfInternals['js/animations.js'](), springs: __perfActiveSprings(),
    filters: document.querySelectorAll('.glass-optics-definitions filter').length,
    temporary: document.querySelectorAll('.shared-stage, .shared-morph-skin, [data-rubber-band], [data-rubber-content], ' +
      '[data-elastic-popover], [data-motion-press], [data-detail-drag]').length };
}

const rounded = value => value == null ? null : +value.toFixed(2);
function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => rounded(sorted[Math.ceil(sorted.length * p) - 1]);
  return { count: values.length, p50: at(.50), p95: at(.95), p99: at(.99) };
}

function traceResults(events) {
  const marks = events.filter(event => event.name.startsWith('fct:'));
  assert(marks.length > 10, 'No User Timing marks in the compositor trace');
  const { pid, tid } = marks[0];
  const relevant = events.filter(event => event.pid === pid);
  // The isolated headed window reports presentation feedback on the Viz display.
  // The same presentation can be reported twice, with identical timestamps.
  const frames = events.filter(event => event.name === 'Display::FrameDisplayed').map(event => event.ts);
  const drops = relevant.filter(event => event.name === 'DroppedFrame');
  const style = relevant.filter(event => event.tid === tid && event.name === 'UpdateLayoutTree' && event.ph === 'X');
  const layout = relevant.filter(event => event.tid === tid && event.name === 'Layout' && event.ph === 'X');
  assert(frames.length > 50, 'No renderer presentation timestamps from the compositor');

  function summarize(windows) {
    const intervals = [];
    let dropped = 0;
    let styleTime = 0;
    let layoutTime = 0;
    const within = (event, start, end) => event.ts >= start && event.ts < end;
    for (const [start, end] of windows) {
      const times = [...new Set(frames.filter(time => time >= start && time < end))].sort((a, b) => a - b);
      intervals.push(...times.slice(1).map((time, i) => (time - times[i]) / 1000));
      const dropsInRange = drops.filter(event => within(event, start, end));
      dropped += new Set(dropsInRange.map(event => event.args?.frameSeqId ?? event.ts)).size;
      styleTime += style.filter(event => within(event, start, end)).reduce((sum, event) => sum + event.dur, 0);
      layoutTime += layout.filter(event => within(event, start, end)).reduce((sum, event) => sum + event.dur, 0);
    }
    return { ...distribution(intervals), dropped, styleMs: rounded(styleTime / 1000), layoutMs: rounded(layoutTime / 1000) };
  }
  const ranges = Object.groupBy(marks.filter(mark => mark.name.endsWith(':start')), mark => mark.name.split(':')[2]);
  const windowFor = mark => [mark.ts, marks.find(end => end.name === mark.name.replace(/:start$/, ':end')).ts];
  return {
    stages: [0, 1, 2].map(index => summarize(marks.filter(mark => mark.name.startsWith(`fct:${index}:`) &&
      mark.name.endsWith(':start')).map(windowFor))),
    scenarios: Object.fromEntries(Object.entries(ranges).map(([name, list]) => [name, summarize(list.map(windowFor))]))
  };
}

async function runEdge(url) {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: false });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      serviceWorkers: 'block' });
    await context.addInitScript(installProbe);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const fixture = await page.evaluate(seed);
    console.log(JSON.stringify({ edge: browser.version(), ...fixture }));
    assert.equal(fixture.optics, 'enhanced');
    assert.equal(fixture.event, 'halloween');
    const optics = await page.evaluate(opticsChecks);
    console.log(JSON.stringify({ optics }));
    if (process.argv.includes('--diagnose')) return;
    assert(Math.abs(optics.scrollError) < .1 && Math.abs(optics.rubberError) < .2 && optics.pull > 20);
    assert(optics.geometryReads <= 2 && optics.energy > .5);

    const browserCdp = await browser.newBrowserCDPSession();
    const { gpu } = await browserCdp.send('SystemInfo.getInfo');
    console.log(JSON.stringify({ gpu: gpu.devices[0].deviceString, compositing: gpu.featureStatus.gpu_compositing,
      raster: gpu.featureStatus.rasterization }));
    const cdp = await context.newCDPSession(page);
    let layers;
    cdp.on('LayerTree.layerTreeDidChange', event => { if (event.layers) layers = event.layers.length; });
    await cdp.send('LayerTree.enable');
    const checkpoint = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize } = await cdp.send('Runtime.getHeapUsage');
      const dom = await cdp.send('Memory.getDOMCounters');
      return { ...(await page.evaluate(snapshot)), heapMiB: rounded(usedSize / 1048576), nativeDomNodes: dom.nodes, layers };
    };
    console.log(JSON.stringify({ warmup: await checkpoint() }));
    const trace = [];
    cdp.on('Tracing.dataCollected', event => { for (const row of event.value) trace.push(row); });
    await cdp.send('Tracing.start', { categories: 'benchmark,cc,viz,blink.user_timing,devtools.timeline,' +
      'disabled-by-default-display.framedisplayed,disabled-by-default-devtools.timeline.frame' });
    let interactions = 0;
    const checkpoints = [];
    for (let stage = 0; stage < 3; stage++) {
      const phase = await page.evaluate(`(${chunk})(${stage}, 2, true)`);
      interactions += phase.interactions;
      const idle = await checkpoint();
      assert.deepEqual(idle.jobs, { jobs: 0, effects: 0, popovers: 0 });
      assert(idle.springs === 0 && idle.raf === 0 && idle.temporary === 0 && idle.blobs === 0);
      checkpoints.push(idle);
      console.log(JSON.stringify({ stage, interactions, idle, peaks: phase.peaks, raf: distribution(phase.samples) }));
    }
    const ended = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await ended;
    assert(interactions >= 100 && interactions <= 200);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ render: traceResults(trace) }));
    const [first, , last] = checkpoints;
    assert(last.domElements <= first.domElements + 5 && last.observers === first.observers &&
      last.detachedHandlers <= first.detachedHandlers + 3 && last.layers <= first.layers + 4);
    await modes(page);
  } finally { await browser.close(); }
}

async function modes(page) {
  const settings = await page.evaluate(async () => {
    const { el, choose, order, figure, idle, pause, pointer } = qa;
    const profile = () => [document.body.dataset.motion, document.body.dataset.elastic, document.body.dataset.theme,
      document.body.dataset.glass, document.body.dataset.glassOptics];
    order();
    await pause(50);
    choose('sMotionQuality', 'simple');
    await idle();
    const orderVisible = !el('#orderDetailPane').hidden;
    applyUiTheme('light');
    setGlassStyle('clear');
    choose('sElasticMotion', 'expressive');
    choose('sGlassOptics', 'standard');
    el('#filterToggle').click();
    await pause(43);
    choose('sElasticMotion', 'off');
    await idle();
    const closedStandard = profile();
    closeFilters();
    await idle();
    choose('sMotionQuality', 'full');
    choose('sElasticMotion', 'soft');
    applyUiTheme('auto');
    setGlassStyle('frosted');
    choose('sGlassOptics', 'auto');
    figure();
    await pause(45);
    choose('sMotionQuality', 'off');
    await idle();
    const off = profile();
    const modalVisible = el('#modalOverlay').style.display === 'flex';
    closeEntityDetail();
    backToOrders();
    choose('sMotionQuality', 'full');
    await idle();
    const button = el('#filterToggle');
    pointer(button, 'down', 120, 45);
    await pause(45);
    choose('sGlassOptics', 'standard');
    choose('sGlassOptics', 'enhanced');
    pointer(button, 'cancel', 120, 45);
    await idle();
    return { orderVisible, closedStandard, off, modalVisible, profile: profile() };
  });
  assert(settings.orderVisible && settings.modalVisible);
  assert.deepEqual(settings.closedStandard, ['simple', 'off', 'light', 'clear', 'standard']);
  assert.deepEqual(settings.off.slice(0, 2), ['off', 'off']);
  await page.evaluate(() => { qa.order(); });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.waitForFunction(() => document.body.dataset.motion === 'off');
  const reduced = await page.evaluate(async () => {
    await qa.idle();
    return { active: __perfActiveSprings(), phase: Boolean(document.querySelector('[data-order-flight], .shared-stage')),
      picker: [CSS.supports('appearance', 'base-select'), CSS.supports('selector(::picker(select))'),
        getComputedStyle(qa.el('#wishPriorityFilter')).appearance, getComputedStyle(qa.el('#sMotionQuality')).appearance] };
  });
  assert(!reduced.active && !reduced.phase);
  console.log(JSON.stringify({ settings, reduced }));
}

async function runFloorp(url) {
  const browser = await floorp(url);
  try {
    console.log(JSON.stringify({ floorp: browser.version }));
    const fixture = await browser.evaluate(`(${seed})()`);
    const graphics = await browser.graphics?.();
    const before = await browser.memory(true);
    const desktop = await browser.evaluate(`(${chunk})(0, 1, false)`);
    const counters = await browser.evaluate(`(${snapshot})()`);
    const after = await browser.memory(true);
    assert(counters.raf === 0 && counters.temporary === 0 && counters.springs === 0);
    const picker = await browser.evaluate(`({
      base:CSS.supports('appearance','base-select'),
      pseudo:CSS.supports('selector(::picker(select))'),
      appearance:getComputedStyle(document.getElementById('wishPriorityFilter')).appearance
    })`);
    console.log(JSON.stringify({ fixture, graphics, picker, counters, raf: distribution(desktop.samples),
      heapBefore: before.heapBytes, heapAfter: after.heapBytes, method: after.method }));
  } finally { await browser.close(); }
}

async function main() {
  const site = await startServer();
  try {
    if (!process.argv.includes('--floorp')) await runEdge(site.url);
    if (process.argv.includes('--floorp')) await runFloorp(site.url);
  } finally { site.server.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
