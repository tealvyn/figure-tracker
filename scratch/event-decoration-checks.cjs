const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const screenshots = path.join(root, 'reports', 'event-themes');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json'
};
const events = ['halloween', 'christmas', 'new-year', 'winter', 'valentine', 'sakura', 'summer', 'autumn', 'miku-day', 'miku-birthday'];
const phones = new Set(['christmas', 'winter', 'sakura', 'summer', 'miku-birthday']);

function svgData(width, height, body) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

function samplePhoto(base, light, dark, form) {
  const pet = form === 'cat'
    ? '<path d="M124 141c-24-30-61-68-43-94 22-13 63 37 69 42 18-7 45-8 63 0 15-22 48-56 71-47 19 15-5 71-33 98 36 31 22 86-5 98-36 28-109 26-143-6-16-16-18-66 21-91Z"/>'
    : form === 'rabbit'
      ? '<path d="M117 153C93 97 104 17 126 13c32-1 55 79 56 111 8-1 18 0 25 2 6-60 39-119 65-105 20 12 9 92-28 135 31 21 25 64 14 77-22 30-84 40-126 15-36-21-48-65-15-95Z"/>'
      : '<path d="M53 176c8-43 42-55 75-55 6-43 40-70 72-70 43 0 56 31 56 53 31 4 52 22 54 52 43 1 57 21 53 48-5 34-62 45-147 46-85 0-173-5-163-74Z"/>';
  return svgData(390, 286, `
    <defs><linearGradient id="back" x2="1" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
    <radialGradient id="figure" cx=".28" cy=".2" r=".9"><stop stop-color="#fff8ec"/><stop offset=".5" stop-color="${light}"/><stop offset="1" stop-color="${base}"/></radialGradient>
    <radialGradient id="shine"><stop stop-color="#fff8e7" stop-opacity=".52"/><stop offset="1" stop-color="#fff9e9" stop-opacity="0"/></radialGradient></defs>
    <rect width="390" height="286" fill="url(#back)"/><circle r="153" cx="104" cy="35" fill="url(#shine)"/>
    <path d="M0 235Q120 192 390 212v74H0Z" fill="#161629" opacity=".24"/>
    <ellipse cx="195" cy="251" rx="110" ry="22" fill="#15152c" opacity=".34"/>
    <g transform="translate(22 1) scale(.92)" fill="url(#figure)" stroke="#fff7ee" stroke-opacity=".26" stroke-width="2">${pet}</g>
    <g fill="#2f2540"><ellipse cx="163" cy="178" rx="5" ry="7"/><ellipse cx="222" cy="178" rx="5" ry="7"/></g>
    <path d="M184 191q9 10 19 0" fill="none" stroke="#392548" stroke-width="3" stroke-linecap="round"/>
    <path d="M146 192h9m75 0h9" stroke="#f0a9b7" opacity=".75" stroke-width="5" stroke-linecap="round"/>
    <circle cx="308" cy="54" r="19" fill="url(#shine)"/><circle cx="338" cy="70" r="12" fill="url(#shine)"/>
  `);
}

const wallpaper = svgData(1100, 950, `
  <defs><linearGradient id="sky" x2=".78" y2="1"><stop stop-color="#314866"/><stop offset=".53" stop-color="#9b899e"/><stop offset="1" stop-color="#dac3aa"/></linearGradient>
  <radialGradient id="light"><stop stop-color="#ffe7bd" stop-opacity=".68"/><stop offset="1" stop-color="#ffe7bd" stop-opacity="0"/></radialGradient></defs>
  <rect width="1100" height="950" fill="url(#sky)"/>
  <circle cx="885" cy="205" r="410" fill="url(#light)"/>
  <path d="M0 664 183 537l170 96 183-184 276 209 120-100 168 115v277H0Z" fill="#445677"/>
  <path d="M0 776q281-140 410-85t303-20q171-34 387 124v155H0Z" fill="#293c5c"/>
  <path d="M0 880q297-170 608-42 234 56 492-60v172H0Z" fill="#28334f"/>
`);
const photos = [
  samplePhoto('#ba6e77', '#ffbfb1', '#4a3854', 'cat'),
  samplePhoto('#58808a', '#c6e5d9', '#2d3c63', 'rabbit'),
  samplePhoto('#6e7daf', '#c6ccef', '#393055', 'cloud')
];
const sample = [
  { name: 'Terrace cat', orderNumber: 'FT-042', store: 'AmiAmi', priceOriginal: 84, status: 'Получено' },
  { name: 'Moon rabbit', orderNumber: 'FT-118', store: 'Good Smile', priceOriginal: 112, status: 'Депозит оплачен' },
  { name: 'Blue hour', orderNumber: 'FT-207', store: 'Solaris Japan', priceOriginal: 64, status: 'Не оплачено' }
].map((entry, index) => ({
  ...entry, id: `figure-${index}`, orderName: entry.store, currency: 'EUR',
  imageUrl: photos[index], imageUrls: [photos[index]]
}));

