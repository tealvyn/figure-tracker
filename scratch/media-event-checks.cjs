const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const date = (year, month, day) => new Date(year, month - 1, day, 12);

async function checkCalendar() {
  const { EVENT_THEMES, eventIncludesDate, nextLocalMidnight, resolveEventTheme } = await import('../js/event-themes.js');
  assert.equal(EVENT_THEMES.length, 10);
  const fixtures = [
    [2026, 1, 1, 'new-year'], [2026, 1, 7, 'new-year'], [2026, 1, 8, 'winter'],
    [2026, 2, 9, 'winter'], [2026, 2, 10, 'valentine'], [2026, 2, 15, 'valentine'],
    [2026, 2, 16, 'winter'], [2026, 2, 28, 'winter'], [2026, 3, 1, undefined],
    [2026, 3, 7, 'miku-day'], [2026, 3, 10, 'miku-day'], [2026, 3, 11, undefined],
    [2026, 3, 20, 'sakura'], [2026, 4, 30, 'sakura'], [2026, 5, 1, undefined],
    [2026, 6, 1, 'summer'], [2026, 8, 28, 'summer'], [2026, 8, 29, 'miku-birthday'],
    [2026, 9, 2, 'miku-birthday'], [2026, 9, 3, 'autumn'], [2026, 10, 19, 'autumn'],
    [2026, 10, 20, 'halloween'], [2026, 11, 2, 'halloween'], [2026, 11, 3, undefined],
    [2026, 12, 1, 'winter'], [2026, 12, 14, 'winter'], [2026, 12, 15, 'christmas'],
    [2026, 12, 26, 'christmas'], [2026, 12, 27, 'new-year'], [2026, 12, 31, 'new-year'],
    [2027, 1, 8, 'winter'], [2028, 2, 29, 'winter'], [2028, 3, 1, undefined],
    [2100, 2, 28, 'winter'], [2100, 3, 1, undefined]
  ];
  for (const [year, month, day, id] of fixtures) {
    assert.equal(resolveEventTheme({}, date(year, month, day))?.id, id, `${year}-${month}-${day}`);
  }
  const halloween = date(2026, 10, 31);
  assert.equal(resolveEventTheme({ mode: 'sakura', automatic: false, seasons: false, disabled: ['sakura'] }, halloween).id, 'sakura');
  assert.equal(resolveEventTheme({ mode: 'standard' }, halloween), null);
  assert.equal(resolveEventTheme({ disabled: ['halloween'] }, halloween), null);
  assert.equal(resolveEventTheme({ seasons: false }, date(2026, 12, 5)), null);
  assert.equal(resolveEventTheme({ seasons: false }, date(2026, 12, 25)).id, 'christmas');
  const custom = { id: 'custom-example', name: 'Annual', start: '12-31', end: '01-02', color: '#876fde' };
  assert.equal(resolveEventTheme({ custom: [custom] }, date(2027, 1, 1)).id, custom.id);
  assert.equal(resolveEventTheme({ custom: [custom], disabled: [custom.id] }, date(2027, 1, 1)).id, 'new-year');
  assert.equal(resolveEventTheme({ custom: [{ ...custom, start: '02-30' }] }, date(2027, 1, 1)).id, 'new-year');
  const leap = { annual: true, start: '02-29', end: '02-29' };
  assert.equal(eventIncludesDate(leap, date(2028, 2, 29)), true);
  assert.equal(eventIncludesDate(leap, date(2027, 2, 28)), false);
  assert.equal(eventIncludesDate({ annual: false, start: '2026-12-31', end: '2027-01-01' }, date(2027, 1, 1)), true);
  assert.equal(nextLocalMidnight(date(2026, 12, 31)).getTime(), new Date(2027, 0, 1).getTime());
  console.log('PASS calendar boundaries, leap days, priority, opt-outs and manual override');
}

