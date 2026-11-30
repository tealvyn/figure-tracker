import { SourceError } from './adapters.mjs';

const transient = new Set([408, 500, 502, 503, 504]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function retryAfter(value, now) {
  if (!value) return null;
  if (/^\d+(?:\.\d+)?$/.test(value)) return Math.ceil(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

async function readText(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new SourceError('shape', 'Upstream response is too large');
  }
  if (!response.body) throw new SourceError('shape', 'Empty upstream response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result = '', bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return result + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new SourceError('shape', 'Upstream response is too large');
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function createTransport({
  fetchImpl = globalThis.fetch, ttlMs = 15 * 60_000, minIntervalMs = 1400,
  maxEntries = 100, maxPendingPerHost = 8, timeoutMs = 12_000, retries = 1,
  maxBytes = 2_500_000, now = Date.now, wait = sleep
} = {}) {
  const hosts = new Map();
  const cache = new Map();
  const pending = new Map();

  async function request(url, state, allowRedirect) {
    let current = url;
    let redirects = 0;
    for (let attempt = 0; ; ) {
      if (state.cooldown > now()) {
        throw new SourceError('rate', 'Upstream is cooling down', { status: 429, retryAfterMs: state.cooldown - now() });
      }
      const delay = state.lastRequest + minIntervalMs - now();
      if (delay > 0) await wait(delay);
      state.lastRequest = now();
      let response;
      try {
        response = await fetchImpl(current.href, {
          method: 'GET', redirect: 'manual', credentials: 'omit',
          headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9' },
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (response.ok) {
          if (!/(?:html|xml)/i.test(response.headers.get('content-type') ?? '')) {
            await response.body?.cancel();
            throw new SourceError('shape', 'Expected HTML or XML');
          }
          return { body: await readText(response, maxBytes), url: current.href };
        }
      } catch (error) {
        if (error instanceof SourceError) throw error;
        if (attempt++ >= retries) throw new SourceError('temporary', 'Upstream network request failed');
        await wait(500 * 2 ** (attempt - 1));
        continue;
      }

      const { status } = response;
      await response.body?.cancel();
      if (status >= 300 && status < 400) {
        let next;
        try { next = new URL(response.headers.get('location') ?? 'about:blank', current); } catch {}
        if (++redirects > 3 || next?.origin !== url.origin || next.username || next.password || !allowRedirect?.(next)) {
          throw new SourceError('redirect', 'Unexpected upstream redirect', { status });
        }
        current = next;
        continue;
      }
      const requestedDelay = retryAfter(response.headers.get('retry-after'), now());
      if (status === 429) {
        const retryAfterMs = Math.max(minIntervalMs, requestedDelay ?? 60_000);
        state.cooldown = now() + retryAfterMs;
        throw new SourceError('rate', 'Upstream rate limited the request', { status, retryAfterMs });
      }
      if (status === 401 || status === 403) {
        throw new SourceError(status === 401 ? 'auth' : 'blocked', 'Upstream denied access', { status });
      }
      if (status === 404 || status === 410) throw new SourceError('not_found', 'Upstream product or page not found', { status });
      if (!transient.has(status)) throw new SourceError('upstream', 'Upstream returned an unexpected HTTP status', { status });
      if (requestedDelay != null && requestedDelay > 5000) {
        state.cooldown = now() + requestedDelay;
        throw new SourceError('temporary', 'Upstream asked clients to wait', { status, retryAfterMs: requestedDelay });
      }
      if (attempt++ >= retries) throw new SourceError('temporary', 'Upstream is temporarily unavailable', { status });
      await wait(Math.max(500 * 2 ** (attempt - 1), requestedDelay ?? 0));
    }
  }

  return async function get(url, key, parse, allowRedirect) {
    const address = new URL(url);
    const cacheKey = `${key}:${address.href}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.until > now()) return structuredClone(cached.value);
    if (pending.has(cacheKey)) return structuredClone(await pending.get(cacheKey));
    let state = hosts.get(address.origin);
    if (!state) {
      state = { queue: Promise.resolve(), lastRequest: -Infinity, cooldown: 0, count: 0 };
      hosts.set(address.origin, state);
    }
    if (state.count >= maxPendingPerHost) throw new SourceError('busy', 'Too many pending requests for this source');
    state.count++;
    const task = state.queue.then(async () => {
      const response = await request(address, state, allowRedirect);
      const value = parse(response.body, response.url, new Date(now()).toISOString());
      cache.delete(cacheKey);
      cache.set(cacheKey, { value, until: now() + ttlMs });
      if (cache.size > maxEntries) cache.delete(cache.keys().next().value);
      return value;
    });
    pending.set(cacheKey, task);
    state.queue = task.catch(() => {});
    try { return structuredClone(await task); }
    finally {
      state.count--;
      pending.delete(cacheKey);
    }
  };
}
