const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const installProbe = require('./performance-probe.cjs');

const root = path.resolve(__dirname, '..');
const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const headed = Object.hasOwn(args, 'headed');
const engine = args.engine || 'floorp';
const checkpoints = (args.cycles || '0,10,50,100,200').split(',').map(Number);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const extra = {
  'js/animations.js': '({ jobs:frameJobs.size,effects:effects.size,popovers:popoverEffects.size })',
  'js/shared-transitions.js': '({ running:Boolean(active),parked:Boolean(parkedCard) })',
  'js/glass-glare.js': '({ lights:lights.size,detached:[...lights.keys()].filter(node=>!node.isConnected).length,scales:scales.size,pressed:pressed.size,pending:pending.size })',
  'js/glass-optics.js': '({ surfaces:surfaces.size,maps:maps.size,photoMoving })',
  'js/app-background.js': '({ fading,ready:Boolean(readyBackground),textures:[...document.querySelectorAll(".background-frame")].filter(node=>frameTextures.has(node)).length })',
  'js/ui.js': '({ visibleGallery:visibleGallerySliders.size,renderQueue:renderQueue.size,previewScans:window.__perfPreviewScans || 0 })'
};

async function startServer(fixtures = new Map()) {
  let media;
  const server = http.createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    try {
      if (fixtures.has(pathname)) {
        const { type, file, body } = fixtures.get(pathname);
        const data = file ? await fs.readFile(file) : body;
        res.writeHead(200, { 'Content-Type': type });
        return res.end(data);
      }
      if (pathname === '/__perf.webm') {
        if (req.method === 'POST') {
          const pieces = [];
          for await (const part of req) pieces.push(part);
          media = Buffer.concat(pieces);
          return res.end('ok');
        }
        if (!media) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': media.length });
        return res.end(media);
      }
      const f = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
      if (!f.startsWith(root + path.sep)) throw Error('Invalid path');
      const relative = path.relative(root, f).split(path.sep).join('/');
      let body = await fs.readFile(f);
      if (args.sources && ['js/ui.js', 'js/glass-glare.js', 'sw.js'].includes(relative)) {
        body = await fs.readFile(path.resolve(args.sources, path.basename(relative)));
      }
      if (relative === 'js/ui.js') body = body.toString().replace('export function ensurePreviewVideoControls(root = document) {',
        'export function ensurePreviewVideoControls(root = document) { window.__perfPreviewScans = (window.__perfPreviewScans || 0) + 1;');
      const info = extra[relative];
      if (info) body += `\n(window.__perfInternals ||= {})[${JSON.stringify(relative)}] = () => ${info};\n`;
      if (relative === 'js/animations.js') {
        body += '\nwindow.__perfActiveSprings = () => [...frameJobs.keys()].filter(job => job.name === "step").length;\n';
      }
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function chromium(url) {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ headless: !headed, executablePath: process.env.QA_BROWSER,
    args: ['--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await page.addInitScript(installProbe);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const cdp = await page.context().newCDPSession(page);
  let compositor;
  cdp.on('LayerTree.layerTreeDidChange', ({ layers }) => {
    compositor = layers && { total: layers.length, drawing: layers.filter(layer => layer.drawsContent).length };
  });
  await cdp.send('LayerTree.enable').catch(() => {});
  return {
    version: browser.version(),
    evaluate: expression => page.evaluate(expression),
    resize: (width, height) => page.setViewportSize({ width, height }),
    screenshot: () => page.screenshot(),
    click: selector => page.locator(selector).click(),
    async styleMetrics() {
      await cdp.send('Performance.enable');
      const { metrics } = await cdp.send('Performance.getMetrics');
      return Object.fromEntries(metrics.filter(metric => ['RecalcStyleDuration', 'LayoutDuration'].includes(metric.name))
        .map(metric => [metric.name, metric.value * 1000]));
    },
    async memory(collect) {
      if (collect) await cdp.send('HeapProfiler.collectGarbage');
      const heap = await cdp.send('Runtime.getHeapUsage');
      const dom = await cdp.send('Memory.getDOMCounters');
      return { heapBytes: heap.usedSize, ...dom, compositor,
        method: 'CDP Runtime.getHeapUsage, Memory.getDOMCounters and LayerTree' };
    },
    close: () => browser.close()
  };
}

async function floorp(url) {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'figure-performance-'));
  const binary = process.env.QA_FLOORP || 'C:/Program Files/Ablaze Floorp/floorp.exe';
  const display = headed ? [] : ['--headless'];
  const proc = spawn(binary, [...display, '--no-remote', '--profile', profile, '--remote-debugging-port', String(port), 'about:blank'],
    { windowsHide: true, stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  const stop = () => proc.kill();
  process.once('exit', stop);
  let ws;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
      await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
      break;
    } catch {
      ws = null;
      await pause(250);
    }
  }
  if (!ws) throw Error('Floorp BiDi is unavailable');
  let seq = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.type === 'error') request.reject(Error(message.message));
    else request.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++seq, { resolve, reject });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  let session;
  let context;
  try {
    session = await send('session.new', { capabilities: {} });
    context = (await send('browsingContext.getTree')).contexts[0].context;
    await send('script.addPreloadScript', { functionDeclaration: `()=>{(${installProbe})()}`, contexts: [context] });
    await send('browsingContext.setViewport', { context, viewport: { width: 1440, height: 900 }, devicePixelRatio: 1 });
    await send('browsingContext.navigate', { context, url, wait: 'interactive' });
  } catch (error) {
    ws.close();
    stop();
    throw error;
  }
  const evaluate = async (expression, target = context) => {
    const res = await send('script.evaluate', {
      expression: `(async()=>JSON.stringify(await (${expression})))()`, target: { context: target }, awaitPromise: true
    });
    if (res.type === 'exception') throw Error(res.exceptionDetails.text);
    return res.result.value == null ? null : JSON.parse(res.result.value);
  };

  let memoryTab;
  async function memory(collect) {
    try {
      if (!memoryTab) {
        memoryTab = (await send('browsingContext.create', { type: 'tab', background: true })).context;
        await send('browsingContext.navigate', { context: memoryTab, url: 'about:memory', wait: 'complete' });
      }
      const result = await evaluate(String.raw`(async()=>{
        const buttons = [...document.querySelectorAll('button')];
        if (${collect}) {
          const minimize = buttons.find(button=>/minimize memory/i.test(button.textContent));
          if (!minimize) return JSON.stringify({ buttons: buttons.map(button=>button.textContent), text: document.body.textContent.slice(0,4000) });
          minimize.click();
          for(let n=0;n<60 && !document.body.textContent.includes('Memory minimization completed');n++){
            await new Promise(resolve=>setTimeout(resolve,100));
          }
          if (!document.body.textContent.includes('Memory minimization completed')) return {error:'Memory minimization did not complete'};
        }
        const measure = buttons.find(button=>button.textContent.trim()==='Measure');
        if (!measure) return JSON.stringify({ buttons: buttons.map(button=>button.textContent), text: document.body.textContent.slice(0,4000) });
        const siteSection = () => [...document.querySelectorAll('.sections > .section')]
          .find(candidate=>candidate.querySelector('h1')?.textContent.includes('127.0.0.1'));
        const previous = siteSection();
        measure.click();
        for(let n=0;n<45;n++){
          await new Promise(resolve=>setTimeout(resolve,100));
          const section=siteSection();
          const text=section?.textContent || '';
          if (section !== previous && text.includes('explicit')) {
            return { text: text.split('\n').filter(line=>/js-gc-heap|js-main-runtime|js-non-window|heap-allocated/.test(line)).slice(0,60).join('\n'),
              header: section.querySelector('h1').textContent };
          }
        }
        return { text: document.body.textContent.slice(0,4000) };
      })()`, memoryTab);
      if (result?.text) {
        const gcHeap = result.text.match(/^\s*([\d.,]+)\s*(MB|B)\s*(?:\([^)]*\)\s*)?\W*js-gc-heap\s*$/m);
        const runtime = result.text.match(/^.*?([\d.,]+)\s*(MB|B)\s*\([^)]*\)\W*js-main-runtime\s*$/m);
        const used = runtime || gcHeap;
        if (used) return { heapBytes: Math.round(Number(used[1].replace(/,/g, '')) * (used[2] === 'MB' ? 1048576 : 1)),
          method: 'Floorp about:memory ' + (runtime ? 'explicit/js-main-runtime' : 'js-gc-heap'), raw: result };
        return { heapBytes: null, method: 'Floorp about:memory report did not expose site heap', raw: result };
      }
      return { heapBytes: null, method: 'Floorp about:memory unavailable over BiDi', raw: result };
    } catch (error) {
      return { heapBytes: null, method: 'Floorp about:memory: ' + error.message };
    }
  }
  return {
    version: session.capabilities.browserVersion, evaluate, memory,
    async screenshot() {
      const { data } = await send('browsingContext.captureScreenshot', { context, origin: 'viewport' });
      return Buffer.from(data, 'base64');
    },
    resize(width, height) {
      return send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: 1 });
    },
    async graphics() {
      const tab = (await send('browsingContext.create', { type: 'tab', background: true })).context;
      try {
        await send('browsingContext.navigate', { context: tab, url: 'about:support', wait: 'complete' });
        return await evaluate(`(async()=>{
          for (let n=0; n<40 && !/WebRender|ANGLE|Direct3D/i.test(document.body.innerText); n++) {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          const rows = [...document.querySelectorAll('tr')]
            .map(row => [...row.cells].map(cell => cell.textContent.trim()))
            .filter(([key]) => /composit|description|^active$/i.test(key));
          return rows.length ? rows : document.body.innerText.split(String.fromCharCode(10))
            .filter(line => /WebRender|D3D|composit|Radeon|GeForce/i.test(line)).slice(0, 24);
        })()`, tab);
      } finally {
        await send('browsingContext.close', { context: tab });
      }
    },
    close() { ws.close(); stop(); process.removeListener('exit', stop); }
  };
}

