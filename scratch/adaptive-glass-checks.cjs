const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer, chromium, floorp } = require('./performance-stress.cjs');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const filenames = {
  bright: 'Wallpaper/Spotlight/img50.jpg',
  dark: 'Screen/img102.jpg',
  colorful: 'Screen/img103.jpg'
};
const fixtureUrl = name => `/__qa/adaptive-${name}.jpg`;

async function fixtures() {
  const files = new Map([['/v1/sources', {
    body: JSON.stringify({ ok: true, data: { search: ['figuya'] } }), type: 'application/json'
  }]]);
  for (const [name, candidate] of Object.entries(filenames)) {
    const file = path.join(process.env.SystemRoot || 'C:/Windows', 'Web', candidate);
    await fs.access(file);
    files.set(fixtureUrl(name), { file, type: 'image/jpeg' });
  }
  return files;
}

async function seed(photos) {
  for (let attempt = 0; !window.apply || document.getElementById('dockExtra')?.parentElement.id !== 'glassOverlayRoot'; attempt++) {
    if (attempt === 99) throw Error('App did not initialize');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const names = ['Светлая фотография', 'Ночной пейзаж', 'Цветные слои', 'Фигурка'];
  const urls = [...photos, '/icons/icon-512.png'];
  localStorage.setItem('figureTracker.catalogApiUrl', location.origin);
  state.ratesAt = Date.now();
  state.items = Array.from({ length: 16 }, (_, index) => {
    const photo = (index + Math.floor(index / 8) * 2) % urls.length;
    return {
      id: 'glass-' + index, name: names[photo], orderNumber: 'GLASS-' + index,
      orderName: names[photo], store: 'Тестовая галерея', manufacturer: 'Figure Tracker',
      tracking: 'RR123456789JP', status: 'Депозит оплачен', priceOriginal: 80 + index, currency: 'EUR',
      releaseDate: 'Март 2027', imageUrls: [urls[photo]], createdAt: Date.now() - index * 1000
    };
  });
  state.wishlist = [];
  state.settings.eventThemes = { mode: 'standard' };
  (await import('/js/event-themes.js')).refreshEventTheme();
  applyUiTheme('dark');
  applyGlassStyle('clear');
  await Promise.all(urls.map(url => {
    const image = new Image();
    image.src = url;
    return image.decode();
  }));
  await window.apply(photos[1]);
  switchTab('gallery', { animate: false });
  document.getElementById('galleryPane').scrollTo({ top: 112, behavior: 'instant' });
  return { backdrop: CSS.supports('backdrop-filter', 'blur(1px)'),
    picker: CSS.supports('(appearance: base-select) and selector(::picker(select))') };
}

const evaluate = (browser, fn, args) => browser.evaluate(`(${fn.toString()})(${JSON.stringify(args)})`);

async function openMore() {
  const more = document.getElementById('dockMore');
  if (more.getAttribute('aria-expanded') !== 'true') more.click();
  for (let attempt = 0; attempt < 30; attempt++) {
    const pane = document.getElementById('dockExtra');
    if (pane.getBoundingClientRect().width && !pane.dataset.motionPhase) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('More menu did not settle');
}

function surfaceStyles() {
  const more = document.getElementById('dockExtra');
  const dock = document.getElementById('appSidebar');
  const surfaces = [more, dock].map(node => getComputedStyle(node));
  return {
    root: more.parentElement.id,
    material: surfaces.map(style => [style.backgroundColor, style.backdropFilter, style.opacity]),
    perRowBlur: [...more.querySelectorAll('button')].map(button => getComputedStyle(button).backdropFilter),
    colour: getComputedStyle(more.querySelector('button')).color,
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    bounds: more.getBoundingClientRect().toJSON(),
    dockTop: dock.getBoundingClientRect().top
  };
}

async function samples(browser, bounds) {
  const png = await browser.screenshot();
  return evaluate(browser, async ({ data, bounds }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    return [.42, .75].map(offset => {
      const { data: pixels } = ctx.getImageData(Math.round(bounds.left + bounds.width * offset),
        Math.round(bounds.top + 78), 12, 4);
      const sums = [0, 0, 0];
      const light = [];
      for (let i = 0; i < pixels.length; i += 4) {
        for (let j = 0; j < 3; j++) sums[j] += pixels[i + j];
        light.push((pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3);
      }
      return { rgb: sums.map(sum => Math.round(sum / light.length)), range: Math.max(...light) - Math.min(...light) };
    });
  }, { data: png.toString('base64'), bounds });
}

function contrast(a, b) {
  const luma = rgb => rgb.map(channel => channel / 255).map(channel =>
    channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
  const [low, high] = [luma(a), luma(b)].sort((x, y) => x - y);
  return (high + .05) / (low + .05);
}

async function checkPixels(browser, name) {
  const scene = opts => evaluate(browser, ({ backdrop, stripes }) => {
    let node = document.getElementById('qa-glass-background');
    if (!node) {
      node = document.createElement('div');
      node.id = 'qa-glass-background';
      node.inert = true;
      node.style = 'position:fixed;inset:0;z-index:80;pointer-events:none';
      document.body.append(node);
    }
    node.style.background = stripes
      ? 'repeating-linear-gradient(90deg,#ffffff70 0 1px,#00000070 1px 2px),' + backdrop : backdrop;
  }, opts);
  await scene({ backdrop: 'linear-gradient(90deg,#d24541 50%,#138bad 50%)', stripes: true });
  await delay(220);
  const dark = await evaluate(browser, surfaceStyles);
  assert.equal(dark.root, 'glassOverlayRoot');
  assert(dark.bounds.bottom <= dark.dockTop - 8);
  assert(dark.material.every(([, blur, opacity]) => blur.includes('blur(22px)') && opacity === '1'), JSON.stringify(dark));
  assert(dark.perRowBlur.every(blur => blur === 'none'), JSON.stringify(dark));
  const colours = await samples(browser, dark.bounds);
  assert(colours[0].rgb[0] - colours[1].rgb[0] >= 22 && colours[1].rgb[2] - colours[0].rgb[2] >= 18, JSON.stringify(colours));
  const captureShowsBlur = colours.every(pixel => pixel.range < 9);
  if (name === 'edge') assert(captureShowsBlur, JSON.stringify(colours));

  const checks = [];
  for (const [theme, mode] of [['dark', 'clear'], ['dark', 'frosted'], ['light', 'clear'], ['light', 'frosted']]) {
    await evaluate(browser, ([theme, mode]) => { applyUiTheme(theme); applyGlassStyle(mode); }, [theme, mode]);
    if (captureShowsBlur) await scene({ backdrop: theme === 'dark' ? 'white' : 'black' });
    await delay(240);
    const styles = await evaluate(browser, surfaceStyles);
    assert(styles.material.every(([, blur]) => blur.includes(mode === 'clear' ? 'blur(22px)' : 'blur(28px)')));
    if (captureShowsBlur) {
      const ink = styles.colour.match(/[\d.]+/g).slice(0, 3).map(Number);
      const pixels = await samples(browser, styles.bounds);
      const minimum = Math.min(...pixels.map(sample => contrast(sample.rgb, ink)));
      assert(minimum >= 4.5, JSON.stringify({ theme, mode, styles, pixels, minimum }));
      checks.push(`${theme}/${mode} ${minimum.toFixed(2)}:1`);
    }
  }
  await browser.evaluate('document.getElementById("qa-glass-background").remove()');
  return { captureShowsBlur, colours, checks };
}

async function checkMenus(browser) {
  return evaluate(browser, async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const measure = node => {
      const style = getComputedStyle(node);
      return [style.backdropFilter, style.backgroundColor, style.opacity];
    };
    document.getElementById('dockMore').click();
    await pause(340);
    switchTab('catalog', { animate: false });
    document.getElementById('catalogFiltersToggle').click();
    const filters = document.getElementById('catalogFiltersPanel');
    const select = document.getElementById('catalogFilterStock');
    const price = document.getElementById('catalogFilterMin');
    const filterValues = { style: measure(filters), modal: filters.matches(':modal'), picker: getComputedStyle(select).appearance,
      sameInputFill: getComputedStyle(price).backgroundColor === getComputedStyle(select).backgroundColor };
    document.getElementById('catalogFiltersClose').click();
    switchTab('gallery', { animate: false });
    const card = document.querySelector('#galleryGrid .gallery-card');
    openEntityDetail('collection', card.dataset.sharedId, card);
    await pause(720);
    const capsule = document.querySelector('.modal-side-actions');
    const actions = [...capsule.querySelectorAll('button')].filter(button => button.offsetWidth);
    const rail = { style: measure(capsule), actions: actions.length,
      targets: actions.every(button => button.offsetWidth >= 44 && button.offsetHeight >= 44 && button.textContent.trim() &&
        getComputedStyle(button.querySelector('svg')).backgroundColor === 'rgba(0, 0, 0, 0)') };
    closeModal();
    await pause(720);
    switchTab('collection', { animate: false });
    const order = document.querySelector('#ordersGrid .order-grid-card');
    openOrder(order.dataset.sharedId, order);
    await pause(720);
    const orderBar = document.querySelector('.order-action-bar');
    const orderActions = [...orderBar.querySelectorAll('.detail-action')];
    const orderValues = { style: measure(orderBar), count: orderActions.length,
      labels: orderActions.every(button => button.textContent.trim() && button.getAttribute('aria-label')) };
    backToOrders();
    await pause(720);
    clearForm();
    openForm({ skipDraft: true });
    const { addImportedMedia } = await import('/js/media-manager.js');
    addImportedMedia('figureMedia', '/icons/icon-192.png');
    const trigger = document.querySelector('#figureMedia [data-media-action="menu"]');
    trigger.click();
    const menu = document.getElementById('figureMediaActions');
    const media = { style: measure(menu), topLayer: menu.matches(':popover-open'),
      control: getComputedStyle(menu.querySelector('button')).backdropFilter };
    menu.querySelector('[data-media-action="closeMenu"]').click();
    closeForm();
    return { filters: filterValues, rail, order: orderValues, media };
  });
}

async function stress(browser) {
  return evaluate(browser, async () => {
    switchTab('gallery', { animate: false });
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const more = document.getElementById('dockMore');
    more.click();
    more.click();
    await pause(850);
    const before = __performanceProbe.inspect();
    for (let round = 0; round < 32; round++) {
      more.click();
      await pause(26);
      more.click();
      await pause(26);
    }
    await pause(1200);
    const after = __performanceProbe.inspect();
    const keys = ['domElements', 'svg', 'handlers', 'observers', 'raf', 'flip'];
    const fields = snapshot => Object.fromEntries([...keys.map(key => [key, snapshot[key]]), ['blobs', snapshot.blobs.live]]);
    return { before: fields(before), after: fields(after) };
  });
}

async function run(browser, name, directory, photos) {
  await browser.resize(390, 844);
  const support = await evaluate(browser, seed, photos);
  assert.equal(support.backdrop, true);
  if (directory && name === 'edge') {
    await delay(350);
    await fs.writeFile(path.join(directory, 'edge-gallery-backdrop.png'), await browser.screenshot());
  }
  if (name === 'edge') await browser.click('#dockMore');
  await evaluate(browser, openMore);
  await delay(750);
  if (directory && name === 'edge') {
    await fs.writeFile(path.join(directory, 'edge-dark-clear.png'), await browser.screenshot());
    await browser.evaluate('applyGlassStyle("frosted")');
    await delay(300);
    await fs.writeFile(path.join(directory, 'edge-dark-frosted.png'), await browser.screenshot());
    await browser.evaluate('applyGlassStyle("clear")');
  }
  const pixels = await checkPixels(browser, name);
  if (directory && name === 'edge') {
    await delay(350);
    await fs.writeFile(path.join(directory, 'edge-light-frosted.png'), await browser.screenshot());
  }
  const menus = await checkMenus(browser);
  assert(menus.filters.modal && menus.filters.sameInputFill && menus.filters.style[0].includes('blur(28px)'), JSON.stringify(menus));
  assert.equal(menus.filters.picker, support.picker ? 'base-select' : 'auto');
  assert(menus.rail.targets && menus.rail.actions >= 4 && menus.rail.style[0].includes('blur(28px)'), JSON.stringify(menus));
  assert(menus.order.count >= 5 && menus.order.labels && menus.order.style[0].includes('blur(28px)'), JSON.stringify(menus));
  assert(menus.media.topLayer && menus.media.style[0].includes('blur(28px)') && menus.media.control === 'none', JSON.stringify(menus));
  const timings = await stress(browser);
  assert.deepEqual(timings.after, timings.before);
  assert.deepEqual([timings.after.raf, timings.after.flip, timings.after.blobs], [0, 0, 0]);
  if (directory && name === 'edge') {
    await evaluate(browser, () => {
      applyUiTheme('dark');
      applyGlassStyle('clear');
      const card = document.querySelector('#galleryGrid .gallery-card');
      openEntityDetail('collection', card.dataset.sharedId, card);
    });
    await delay(900);
    await fs.writeFile(path.join(directory, 'edge-detail-actions.png'), await browser.screenshot());
  }
  if (name === 'edge' && support.picker) {
    await evaluate(browser, async () => {
      closeModal();
      await new Promise(resolve => setTimeout(resolve, 720));
      switchTab('catalog', { animate: false });
      document.getElementById('catalogFiltersToggle').click();
    });
    await browser.click('#catalogFilterStock');
    assert.equal(await browser.evaluate('document.getElementById("catalogFilterStock").matches(":open")'), true);
    if (directory) await fs.writeFile(path.join(directory, 'edge-stock-picker.png'), await browser.screenshot());
  }
  console.log(`PASS ${name} ${browser.version} ${JSON.stringify({ support, pixels, menus, timings })}`);
}

async function main() {
  const images = await fixtures();
  const site = await startServer(images);
  const directory = process.env.QA_ARTIFACT_DIR;
  if (directory) await fs.mkdir(directory, { recursive: true });
  try {
    for (const [name, launch] of [['edge', chromium], ['floorp', floorp]]) {
      if (process.argv.includes('--edge') && name !== 'edge' || process.argv.includes('--floorp') && name !== 'floorp') continue;
      const browser = await launch(site.url);
      try { await run(browser, name, directory, Object.keys(filenames).map(fixtureUrl)); }
      finally { await browser.close(); }
    }
  } finally { site.server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
