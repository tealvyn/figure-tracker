const assert = require('node:assert/strict');
const path = require('node:path');

const stripeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><defs><pattern id="p" width="26" height="24" patternUnits="userSpaceOnUse"><rect width="26" height="24" fill="#172438"/><path d="M0 0V24 M13 0V24 M0 19H26" stroke="#f4f6eb" stroke-width="5"/></pattern></defs><rect width="1440" height="900" fill="url(#p)"/></svg>';
const stripePhoto = 'data:image/svg+xml,' + encodeURIComponent(stripeSvg);
const navSample = '#liquidNavIndicator .glass-optics-sample';

const unwarp = async (page, sample) => {
  const box = await sample.boundingBox();
  const clip = {
    x: Math.ceil(box.x), y: Math.ceil(box.y),
    width: Math.floor(box.width) - 2, height: Math.floor(box.height) - 2
  };
  const filtered = await page.screenshot({clip});
  await sample.evaluate(el => el.style.filter = 'none');
  const control = await page.screenshot({clip});
  await sample.evaluate(el => el.style.removeProperty('filter'));
  return page.evaluate(async ({ first, second, width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    async function read(data) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, width, height).data;
    }
    const a = await read(first);
    const b = await read(second);
    const result = { rim: 0, inner: 0, count: 0, sampled: 0 };
    for (let y = 2; y < height - 2; y++) {
      for (let x = Math.floor(width * .51); x < width - 12; x++) {
        const i = (y * width + x) * 4;
        const delta = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
        if (y < 7 || y > height - 8) result.rim += delta;
        if (Math.abs(y - height / 2) < 5) result.inner += delta;
        if (delta > 6) result.count++;
        result.sampled++;
      }
    }
    return result;
  }, { first: filtered.toString('base64'), second: control.toString('base64'), width: clip.width, height: clip.height });
};

