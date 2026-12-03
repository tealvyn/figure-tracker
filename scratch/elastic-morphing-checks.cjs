const assert = require('node:assert/strict');
const { startServer, chromium, floorp } = require('./performance-stress.cjs');

const runIn = (browser, fn, args) => browser.evaluate(`(${fn.toString()})(${JSON.stringify(args)})`);

async function seed() {
  window.morphPause = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.morphUntil = async test => {
    for (let i = 0; i < 160; i++) {
      if (test()) return;
      await morphPause(16);
    }
    throw Error('Morph test timed out');
  };
  await morphUntil(() => window.openOrder && document.body.dataset.elastic);
  const photo = '/icons/icon-512.png';
  const item = (id, number, status) => ({
    id, orderNumber: number, orderName: 'Parcel ' + number, name: 'Figure ' + id,
    status, store: 'Test shop', manufacturer: 'Test maker', priceOriginal: 125, currency: 'EUR',
    imageUrls: [photo], createdAt: Date.now()
  });
  state.ratesAt = Date.now();
  state.items = [
    item('sample', 'FIRST', 'Депозит оплачен'),
    { ...item('delivered', 'RECEIVED', 'Получено'), receivedAt: 1750000000000 },
    { ...item('stopped', 'CANCELLED', 'Отменено'), cancelledAt: 1750000000000 }
  ];
  state.wishlist = [];
  state.settings.eventThemes = { mode: 'standard' };
  (await import('/js/event-themes.js')).refreshEventTheme();
  const image = new Image();
  image.src = photo;
  await image.decode();
  await window.apply(photo);
  window.morphMode = mode => {
    const select = document.getElementById('sElasticMotion');
    select.value = mode;
    select.dispatchEvent(new Event('change'));
  };
  window.morphIdle = () => morphUntil(() => !document.querySelector('.shared-stage, .shared-morph-skin, [data-motion-phase]') &&
    Object.values(__perfInternals['js/animations.js']()).every(count => count === 0));
  switchTab('collection', { animate: false });
  await morphPause(600);
}