async function setup(useVideo) {
  for (let n = 0; n < 100 && (!window.render || !document.body?.dataset.motion || !window.tailwind); n++) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!document.body.dataset.motion || !window.tailwind) throw Error('The app and Tailwind did not finish loading');
  if (useVideo) {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(12);
    const parts = [];
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    recorder.ondataavailable = event => parts.push(event.data);
    const recorded = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    for (let n = 0; n < 4; n++) {
      ctx.fillStyle = n % 2 ? '#27978b' : '#dfb4fe';
      ctx.fillRect(0, 0, 96, 64);
      await new Promise(resolve => setTimeout(resolve, 95));
    }
    recorder.stop();
    await recorded;
    stream.getTracks().forEach(track => track.stop());
    await fetch('/__perf.webm', { method: 'POST', body: new Blob(parts, { type: 'video/webm' }) });
  }
  const images = ['icon-512.png', 'maskable-512.png', 'icon-192.png'].map(name => new URL('/icons/' + name, location.href).href);
  const media = new URL('/__perf.webm', location.href).href;
  state.items = Array.from({ length: 24 }, (_, n) => ({
    id: 'stress-' + n, name: 'Figure ' + n, orderNumber: n < 3 ? 'STRESS' : 'ORDER-' + n,
    orderName: n < 3 ? 'Stress collection' : 'Order ' + n, store: 'Good Smile',
    priceOriginal: 120 + n, currency: 'EUR', status: n % 2 ? 'Получено' : 'Депозит оплачен',
    imageUrl: images[n % 3], imageUrls: images, releaseDate: 'Ноябрь 2026',
    ...(useVideo && n > 3 && n < 11 ? { media: [{ url: media, mediaType: 'video', mimeType: 'video/webm' }] } : {})
  }));
  state.wishlist = state.items.slice(11, 18).map((item, n) => ({ ...item, id: 'wish-' + n }));
  applyUiTheme('dark');
  applyGlassStyle('frosted');
  switchTab('collection', { animate: false });
  document.querySelector('.dashboard-collapsible').open = false;
  const home = document.getElementById('detailPane');
  home.scrollTop = 0;
  await Promise.allSettled([...home.querySelectorAll('#ordersGrid img')].slice(0, 6).map(img => {
    img.loading = 'eager';
    return img.decode();
  }));
  await new Promise(resolve => setTimeout(resolve, 950));
  return {
    theme: document.body.dataset.theme, glass: document.body.dataset.glass, optics: document.body.dataset.glassOptics,
    motion: document.body.dataset.motion, viewport: [innerWidth, innerHeight], hasVideo: useVideo
  };
}