async function opticsChecks({ check, page, browser, url }) {
  await check('Enhanced SVG changes actual photo pixels in the verified desktop lens', async () => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.evaluate(() => switchTab('settings'));
    await page.locator('#sGlassOptics').selectOption('enhanced');
    await page.waitForFunction(() => document.body.dataset.glassOptics === 'enhanced');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    try {
      await page.evaluate(() => { applyUiTheme('light'); applyGlassStyle('clear'); switchTab('collection'); });
      await page.evaluate(photo => apply(photo), stripePhoto);
      const sample = page.locator(navSample);
      await page.waitForFunction(selector => [...document.querySelectorAll(selector + ' .glass-optics-photo')]
        .some(tile => tile.style.opacity === '1' && tile.style.backgroundImage.includes('data:image/svg+xml')), navSample);
      assert.equal(await page.locator('body').getAttribute('data-motion'), 'off');
      assert.match(await sample.evaluate(el => getComputedStyle(el).filter), /url\(.*figure-optics-/);
      const delta = await unwarp(page, sample);
      assert(delta.count > delta.sampled * .015 && delta.rim > delta.inner * 1.5, JSON.stringify(delta));
      console.log('SVG_PIXEL_DELTA', JSON.stringify(delta));
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  });

  await check('Optical scope and layout hold across mobile, desktop, themes and glass materials', async () => {
    for (const width of [390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({width, height: 900});
      for (const theme of ['dark', 'light']) {
        for (const glass of ['clear', 'frosted']) {
          await page.evaluate(({ theme, glass, width }) => {
            applyUiTheme(theme);
            applyGlassStyle(glass);
            if (width <= 1024) toggleFilters(true);
          }, { theme, glass, width });
          await page.waitForFunction(() => {
            const indicator = document.querySelector('#liquidNavIndicator');
            return indicator.querySelector('.glass-optics-layer')?.getBoundingClientRect().width > 0;
          });
          const layout = await page.evaluate(() => ({
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
            wrong: [...document.querySelectorAll('.glass-optics-layer')].some(el => !el.parentElement.hasAttribute('data-glass-lens')),
            focusable: [...document.querySelectorAll('.glass-optics-layer')].some(el => !el.inert || el.getAttribute('aria-hidden') !== 'true')
          }));
          assert(!layout.wrong && !layout.focusable && layout.width <= layout.viewport + 1, JSON.stringify({ width, theme, glass, ...layout }));
        }
      }
    }
  });

  await check('Optics uses stage-one stretch and press and returns to neutral', async () => {
    const navFilter = page.locator('#liquidNavIndicator .glass-optics-layer');
    const first = await navFilter.evaluate(el => el.style.getPropertyValue('--optics-filter'));
    const prop = first.match(/#([^"]+)/)[1];
    const filter = '#' + prop + ' feDisplacementMap';
    await page.evaluate(() => switchTab('settings'));
    await page.waitForFunction(selector => Number(document.querySelector(selector).getAttribute('scale')) > .25, filter);
    await page.evaluate(() => { switchTab('gallery'); switchTab('collection'); });
    await page.waitForFunction(selector => Number(document.querySelector(selector).getAttribute('scale')) === .23, filter);
    assert.equal(await navFilter.evaluate(el => el.style.getPropertyValue('--optics-filter')), first);
    await page.locator('#headerDataMenu summary').hover();
    await page.mouse.down();
    const summary = '#headerDataMenu summary .glass-optics-layer';
    await page.waitForFunction(selector =>
      Number(document.querySelector(selector).style.getPropertyValue('--optics-energy')) > .45, summary);
    await page.mouse.move(15, 8);
    await page.mouse.up();
    await page.waitForFunction(selector =>
      Number(document.querySelector(selector).style.getPropertyValue('--optics-energy')) === 0, summary);
  });

  await check('Crossfade keeps the lens registered and closes action-panel resources cleanly', async () => {
    await page.evaluate(photo => apply(photo), stripePhoto.replace('172438', '502438'));
    await page.waitForFunction(() => {
      const channel = [...document.querySelectorAll('.background-frame')].findIndex(el =>
        Number(getComputedStyle(el).opacity) > .13 && Number(getComputedStyle(el).opacity) < .88);
      if (channel < 0) return false;
      const tiles = document.querySelectorAll('#liquidNavIndicator .glass-optics-photo');
      const alphas = [...document.querySelectorAll('.background-frame')].map(el => Number(getComputedStyle(el).opacity));
      return tiles.length === 2 && Math.abs(Number(tiles[channel].style.opacity) - alphas[channel]) < .15 &&
        [...tiles].some(tile => tile.style.opacity === '1');
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.background-frame')].every(el =>
      ['0', '1'].includes(getComputedStyle(el).opacity)));
    const photoSettled = await page.evaluate(() => [...document.querySelectorAll('#liquidNavIndicator .glass-optics-photo')]
      .filter(tile => tile.style.backgroundImage !== 'none' && tile.style.opacity === '1').length);
    assert.equal(photoSettled, 1);
    for (const width of [1440, 390]) {
      await page.setViewportSize({width, height: 844});
      await page.evaluate(() => { closeFilters(); openEntityDetail('collection', 'qa-0'); });
      await page.locator('.modal-side-actions > .glass-optics-layer').waitFor({state: 'visible'});
      assert.equal(await page.locator('.entity-detail-modal > .glass-optics-layer').count(), 0);
      if (process.env.QA_ARTIFACT_DIR) {
        await page.waitForFunction(() => !document.getElementById('modalOverlay').dataset.motionPhase);
        await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, 'optics-detail-' + width + '.png') });
      }
      await page.locator('#modalClose').click();
      await page.locator('.modal-side-actions > .glass-optics-layer').waitFor({state: 'detached'});
    }
  });

  await check('Standard tears down the lens and unsupported SVG falls back without changing the selection', async () => {
    await page.evaluate(() => switchTab('settings'));
    const picker = page.locator('#sGlassOptics');
    await picker.selectOption('standard');
    assert.equal(await page.locator('.glass-optics-layer, .glass-optics-definitions').count(), 0);
    assert.equal(await page.locator('body').getAttribute('data-glass-optics'), 'standard');
    const shiftedBackup = await page.evaluate(() => JSON.parse(localStorage.getItem('fctV2')).settings?.glassOptics);
    assert.equal(shiftedBackup, undefined);
    await picker.selectOption('auto');
    assert.equal(await page.evaluate(() => localStorage.getItem('fctGlassOptics')), 'auto');

    const fallback = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await fallback.addInitScript(() => {
        localStorage.setItem('fctGlassOptics', 'enhanced');
        const supports = CSS.supports.bind(CSS);
        CSS.supports = (...args) => args[0] === 'filter' && args[1]?.includes('figure-optics-probe') ? false : supports(...args);
      });
      const unsupported = await fallback.newPage();
      await unsupported.goto(url, { waitUntil: 'networkidle' });
      await unsupported.evaluate(() => switchTab('settings'));
      await unsupported.locator('#glassOpticsFallback').waitFor({state: 'visible'});
      assert.equal(await unsupported.locator('#sGlassOptics').inputValue(), 'enhanced');
      assert.equal(await unsupported.locator('body').getAttribute('data-glass-optics'), 'standard');
      assert.equal(await unsupported.locator('.glass-optics-layer, .glass-optics-definitions').count(), 0);
      assert.match(await unsupported.locator('#appSidebar').evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
    } finally {
      await fallback.close();
    }
    await page.setViewportSize({width: 1440, height: 900});
  });
}

module.exports = opticsChecks;
