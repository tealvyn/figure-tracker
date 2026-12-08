const assert = require('node:assert/strict');
const installProbe = require('./performance-probe.cjs');
const { startServer, floorp } = require('./performance-stress.cjs');

const ready = () => typeof window.switchTab === 'function' && document.body.dataset.elastic === 'soft';
const installFixture = () => {
  const photo = location.origin + '/icons/icon-512.png';
  state.items = Array.from({ length: 28 }, (_, index) => ({
    id: 'rubber-' + index, name: 'Spring Sample ' + index, orderNumber: index < 12 ? 'SPRING' : 'ORDER-' + index,
    orderName: 'Spring order', currency: 'EUR', priceOriginal: 12, status: index < 19 ? 'В пути' : 'Получено',
    imageUrl: photo, imageUrls: [photo, location.origin + '/icons/maskable-512.png'],
    comments: Array.from({ length: 16 }, (_, i) => ({ id: 'note-' + i, type: 'note', text: 'Sample note '.repeat(20) }))
  }));
  state.wishlist = state.items.slice(0, 10).map(item => ({ ...item, id: 'wish-' + item.id, priority: 'mid' }));
  renderAll();
  switchTab('collection', { animate: false });
  window.touch = (node, type, x, y, id = 1) => {
    const point = { identifier: id, target: node, clientX: x, clientY: y };
    const e = new Event('touch' + type, { bubbles: true, cancelable: true });
    Object.defineProperties(e, {
      touches: { value: type === 'end' || type === 'cancel' ? [] : [point] },
      changedTouches: { value: [point] }
    });
    return node.dispatchEvent(e);
  };
  window.rest = () => !document.querySelector('[data-rubber-band], [data-rubber-content]') &&
    __perfInternals['js/animations.js']().jobs === 0;
  window.band = node => parseFloat(node.querySelector(':scope > [data-rubber-content]')?.style
    .getPropertyValue('--rubber-band-offset')) || 0;
  window.elasticMode = value => {
    const select = document.getElementById('sElasticMotion');
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
};

async function openPage(browser, url, android = false, le = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', ...le,
    ...(android && { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36' })
  });
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(ready);
  await page.evaluate(installFixture);
  await page.waitForFunction(() => rest());
  return { page, context, errors };
}

async function runEdge(browser, url) {
  const { page, context, errors } = await openPage(browser, url);
  try {
    const pane = page.locator('#detailPane');
    const client = await context.newCDPSession(page);
    const fire = (type, x, y) => client.send('Input.dispatchTouchEvent', {
      type: 'touch' + type, touchPoints: x == null ? [] : [{ x, y, id: 1 }]
    });
    const wait = predicate => page.waitForFunction(predicate);
    const idle = () => wait(() => rest());
    const sample = () => pane.evaluate(el => band(el));
    const restoreTop = () => pane.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
    await page.evaluate(() => {
      window.pointerCancels = 0;
      document.addEventListener('pointercancel', () => pointerCancels++, { capture: true });
    });
    const before = await pane.evaluate(el => ({
      nav: document.querySelector('.nav-dock').getBoundingClientRect().y,
      header: document.querySelector('.workspace-header').getBoundingClientRect().y,
      y: el.firstElementChild.getBoundingClientRect().y,
      scroll: el.scrollTop, width: el.scrollWidth
    }));
    await fire('Start', 165, 330);
    await fire('Move', 165, 390);
    await wait(() => band(document.getElementById('detailPane')) > 12);
    const first = await sample();
    await fire('Move', 165, 450);
    await wait(() => band(document.getElementById('detailPane')) > 27);
    const second = await sample();
    assert(second - first < first, 'resistance increases with distance');
    const visual = await pane.evaluate(el => ({
      nav: document.querySelector('.nav-dock').getBoundingClientRect().y,
      header: document.querySelector('.workspace-header').getBoundingClientRect().y,
      y: el.firstElementChild.getBoundingClientRect().y,
      scroll: el.scrollTop, width: el.scrollWidth
    }));
    assert.deepEqual({ ...visual, y: before.y }, before);
    assert(Math.abs(visual.y - before.y - second) < .04);
    await fire('End');
    await idle();
    assert(await page.evaluate(() => pointerCancels > 0), 'native panning owns the pointer stream');

    await fire('Start', 165, 625);
    await fire('Move', 165, 485);
    await fire('Move', 165, 385);
    await fire('End');
    await wait(() => document.getElementById('detailPane').scrollTop > 70);
    assert.equal(await sample(), 0);
    await wait(() => document.getElementById('detailPane').scrollTop > 175);
    await pane.evaluate(el => el.scrollTo({ top: el.scrollHeight - el.clientHeight - 55, behavior: 'instant' }));
    await page.waitForTimeout(260);
    await fire('Start', 165, 620);
    await fire('Move', 165, 532);
    await wait(() => {
      const el = document.getElementById('detailPane');
      return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
    });
    await fire('Move', 165, 425);
    await wait(() => band(document.getElementById('detailPane')) < -16);
    await fire('Cancel');
    await idle();
    await page.mouse.move(165, 580);
    await page.mouse.wheel(0, 320);
    await page.waitForTimeout(100);
    assert.equal(await sample(), 0);
    console.log('PASS Edge native Touch input, both boundaries, real pointercancel, touchcancel, wheel, fixed dock/header and width');

    await restoreTop();
    await page.evaluate(() => {
      const el = document.getElementById('detailPane').firstElementChild;
      touch(el, 'start', 180, 300);
      touch(el, 'move', 180, 430);
    });
    await wait(() => band(document.getElementById('detailPane')) > 30);
    const caught = await pane.evaluate(el => {
      const content = el.firstElementChild;
      touch(content, 'end', 180, 430);
      const before = band(el);
      touch(content, 'start', 180, 430);
      return [before, band(el)];
    });
    assert.equal(caught[0], caught[1]);
    await pane.evaluate(el => touch(el.firstElementChild, 'move', 180, 403));
    await wait(() => {
      const offset = band(document.getElementById('detailPane'));
      return offset > 15 && offset < 32;
    });
    await pane.evaluate(el => {
      touch(el.firstElementChild, 'move', 70, 315);
      touch(el.firstElementChild, 'end', 70, 315);
    });
    await idle();
    assert.equal(await page.evaluate(() => appState.currentTab), 'collection', 'vertical owner blocks diagonal tab swipe');
    await page.evaluate(() => {
      const el = document.querySelector('#detailPane .collection-dashboard');
      touch(el, 'start', 250, 390);
      touch(el, 'move', 100, 386);
      touch(el, 'end', 100, 386);
    });
    await wait(() => appState.currentTab === 'wishlist');
    console.log('PASS uninterrupted catch and reverse, vertical ownership and horizontal tab swipe');

    const modes = await page.evaluate(async () => {
      const values = [];
      const frame = () => new Promise(requestAnimationFrame);
      for (const [mode, theme, glass] of [['off', 'dark', 'clear'], ['soft', 'light', 'clear'], ['expressive', 'dark', 'frosted']]) {
        elasticMode(mode);
        applyUiTheme(theme);
        setGlassStyle(glass);
        switchTab('collection', { animate: false });
        const el = document.getElementById('detailPane');
        el.scrollTo({ top: 0, behavior: 'instant' });
        const target = el.firstElementChild;
        touch(target, 'start', 150, 100);
        touch(target, 'move', 150, 740);
        await frame();
        const peak = band(el);
        touch(target, 'end', 150, 740);
        let rebound = 0;
        for (let n = 0; n < 60 && !rest(); n++) {
          await frame();
          rebound = Math.min(rebound, band(el));
        }
        values.push({ mode, theme: document.body.dataset.theme, glass: document.body.dataset.glass, peak, rebound });
      }
      return values;
    });
    assert.deepEqual(modes.map(row => [row.mode, row.theme, row.glass]), [
      ['off', 'dark', 'clear'], ['soft', 'light', 'clear'], ['expressive', 'dark', 'frosted']
    ]);
    assert.equal(modes[0].peak, 0);
    assert(modes[1].peak > 47 && modes[1].peak < 48 && modes[1].rebound > -.3, JSON.stringify(modes));
    assert(modes[2].peak > 77 && modes[2].peak < 78 && modes[2].rebound < -1 && modes[2].rebound > -4, JSON.stringify(modes));
    console.log('PASS modes, Light/Dark, Clear/Frosted', JSON.stringify(modes));

    const scrollers = await page.evaluate(async () => {
      const results = [];
      for (const key of ['collection', 'wishlist', 'gallery', 'calendar', 'analytics', 'shelf', 'cancelled', 'settings', 'catalog']) {
        switchTab(key, { animate: false });
        const el = document.querySelector('#view-' + key + ' [data-workspace-scroll]:not([hidden])');
        const range = el.scrollHeight - el.clientHeight;
        el.scrollTo({ top: 0, behavior: 'instant' });
        touch(el, 'start', 175, 450);
        touch(el, 'move', 175, 525);
        await new Promise(requestAnimationFrame);
        const offset = band(el);
        touch(el, 'cancel', 175, 525);
        const path = [];
        for (let node = el; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          path.push([node.id || node.tagName, css.display, css.overflowY, css.overscrollBehaviorY,
            css.touchAction, node.scrollTop, node.scrollHeight - node.clientHeight]);
        }
        results.push({ key, range, offset, ...(range > 1 && !offset && { path }) });
      }
      return results;
    });
    assert(scrollers.some(({ range }) => range <= 1), JSON.stringify(scrollers));
    for (const result of scrollers) {
      assert(result.range <= 1 ? result.offset === 0 : result.offset > 0, JSON.stringify(result));
    }
    const catalogPull = await page.evaluate(async () => {
      const results = document.getElementById('catalogResults');
      results.innerHTML = '<div class="catalog-result" style="min-height:180px">Fixture result</div>'.repeat(20);
      const pane = document.getElementById('catalogPane');
      touch(results, 'start', 160, 320);
      touch(results, 'move', 160, 410);
      await new Promise(requestAnimationFrame);
      const value = band(pane);
      touch(results, 'cancel', 160, 410);
      results.replaceChildren();
      return value;
    });
    assert(catalogPull > 22);
    await idle();
    console.log('PASS workspace routes, including short lists', JSON.stringify(scrollers));

    await page.evaluate(() => {
      switchTab('collection', { animate: false });
      openOrder('SPRING', document.querySelector('[data-shared-id="SPRING"]'));
    });
    await idle();
    const order = await page.evaluate(async () => {
      const el = document.getElementById('orderDetailPane');
      const track = ['.detail-layout', '.detail-action-capsule', '.order-heading'].map(s => el.querySelector(s));
      const before = track.map(node => node.getBoundingClientRect().y);
      touch(track[0], 'start', 160, 360);
      touch(track[0], 'move', 160, 435);
      await new Promise(requestAnimationFrame);
      const moves = track.map((node, i) => node.getBoundingClientRect().y - before[i]);
      touch(track[0], 'end', 160, 435);
      openEntityDetail('collection', 'rubber-0', document.querySelector('#orderDetailPane [data-shared-id="rubber-0"]'));
      return moves;
    });
    assert(order[0] > 20 && order[1] === 0 && order[2] === 0, JSON.stringify(order));
    await page.locator('#modalOverlay .modal-box').waitFor();
    await idle();
    const nested = await page.evaluate(async () => {
      const box = document.querySelector('#modalOverlay .modal-box');
      const nested = document.createElement('div');
      nested.dataset.rubberScroll = '';
      nested.style.cssText = 'height:100px;overflow:auto';
      nested.innerHTML = '<div style="height:280px">Nested options</div>';
      box.append(nested);
      const attempt = async () => {
        touch(nested.firstChild, 'start', 165, 320);
        touch(nested.firstChild, 'move', 165, 400);
        await new Promise(requestAnimationFrame);
        const result = [band(box), band(nested)];
        touch(nested.firstChild, 'cancel', 165, 400);
        return result;
      };
      const chain = await attempt();
      nested.style.overscrollBehaviorY = 'contain';
      const contained = await attempt();
      nested.remove();
      closeEntityDetail();
      return [chain, contained];
    });
    assert.deepEqual(nested[0], [0, 0]);
    assert(nested[1][0] === 0 && nested[1][1] > 20, JSON.stringify(nested));
    await idle();
    await page.evaluate(() => {
      backToOrders();
      switchTab('catalog', { animate: false });
      const sheet = document.getElementById('catalogFiltersPanel');
      sheet.style.maxHeight = '130px';
      document.getElementById('catalogFiltersToggle').click();
    });
    await page.locator('#catalogFiltersPanel').waitFor();
    await idle();
    const sheet = await page.evaluate(async () => {
      const el = document.getElementById('catalogFiltersPanel');
      const heading = el.firstElementChild;
      const y = heading.getBoundingClientRect().y;
      touch(el, 'start', 160, 645);
      touch(el, 'move', 160, 720);
      await new Promise(requestAnimationFrame);
      return { moved: band(el), heading: heading.getBoundingClientRect().y - y };
    });
    assert(sheet.moved > 20 && sheet.heading === 0, JSON.stringify(sheet));
    await page.setViewportSize({ width: 844, height: 390 });
    await idle();
    await page.locator('#catalogFiltersClose').click();
    await page.locator('#catalogFiltersPanel').waitFor({ state: 'hidden' });
    console.log('PASS order actions, figure modal handoff, nested scrollers and bottom sheet reset on rotation');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => switchTab('collection', { animate: false }));
    await page.locator('#globalSearchInput').fill('Spring Sample');
    await page.locator('#globalSearchResults [data-result-index="0"]').waitFor();
    await idle();
    const search = await page.evaluate(async () => {
      const el = document.getElementById('globalSearchResults');
      const row = el.querySelector('[data-result-index="0"]');
      touch(row, 'start', 155, 330);
      touch(row, 'move', 155, 403);
      await new Promise(requestAnimationFrame);
      const value = band(el);
      touch(row, 'end', 155, 403);
      return value;
    });
    assert(search > 20);
    await page.locator('#globalSearchInput').press('Enter');
    await page.waitForFunction(() => document.getElementById('globalSearchResults').hasAttribute('data-search-detail'));
    await page.evaluate(() => closeEntityDetail());
    await idle();
    await page.locator('#globalSearchInput').press('Escape');
    await page.locator('#globalSearchResults').waitFor({ state: 'hidden' });
    await page.locator('#globalSearchInput').fill('');
    console.log('PASS long search dropdown and keyboard Shared Element opener');

    const stress = await page.evaluate(async () => {
      switchTab('collection', { animate: false });
      const el = document.getElementById('detailPane');
      el.scrollTo({ top: 0, behavior: 'instant' });
      const inspect = () => {
        const { raf, observers, handlers, domElements, svg, flip, blobs } = __performanceProbe.inspect();
        return { raf, observers, handlers, domElements, svg, flip, blobs: blobs.live };
      };
      const frame = () => new Promise(requestAnimationFrame);
      while (!rest()) await frame();
      const before = inspect();
      for (let i = 0; i < 36; i++) {
        touch(el, 'start', 280, 200);
        touch(el, 'move', 280, 290);
        await frame();
        touch(el, i % 2 ? 'cancel' : 'end', 280, 290);
      }
      while (!rest()) await frame();
      return { before, after: inspect() };
    });
    assert.deepEqual(stress.after, stress.before);
    assert.equal(stress.after.raf, 0);
    assert.deepEqual(errors, []);
    console.log('PASS 36 pulls and releases, zero idle rAF and stable resources', JSON.stringify(stress.after));
  } finally { await context.close(); }
}

