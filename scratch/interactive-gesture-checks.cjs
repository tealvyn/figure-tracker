const assert = require('node:assert/strict');

async function gestureChecks({ check, browser, url, engine }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true,
    ...(engine === 'chromium' ? { isMobile: true } : {}), serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => typeof window.openEntityDetail === 'function' && document.body.dataset.motion === 'full');
    await page.evaluate(() => {
      const photos = ['icon-512.png', 'maskable-512.png', 'icon-192.png'].map(name => location.origin + '/icons/' + name);
      state.items = [{
        id: 'gesture-figure', orderNumber: 'GESTURES', name: 'Gesture figure', status: 'Получено',
        priceOriginal: 130, currency: 'EUR', imageUrl: photos[0], imageUrls: photos, tasks: [],
        comments: Array.from({ length: 8 }, (_, i) => ({ id: 'note-' + i, type: 'note', text: 'A detail comment for scrolling. '.repeat(20) }))
      }];
      window.testPhotos = photos;
      window.sendPointer = (element, type, x, y, id = 31) => element.dispatchEvent(new PointerEvent('pointer' + type, {
        pointerType: 'touch', pointerId: id, isPrimary: id === 31, clientX: x, clientY: y, button: 0, bubbles: true
      }));
      window.pulses = [];
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: value => { pulses.push(value); return true; } });
      renderAll();
      switchTab('gallery', { animate: false });
    });
    const noFlight = () => page.waitForFunction(() => !document.querySelector('.shared-stage, [data-motion-phase]'));
    await check('Handle drag cancels, keeps native detail scrolling and hands current pose to FLIP', async () => {
      const card = page.locator('[data-shared-source="gallery"][data-shared-id="gesture-figure"]');
      await card.locator('img').first().evaluate(img => img.decode());
      await card.evaluate(node => {
        window.originCard = node;
        window.originImage = node.querySelector('img');
        openEntityDetail('collection', 'gesture-figure', node);
      });
      await noFlight();
      const handle = page.locator('#detailDragHandle');
      assert(await handle.isVisible());
      assert.equal(await page.locator('#sGestureHaptics').evaluate(input => input.checked), false);
      const start = await handle.boundingBox();
      const x = start.x + start.width / 2;
      const y = start.y + 6;
      const input = engine === 'chromium' ? await context.newCDPSession(page) : null;
      if (input) {
        const touch = (type, point) => input.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
        await touch('touchStart', { x: 190, y: 650 });
        await touch('touchMove', { x: 190, y: 535 });
        await touch('touchMove', { x: 190, y: 470 });
        await touch('touchEnd');
        await page.waitForFunction(() => document.querySelector('#modalOverlay .modal-box').scrollTop > 20);
        assert.equal(await page.locator('#modalOverlay[data-detail-drag]').count(), 0);
        await page.locator('#modalOverlay .modal-box').evaluate(box => box.scrollTo({ top: 0, behavior: 'instant' }));
        await touch('touchStart', { x, y });
        await touch('touchMove', { x, y: y + 42 });
        await page.waitForFunction(() => document.getElementById('modalOverlay').hasAttribute('data-detail-drag'));
        await touch('touchCancel');
      } else {
        await handle.evaluate((el, [x, y]) => {
          sendPointer(el, 'down', x, y);
          sendPointer(el, 'move', x, y + 42);
        }, [x, y]);
        await page.waitForSelector('[data-detail-drag]');
        await handle.evaluate((el, [x, y]) => sendPointer(el, 'cancel', x, y + 42), [x, y]);
      }
      await page.waitForSelector('[data-detail-drag]', { state: 'detached' });
      assert.equal(await page.evaluate(() => pulses.length), 0);
      await page.locator('#sGestureHaptics').evaluate(input => {
        input.checked = true;
        input.dispatchEvent(new Event('change'));
      });
      const box = page.locator('#modalOverlay .modal-box');
      const resting = await box.boundingBox();
      await handle.evaluate((el, [x, y]) => {
        sendPointer(el, 'down', x, y);
        sendPointer(el, 'move', x, y + 215);
      }, [x, y]);
      await page.waitForSelector('[data-detail-drag]');
      const handoff = await handle.evaluate((el, [x, y]) => {
        const detail = el.closest('.modal-box');
        const before = detail.getBoundingClientRect();
        const dim = Number(document.getElementById('modalOverlay').style.getPropertyValue('--detail-dim'));
        sendPointer(el, 'up', x, y + 215);
        const shell = document.querySelector('.shared-shell')?.getBoundingClientRect();
        const photo = document.querySelector('.shared-photo img');
        return { beforeY: before.y, beforeWidth: before.width, y: shell?.y, width: shell?.width, dim,
          scrim: Number(document.querySelector('.shared-scrim')?.style.opacity), photo: Boolean(photo) };
      }, [x, y]);
      assert(handoff.beforeY > resting.y + 180 && handoff.beforeWidth < resting.width);
      assert(Math.abs(handoff.y - handoff.beforeY) < 1 && Math.abs(handoff.width - handoff.beforeWidth) < 1, JSON.stringify(handoff));
      assert(handoff.photo && Math.abs(handoff.dim - handoff.scrim) < .001, JSON.stringify(handoff));
      await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
      assert(await page.evaluate(() => originCard.isConnected && originCard.querySelector('img') === originImage &&
        !originCard.hasAttribute('data-shared-parked') && pulses.length === 2));
    });

    await check('Mobile filters and More restore focus and keep the liquid indicator aligned', async () => {
      await page.evaluate(() => switchTab('collection'));
      const toggle = page.locator('#filterToggle');
      await toggle.click();
      await page.locator('#workspaceFilters').waitFor({ state: 'visible' });
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      await page.locator('#workspaceFilters').waitFor({ state: 'hidden' });
      assert(await toggle.evaluate(node => document.activeElement === node));
      const more = page.locator('#dockMore');
      await more.click();
      await page.locator('#dockExtra [data-tab="shelf"]').click();
      await page.locator('#dockExtra').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => appState.currentTab), 'shelf');
      assert.equal(await more.getAttribute('aria-current'), 'page');
      await page.waitForFunction(() => {
        const active = document.getElementById('dockMore').getBoundingClientRect();
        const indicator = document.getElementById('liquidNavIndicator').getBoundingClientRect();
        return Math.abs(active.x - indicator.x) < 2 && Math.abs(active.width - indicator.width) < 2;
      });
    });

    await check('Lightbox peeks, resists at boundaries, zooms and pans without changing the active image', async () => {
      await page.evaluate(() => openLightbox(testPhotos[0], { items: testPhotos, index: 0 }));
      await noFlight();
      const image = page.locator('#lightboxImg');
      await image.evaluate(img => img.decode());
      const event = (type, x, y, id) => image.evaluate((el, args) => sendPointer(el, ...args), [type, x, y, id]);
      const scale = expected => page.waitForFunction(amount => {
        const css = getComputedStyle(document.getElementById('lightboxImg')).transform;
        return css === 'none' ? amount === 1 : Math.abs(new DOMMatrixReadOnly(css).a - amount) < .02;
      }, expected);
      await event('down', 175, 400);
      await event('move', 265, 400);
      await page.waitForFunction(() => document.getElementById('lightboxImg').style.transform.includes('21.6'));
      assert.equal(await page.locator('.lightbox-gesture-preview').count(), 0);
      await event('cancel', 265, 400);
      await page.waitForFunction(() => !document.getElementById('lightboxImg').style.transform);
      await event('down', 250, 400);
      await event('move', 100, 400);
      await page.waitForSelector('.lightbox-gesture-preview img');
      assert.equal(await page.evaluate(() => appState.lightboxIndex), 0);
      await event('up', 100, 400);
      await page.waitForFunction(() => appState.lightboxIndex === 1 && !document.querySelector('.lightbox-gesture-preview'));
      await image.evaluate(img => img.decode());
      await event('down', 155, 410);
      await event('down', 245, 410, 32);
      await event('move', 90, 410);
      await event('move', 310, 410, 32);
      await scale(220 / 90);
      await event('up', 310, 410, 32);
      await event('move', 45, 410);
      await event('up', 45, 410);
      assert.equal(await page.evaluate(() => appState.lightboxIndex), 1);
      for (let n = 0; n < 2; n++) {
        await event('down', 190, 410);
        await event('up', 190, 410);
      }
      await scale(1);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => document.body.dataset.motion === 'off');
      await event('down', 245, 400);
      await event('move', 100, 400);
      assert.equal(await page.locator('.lightbox-gesture-preview').count(), 0);
      await event('up', 100, 400);
      assert.equal(await page.evaluate(() => appState.lightboxIndex), 2);
      for (let n = 0; n < 2; n++) {
        await event('down', 190, 410);
        await event('up', 190, 410);
      }
      await scale(2.5);
      await page.keyboard.press('Escape');
      await page.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    });
  } finally {
    await context.close();
  }
}

module.exports = gestureChecks;
