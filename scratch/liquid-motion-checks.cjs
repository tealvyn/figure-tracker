const assert = require('node:assert/strict');

const indicatorSettled = () => {
  const indicator = document.querySelector('#liquidNavIndicator');
  const active = innerWidth <= 1024 && document.querySelector('#dockMore.active') || document.querySelector('#appSidebar .nav-tab.active');
  if (!active || getComputedStyle(indicator).display === 'none') return false;
  const a = active.getBoundingClientRect();
  const b = indicator.getBoundingClientRect();
  return ['left', 'top', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) < 2);
};

async function motionChecks({ check, page, browser, url }) {
  await check('Motion aligns the single indicator in twenty width/theme/glass combinations', async () => {
    for (const width of [390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width < 800 ? 844 : 960 });
      for (const theme of ['dark', 'light']) {
        for (const glass of ['clear', 'frosted']) {
          await page.evaluate(async ({ width, theme, glass }) => {
            const { setLang } = await import('/js/i18n.js');
            setLang(theme === 'dark' ? 'ru' : 'en');
            applyUiTheme(theme);
            applyGlassStyle(glass);
            applyUiDensity(glass === 'clear' ? 'comfortable' : 'compact');
            switchTab(glass === 'clear' ? 'settings' : 'cancelled');
          }, { width, theme, glass });
          await page.waitForFunction(indicatorSettled);
          await page.waitForFunction(() => {
            const active = innerWidth <= 1024 && document.querySelector('#dockMore.active') ||
              document.querySelector('#appSidebar .nav-tab.active');
            return active && getComputedStyle(active).backgroundColor === 'rgba(0, 0, 0, 0)';
          });
          const layout = await page.evaluate(() => ({
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
            count: document.querySelectorAll('#liquidNavIndicator').length,
            pointer: getComputedStyle(document.querySelector('#liquidNavIndicator')).pointerEvents,
            activeFill: getComputedStyle(innerWidth <= 1024 && document.querySelector('#dockMore.active') ||
              document.querySelector('#appSidebar .nav-tab.active')).backgroundColor
          }));
          assert(layout.width <= layout.viewport + 1, JSON.stringify({ width, theme, glass, ...layout }));
          assert.equal(layout.count, 1);
          assert.equal(layout.pointer, 'none');
          assert.equal(layout.activeFill, 'rgba(0, 0, 0, 0)');
        }
      }
    }
    await page.evaluate(() => closeFilters());
  });

  await check('Navigation spring and pane transitions retarget without a jump or stale pane', async () => {
    await page.evaluate(() => switchTab('collection'));
    await page.waitForFunction(indicatorSettled);
    const starting = await page.locator('#liquidNavIndicator').evaluate(el => el.getBoundingClientRect().top);
    await page.evaluate(() => switchTab('settings'));
    await page.waitForFunction(initial => document.querySelector('#liquidNavIndicator').getBoundingClientRect().top > initial + 5, starting);
    const sample = await page.evaluate(() => {
      const element = document.getElementById('liquidNavIndicator');
      const before = element.getBoundingClientRect().top;
      switchTab('gallery');
      switchTab('cancelled');
      return { before, after: element.getBoundingClientRect().top };
    });
    assert(Math.abs(sample.before - sample.after) < 3, JSON.stringify(sample));
    await page.waitForFunction(indicatorSettled);
    await page.waitForFunction(() => {
      const visible = [...document.querySelectorAll('.view-pane')].filter(pane => pane.style.display === 'flex');
      return visible.length === 1 && visible[0].id === 'view-cancelled' && !document.querySelector('[data-motion-pane-exit]');
    });
    assert.equal(await page.locator('.nav-tab[aria-current="page"]').getAttribute('data-tab'), 'cancelled');
  });

  await check('Forms, detail and palette reverse from their current visual pose and settle', async () => {
    const cases = [
      ['formOverlay', '.form-panel', 'openForm', 'closeForm', []],
      ['wishFormOverlay', '.form-panel', 'openWishForm', 'closeWishForm', []],
      ['modalOverlay', '.modal-wrap', 'openEntityDetail', 'closeModal', ['collection', 'qa-0']],
      ['commandPaletteOverlay', '.command-palette-box', 'openCommandPalette', 'closeCommandPalette', []]
    ];
    for (const [id, selector, open, close, args] of cases) {
      await page.evaluate(({ open, args }) => {
        document.getElementById('addItemBtn').focus();
        window[open](...args);
      }, { open, args });
      await page.waitForFunction(({ id, selector }) => {
        const opacity = Number(getComputedStyle(document.getElementById(id).querySelector(selector)).opacity);
        return opacity > .05 && opacity < .99;
      }, { id, selector });
      const samples = await page.evaluate(({ id, selector, open, close, args }) => {
        const overlay = document.getElementById(id);
        const surface = overlay.querySelector(selector);
        const opacity = () => Number(getComputedStyle(surface).opacity);
        const initial = opacity();
        window[close]();
        const closed = opacity();
        const wasInert = overlay.inert;
        window[open](...args);
        return { initial, closed, reopened: opacity(), wasInert, active: !overlay.inert };
      }, { id, selector, open, close, args });
      assert(samples.wasInert && samples.active, JSON.stringify({ id, ...samples }));
      assert(Math.abs(samples.initial - samples.closed) < .2, JSON.stringify({ id, ...samples }));
      assert(Math.abs(samples.closed - samples.reopened) < .2, JSON.stringify({ id, ...samples }));
      await page.waitForFunction(id => !document.getElementById(id).dataset.motionPhase, id);
      await page.keyboard.press('Escape');
      await page.locator('#' + id).waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.activeElement.id), 'addItemBtn');
    }
    await page.evaluate(() => { openEntityDetail('collection', 'qa-0'); openLightboxFromDetail(); });
    await page.keyboard.press('Escape');
    await page.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
    assert(await page.locator('#modalOverlay').isVisible());
    await page.evaluate(() => history.back());
    await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('[data-motion-phase]').count(), 0);
  });

  await check('Menu, search, toast and new cards complete their own motion lifecycle', async () => {
    const trigger = page.locator('#headerDataMenu summary');
    await trigger.click();
    await page.locator('#headerDataActions').waitFor({ state: 'visible' });
    await trigger.click();
    assert.equal(await page.locator('#headerDataActions').getAttribute('data-motion-phase'), 'closing');
    await trigger.click();
    await page.waitForFunction(() => !document.getElementById('headerDataActions').dataset.motionPhase);
    assert(await page.locator('#headerDataActions').isVisible());
    await page.keyboard.press('Escape');
    await page.locator('#headerDataActions').waitFor({ state: 'hidden' });
    const search = page.locator('#globalSearchInput');
    await search.fill('Figure');
    await page.locator('#globalSearchResults').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('#globalSearchResults').waitFor({ state: 'hidden' });
    await search.fill('');
    await page.evaluate(() => toast('Motion test notification', { duration: 170 }));
    const toastNode = page.getByText('Motion test notification', { exact: true });
    await toastNode.waitFor({ state: 'visible' });
    await toastNode.waitFor({ state: 'detached' });
    const reveal = await page.evaluate(() => {
      switchTab('gallery');
      state.items.unshift({ ...state.items.find(item => item.id === 'qa-0'), id: 'motion-reveal-qa', createdAt: Date.now() });
      renderGallery();
      const selector = '[data-motion-card="motion-reveal-qa"]';
      const first = document.querySelector(selector).hasAttribute('data-motion-reveal');
      renderGallery();
      const repeated = document.querySelector(selector).hasAttribute('data-motion-reveal');
      state.items.shift();
      renderGallery();
      return { first, repeated };
    });
    assert.deepEqual(reveal, { first: true, repeated: false });
  });

  await check('Pointer glare and press use bounded, settling feedback', async () => {
    await page.evaluate(() => switchTab('gallery'));
    const card = page.locator('.gallery-card').first();
    await card.hover();
    await page.waitForFunction(() => Number(document.querySelector('.gallery-card').style.getPropertyValue('--glass-glare-strength')) > .45);
    await page.mouse.down();
    await page.waitForFunction(() => {
      const card = document.querySelector('.gallery-card');
      const shell = Number.parseFloat(card.style.getPropertyValue('--elastic-axes'));
      return Number(card.style.getPropertyValue('--glass-glare-strength')) > .95 &&
        shell < .999 && getComputedStyle(card).scale === 'none';
    });
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await page.waitForFunction(() => {
      const card = document.querySelector('.gallery-card');
      return !card.style.getPropertyValue('--glass-glare-strength') && !card.hasAttribute('data-motion-press');
    });
  });

  await check('Crossfade keeps an opaque layer and failed images retain the current photo', async () => {
    await page.evaluate(() => apply('/icons/icon-32.png'));
    await page.waitForFunction(() => [...document.querySelectorAll('.background-frame')].some(el =>
      getComputedStyle(el).opacity === '1' && el.style.backgroundImage.includes('icon-32.png')));
    await page.evaluate(() => apply('/icons/icon-64.png'));
    await page.waitForFunction(() => {
      const layers = [...document.querySelectorAll('.background-frame')];
      const opacity = layers.map(el => Number(getComputedStyle(el).opacity));
      return opacity.includes(1) && opacity.some(value => value > .05 && value < .95);
    });
    await page.evaluate(() => {
      apply('/icons/icon-180.png');
      apply('/icons/icon-16.png');
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.background-frame')].some(el =>
      getComputedStyle(el).opacity === '1' && el.style.backgroundImage.includes('icon-16.png')));
    await page.evaluate(() => apply('data:image/png;base64,AA=='));
    assert(await page.evaluate(() => [...document.querySelectorAll('.background-frame')].some(el =>
      getComputedStyle(el).opacity === '1' && el.style.backgroundImage.includes('icon-16.png'))));
    await page.evaluate(() => apply('/icons/icon-16.png'));
  });

  await check('Motion modes and live reduced motion settle active transitions', async () => {
    await page.evaluate(() => { switchTab('settings'); openForm({ skipDraft: true }); closeForm(); });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.body.dataset.motion === 'off');
    assert(await page.locator('#motionReducedNote').isVisible());
    assert.equal(await page.locator('#formOverlay').isVisible(), false);
    assert.equal(await page.locator('.nav-tab.active').evaluate(el => getComputedStyle(el).transitionDuration
      .split(',').every(duration => parseFloat(duration) === 0)), true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => document.body.dataset.motion === 'full');
    await page.locator('#sMotionQuality').selectOption('simple');
    await page.evaluate(() => openCommandPalette());
    assert.equal(await page.locator('.command-palette-box').evaluate(el => {
      const [animation] = el.getAnimations().filter(effect => effect instanceof Animation);
      const transform = getComputedStyle(el).transform;
      return Boolean(animation) && transform === 'none';
    }), true);
    await page.keyboard.press('Escape');
    await page.locator('#commandPaletteOverlay').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('body').getAttribute('data-motion'), 'simple');
    await page.locator('#sMotionQuality').selectOption('off');
    await page.evaluate(() => { openCommandPalette(); closeCommandPalette(); });
    assert.equal(await page.locator('#commandPaletteOverlay').isVisible(), false);
    await page.locator('#sMotionQuality').selectOption('full');
    const fallback = await page.evaluate(() => {
      const animate = Element.prototype.animate;
      try {
        Element.prototype.animate = undefined;
        openForm({ skipDraft: true });
        const overlay = document.getElementById('formOverlay');
        const opened = overlay.style.display === 'flex' && !overlay.dataset.motionPhase;
        closeForm();
        return opened && overlay.style.display === 'none' && !overlay.dataset.motionPhase;
      } finally {
        Element.prototype.animate = animate;
      }
    });
    assert(fallback, 'Overlays must remain usable without Web Animations');
  });

  await check('Touch swipe, pointer cancellation and landscape keep the bottom dock usable', async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await mobile.addInitScript(() => {
        const frame = window.requestAnimationFrame;
        window.particleFrames = 0;
        window.motionFrames = 0;
        window.requestAnimationFrame = callback => {
          if (callback.name === 'draw') window.particleFrames++;
          if (callback.name === 'runFrame') window.motionFrames++;
          return frame.call(window, callback);
        };
      });
      const phone = await mobile.newPage();
      const errors = [];
      phone.on('pageerror', error => errors.push(error.message));
      await phone.goto(url, { waitUntil: 'networkidle' });
      const wishTab = phone.locator('#mainTabs > [data-tab="wishlist"]');
      await wishTab.tap();
      await phone.waitForFunction(() => appState.currentTab === 'wishlist');
      await phone.waitForFunction(indicatorSettled);
      const input = await mobile.newCDPSession(phone);
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 335, y: 265 }] });
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 105, y: 267 }] });
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await phone.waitForFunction(() => appState.currentTab === 'gallery');
      await phone.waitForFunction(indicatorSettled);
      assert(await wishTab.evaluate(node => !node.matches('.active, [aria-current], [data-motion-press]') &&
        !node.style.getPropertyValue('--glass-glare-strength') && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)'));
      const active = phone.locator('.nav-tab.active');
      await active.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 21, isPrimary: true, button: 0, clientX: 90, clientY: 140 });
      await phone.waitForFunction(() => document.querySelector('.nav-tab.active').hasAttribute('data-motion-press'));
      await active.dispatchEvent('pointercancel', { pointerType: 'touch', pointerId: 21, isPrimary: true });
      await phone.waitForFunction(() => !document.querySelector('.nav-tab.active').hasAttribute('data-motion-press'));
      await input.send('Emulation.setDeviceMetricsOverride', {
        width: 844, height: 390, deviceScaleFactor: 1, mobile: true, screenWidth: 844, screenHeight: 390,
        screenOrientation: { type: 'landscapePrimary', angle: 90 }
      });
      await phone.waitForFunction(() => innerWidth === 844 && matchMedia('(orientation: landscape)').matches);
      await phone.waitForFunction(indicatorSettled);
      assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.equal(await phone.evaluate(() => window.particleFrames), 0);
      await phone.waitForTimeout(250);
      const frameCount = await phone.evaluate(() => window.motionFrames);
      await phone.waitForTimeout(180);
      assert.equal(await phone.evaluate(() => window.motionFrames), frameCount);
      await phone.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      const sw = await phone.evaluate(async () => {
        await navigator.serviceWorker.ready;
        const key = (await caches.keys()).find(name => name.startsWith('figure-tracker-'));
        if (!key) return false;
        const cache = await caches.open(key);
        const imports = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent || '{}').imports ?? {};
        return (await Promise.all(['animations.css', 'js/animations.js', 'js/liquid-glass.js', 'glass-optics.css', 'js/glass-optics.js',
          'shared-transitions.css', 'js/shared-transitions.js', 'spatial.css', 'js/spatial-navigation.js']
          .map(path => cache.match(imports['./' + path] ?? path)))).every(Boolean);
      });
      assert(sw, 'The service worker must precache all motion resources');
      assert.deepEqual(errors, []);
    } finally {
      await mobile.close();
    }
  });
}

module.exports = motionChecks;