async function runAndroidPolicy(browser, url) {
  const { page, context, errors } = await openPage(browser, url, true);
  try {
    const profile = await page.evaluate(async () => {
      const el = document.getElementById('detailPane');
      const pull = async sign => {
        el.scrollTo({ top: sign > 0 ? 0 : el.scrollHeight, behavior: 'instant' });
        touch(el, 'start', 150, 450);
        touch(el, 'move', 150, 450 + 100 * sign);
        await new Promise(requestAnimationFrame);
        const result = band(el);
        touch(el, 'cancel', 150, 450 + 100 * sign);
        return result;
      };
      return [await pull(1), await pull(-1)];
    });
    assert(profile[0] === 0 && profile[1] < -19, JSON.stringify(profile));
    await page.waitForFunction(() => rest());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.body.dataset.motion === 'off');
    await page.evaluate(() => {
      const el = document.getElementById('detailPane');
      touch(el, 'start', 150, 450);
      touch(el, 'move', 150, 310);
      touch(el, 'end', 150, 310);
    });
    assert(await page.evaluate(() => rest()));
    assert.deepEqual(errors, []);
    console.log('PASS Chromium Android policy in emulation and prefers-reduced-motion');
  } finally { await context.close(); }
}

async function runFloorp(url) {
  const browser = await floorp(url);
  try {
    await browser.resize(390, 844);
    const result = await browser.evaluate(`(async () => {
      while (!(${ready})()) await new Promise(resolve => setTimeout(resolve, 50));
      (${installFixture})();
      const el = document.getElementById('detailPane');
      const range = el.scrollHeight - el.clientHeight;
      const count = __performanceProbe.inspect().handlersByType;
      touch(el, 'start', 150, 400);
      touch(el, 'move', 150, 550);
      await new Promise(requestAnimationFrame);
      const top = band(el);
      touch(el, 'end', 150, 550);
      el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
      touch(el, 'start', 150, 600);
      touch(el, 'move', 150, 440);
      await new Promise(requestAnimationFrame);
      const bottom = band(el);
      touch(el, 'cancel', 150, 440);
      return { top, bottom, range, native: el.scrollTop, count, after: __performanceProbe.inspect().handlersByType };
    })()`);
    assert(result.range > 100 && result.top === 0 && result.bottom === 0 && result.native > 100, JSON.stringify(result));
    assert.deepEqual(result.after, result.count);
    console.log('PASS Floorp ' + browser.version + ' on Windows, fallback keeps native scrolling, no custom layer');
  } finally { await browser.close(); }
}

async function runOffline(browser, url) {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  try {
    const page = await context.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.register('./sw.js'));
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20000 });
    await context.setOffline(true);
    const cachedAssets = await page.evaluate(async () => {
      const versionedModule = Object.entries(JSON.parse(document.querySelector('[type="importmap"]').textContent).imports)
        .find(([name]) => name.endsWith('/rubber-band.js'))[1];
      const script = await fetch(versionedModule);
      const style = await fetch(document.querySelector('link[href^="gestures.css"]').href);
      return script.ok && (await script.text()).includes('initRubberBand') &&
        style.ok && (await style.text()).includes('--rubber-band-offset');
    });
    assert(cachedAssets);
    console.log('PASS new module and gesture CSS available offline from Service Worker');
  } finally { await context.close(); }
}

async function main() {
  const site = await startServer();
  try {
    if (!process.argv.includes('--floorp')) {
      const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
      const browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: !process.argv.includes('--headed') });
      try {
        if (!process.argv.includes('--offline')) {
          await runEdge(browser, site.url);
          await runAndroidPolicy(browser, site.url);
        }
        await runOffline(browser, site.url);
      } finally { await browser.close(); }
    }
    if (!process.argv.includes('--edge')) await runFloorp(site.url);
  } finally { site.server.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
