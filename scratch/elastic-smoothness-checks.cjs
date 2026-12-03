const assert = require('node:assert/strict');
const { startServer, chromium, floorp } = require('./performance-stress.cjs');

async function seed() {
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  for (let i = 0; !window.openOrder || !document.body.dataset.motion; i++) {
    if (i === 240) throw Error('Application initialization timed out');
    await next();
  }
  const url = '/icons/icon-512.png';
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  state.ratesAt = Date.now();
  state.items = [{ id: 'smooth-figure', name: 'Test figure', store: 'Test shop', orderNumber: 'SMOOTH',
    orderName: 'Test order', priceOriginal: 120, currency: 'EUR', status: 'Депозит оплачен',
    imageUrls: [url] }];
  state.wishlist = [];
  state.settings.eventThemes = { mode: 'standard' };
  (await import('/js/event-themes.js')).refreshEventTheme();
  applyUiTheme('dark');
  applyGlassStyle('frosted');
  const optics = document.getElementById('sGlassOptics');
  optics.value = 'enhanced';
  optics.dispatchEvent(new Event('change'));
  await window.apply(url);
  switchTab('collection', { animate: false });
  await new Promise(resolve => setTimeout(resolve, 600));
  await document.querySelector('#ordersGrid img').decode();
  const idle = [];
  let time = await next();
  for (let frame = 0; frame < 42; frame++) {
    const now = await next();
    idle.push(now - time);
    time = now;
  }
  return idle;
}

async function sample({ mode, rounds }) {
  const input = document.getElementById('sElasticMotion');
  input.value = mode;
  input.dispatchEvent(new Event('change'));
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  const results = [];
  const painted = () => document.querySelector('.shared-stage-order, .shared-stage-detail, .shared-morph-skin');
  async function flight(start) {
    const samples = [];
    let time = await next();
    start();
    if (!painted()) throw Error('Expected a rendered FLIP stage');
    for (let frame = 0; painted(); frame++) {
      if (frame > 240) throw Error('FLIP stage did not settle');
      const now = await next();
      samples.push(now - time);
      time = now;
    }
    return samples;
  }
  for (let i = 0; i < rounds; i++) {
    const card = document.querySelector('#ordersGrid [data-shared-id="SMOOTH"]');
    results.push(await flight(() => openOrder('SMOOTH', card)));
    const figure = document.querySelector('#orderDetailPane .order-figure-card');
    await figure.querySelector('img').decode();
    results.push(await flight(() => openEntityDetail('collection', 'smooth-figure', figure)));
    results.push(await flight(() => closeEntityDetail()));
    results.push(await flight(() => backToOrders()));
  }
  return { results, visible: document.visibilityState === 'visible' && !document.hidden };
}

const evaluate = (browser, fn, args) => browser.evaluate(`(${fn.toString()})(${JSON.stringify(args)})`);
const quantile = (raw, percentile) => [...raw].sort((a, b) => a - b)[Math.ceil(raw.length * percentile) - 1];
const rounded = n => +n.toFixed(2);

async function main() {
  const site = await startServer();
  try {
    for (const [engine, launch] of [['edge', chromium], ['floorp', floorp]]) {
      if (process.argv.includes('--edge') && engine !== 'edge' || process.argv.includes('--floorp') && engine !== 'floorp') continue;
      const browser = await launch(site.url);
      try {
        const graphics = await browser.graphics?.();
        const idle = await evaluate(browser, seed);
        const period = quantile(idle, .5);
        console.log(JSON.stringify({ engine, version: browser.version, graphics, refreshHz: rounded(1000 / period) }));
        const modes = process.argv.includes('--elastic-only') ? ['soft'] : ['off', 'soft'];
        for (const mode of modes) {
          await evaluate(browser, sample, { mode, rounds: 1 });
          const before = await browser.styleMetrics?.();
          const { results, visible } = await evaluate(browser, sample, { mode, rounds: 4 });
          const after = await browser.styleMetrics?.();
          assert(visible);
          const samples = results.flat();
          const missed = samples.reduce((total, ms) => total + Math.max(0, Math.round(ms / period) - 1), 0);
          const styles = before && after ? rounded((after.RecalcStyleDuration - before.RecalcStyleDuration) / results.length) : null;
          const layout = before && after ? rounded((after.LayoutDuration - before.LayoutDuration) / results.length) : null;
          console.log(JSON.stringify({ engine, mode, frames: samples.length, transitions: results.length,
            p50: rounded(quantile(samples, .50)), p95: rounded(quantile(samples, .95)), p99: rounded(quantile(samples, .99)),
            missed, styles, layout }));
        }
      } finally { await browser.close(); }
    }
  } finally { site.server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
