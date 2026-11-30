import { SourceError } from '../addresses.mjs';
import { parseEdgeProduct, parseEdgeSearch } from './parser.mjs';
import { parseOrzgkProduct } from './orzgk.mjs';
import { verifiedRedirect } from './routes.mjs';

const maximumAttempts = 3;

export function retryAfter(response, fallback) {
  const value = response.headers.get('retry-after');
  const seconds = value ? Number(value) : NaN;
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds))
    : Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : fallback;
}

async function doProbe(response, source) {
  const type = response.headers.get('content-type')?.split(';')[0] ?? null;
  const challenged = response.headers.get('cf-mitigated') === 'challenge';
  let verified = false;
  if (response.ok && !challenged && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let snippet = '';
    try {
      while (snippet.length < 24_000) {
        const { value, done } = await reader.read();
        if (done) break;
        snippet += decoder.decode(value.subarray(0, 24_000 - snippet.length), { stream: true });
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (source === 'amiami' && type?.includes('json')) {
      try {
        const json = JSON.parse(snippet);
        verified = json.RSuccess === true && json.item?.gcode === 'FIGURE-046295';
      } catch {}
    } else if (type?.includes('html')) {
      verified = source === 'orzgk' ? /X Studio.{0,100}Dragon Ball Cell/i.test(snippet)
        : /Hatsune Miku.{0,120}Pop Up Parade/i.test(snippet);
    }
  } else {
    await response.body?.cancel();
  }
  return { status: response.status, contentType: type, challenged, verified };
}

export async function upstream(route, stats, fetchImpl) {
  let current = route.url;
  const signal = AbortSignal.timeout(9000);
  for (let attempt = 1; attempt <= maximumAttempts; attempt++) {
    stats.upstream++;
    let response;
    try {
      response = await fetchImpl(current, {
        method: 'GET', redirect: 'manual', credentials: 'omit', signal,
        headers: { Accept: route.source === 'amiami' ? 'application/json' : 'text/html,application/xhtml+xml' }
      });
    } catch {
      throw new SourceError('temporary', 'Store did not respond');
    }
    if (route.kind === 'probe') return doProbe(response, route.source);
    if (response.ok) {
      if (response.headers.get('cf-mitigated') === 'challenge') {
        await response.body?.cancel();
        throw new SourceError('blocked', 'Store requires an interactive check', { status: response.status });
      }
      if (!/(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        throw new SourceError('shape', 'Expected HTML from store');
      }
      try {
        if (route.kind !== 'product') return await parseEdgeSearch(response, route);
        const parse = route.source === 'orzgk' ? parseOrzgkProduct : parseEdgeProduct;
        return await parse(response, route.url);
      } catch (error) {
        if (signal.aborted) throw new SourceError('temporary', 'Store response timed out');
        if (error instanceof SourceError) throw error;
        throw new SourceError('shape', 'Could not read the store response');
      }
    }
    await response.body?.cancel();
    const { status } = response;
    if (status >= 300 && status < 400) {
      const next = verifiedRedirect(route, current, response.headers.get('location'));
      if (!next || attempt === maximumAttempts) throw new SourceError('redirect', 'Store sent an unexpected redirect', { status });
      current = next;
      continue;
    }
    if (status === 401 || status === 403) throw new SourceError('blocked', 'Store denied access', { status });
    if (status === 404 || status === 410) throw new SourceError('not_found', 'Product page not found', { status });
    if (status === 429) throw new SourceError('rate', 'Store is rate limiting', { status, retryAfterMs: retryAfter(response, 60) * 1000 });
    throw new SourceError('temporary', 'Store returned a temporary error', { status });
  }
}