async function checkLegacyMedia() {
  const { externalMedia, itemMediaEntries, itemMediaFields, splitMediaUrls } = await import('../js/item-media.js');
  const { exportStateToJson, migrateData } = await import('../js/data-portability.js');
  const data = 'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA==';
  const photo = 'https://example.com/demo,one.jpg';
  const video = 'https://example.com/clip.webm';
  const telegram = { provider: 'telegram', fileId: 'legacy-file', mediaType: 'video' };
  assert.deepEqual(splitMediaUrls(`${photo},${video}\n${data}`), [photo, video, data]);
  const legacy = { imageUrls: [photo], media: [telegram], images: [{ url: photo, name: 'Old' }], videoUrl: video, thumbnail: data };
  const entries = itemMediaEntries(legacy);
  assert.deepEqual(entries.map(entry => entry.kind), ['image', 'video', 'image', 'video']);
  assert.equal(entries[0].media.name, 'Old');
  assert.equal(entries[1].media.fileId, telegram.fileId);
  const ordered = itemMediaFields([externalMedia(data), entries[1].media, externalMedia(video), entries[0].media]);
  const restored = migrateData(exportStateToJson({ items: [{ ...legacy, ...ordered }] })).items[0];
  assert.deepEqual(itemMediaEntries(restored).map(entry => entry.url), [data, 'tg://file?id=legacy-file', video, photo]);
  assert.equal(restored.imageUrl, data);
  assert.deepEqual(itemMediaEntries({ ...legacy, ...itemMediaFields([]) }), []);
  assert.equal(itemMediaEntries({ imageUrl: 'javascript:alert(1)' }).length, 0);
  console.log('PASS media aliases, provider metadata, URL lists and backup round trip');
}

const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.json': 'application/json', '.webm': 'video/webm'
};

function makeWebm(webp) {
  const image = Buffer.from(webp.split(',')[1], 'base64');
  const chunk = image.indexOf('VP8 ', 12);
  assert(chunk >= 0, 'Fixture must contain a VP8 frame');
  const frame = image.subarray(chunk + 8, chunk + 8 + image.readUInt32LE(chunk + 4));
  const bytes = value => {
    const hex = value.toString(16);
    return Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex');
  };
  const element = (id, body) => {
    const data = Array.isArray(body) ? Buffer.concat(body)
      : typeof body === 'number' ? bytes(body)
      : Buffer.from(body);
    let count = 1;
    while (data.length >= 2 ** (count * 7) - 1) count++;
    return Buffer.concat([Buffer.from(id, 'hex'), bytes(2 ** (count * 7) + data.length), data]);
  };
  const header = element('1a45dfa3', [
    element('4286', 1), element('42f7', 1), element('42f2', 4), element('42f3', 8),
    element('4282', 'webm'), element('4287', 2), element('4285', 2)
  ]);
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(375);
  const info = element('1549a966', [element('2ad7b1', 1000000), element('4d80', 'fixture'),
    element('5741', 'fixture'), element('4489', duration)]);
  const tracks = element('1654ae6b', [element('ae', [
    element('d7', 1), element('73c5', 1), element('83', 1), element('86', 'V_VP8'),
    element('23e383', 125000000), element('e0', [element('b0', 96), element('ba', 64)])
  ])]);
  const blocks = [0, 125, 250].map(time =>
    element('a3', [Buffer.from([0x81, 0, time, 0x80]), frame]));
  return Buffer.concat([header, element('18538067', [info, tracks, element('1f43b675', [element('e7', 0), ...blocks])])]);
}

