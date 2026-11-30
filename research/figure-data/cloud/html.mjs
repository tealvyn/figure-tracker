import { SourceError } from '../addresses.mjs';
import { clean } from '../model.mjs';
import { jsonLdProduct } from '../structured.mjs';

const MAX_HTML_BYTES = 1_500_000;
const MAX_JSON_LD = 96_000;
const entities = {
  euro: '€', pound: '£', amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>',
  ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…'
};

export function decode(text) {
  return String(text ?? '').replace(/&(#(?:x[0-9a-f]{1,6}|\d{1,7})|[a-z]{2,8});/gi, (all, entity) => {
    if (entity[0] !== '#') return Object.hasOwn(entities, entity) ? entities[entity] : all;
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });
}
export const text = html => clean(decode(html?.replace(/<br\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')));
const attributes = new Map();
export const attribute = (attrs, name) => {
  if (!attrs) return null;
  if (!attributes.has(name)) {
    attributes.set(name, new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  }
  const pattern = attributes.get(name);
  const match = pattern.exec(attrs);
  return match ? decode(match[1] ?? match[2] ?? match[3]) : null;
};
export const hasClass = (attrs, name) => attribute(attrs, 'class')?.split(/\s+/).includes(name);
export const tags = (html, name) => html.matchAll(new RegExp('<' + name + '\\b([^>]{0,8192})>([\\s\\S]*?)<\\/' + name + '\\s*>', 'gi'));

export async function readHtml(response, { stopAtMain = true } = {}) {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_HTML_BYTES) {
    await response.body?.cancel();
    throw new SourceError('shape', 'Invalid upstream HTML size');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let carry = '';
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_HTML_BYTES) throw new SourceError('shape', 'Upstream HTML exceeds the size limit');
      const chunk = decoder.decode(value, { stream: true });
      if (stopAtMain) {
        const closing = carry ? carry + chunk : chunk;
        const end = closing.indexOf('</main>');
        if (end >= 0) {
          parts.push(chunk.slice(0, end + 7 - carry.length));
          break;
        }
        carry = closing.slice(-6);
      }
      parts.push(chunk);
    }
    parts.push(decoder.decode());
    return parts.join('');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function identifyProduct(html) {
  const starts = /<script\b[^>]{0,1024}\btype\s*=\s*['"]application\/ld\+json['"][^>]{0,1024}>/gi;
  for (let checked = 0; checked < 6 && starts.exec(html); checked++) {
    const start = starts.lastIndex;
    const end = html.indexOf('</script', start);
    if (end === -1) break;
    if (end - start <= MAX_JSON_LD) {
      const product = jsonLdProduct([html.slice(start, end)]);
      if (product) return product;
    }
    starts.lastIndex = end + 8;
  }
  return null;
}

