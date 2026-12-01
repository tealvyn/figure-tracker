import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const previous = resolve(process.argv[2] ?? root);
const release = resolve(process.argv[3] ?? root);
const prefix = '/figure-tracker/';
const url = 'http://127.0.0.1:4176' + prefix;
const cacheVersion = async dir => /const CACHE_VERSION = '([^']+)'/.exec(await readFile(resolve(dir, 'sw.js'), 'utf8'))?.[1];
const oldCache = process.argv[2] ? await cacheVersion(previous) : 'figure-tracker-test-previous';
const newCache = await cacheVersion(release);
const html = await readFile(resolve(release, 'index.html'), 'utf8');
const imports = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}').imports ?? {};
const versioned = Boolean(imports['./js/catalog-search.js']);
const marketRelease = html.includes('id="marketCenterOpen"');
const modules = ['catalog-search.js', ...(marketRelease ? ['market-tracking.js'] : [])]
  .map(name => new URL(imports['./js/' + name] ?? './js/' + name, url).href);
let upgraded = false;
const contentTypes = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, url).pathname);
    if (!pathname.startsWith(prefix)) throw new Error('Invalid scope');
    const dir = upgraded ? release : previous;
    const name = pathname.slice(prefix.length) || 'index.html';
    const path = resolve(dir, name);
    if (!path.startsWith(dir + sep)) throw new Error('Invalid path');
    let data = await readFile(path);
    if (!upgraded && !process.argv[2] && name === 'sw.js') {
      data = data.toString().replace(newCache, oldCache);
    }
    response.writeHead(200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache' }).end(data);
  } catch { response.writeHead(404).end(); }
});

await new Promise((done, reject) => server.once('error', reject).listen(4176, '127.0.0.1', done));
const browser = await chromium.launch({ headless: true, executablePath: process.env.QA_BROWSER });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(async name => (await caches.keys()).includes(name) &&
    navigator.serviceWorker.controller?.state === 'activated', oldCache, { timeout: 30000 });
  const previousData = await page.evaluate(async () => {
    const { state, persist } = await import('./js/state.js');
    state.wishlist = [{ id: 'legacy-pwa-fixture', name: 'Legacy Test Figure', priority: 'mid' }];
    persist();
    const unrelated = await caches.open('unrelated-site-cache');
    await unrelated.put('./index.html', new Response('Unrelated cached page'));
    return state.wishlist[0].id;
  });
  await page.evaluate(() => {
    window.catalogUpgradeClaimed = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.catalogUpgradeClaimed = true;
    }, { once: true });
  });
  upgraded = true;
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await page.waitForFunction(async ([oldName, newName, paths]) => {
    const keys = await caches.keys();
    const cache = await caches.open(newName);
    return window.catalogUpgradeClaimed && keys.includes(newName) && !keys.includes(oldName) && keys.includes('unrelated-site-cache') &&
      (await Promise.all(paths.map(path => cache.match(path)))).every(Boolean);
  }, [oldCache, newCache, modules], { timeout: 30000 });
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), url);
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => typeof window.switchTab === 'function');
  await page.locator('#headerDataMenu summary').click();
  await page.locator(marketRelease ? '#marketCenterOpen' : '#catalogDesktopOpen').click();
  const heading = marketRelease ? '#marketTitle' : '#catalogQuery';
  await page.locator(heading).waitFor();
  if (versioned) await page.evaluate(async name => {
    const cache = await caches.open(name);
    await cache.put('./js/catalog-search.js', new Response('/* stale unversioned module */', {
      headers: { 'Content-Type': 'text/javascript' }
    }));
  }, newCache);
  await new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
  const offlinePage = await context.newPage();
  await offlinePage.goto(url, { waitUntil: 'commit' });
  await offlinePage.locator(heading).waitFor();
  if (versioned) {
    assert.equal(await offlinePage.evaluate(async () => {
      try { await fetch('./js/catalog-search.js?v=missing-release'); return false; }
      catch { return true; }
    }), true);
  }
  assert.equal(await offlinePage.evaluate(() => JSON.parse(localStorage.getItem('fctV2')).wishlist[0]?.id), previousData);
  console.log('GitHub Pages subpath:', oldCache, '→', newCache, 'unrelated cache preserved, offline catalog shell, saved data preserved');
} finally {
  await browser.close();
  server.close();
}
