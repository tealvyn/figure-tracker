const assert = require('node:assert/strict');
const { startServer, chromium, floorp } = require('./performance-stress.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const runIn = (browser, fn, args) => browser.evaluate(`(${fn.toString()})(${JSON.stringify(args)})`);

async function seed() {
  for (let attempt = 0; !window.switchTab || !document.body.dataset.elastic; attempt++) {
    if (attempt === 99) throw Error('Application initialization timed out');
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  state.ratesAt = Date.now();
  state.items = [{ id: 'elastic-qa', name: 'Test figure', store: 'Test shop', orderNumber: 'QA-E1',
    orderName: 'Test parcel', priceOriginal: 7200, currency: 'JPY', status: 'Депозит оплачен',
    imageUrls: ['/icons/icon-512.png'], createdAt: Date.now() }];
  state.wishlist = [];
  state.settings.eventThemes = { mode: 'standard' };
  (await import('/js/event-themes.js')).refreshEventTheme();
  localStorage.setItem('figureTracker.catalogApiUrl', location.origin);
  window.qaElasticMode = mode => {
    const control = document.getElementById('sElasticMotion');
    control.value = mode;
    control.dispatchEvent(new Event('change'));
  };
  window.qaWait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await window.apply('/icons/icon-512.png');
  switchTab('collection', { animate: false });
  await qaWait(520);
}

async function testPress(mode) {
  qaElasticMode(mode);
  const control = document.getElementById('addItemBtn');
  const bounds = control.getBoundingClientRect();
  const x = bounds.x + bounds.width * .66;
  const y = bounds.y + bounds.height * .5;
  const pointer = (kind, offset = 0) => control.dispatchEvent(new PointerEvent(`pointer${kind}`, {
    bubbles: true, isPrimary: true, pointerId: 31, pointerType: 'touch', button: 0, clientX: x + offset, clientY: y
  }));
  const axes = () => control.style.getPropertyValue('--elastic-axes').split(' ').map(Number);
  pointer('down');
  await qaWait(28);
  pointer('move', 8);
  await qaWait(184);
  const compressed = axes();
  const pushed = getComputedStyle(control, '::before').scale;
  const hit = control.getBoundingClientRect();
  pointer('up', 8);
  const frames = [];
  const began = performance.now();
  let settled;
  while (performance.now() - began < 680) {
    await qaWait(12);
    if (!control.hasAttribute('data-motion-press')) { settled = performance.now() - began; break; }
    frames.push(...axes());
  }
  pointer('down');
  await qaWait(60);
  pointer('up');
  await qaWait(36);
  const before = axes();
  pointer('down');
  const continued = axes();
  pointer('cancel');
  await qaWait(650);
  return { compressed, pushed, stableHit: Math.abs(bounds.width - hit.width) < .1 && Math.abs(bounds.x - hit.x) < .1,
    rebound: Math.max(...frames), settled, before, continued, idle: !control.hasAttribute('data-motion-press') };
}

async function testIndicator(size) {
  qaElasticMode('expressive');
  switchTab('collection', { animate: false });
  await qaWait(130);
  const root = document.getElementById('appSidebar');
  const bubble = document.getElementById('liquidNavIndicator');
  const original = root.querySelector('.nav-tab.active');
  const length = node => node.getBoundingClientRect()[size === 'mobile' ? 'width' : 'height'];
  const rest = length(bubble);
  switchTab('gallery');
  let asymmetric = false;
  let peak = rest;
  for (let i = 0; i < 8; i++) {
    await qaWait(14);
    peak = Math.max(peak, length(bubble));
    asymmetric ||= bubble.style.borderRadius.trim().split(/\s+/).length > 1;
  }
  switchTab('wishlist');
  await qaWait(35);
  switchTab('collection');
  await qaWait(800);
  const atRest = bubble.getBoundingClientRect();
  const target = original.getBoundingClientRect();
  return { asymmetric, peak, rest, reset: !bubble.style.borderRadius &&
    Math.abs(atRest.x - target.x) < 1 && Math.abs(atRest.y - target.y) < 1 &&
    Math.abs(atRest.width - target.width) < 1, active: root.querySelectorAll('.nav-tab.active').length };
}

async function testMenu(size) {
  const trigger = document.querySelector(size === 'mobile' ? '#dockMore' : '#headerDataMenu summary');
  const menu = document.getElementById(size === 'mobile' ? 'dockExtra' : 'headerDataActions');
  qaElasticMode('expressive');
  trigger.click();
  const initial = getComputedStyle(menu).clipPath;
  const origin = getComputedStyle(menu).transformOrigin;
  const children = [...menu.querySelectorAll('button')].filter(button => button.offsetWidth);
  await qaWait(77);
  trigger.click();
  await qaWait(39);
  const closing = menu.dataset.elasticPopover;
  const clip = getComputedStyle(menu).clipPath;
  trigger.click();
  const retarget = getComputedStyle(menu).clipPath;
  await qaWait(850);
  const settled = getComputedStyle(menu).clipPath;
  trigger.click();
  await qaWait(800);
  return { initial, origin, content: children.length, closing, samePose: clip === retarget, settled,
    hidden: menu.hidden, inert: menu.inert, pending: Boolean(menu.dataset.elasticPopover) };
}

async function stress() {
  const more = document.getElementById('dockMore');
  const fields = () => {
    const { domElements, svg, handlers, observers, raf, flip, blobs } = __performanceProbe.inspect();
    return { domElements, svg, handlers, observers, raf, flip, blobs: blobs.live, engine: __perfInternals['js/animations.js']() };
  };
  await qaWait(650);
  const before = fields();
  for (let i = 0; i < 22; i++) {
    more.click();
    await qaWait(21);
    more.click();
    await qaWait(19);
  }
  await qaWait(650);
  return { before, after: fields() };
}

async function check(browser, name) {
  await browser.resize(390, 844);
  await runIn(browser, seed);
  assert.equal(await browser.evaluate('document.body.dataset.elastic'), 'soft');
  for (const [mode, cap] of [['soft', 1.006], ['expressive', 1.012]]) {
    const result = await runIn(browser, testPress, mode);
    assert(result.stableHit && result.idle && result.pushed !== 'none', JSON.stringify(result));
    assert(Math.min(...result.compressed) < .981 && Math.abs(result.compressed[0] - result.compressed[1]) > .0015, JSON.stringify(result));
    assert(result.rebound > (mode === 'soft' ? .998 : 1) && result.rebound <= cap && result.settled < 620, JSON.stringify(result));
    assert.deepEqual(result.before, result.continued);
    console.log(`PASS ${name} ${mode} press ${JSON.stringify(result)}`);
  }
  const modes = await runIn(browser, async () => {
    qaElasticMode('off');
    const off = document.body.dataset.elastic;
    const target = document.getElementById('addItemBtn');
    const press = type => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 48, pointerType: 'mouse', button: 0
    }));
    press('pointerdown');
    await qaWait(116);
    const standardPress = Number.parseFloat(getComputedStyle(target).scale) < .99 &&
      !target.hasAttribute('data-elastic-press');
    press('pointercancel');
    qaElasticMode('expressive');
    const motion = document.getElementById('sMotionQuality');
    motion.value = 'off';
    motion.dispatchEvent(new Event('change'));
    const disabled = document.body.dataset.elastic;
    motion.value = 'simple';
    motion.dispatchEvent(new Event('change'));
    const simple = document.body.dataset.elastic;
    motion.value = 'full';
    motion.dispatchEvent(new Event('change'));
    return { off, standardPress, disabled, simple, saved: localStorage.getItem('fctElasticMotion') };
  });
  assert.deepEqual(modes, { off: 'off', standardPress: true, disabled: 'off', simple: 'expressive', saved: 'expressive' });

  for (const [mode, theme, glass, width, height] of [
    ['mobile', 'dark', 'clear', 390, 844], ['desktop', 'light', 'frosted', 1440, 900]
  ]) {
    await browser.resize(width, height);
    await runIn(browser, ([theme, glass]) => { applyUiTheme(theme); applyGlassStyle(glass); }, [theme, glass]);
    const shape = await runIn(browser, testIndicator, mode);
    assert(shape.asymmetric && shape.peak >= shape.rest + 2 && shape.peak <= shape.rest + 13.1 &&
      shape.reset && shape.active === 1, JSON.stringify(shape));
    const menu = await runIn(browser, testMenu, mode);
    assert(menu.initial.includes('inset(') && menu.content >= 3 && menu.samePose && menu.closing === 'closing' &&
      menu.settled === 'none' && menu.hidden && !menu.inert && !menu.pending, JSON.stringify(menu));
    console.log(`PASS ${name} ${mode} ${theme}/${glass} bubble ${JSON.stringify(shape)} and popover`);
  }

  await browser.resize(390, 844);
  const anchoredSheet = await runIn(browser, async () => {
    await qaWait(165);
    switchTab('catalog', { animate: false });
    document.getElementById('catalogFiltersToggle').click();
    const panel = document.getElementById('catalogFiltersPanel');
    const start = panel.getBoundingClientRect();
    await qaWait(550);
    return { start: start.top, end: panel.getBoundingClientRect().top };
  });
  assert(anchoredSheet.end - anchoredSheet.start > 100, JSON.stringify(anchoredSheet));
  assert.equal(await browser.evaluate('document.getElementById("catalogFiltersPanel").open'), true);
  if (name === 'edge') {
    await browser.click('#catalogFilterStock');
    const picker = await runIn(browser, () => {
      const field = document.getElementById('catalogFilterStock');
      return field.matches(':open') && getComputedStyle(field, '::picker(select)').transitionProperty.includes('overlay');
    });
    assert(picker);
  }
  const layers = await runIn(browser, async () => {
    switchTab('collection', { animate: false });
    clearForm();
    openForm({ skipDraft: true });
    await qaWait(370);
    const media = await import('/js/media-manager.js');
    media.addImportedMedia('figureMedia', '/icons/icon-192.png');
    document.querySelector('#figureMedia [data-media-action="menu"]').click();
    const menu = document.getElementById('figureMediaActions');
    const entered = menu.matches(':popover-open') && menu.dataset.elasticPopover === 'opening';
    menu.querySelector('[data-media-action="closeMenu"]').click();
    const exited = menu.dataset.elasticPopover === 'closing';
    window.dispatchEvent(new Event('blur'));
    const hidden = menu.hidden && !menu.matches(':popover-open') && !menu.inert;
    closeForm();
    return { entered, exited, hidden };
  });
  assert.deepEqual(layers, { entered: true, exited: true, hidden: true });
  const resources = await runIn(browser, stress);
  const { handlers: beforeHandlers, ...before } = resources.before;
  const { handlers: afterHandlers, ...after } = resources.after;
  assert.deepEqual(after, before);
  assert(afterHandlers <= beforeHandlers, JSON.stringify(resources));
  assert.deepEqual(resources.after.engine, { jobs: 0, effects: 0, popovers: 0 });
  assert.deepEqual([resources.after.raf, resources.after.flip, resources.after.blobs], [0, 0, 0]);
  console.log(`PASS ${name} ${browser.version} modes, native overlays, cancellation and 22 rapid menu cycles`);
}

async function main() {
  const site = await startServer(new Map([['/v1/sources', {
    type: 'application/json', body: JSON.stringify({ ok: true, data: { search: ['figuya'] } })
  }]]));
  try {
    for (const [name, launch] of [['edge', chromium], ['floorp', floorp]]) {
      if (process.argv.includes('--edge') && name !== 'edge' || process.argv.includes('--floorp') && name !== 'floorp') continue;
      const browser = await launch(site.url);
      try { await check(browser, name); }
      finally { await browser.close(); }
    }
  } finally { site.server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
