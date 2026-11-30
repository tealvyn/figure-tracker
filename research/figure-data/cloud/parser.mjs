import { absoluteUrl, SourceError } from '../addresses.mjs';
import { catalogProductAddress } from '../../../js/catalog-sources.js';
import { availability, clean, gtin, money } from '../model.mjs';
import { normalizeStructuredProduct } from '../structured.mjs';
import { attribute, hasClass, identifyProduct, readHtml, tags, text } from './html.mjs';

const definitionPairs = /<dt\b[^>]*>([\s\S]{0,1200}?)<\/dt>\s*<dd\b[^>]*>([\s\S]{0,4500}?)<\/dd>/gi;
const productImages = html => [...html.matchAll(/<img\b([^>]{0,4096})>/gi)]
  .slice(0, 170).map(([, attrs]) => attribute(attrs, 'src')).filter(value => value && value.length < 650);
const namedValue = (html, tag, name, searchById = false) => {
  for (const [, attrs, body] of tags(html, tag)) {
    if (searchById ? attribute(attrs, 'id') === name : hasClass(attrs, name)) return text(body);
  }
  return null;
};

export async function parseEdgeProduct(response, productUrl) {
  const address = catalogProductAddress(productUrl);
  const html = await readHtml(response);
  const product = identifyProduct(html);
  const mainStart = html.search(/<main\b/i);
  const mainEnd = mainStart < 0 ? -1 : html.indexOf('</main', mainStart);
  const main = mainStart >= 0 ? html.slice(mainStart, mainEnd < 0 ? undefined : mainEnd) : '';
  const definitions = new Map();
  let definitionArea = main;
  if (address.source === 'goodsmile-europe') {
    const specStart = main.indexOf('products-show-specs');
    if (specStart >= 0) definitionArea = main.slice(specStart, main.indexOf('</dl', specStart));
  }
  for (const [, label, body] of definitionArea.matchAll(definitionPairs)) {
    const key = text(label)?.toLowerCase();
    if (key && !definitions.has(key)) definitions.set(key, body);
    if (definitions.size >= 32) break;
  }
  const facts = { specs: key => text(definitions.get(key)), description: text(clean(product?.description)?.slice(0, 16_000)) };
  if (address.source === 'goodsmile') {
    facts.title = namedValue(main, 'h1', 'product-name', true);
    facts.modelNumber = namedValue(main, 'li', 'c-label--code');
    const images = productImages(main);
    facts.media = images.filter(src => src.includes('/product/image/')).slice(0, 32);
    facts.bonusImages = images.filter(src => src.includes('/product_bonus/image/')).slice(0, 8);
    facts.bonus = text(/Good Smile Company Bonus<\/h2>[^]*?<p\b[^>]*>([^]*?)<\/p>/i.exec(main)?.[1]);
  } else if (address.source === 'goodsmile-europe') {
    facts.gallery = [];
    const galleryStart = main.indexOf('class="product-gallery"');
    const galleryScope = galleryStart < 0 ? '' : main.slice(galleryStart, galleryStart + 140_000);
    for (const [, attrs, body] of tags(galleryScope, 'a')) {
      if (hasClass(attrs, 'product-gallery-thumb')) facts.gallery.push([attribute(attrs, 'href'), productImages(body)[0]]);
      if (facts.gallery.length >= 32) break;
    }
    facts.vat = namedValue(main, 'p', 'price-note');
    facts.bonus = namedValue(main, 'div', 'products-show-exclusive');
    for (const [, attrs, body] of tags(main, 'p')) {
      if (!hasClass(attrs, 'products-show-cta-ship')) continue;
      const value = text(body);
      if (value?.startsWith('Expected to ship ')) facts.arrival = value;
      else if (value?.startsWith('Order by ')) facts.preorderEnd = attribute(/<time\b([^>]*)>/i.exec(body)?.[1], 'datetime');
    }
  } else {
    const line = definitions.get('manufacturer › line') ?? '';
    facts.line = [...tags(line, 'a')].map(([, , body]) => text(body)).filter(Boolean).at(-1);
  }
  return normalizeStructuredProduct(address, product, facts);
}