async function inspectFlight(kind) {
  const stageSelector = '.shared-stage-' + kind;
  const liveSelector = kind === 'order' ? '#orderDetailPane' : '#modalOverlay .modal-box';
  let maxStretch = 0;
  let overshoot = 0;
  let distortion = 0;
  let photoError = 0;
  let faceText = '';
  let hasPhoto = false;
  let shaped = false;
  let tapered = false;
  const path = [];
  let finalSkin;
  await morphUntil(() => document.querySelector(stageSelector));
  const started = performance.now();
  while (document.querySelector(stageSelector)) {
    const stage = document.querySelector(stageSelector);
    const shell = stage.querySelector('.shared-shell');
    const skin = shell.querySelector('.shared-skin');
    const frame = shell.getBoundingClientRect();
    const material = skin.getBoundingClientRect();
    const live = document.querySelector(liveSelector);
    const liveStyle = getComputedStyle(live);
    const face = shell.querySelector('.shared-card-face');
    const image = shell.querySelector('.shared-photo img');
    const edge = [frame.left - material.left, frame.top - material.top,
      material.right - frame.right, material.bottom - frame.bottom];
    if (+face.style.opacity > .15) faceText = face.textContent;
    hasPhoto ||= Boolean(image?.naturalWidth);
    const targetSkin = document.querySelector('.shared-morph-skin .shared-skin');
    shaped ||= Boolean(targetSkin);
    const sample = { at: performance.now() - started, box: [frame.x, frame.y, frame.width, frame.height] };
    path.push(sample);
    if (targetSkin) {
      const style = getComputedStyle(targetSkin);
      const rect = targetSkin.getBoundingClientRect();
      finalSkin = { box: [rect.x, rect.y, rect.width, rect.height], opacity: +targetSkin.parentElement.style.opacity,
        material: [style.backgroundColor, style.backgroundImage, style.borderTopColor, style.backdropFilter] };
      if (finalSkin.opacity > .04) sample.skin = finalSkin.box;
    }
    tapered ||= skin.style.borderRadius.split(' / ')[0].split(' ').length > 1;
    maxStretch = Math.max(maxStretch, ...edge.map(Math.abs));
    if (frame.width >= live.offsetWidth - 1 && frame.height >= live.offsetHeight - 1)
      overshoot = Math.max(overshoot, ...edge.map(Math.abs));
    if (liveStyle.transform !== 'none') {
      const matrix = new DOMMatrixReadOnly(liveStyle.transform);
      distortion = Math.max(distortion, Math.abs(matrix.a - matrix.d));
    }
    if (image?.naturalWidth) {
      const bounds = image.getBoundingClientRect();
      photoError = Math.max(photoError, Math.abs(bounds.width / bounds.height - image.naturalWidth / image.naturalHeight));
    }
    await morphPause(12);
  }
  const live = document.querySelector(liveSelector);
  const rect = live.getBoundingClientRect();
  const rest = [rect.x, rect.y, rect.width, rect.height];
  const error = box => Math.max(...box.map((value, i) => Math.abs(value - rest[i])));
  const meaningful = path.findLast(frame => error(frame.box) > 1 || (frame.skin && error(frame.skin) > 1))?.at ?? 0;
  let handoff;
  if (kind === 'detail' && finalSkin) {
    const style = getComputedStyle(live);
    const material = [style.backgroundColor, style.backgroundImage, style.borderTopColor, style.backdropFilter];
    handoff = {
      geometry: error(finalSkin.box), opacity: finalSkin.opacity,
      sameMaterial: material.every((part, i) => part === finalSkin.material[i]),
      transition: live.getAnimations().some(animation => /^(background|box-shadow|border)/.test(animation.transitionProperty || ''))
    };
  }
  return { maxStretch, overshoot, distortion, photoError, faceText, hasPhoto, shaped, tapered, meaningful, handoff };
}