function createServer() {
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
    response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    response.end(fs.readFileSync(file));
  });
}

async function openFixture(context, url, data, beforeLoad) {
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  await beforeLoad?.(page);
  await page.addInitScript(({ settings, photo, items }) => {
    if (localStorage.getItem('fctV2')) return;
    localStorage.setItem('fctV2', JSON.stringify({ settings, items, wishlist: [], ratesAt: Date.now() }));
    localStorage.setItem('glass_style', settings.glassStyle);
    localStorage.setItem('fctV2Lang', 'en');
    localStorage.setItem('fctPinnedBackground', photo);
  }, { settings: data, photo: wallpaper, items: sample });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.state && document.body.dataset.motion);
  if (data.eventThemes?.mode && data.eventThemes.mode !== 'automatic') {
    await page.waitForFunction(id => document.body.dataset.eventTheme === id, data.eventThemes.mode);
  }
  return page;
}

async function waitForArtwork(page) {
  await page.evaluate(async () => {
    const images = [...document.querySelectorAll('.event-scene-art, .order-grid-thumb')];
    await Promise.all(images.map(image => {
      image.loading = 'eager';
      return image.decode();
    }));
    const placeholders = ['.event-banner', '.event-dock-trim'];
    await Promise.all(placeholders.map(selector => {
      const url = document.querySelector(selector).style.backgroundImage.match(/^url\("(.+)"\)$/)?.[1];
      if (!url) return;
      const image = new Image();
      image.src = url;
      return image.decode();
    }));
    await document.fonts.ready;
  });
  await page.waitForFunction(() => [...document.querySelectorAll('.background-frame')].some(frame => frame.style.backgroundImage.includes('data:image')));
}