export async function parseEdgeSearch(response, { source, url, page }) {
  const figuya = source === 'figuya';
  const html = await readHtml(response);
  const start = html.indexOf(figuya ? 'id="search_results"' : 'class="products-index-results"');
  const scope = start < 0 ? '' : html.slice(start);
  const result = new Map();
  let nextPage = null;
  if (figuya ? /Nothing found for/.test(html) && start < 0 : /No items match your filters/.test(scope)) {
    return { items: [], page, nextPage, ...(figuya ? { scope: 'first-page' } : {}) };
  }
  if (!scope) throw new SourceError('shape', 'Expected a public catalog result');
  if (figuya) return { items: figuyaSearchRows(scope, url), page, nextPage: null, scope: 'first-page' };
  for (const [, attrs, body] of tags(scope, 'a')) {
    const href = attribute(attrs, 'href');
    if (!href) continue;
    if (attribute(attrs, 'aria-label') === 'Next page') {
      const next = Number(new URL(href, url).searchParams.get('page'));
      if (next === page + 1 && next <= 20) nextPage = next;
    }
    if (result.size >= 35 || !hasClass(attrs, 'product-card-link')) continue;
    const title = namedValue(body, 'h3', 'product-card-title');
    const status = text(/<div[^>]+class=["']corner-ribbon-band["'][^>]*>([^<]+)</i.exec(body)?.[1]);
    const item = listingItem(source, url, href, title, body, {
      status, price: namedValue(body, 'span', 'product-card-price'), maker: namedValue(body, 'p', 'product-card-maker'),
      barcode: attribute(attrs, 'data-gtin')
    });
    if (item) result.set(item.id, item);
  }
  if (!result.size) throw new SourceError('shape', 'Expected product cards');
  return { items: [...result.values()], page, nextPage };
}

function listingItem(source, url, href, title, body, { status, price, maker, barcode }) {
  const address = catalogProductAddress(absoluteUrl(href, url));
  if (!title || address?.source !== source) return null;
  const euros = price?.replace(/[\s\u00a0]/g, '').match(/^€(\d+(?:,\d{3})*(?:\.\d{2})?)$/);
  const imageArea = source === 'goodsmile-europe'
    ? /<figure\b[^>]*\bclass=["'][^"']*\bproduct-card-photo\b[^"']*["'][^>]*>([\s\S]*?)<\/figure>/i.exec(body)?.[1] ?? ''
    : body;
  return {
    id: address.id, url: address.url, source, title, maker: maker ?? null,
    imageUrl: absoluteUrl(productImages(imageArea)[0], url),
    price: money(euros?.[1].replace(/,/g, ''), 'EUR'), availability: availability(status),
    gtin: gtin(barcode)
  };
}

function figuyaSearchRows(html, url) {
  const markers = [...html.matchAll(/<div\b[^>]{0,900}\bclass=["']search-row(?:\s[^"']*)?["'][^>]*>/gi)];
  const items = new Map();
  for (const [i, marker] of markers.entries()) {
    if (items.size >= 35) break;
    if (!/\bdata-search-result-key=["']Product-\d+["']/.test(marker[0])) continue;
    const body = html.slice(marker.index, Math.min(markers[i + 1]?.index ?? html.length, marker.index + 16_000));
    for (const [, attrs, linkText] of tags(body, 'a')) {
      if (!hasClass(attrs, 'title')) continue;
      const price = namedValue(body, 'span', 'now');
      const status = text(/<span[^>]+class=["']badge-label["'][^>]*>([^<]*)</i.exec(body)?.[1]);
      const item = listingItem('figuya', url, attribute(attrs, 'href'), text(linkText), body, {
        status, price, barcode: attribute(attrs, 'data-gtin')
      });
      if (item) items.set(item.id, item);
      break;
    }
  }
  if (!markers.length && /data-search-result-key=["']Product-/.test(html)) throw new SourceError('shape', 'Expected Figuya product rows');
  return [...items.values()];
}