async function runCycles(count, sample) {
  const { measure, lightweight } = window.__performanceProbe;
  const selector = (value) => {
    const element = document.querySelector(value);
    if (!element) throw Error('Missing stress target: ' + value);
    return element;
  };
  const peaks = {};
  const recordPeak = () => {
    if (!sample) return;
    const stats = lightweight();
    for (const [name, value] of Object.entries(stats)) if (typeof value === 'number') peaks[name] = Math.max(value, peaks[name] || 0);
  };
  const click = (target) => {
    const rect = target.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const pointer = (type, el) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'mouse', pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y
    }));
    pointer('pointerover', target);
    pointer('pointerdown', target);
    pointer('pointerup', target);
    target.click();
    pointer('pointerout', target);
  };
  const step = () => sample ? new Promise(resolve => setTimeout(resolve, 110)) : Promise.resolve();
  const action = async () => {
    for (let cycle = 0; cycle < count; cycle++) {
      click(selector('#ordersGrid [data-shared-id="STRESS"]'));
      recordPeak();
      await step();
      click(selector('#orderDetailPane [data-shared-id="stress-0"]'));
      recordPeak();
      await step();
      // The first photo is the visible shared target rather than a synthetic modal invocation.
      click(selector('#modalImg'));
      recordPeak();
      await step();
      closeLightbox();
      await step();
      closeModal();
      recordPeak();
      await step();
      backToOrders();
      recordPeak();
      await step();
      switchTab('gallery');
      recordPeak();
      const video = document.querySelector('#galleryPane video');
      if (video) { video.muted = true; video.play().catch(() => {}); }
      await step();
      switchTab('wishlist');
      await step();
      switchTab('collection');
      await step();
      const menu = selector('summary[aria-controls="headerDataActions"]');
      click(menu);
      if (!sample) menu.parentElement.dispatchEvent(new Event('toggle'));
      await step();
      click(menu);
      if (!sample) menu.parentElement.dispatchEvent(new Event('toggle'));
      recordPeak();
      await step();
    }
  };
  if (sample) return { ...(await measure(action)), peaks };
  await action();
  return true;
}

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const at = fraction => sorted[Math.ceil(sorted.length * fraction) - 1] || 0;
  return {
    count: times.length, fps: 1000 * times.length / times.reduce((a, b) => a + b, 0),
    p50: at(.50), p95: at(.95), p99: at(.99), over25: times.filter(t => t > 25).length,
    over50: times.filter(t => t > 50).length
  };
}