async function checkDecorations(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  try {
    const page = await openFixture(context, url, {
      theme: 'dark', glassStyle: 'frosted', eventThemes: { mode: 'automatic', decorations: true }
    }, page => page.clock.install({ time: new Date(2026, 9, 19, 23, 59, 50) }));
    const body = page.locator('body');
    const scene = page.locator('.event-scene');
    assert.equal(await body.getAttribute('data-event-art'), 'autumn');
    await page.clock.fastForward(11000);
    assert.equal(await body.getAttribute('data-event-art'), 'halloween');
    assert.equal(await body.getAttribute('data-event-decor'), 'full');
    await waitForArtwork(page);
    const dock = await page.locator('#appSidebar').boundingBox();
    const trim = await page.locator('.event-dock-trim').boundingBox();
    const header = await page.locator('.workspace-header').boundingBox();
    const banner = await page.locator('.event-banner').boundingBox();
    assert(trim.y + trim.height <= dock.y + 2.1);
    assert(banner.y >= header.y + header.height);
    assert.match(await page.locator('.collection-intro h1').evaluate(el => getComputedStyle(el, '::after').backgroundImage), /halloween\/badge.svg/);
    assert.equal(await page.evaluate(() => {
      const decorations = [...document.querySelectorAll('.event-scene, .event-scene-art, .event-banner, .event-dock-trim')];
      return decorations.every(el => el.getAttribute('aria-hidden') === 'true' && getComputedStyle(el).pointerEvents === 'none') &&
        Number(getComputedStyle(document.querySelector('.app-background')).zIndex) <
        Number(getComputedStyle(document.getElementById('lightboxOverlay')).zIndex);
    }), true);
    await page.locator('#filterToggle').click();
    await page.locator('#workspaceFilters').waitFor({ state: 'visible' });
    assert.match(await page.locator('#workspaceFilters').evaluate(el => getComputedStyle(el, '::after').backgroundImage), /halloween\/crest.svg/);
    await page.keyboard.press('Escape');
    await page.locator('.order-grid-card').first().click();
    await page.locator('#orderDetailPane').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.halloweenPieces = [...document.querySelectorAll('.event-scene-art')];
      applyUiTheme('light');
      applyGlassStyle('clear');
      switchTab('settings', { animate: false });
    });
    assert.deepEqual(await page.evaluate(() => [document.body.dataset.theme, document.body.dataset.glass]), ['light', 'clear']);
    assert.equal(await page.evaluate(() => halloweenPieces.every(el => el.isConnected)), true);
    const settings = page.locator('#eventThemeSettings');
    await settings.locator('.event-theme-panel > summary').click();
    const level = settings.locator('#eventDecorationLevel');
    const moving = settings.locator('[data-event-setting="decorationMotion"]');
    const theme = settings.locator('#eventThemeChoice');
    const control = name => settings.locator(`[data-event-action="${name}"]`);
    const spider = scene.locator('[data-motion-art="sway"]');
    await moving.uncheck();
    assert.equal(await spider.evaluate(e => getComputedStyle(e).animationName), 'none');
    assert.equal(await page.evaluate(() => halloweenPieces.every(el => el.isConnected)), true);
    await moving.check();
    assert.equal(await spider.evaluate(e => getComputedStyle(e).animationName), 'event-art-sway');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await spider.evaluate(e => getComputedStyle(e).animationPlayState), 'paused');
    assert.equal(await page.evaluate(() => halloweenPieces.every(el => el.isConnected)), true);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await spider.evaluate(e => getComputedStyle(e).animationPlayState), 'running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.body.hasAttribute('data-event-motion'));
    assert.equal(await spider.isVisible(), true);
    assert.equal(await spider.evaluate(e => getComputedStyle(e).animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await level.selectOption('minimal');
    assert.equal(await scene.locator('img').count(), 1);
    assert.equal(await page.locator('.event-banner').isVisible(), false);
    await level.selectOption('off');
    assert.equal(await scene.locator('img').count(), 0);
    assert.equal(await body.getAttribute('data-event-theme'), 'halloween');
    await level.selectOption('full');
    await theme.selectOption('sakura');
    await control('preview').click();
    assert.equal(await body.getAttribute('data-event-art'), 'sakura');
    assert.equal(await page.evaluate(() => halloweenPieces.some(el => el.isConnected)), false);
    await page.waitForFunction(() => document.getAnimations().filter(a => a.animationName?.startsWith('event-art-')).length === 4);
    await page.clock.fastForward(12500);
    assert.equal(await body.getAttribute('data-event-art'), 'halloween');
    await page.setViewportSize({ width: 875, height: 800 });
    await page.waitForFunction(() => document.querySelectorAll('.event-scene-art').length === 4);
    assert.equal(await page.locator('#appSidebar').evaluate(el => el.getBoundingClientRect().top > 650), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.querySelectorAll('.event-scene-art').length === 5);
    assert.equal(await page.evaluate(photo => localStorage.getItem('fctPinnedBackground') === photo &&
      [...document.querySelectorAll('.background-frame')].some(frame => frame.style.backgroundImage.includes(photo)), wallpaper), true);

    await page.evaluate(async ids => {
      const { refreshEventTheme } = await import('/js/event-themes.js');
      for (let i = 0; i < 4; i++) {
        for (const mode of ids) {
          const previous = [...document.querySelectorAll('.event-scene-art')];
          const sameTheme = document.body.dataset.eventArt === mode;
          state.settings.eventThemes = { ...state.settings.eventThemes, mode };
          refreshEventTheme();
          if (previous.some(el => el.isConnected !== sameTheme)) throw Error(`Unexpected SVG replacement for ${mode}`);
          const count = document.querySelectorAll('.event-scene-art').length;
          if (!count || count > 7) throw Error(`Unexpected scene size: ${count}`);
          const animations = document.getAnimations().filter(a => a.animationName?.startsWith('event-art-'));
          if (animations.length > 4) throw Error(`Too many active CSS animations: ${animations.length}`);
        }
      }
      state.settings.eventThemes = { ...state.settings.eventThemes, mode: 'halloween' };
      refreshEventTheme();
    }, events);
    await level.selectOption('off');
    await page.mouse.move(1440 - 3, 3);
    assert.equal(await scene.locator('img').count(), 0);
    await page.evaluate(() => {
      const dock = document.getElementById('appSidebar');
      const start = dock.getBoundingClientRect().width;
      const pauseWidth = event => {
        if (event.target !== dock || event.propertyName !== 'width') return;
        const transition = dock.getAnimations().find(animation => animation.transitionProperty === 'width');
        if (!transition) return;
        transition.pause();
        window.pausedDockWidth = transition;
        dock.removeEventListener('transitionrun', pauseWidth);
      };
      dock.addEventListener('transitionrun', pauseWidth);
      dock.style.transition = 'width 30s linear';
      dock.style.width = `${start + 30}px`;
    });
    await page.clock.runFor(64);
    await page.waitForFunction(() => window.pausedDockWidth?.playState === 'paused');
    await page.clock.runFor(2000);
    await page.evaluate(() => {
      let count = 0;
      const sources = new Set();
      const original = requestAnimationFrame;
      window.requestAnimationFrame = callback => {
        count++;
        sources.add(new Error().stack.split('\n')[2].trim());
        return original(callback);
      };
      window.animationFrameCalls = () => ({ count, sources: [...sources] });
    });
    await page.clock.runFor(1000);
    assert.deepEqual(await page.evaluate(() => animationFrameCalls()), { count: 0, sources: [] });
    assert.equal(await page.evaluate(() => pausedDockWidth.playState), 'paused');
    console.log('PASS schedule, preview, migration, settings, hit areas, motion controls, background and stable resources');
  } finally {
    await context.close();
  }
}