async function checkBrowser() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  let clip = Buffer.alloc(0);
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/fixture.webm') {
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
      const body = clip.subarray(start, end + 1);
      response.writeHead(range ? 206 : 200, {
        'Content-Type': mime['.webm'], 'Content-Length': body.length, 'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${clip.length}` } : {})
      }).end(body);
      return;
    }
    const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
    response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    const image = '/icons/icon-192.png';
    const second = '/icons/icon-512.png';
    const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const png = fs.readFileSync(path.join(root, image));
    const drive = 'https://script.google.com/macros/s/local-test/exec';
    const fixtureRoute = async route => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      if (url.includes('cdn.tailwindcss.com')) return route.fulfill({ contentType: 'text/javascript', body: 'window.tailwind = {};' });
      if (url.includes('currency-api')) return route.fulfill({ json: {} });
      if (url.includes('unpkg.com') || url.endsWith('/chart.js')) return route.fulfill({ contentType: 'text/javascript', body: '' });
      if (url.includes('drive.google.com/thumbnail') || url.includes('googleusercontent.com/d/') || url.includes('api.telegram.org/file/')) {
        return route.fulfill({ contentType: 'image/png', body: png });
      }
      return route.abort();
    };
    const context = await browser.newContext({
      viewport: { width: 1440, height: 940 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write']
    });
    await context.route('**/*', fixtureRoute);
    const page = await context.newPage();
    page.setDefaultTimeout(9500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: new Date(2026, 11, 14, 23, 59, 50) });
    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.openForm && document.body.dataset.eventTheme));
    const event = () => page.locator('body').getAttribute('data-event-theme');
    assert.equal(await event(), 'winter');
    await page.clock.fastForward(11000);
    assert.equal(await event(), 'christmas');
    await page.clock.setSystemTime(new Date(2026, 11, 27, 10));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await event(), 'new-year');
    await page.evaluate(url => {
      applyUiTheme('light');
      applyGlassStyle('clear');
      window.apply(url);
      switchTab('settings', { animate: false });
    }, image);
    const settings = page.locator('#eventThemeSettings');
    await settings.locator('.event-theme-panel > summary').click();
    const choose = settings.locator('#eventThemeChoice');
    const action = name => settings.locator(`[data-event-action="${name}"]`);
    await choose.selectOption('sakura');
    await action('preview').click();
    assert.equal(await event(), 'sakura');
    assert.equal(await page.evaluate(() => state.settings.eventThemes), undefined);
    await page.clock.fastForward(12500);
    assert.equal(await event(), 'new-year');
    await action('apply').click();
    assert.equal(await event(), 'sakura');
    assert.match(await page.locator('.app-background').evaluate(element => getComputedStyle(element, '::after').backgroundImage),
      /radial-gradient.*linear-gradient/);
    assert.deepEqual(await page.evaluate(() => [document.body.dataset.theme, document.body.dataset.glass]), ['light', 'clear']);
    await settings.locator('[data-event-setting="decorations"]').selectOption('full');
    const scene = page.locator('.event-scene-art');
    const count = await scene.count();
    assert(count > 0);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await scene.count(), count);
    assert.equal(await page.locator('body').getAttribute('data-event-paused'), '');
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.body.hasAttribute('data-event-motion'));
    assert.equal(await scene.count(), count);
    await page.waitForFunction(url => [...document.querySelectorAll('.background-frame')].some(frame => frame.style.backgroundImage.includes(url)), image);
    await settings.locator('details').nth(2).locator('summary').click();
    await settings.locator('[name="name"]').fill('Custom holiday');
    await settings.locator('[name="start"]').fill('12-27');
    await settings.locator('[name="end"]').fill('01-03');
    await settings.locator('[type="submit"]').click();
    const custom = await choose.inputValue();
    assert.match(custom, /^custom-/);
    await action('automatic').click();
    assert.equal(await event(), custom);
    assert.equal(await page.locator('body').getAttribute('data-event-art'), 'custom');
    await settings.locator('details').nth(1).locator('summary').click();
    await settings.locator(`input[data-event-id="${custom}"]`).uncheck();
    assert.equal(await event(), 'new-year');
    await action('standard').click();
    assert.equal(await event(), null);
    await page.reload();
    await page.waitForFunction(() => Boolean(window.state?.settings?.eventThemes));
    assert.equal(await page.evaluate(() => state.settings.eventThemes.mode), 'standard');
    assert.equal(await event(), null);
    console.log('PASS event controls, preview timeout, midnight, visibility, reduced motion, background and reload');

    await page.evaluate(({ image, second }) => {
      state.items = [{ id: 'legacy', name: 'Legacy figure', orderNumber: 'OLD', imageUrls: [image, second] }];
      state.wishlist = [{ id: 'legacy-wish', name: 'Legacy wish', imageUrl: second, photos: [image] }];
      window.originalItem = JSON.stringify(state.items[0]);
      editItem('legacy');
    }, { image, second });
    const manager = page.locator('#figureMedia');
    const tiles = manager.locator('.media-tile');
    const control = (base, name) => base.locator(`[data-media-action="${name}"]`);
    assert.equal(await tiles.count(), 2);
    await page.evaluate(() => { window.firstTile = document.querySelector('#figureMedia .media-tile'); });
    await control(tiles.nth(1), 'remove').click();
    assert.equal(await tiles.count(), 1);
    assert.equal(await page.evaluate(() => firstTile === document.querySelector('#figureMedia .media-tile')), true);
    await control(manager, 'undo').click();
    await control(tiles.nth(1), 'menu').last().click();
    await control(manager, 'cover').click();
    assert.equal(await tiles.first().evaluate(tile => tile.mediaEntry.media.url), second);
    await tiles.first().locator('.media-drag').dragTo(tiles.nth(1).locator('.media-preview'));
    assert.equal(await tiles.first().evaluate(tile => tile.mediaEntry.media.url), image);
    await control(manager, 'urls').click();
    await manager.locator('textarea').fill(`${gif}\n/icons/icon-180.png`);
    await control(manager, 'submitUrl').click();
    assert.equal(await tiles.count(), 4);
    await control(tiles.nth(2), 'preview').click();
    assert.equal(await page.locator('#lightboxImg').getAttribute('src'), gif);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#lightboxImg').getAttribute('src'), '/icons/icon-180.png');
    await page.keyboard.press('Escape');
    await control(manager, 'selectAll').click();
    await control(manager, 'deleteSelected').click();
    assert.equal(await tiles.count(), 0);
    await control(manager, 'undo').click();
    assert.equal(await tiles.count(), 4);
    await page.evaluate(() => closeForm());
    assert.equal(await page.evaluate(() => JSON.stringify(state.items[0]) === originalItem), true);
    await page.evaluate(() => editItem('legacy'));
    await control(tiles.first(), 'menu').last().click();
    await control(manager, 'copy').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), image);
    await tiles.first().dispatchEvent('contextmenu');
    await control(manager, 'edit').click();
    await manager.locator('textarea').fill('/icons/icon-48.png');
    await control(manager, 'submitUrl').click();
    await page.evaluate(() => saveItem());
    await page.evaluate(() => editItem('legacy'));
    assert.equal(await tiles.first().evaluate(tile => tile.mediaEntry.media.url), '/icons/icon-48.png');
    await page.evaluate(() => { closeForm(); editWish('legacy-wish'); });
    const wish = page.locator('#wishMedia');
    assert.equal(await wish.locator('.media-tile').count(), 2);
    await wish.evaluate(element => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '/icons/icon-48.png');
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.equal(await wish.locator('.media-tile').count(), 3);
    await page.evaluate(() => { saveWish(); moveWishToCollection('legacy-wish'); });
    assert.equal(await tiles.count(), 3);
    await page.evaluate(() => closeForm());
    assert.equal(await page.evaluate(() => state.wishlist.length), 1);
    console.log('PASS both forms, legacy media, URL actions, reorder, cover, undo, Lightbox and edit cancellation');

    let uploads = 0;
    let releaseUpload;
    let delayed = false;
    await page.route(drive, async route => {
      if (delayed) await new Promise(resolve => { releaseUpload = resolve; });
      const id = `drive-test-${++uploads}`;
      const fail = JSON.parse(route.request().postData()).filename.startsWith('retry') && uploads === 2;
      await route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: fail
        ? { ok: false, error: 'Test rejection' }
        : { ok: true, fileId: id, url: `https://drive.google.com/file/d/${id}/view` } }).catch(() => {});
    });
    await page.evaluate(url => {
      state.settings.uploadProvider = 'drive';
      state.settings.scriptUrl = url;
      state.settings.tgBotToken = '';
      const originalCreate = URL.createObjectURL.bind(URL);
      const originalRevoke = URL.revokeObjectURL.bind(URL);
      window.activeBlobs = new Set();
      URL.createObjectURL = value => {
        const url = originalCreate(value);
        activeBlobs.add(url);
        return url;
      };
      URL.revokeObjectURL = url => { activeBlobs.delete(url); originalRevoke(url); };
      editItem('legacy');
    }, drive);
    const file = name => ({ name, mimeType: 'image/png', buffer: png });
    await manager.locator('input[type="file"]').setInputFiles([file('first.png'), file('retry.png'), file('third.png')]);
    await page.waitForFunction(() => document.querySelector('#figureMedia [data-status="failed"]'));
    await page.waitForFunction(() => !document.querySelector('#figureMedia [data-status="uploading"]'));
    const failed = manager.locator('[data-status="failed"]');
    assert.match(await failed.innerText(), /Test rejection/);
    await control(failed, 'retry').click();
    await page.waitForFunction(() => document.querySelectorAll('#figureMedia [data-status="ready"]').length === 5);
    await page.evaluate(() => { saveItem(); editItem('legacy'); });
    await page.waitForFunction(() => activeBlobs.size > 0);
    await page.evaluate(() => closeForm());
    await page.waitForFunction(() => activeBlobs.size === 0);
    assert.equal(await tiles.count(), 0);
    delayed = true;
    await page.evaluate(() => editItem('legacy'));
    await manager.evaluate(async (element, source) => {
      const blob = await fetch(source).then(result => result.blob());
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([blob], 'drop.png', { type: blob.type }));
      element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    }, image);
    for (let attempt = 0; !releaseUpload && attempt < 50; attempt++) await page.waitForTimeout(50);
    assert.equal(typeof releaseUpload, 'function');
    assert.equal(await manager.locator('progress:visible').count(), 1);
    await page.evaluate(() => { saveItem(); closeForm(); editItem('legacy'); });
    releaseUpload();
    await page.waitForTimeout(150);
    assert.equal(await tiles.count(), 5);
    await page.evaluate(() => closeForm());
    await page.waitForFunction(() => activeBlobs.size === 0);
    console.log('PASS mixed batch, per-file retry, Drive and IndexedDB, drop, cancelled request and Blob cleanup');

    await page.route('https://api.telegram.org/bot*/**', async route => {
      const response = route.request().method() === 'POST'
        ? { ok: true, result: { photo: [{ file_id: 'telegram-test-photo' }] } }
        : { ok: true, result: { file_path: 'photos/mock-photo.png' } };
      await route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: response });
    });
    await page.evaluate(async source => {
      state.settings.uploadProvider = 'telegram';
      state.settings.tgBotToken = '1:mock-token';
      state.settings.tgChatId = '42';
      openWishForm();
      document.getElementById('wName').value = 'Clipboard upload';
      const image = await fetch(source).then(result => result.blob());
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([image], 'paste.png', { type: image.type }));
      document.getElementById('wishMedia').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
    }, image);
    await page.waitForFunction(() => document.querySelector('#wishMedia [data-status="ready"]'));
    await page.evaluate(() => saveWish());
    assert.equal(await page.evaluate(() => state.wishlist.at(-1).media[0].fileId), 'telegram-test-photo');

    clip = makeWebm(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 64;
      const drawing = canvas.getContext('2d');
      drawing.fillStyle = '#8844dd';
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', .8);
    }));
    await page.evaluate(async () => {
      editItem('legacy');
      (await import('/js/media-manager.js')).addImportedMedia('figureMedia', ['/fixture.webm']);
    });
    const videoTile = tiles.last();
    await videoTile.scrollIntoViewIfNeeded();
    assert(clip.length > 100, `Fixture recording returned ${clip.length} bytes`);
    await page.waitForFunction(() => document.querySelector('#figureMedia .media-tile:last-child video')?.readyState >= 1)
      .catch(async error => {
        throw new Error(`Video thumbnail did not load (${clip.length} bytes), status ${await videoTile.innerText()}`, { cause: error });
      });
    assert.equal(await videoTile.locator('video').evaluate(video => video.paused), true);
    await control(videoTile, 'preview').click();
    await page.waitForFunction(() => document.querySelector('#lightboxOverlay video')?.readyState >= 1);
    await page.locator('#lightboxOverlay video').evaluate(video => video.play());
    await page.keyboard.press('Escape');
    assert.equal(await videoTile.locator('video').evaluate(video => video.paused), true);
    await page.evaluate(() => closeForm());
    await page.waitForFunction(() => activeBlobs.size === 0);
    await page.evaluate(() => {
      let count = 0;
      const original = requestAnimationFrame;
      window.requestAnimationFrame = callback => {
        count++;
        return original(callback);
      };
      window.requestCount = () => count;
      for (let index = 0; index < 12; index++) { editItem('legacy'); closeForm(); }
    });
    await page.waitForTimeout(300);
    const settled = await page.evaluate(() => requestCount());
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => requestCount()), settled);
    assert.deepEqual(await page.evaluate(() => [activeBlobs.size, document.querySelectorAll('.media-tile, .event-scene-art').length]), [0, 0]);
    assert.deepEqual(errors, []);
    console.log('PASS Telegram clipboard upload, native video Lightbox and idle cleanup after 12 open/close cycles');
    await context.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await mobile.route('**/*', fixtureRoute);
    const handset = await mobile.newPage();
    await handset.goto(origin);
    await handset.waitForFunction(() => Boolean(window.openForm));
    await handset.evaluate(async ({ image, second }) => {
      openForm({ skipDraft: true });
      (await import('/js/media-manager.js')).addImportedMedia('figureMedia', [image, second]);
    }, { image, second });
    const phoneManager = handset.locator('#figureMedia');
    const preview = control(phoneManager, 'preview').first();
    await preview.tap();
    assert.equal(await handset.locator('#lightboxOverlay').isVisible(), true);
    await handset.locator('.lightbox-close').tap();
    await handset.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
    await preview.scrollIntoViewIfNeeded();
    const point = await preview.boundingBox();
    const cdp = await mobile.newCDPSession(handset);
    const press = { x: point.x + point.width / 2, y: point.y + point.height / 2 };
    await handset.waitForFunction(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.media-preview')), press);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [press] });
    await phoneManager.locator('.media-actions').waitFor({ state: 'visible', timeout: 2500 });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await phoneManager.locator('.media-actions').isVisible(), true);
    await control(phoneManager, 'closeMenu').tap();
    await phoneManager.locator('.media-drag').first().scrollIntoViewIfNeeded();
    const handle = await phoneManager.locator('.media-drag').first().boundingBox();
    const destination = await control(phoneManager, 'preview').nth(1).boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: handle.x + 10, y: handle.y + 10 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: destination.x + 20, y: destination.y + 20 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await phoneManager.locator('.media-tile').first().evaluate(tile => tile.mediaEntry.media.url), second);
    assert.equal(await phoneManager.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await handset.evaluate(() => { closeForm(); switchTab('settings', { animate: false }); });
    await handset.locator('#formOverlay').waitFor({ state: 'hidden' });
    const phoneSettings = handset.locator('.event-theme-panel');
    await phoneSettings.locator(':scope > summary').tap();
    assert.equal(await phoneSettings.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    console.log('PASS 390px touch preview, long press, touch reorder and both layouts');
    await mobile.close();
  } finally {
    await browser?.close();
    server.close();
  }
}

(async () => {
  await checkCalendar();
  await checkLegacyMedia();
  if (!process.argv.includes('--node-only')) await checkBrowser();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