async function main() {
  const site = await startServer();
  let browser;
  try {
    browser = await (engine === 'edge' ? chromium(site.url) : floorp(site.url));
    const evaluate = browser.evaluate;
    const fixture = await evaluate(`(${setup})(${args.video !== 'none'})`);
    assert.equal(fixture.motion, 'full');
    const result = { engine, version: browser.version, fixture, checkpoints: [] };
    if (headed && browser.graphics) {
      result.graphics = await browser.graphics();
      console.log(engine, 'graphics', JSON.stringify(result.graphics));
    }
    for (let index = 0; index < checkpoints.length; index++) {
      const cycles = checkpoints[index];
      const previous = checkpoints[index - 1] || 0;
      const batch = args['heap-only'] ? Math.max(1, cycles - previous) : 10;
      for (let offset = previous; offset < cycles; offset += batch) {
        await evaluate(`(${runCycles})(${Math.min(batch, cycles - offset)},false)`);
        console.log(engine, 'stress cycles', Math.min(offset + batch, cycles));
      }
      if (args['heap-only']) {
        await evaluate(`(${runCycles})(2,false)`);
        await pause(900);
        const memory = await browser.memory(true);
        result.checkpoints.push({ cycles, memory });
        if (args.out) await fs.writeFile(args.out, JSON.stringify(result, null, 2));
        console.log(engine, cycles, JSON.stringify(memory));
        continue;
      }
      await pause(900);
      const idleBefore = await evaluate('window.__performanceProbe.inspect()');
      const during = await evaluate(`(${runCycles})(2,true)`);
      const activeMemory = await browser.memory(false);
      await pause(1000);
      const idleFrames = await evaluate('window.__performanceProbe.measure(()=>new Promise(resolve=>setTimeout(resolve,2000)))');
      const idleMemory = await browser.memory(true);
      const idle = await evaluate('window.__performanceProbe.inspect()');
      const step = { cycles, idleBefore, during: { ...during, summary: stats(during.samples), memory: activeMemory },
        idle: { ...idle, timings: stats(idleFrames.samples), frameCallsInSample: idleFrames.frameCalls, memory: idleMemory } };
      result.checkpoints.push(step);
      if (args.out) await fs.writeFile(args.out, JSON.stringify(result, null, 2));
      console.log(engine, cycles, JSON.stringify({
        p95: step.during.summary.p95, p99: step.during.summary.p99, fps: step.during.summary.fps, raf: idle.raf,
        loop: idleFrames.frameCalls, nodes: idle.domElements, handlers: idle.handlers, observers: idle.observers, blobs: idle.blobs,
        heap: idleMemory.heapBytes, heapMethod: idleMemory.method, internal: idle.internal
      }));
      if (args['check-idle'] && cycles === checkpoints.at(-1)) {
        assert.equal(idle.raf, 0, JSON.stringify(idle.rafSources));
        assert.equal(idle.flip, 0);
        assert.equal(idle.animations, 0);
        assert.equal(idle.playing, 0);
        assert.equal(idle.blobs.live, 0);
        assert.equal(idle.internal['js/glass-glare.js'].detached, 0);
        assert.equal(idle.internal['js/animations.js'].effects, 0);
      }
    }
  } finally {
    browser?.close && await browser.close();
    await new Promise(resolve => site.server.close(resolve));
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { startServer, chromium, floorp, setup };
