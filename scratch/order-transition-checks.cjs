const assert = require('node:assert/strict');

module.exports = async function orderTransitionChecks({ check, browser, url }) {
  const scenarios = [
    { width: 1440, height: 900, theme: 'dark', glass: 'frosted', multiple: true },
    { width: 390, height: 844, theme: 'light', glass: 'clear', multiple: false }
  ];
  for (const scenario of scenarios) {
    const { width, height, theme, glass, multiple } = scenario;
    await check(`Order FLIP restores the collection and nested history at ${width}px ${theme}/${glass}`, async () => {
      const mobile = width < 500;
      const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
        serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(6500);
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => typeof openOrder === 'function' && Boolean(window.tailwind));
        await page.evaluate(({ theme, glass, multiple }) => {
          const images = ['/icons/icon-512.png', '/icons/maskable-512.png'];
          const item = (id, number, image = images[0]) => ({
            id, orderNumber: number, orderName: 'Snow Order ' + number, name: 'Figure ' + id,
            status: 'Депозит оплачен', store: 'Good Smile', priceOriginal: 125, currency: 'EUR', imageUrl: image, imageUrls: [image]
          });
          state.items = [item('first', 'MAIN'), ...(multiple ? [item('second', 'MAIN', images[1])] : []),
            ...Array.from({ length: 8 }, (_, i) => item('other-' + i, 'OTHER-' + i))];
          applyUiTheme(theme);
          applyGlassStyle(glass);
          render();
        }, scenario);
        const home = page.locator('#detailPane');
        const panel = page.locator('#orderDetailPane');
        const source = page.locator('#ordersGrid [data-shared-id="MAIN"]');
        await source.scrollIntoViewIfNeeded();
        await source.evaluate(async node => {
          const images = [...node.querySelectorAll('img')];
          await Promise.all(images.map(image => image.decode()));
          const list = node.closest('#detailPane');
          if (!list.scrollTop) list.scrollTo({ top: 45, behavior: 'instant' });
          const grid = node.parentNode;
          window.orderOrigin = { node, grid, images, scroll: list.scrollTop, replacements: 0, reveals: 0 };
          const observer = new MutationObserver(records => {
            for (const record of records) {
              if (record.type === 'childList') orderOrigin.replacements++;
              if (record.target === node && record.attributeName === 'data-motion-reveal') orderOrigin.reveals++;
            }
          });
          observer.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-motion-reveal'] });
        });
        assert((await home.evaluate(element => element.scrollTop)) > 0);
        await source.locator('.order-grid-name')[mobile ? 'tap' : 'click']();
        await home.evaluate(element => element.dispatchEvent(new Event('scroll')));
        await page.waitForFunction(() => {
          const flight = document.querySelector('.shared-stage-order .shared-shell');
          if (!flight) return false;
          const face = flight.querySelector('.shared-card-face');
          const opening = Number(face.style.opacity) > .05 && Number(face.style.opacity) < .95;
          return opening && Number(document.getElementById('orderDetailPane').style.opacity) > .05;
        });
        const initial = await page.evaluate(() => {
          const shell = document.querySelector('.shared-stage-order .shared-shell');
          const photoCount = shell.querySelectorAll('.shared-photo img').length;
          const text = shell.querySelector('.shared-card-face').textContent;
          return { photoCount, text, price: orderOrigin.node.querySelector('.order-total').textContent,
            park: getComputedStyle(orderOrigin.node).opacity,
            hiddenTargets: document.querySelectorAll('#orderDetailPane [data-shared-hidden]').length };
        });
        assert(initial.text.includes('Snow Order MAIN') && initial.text.includes('Good Smile') && initial.text.includes(initial.price),
          JSON.stringify(initial));
        assert.equal(initial.photoCount, multiple ? 2 : 1);
        assert.equal(initial.hiddenTargets, initial.photoCount);
        assert.equal(initial.park, '0');
        await page.waitForSelector('.shared-stage-order', { state: 'detached' });
        assert.equal(await panel.locator('.figure-card').count(), multiple ? 2 : 1);
        assert(await panel.locator('.breakdown').count());
        const figure = panel.locator('.figure-card').first();
        await figure.locator('img').evaluate(img => img.decode());
        await figure.locator('.figure-name')[mobile ? 'tap' : 'click']();
        await page.waitForFunction(() => !document.querySelector('.shared-stage') && !document.getElementById('modalOverlay').dataset.motionPhase);
        await page.locator('#modalImg').evaluate(img => img.decode());
        await page.locator('#modalImg')[mobile ? 'tap' : 'click']();
        await page.locator('#lightboxOverlay').waitFor({ state: 'visible' });
        await page.waitForFunction(() => !document.getElementById('lightboxOverlay').dataset.motionPhase);
        for (const selector of ['#lightboxOverlay', '#modalOverlay', '#orderDetailPane']) {
          await page.evaluate(() => history.back());
          await page.locator(selector).waitFor({ state: 'hidden' });
        }
        const continuity = await source.evaluate(node => {
          const { grid, images, scroll, replacements, reveals } = window.orderOrigin;
          return { same: node === window.orderOrigin.node && node.parentNode === grid &&
              images.every((image, index) => image === node.querySelectorAll('img')[index]),
            scroll: node.closest('#detailPane').scrollTop === scroll, replacements, reveals,
            hidden: node.hasAttribute('data-shared-parked') };
        });
        assert.deepEqual(continuity, { same: true, scroll: true, replacements: 0, reveals: 0, hidden: false });

        const reversal = await source.evaluate(async card => {
          openOrder('MAIN', card);
          const read = () => {
            const shell = document.querySelector('.shared-stage-order .shared-shell');
            const { width, x } = shell.getBoundingClientRect();
            return [width, x, +shell.querySelector('.shared-card-face').style.opacity];
          };
          await new Promise(resolve => {
            function frame() {
              const shape = document.querySelector('.shared-stage-order .shared-shell');
              const alpha = Number(shape?.querySelector('.shared-card-face').style.opacity);
              if (alpha < .95 && alpha > .05) resolve();
              else requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
          });
          const before = read();
          backToOrders();
          const after = read();
          openOrder('MAIN', card);
          return { before, after, reopened: read() };
        });
        for (const position of [reversal.after, reversal.reopened]) {
          assert(position.every((value, index) => Math.abs(value - reversal.before[index]) < .08), JSON.stringify(reversal));
        }
        await page.waitForSelector('.shared-stage-order', { state: 'detached' });

        await page.evaluate(() => { appState.filterStatus = 'Не оплачено'; backToOrders(); });
        assert.equal(await page.locator('.shared-stage-order').count(), 0);
        await panel.waitFor({ state: 'hidden' });
        await page.evaluate(() => { appState.filterStatus = null; render(); });
        await source.scrollIntoViewIfNeeded();
        for (const mode of ['simple', 'off', 'reduced']) {
          if (mode === 'reduced') await page.emulateMedia({ reducedMotion: 'reduce' });
          await source.evaluate((node, mode) => {
            const input = document.getElementById('sMotionQuality');
            input.value = mode === 'reduced' ? 'full' : mode;
            input.dispatchEvent(new Event('change'));
            openOrder('MAIN', node);
          }, mode);
          assert.equal(await page.locator('.shared-stage-order').count(), 0);
          assert(await panel.isVisible());
          if (mode === 'simple') {
            assert(await panel.evaluate(node => node.getAnimations().some(animation => animation.effect.getKeyframes()[0].opacity === '0')));
          } else {
            assert.equal(await panel.evaluate(node => node.getAnimations().length), 0);
          }
          await panel.locator('.mobile-back').click();
          await panel.waitFor({ state: 'hidden' });
        }
      } finally {
        await context.close();
      }
    });
  }
};