async function check(browser, engine) {
  await browser.resize(1440, 900);
  await runIn(browser, seed);
  const inspection = inspectFlight.toString();
  const modes = [
    ['off', 'dark', 'frosted', 1440, 900],
    ['soft', 'light', 'clear', 1440, 900],
    ['expressive', 'dark', 'frosted', 390, 844]
  ];
  for (const [mode, theme, glass, width, height] of modes) {
    await browser.resize(width, height);
    await runIn(browser, async ([mode, theme, glass]) => {
      await morphPause(160);
      morphMode(mode);
      applyUiTheme(theme);
      applyGlassStyle(glass);
      await document.querySelector('#ordersGrid img').decode();
    }, [mode, theme, glass]);
    await browser.evaluate(`window.morphInspection = (${inspection})`);
    const result = await runIn(browser, async () => {
      const source = document.querySelector('#ordersGrid [data-shared-id="FIRST"]');
      openOrder('FIRST', source);
      const order = await morphInspection('order');
      const pane = document.getElementById('orderDetailPane');
      const orderReset = !pane.style.transform && !pane.style.clipPath && pane.dataset.orderNumber === 'FIRST';
      const figure = pane.querySelector('.order-figure-card');
      await figure.querySelector('img').decode();
      openEntityDetail('collection', 'sample', figure);
      const detail = await morphInspection('detail');
      openLightboxFromDetail();
      await morphIdle();
      const lightbox = getComputedStyle(document.getElementById('lightboxOverlay')).display === 'flex';
      closeLightbox();
      await morphIdle();
      closeEntityDetail();
      await morphIdle();
      const nested = figure === pane.querySelector('.order-figure-card') && !figure.matches('[data-shared-parked]');
      backToOrders();
      await morphIdle();
      return { order, detail, orderReset, photoReturned: source.isConnected && !source.matches('[data-shared-parked]'), nested, lightbox };
    });
    assert(result.orderReset && result.photoReturned && result.nested && result.lightbox, JSON.stringify(result));
    for (const [kind, text] of [['order', 'Parcel FIRST'], ['detail', 'Figure sample']]) {
      const sample = result[kind];
      assert(sample.hasPhoto && sample.faceText.includes(text) && sample.faceText.includes('125') &&
        sample.faceText.includes('Test shop'), JSON.stringify(sample));
      assert.equal(sample.shaped, mode !== 'off');
      if (mode !== 'off') {
        assert(sample.tapered && sample.maxStretch >= 2 && sample.overshoot > .1 &&
          sample.overshoot <= (mode === 'soft' ? 3.2 : 6.2) && sample.distortion < .001 &&
          sample.photoError < .01, JSON.stringify(sample));
        if (sample.handoff) assert(sample.handoff.geometry < .7 && sample.handoff.opacity > .99 &&
          sample.handoff.sameMaterial && !sample.handoff.transition, JSON.stringify(sample.handoff));
      }
    }
    console.log(`PASS ${engine} ${width}px ${mode} ${theme}/${glass} order, figure and Lightbox ${JSON.stringify({
      order: result.order.maxStretch, detail: result.detail.maxStretch,
      rebound: [result.order.overshoot, result.detail.overshoot], detailHandoff: result.detail.handoff,
      significantMotionMs: [result.order.meaningful, result.detail.meaningful]
    })}`);
  }

  const gesture = await runIn(browser, async () => {
    switchTab('gallery', { animate: false });
    const card = document.querySelector('.gallery-card[data-shared-id="sample"]');
    await card.querySelector('img').decode();
    openEntityDetail('collection', 'sample', card);
    await morphIdle();
    const box = document.querySelector('#modalOverlay .modal-box');
    const overlay = document.getElementById('modalOverlay');
    const handle = document.getElementById('detailDragHandle');
    const rest = box.getBoundingClientRect();
    const grip = handle.getBoundingClientRect();
    const pointer = (kind, dy) => handle.dispatchEvent(new PointerEvent(`pointer${kind}`, {
      bubbles: true, isPrimary: true, pointerId: 620, pointerType: 'touch', button: 0,
      clientX: grip.x + grip.width / 2, clientY: grip.y + 5 + dy
    }));
    pointer('down', 0);
    pointer('move', 65);
    await morphUntil(() => overlay.hasAttribute('data-detail-morph'));
    const pulled = getComputedStyle(overlay.querySelector('.modal-wrap'), '::before');
    const deformed = parseFloat(pulled.height) > box.offsetHeight && pulled.content !== 'none';
    pointer('cancel', 65);
    await morphUntil(() => !overlay.hasAttribute('data-detail-drag'));
    const recovered = box.getBoundingClientRect();
    pointer('down', 0);
    await morphPause(30);
    pointer('move', 225);
    await morphUntil(() => overlay.hasAttribute('data-detail-morph'));
    const before = box.getBoundingClientRect();
    pointer('up', 225);
    const shell = document.querySelector('.shared-stage-detail .shared-shell');
    const first = shell.getBoundingClientRect();
    const strain = first.bottom - shell.querySelector('.shared-skin').getBoundingClientRect().bottom;
    await morphIdle();
    return { deformed, strain, reset: Math.abs(recovered.top - rest.top) < .5 && Math.abs(recovered.height - rest.height) < .5,
      handoff: Math.abs(before.top - first.top) < .5 && Math.abs(before.width - first.width) < .5,
      hidden: getComputedStyle(overlay).display === 'none', card: card.isConnected && !card.hasAttribute('data-shared-parked') };
  });
  assert(gesture.deformed && gesture.strain < -1 && gesture.reset && gesture.handoff && gesture.hidden && gesture.card, JSON.stringify(gesture));
  console.log(`PASS ${engine} swipe cancellation and deformation handoff ${JSON.stringify(gesture)}`);

  const archive = await runIn(browser, async () => {
    switchTab('cancelled', { animate: false });
    const checks = [];
    for (const [kind, id] of [['received', 'RECEIVED'], ['cancelled', 'CANCELLED']]) {
      document.querySelector(`[data-archive-kind="${kind}"]`).click();
      const source = document.querySelector(`#cancelledOrdersGrid [data-shared-id="${id}"]`);
      await source.querySelector('img').decode();
      openOrder(id, source);
      checks.push(Boolean(document.querySelector('#view-cancelled .shared-morph-skin')));
      await morphIdle();
      backToOrders();
      await morphIdle();
      checks.push(source.isConnected && !source.hasAttribute('data-shared-parked'));
    }
    return checks;
  });
  assert.deepEqual(archive, [true, true, true, true]);

  const pan = await runIn(browser, async () => {
    switchTab('gallery', { animate: false });
    const card = document.querySelector('.gallery-card[data-shared-id="sample"]');
    openEntityDetail('collection', 'sample', card);
    await morphUntil(() => document.querySelector('#modalOverlay .shared-morph-skin'));
    switchTab('wishlist', { animate: false });
    const cleared = !document.querySelector('.shared-morph-skin, .shared-stage-detail, [data-shared-morph-box]');
    closeEntityDetail();
    await morphIdle();
    return cleared && !card.hasAttribute('data-shared-parked');
  });
  assert(pan);
  await runIn(browser, () => {
    switchTab('collection', { animate: false });
    openOrder('FIRST', document.querySelector('#ordersGrid [data-shared-id="FIRST"]'));
  });
  assert(await browser.evaluate('Boolean(document.querySelector(".shared-stage-order"))'));
  await browser.resize(844, 390);
  assert(await runIn(browser, async () => {
    await morphIdle();
    const pane = document.getElementById('orderDetailPane');
    const settled = !pane.hidden && !pane.style.transform && !pane.style.clipPath;
    backToOrders();
    await morphIdle();
    return settled;
  }));
  await browser.resize(390, 844);

  const stress = await runIn(browser, async () => {
    switchTab('collection', { animate: false });
    const source = document.querySelector('#ordersGrid [data-shared-id="FIRST"]');
    const fields = () => {
      const { domElements, svg, handlers, observers, raf, flip, blobs } = __performanceProbe.inspect();
      return { domElements, svg, handlers, observers, raf, flip, blobs: blobs.live,
        motion: __perfInternals['js/animations.js'](), shared: __perfInternals['js/shared-transitions.js']() };
    };
    await morphIdle();
    await morphUntil(() => __performanceProbe.inspect().raf === 0);
    const before = fields();
    let continuity = true;
    const shape = () => {
      const skin = document.querySelector('.shared-stage-order .shared-skin');
      const { x, y, width, height } = skin.getBoundingClientRect();
      return [x, y, width, height];
    };
    for (let i = 0; i < 12; i++) {
      openOrder('FIRST', source);
      await morphPause(56);
      const first = shape();
      backToOrders();
      const reversed = shape();
      continuity &&= reversed.every((value, i) => Math.abs(value - first[i]) < .2);
      await morphPause(27);
    }
    await morphIdle();
    await morphPause(120);
    return { before, after: fields(), continuity };
  });
  const { handlers: first, ...before } = stress.before;
  const { handlers: last, ...after } = stress.after;
  assert.deepEqual(after, before);
  assert(last <= first && stress.continuity, JSON.stringify(stress));
  assert.deepEqual(after.motion, { jobs: 0, effects: 0, popovers: 0 });
  assert.deepEqual(after.shared, { running: false, parked: false });
  console.log(`PASS ${engine} ${browser.version} archive, 12 rapid reversals, stable idle resources`);
}

async function main() {
  const site = await startServer();
  try {
    for (const [engine, launch] of [['edge', chromium], ['floorp', floorp]]) {
      if (process.argv.includes('--edge') && engine !== 'edge' || process.argv.includes('--floorp') && engine !== 'floorp') continue;
      const browser = await launch(site.url);
      try { await check(browser, engine); }
      finally { await browser.close(); }
    }
  } finally { site.server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