async function checkOffline(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, serviceWorkers: 'allow', reducedMotion: 'reduce' });
  try {
    const page = await openFixture(context, url, { eventThemes: { mode: 'halloween', decorations: false } });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20000 });
    const files = fs.readdirSync(path.join(root, 'assets/events')).flatMap(folder =>
      fs.readdirSync(path.join(root, 'assets/events', folder)).map(asset => `/assets/events/${folder}/${asset}`)
    );
    assert.deepEqual(await page.evaluate(async files => {
      const artwork = await Promise.all(files.map(path => caches.match(path)));
      return files.filter((_, index) => !artwork[index]?.ok);
    }, files), []);
    await context.setOffline(true);
    await page.evaluate(async () => {
      state.settings.eventThemes = { mode: 'miku-birthday', decorations: 'full' };
      (await import('/js/event-themes.js')).refreshEventTheme();
    });
    await waitForArtwork(page);
    assert.equal(await page.locator('body').getAttribute('data-event-art'), 'miku-birthday');
    console.log(`PASS offline theme switch and all ${files.length} cached SVG assets`);
  } finally {
    await context.close();
  }
}

async function takeScreenshots(browser, url, ids) {
  fs.mkdirSync(screenshots, { recursive: true });
  for (const id of ids) {
    for (const mobile of [false, true]) {
      const size = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
      const context = await browser.newContext({
        viewport: size, hasTouch: mobile, isMobile: mobile, deviceScaleFactor: 1,
        serviceWorkers: 'block', reducedMotion: 'reduce'
      });
      try {
        const light = mobile !== phones.has(id);
        const theme = light ? 'light' : 'dark';
        const glassStyle = light ? 'clear' : 'frosted';
        const page = await openFixture(context, url, { theme, glassStyle, eventThemes: { mode: id, decorations: 'full' } });
        await waitForArtwork(page);
        await page.screenshot({ path: path.join(screenshots, `${id}-${mobile ? 'mobile' : 'desktop'}.jpg`), quality: 91 });
      } finally {
        await context.close();
      }
    }
    console.log(`PASS desktop and mobile screenshots for ${id}`);
  }
}

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    if (!process.argv.includes('--halloween') && !process.argv.includes('--screenshots-only')) {
      await checkDecorations(browser, url);
      await checkOffline(browser, url);
    }
    if (!process.argv.includes('--checks-only')) {
      await takeScreenshots(browser, url, process.argv.includes('--halloween') ? ['halloween'] : events);
    }
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
