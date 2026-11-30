import { availability, clean, gtin, money, normalizeProduct, partialDate } from './model.mjs';
import { absoluteUrl, productAddress, SourceError } from './addresses.mjs';

export const asArray = value => Array.isArray(value) ? value : value ? [value] : [];
const html = (value, selector) => [value, selector, 'html'];
const ld = (value, field) => [value, `Product.${field}`, 'json-ld'];
const named = value => clean(typeof value === 'object' ? value?.name : value);
export const materialList = value => clean(value)?.split(/\s*(?:,|&| and )\s*/).filter(Boolean) ?? null;

export function jsonLdProduct(scripts) {
  for (const script of scripts) {
    try {
      const document = JSON.parse(script);
      const product = asArray(document).flatMap(node => node?.['@graph'] ?? [node])
        .find(node => asArray(node?.['@type']).includes('Product') && clean(node.name));
      if (product) return product;
    } catch { /* Structured data from a separate script may still be valid. */ }
  }
  return null;
}

export function imageList(url, entries) {
  const result = new Map();
  for (const [value, role, evidence, method, thumb] of entries) {
    const href = absoluteUrl(typeof value === 'object' ? value?.contentUrl ?? value?.url : value, url);
    if (!href) continue;
    const thumbnailUrl = absoluteUrl(thumb, url);
    const existing = result.get(href);
    if (existing?.role === 'main' && role !== 'bonus') {
      existing.thumbnailUrl ??= thumbnailUrl;
      continue;
    }
    result.set(href, { url: href, role, thumbnailUrl, evidence, method });
  }
  return [...result.values()];
}

function condition(value) {
  return ({ NewCondition: 'new', UsedCondition: 'used', RefurbishedCondition: 'refurbished', DamagedCondition: 'damaged' })
    [clean(value)?.split('/').at(-1)] ?? null;
}

function shippingFi(value) {
  const match = asArray(value).find(shipping =>
    asArray(shipping?.shippingDestination).some(destination => asArray(destination?.addressCountry).includes('FI')));
  return match ? { country: 'FI', available: true, rate: money(match.shippingRate?.value, match.shippingRate?.currency) } : null;
}

function quantitative(value, unitFactors) {
  const factor = unitFactors[value?.unitCode];
  const amount = Number(value?.value);
  return factor && Number.isFinite(amount) && amount > 0 ? factor * amount : null;
}

function gtinData(product, market) {
  if (market === 'JP') {
    const number = gtin(product.gtin ?? product.gtin13);
    return { jan: ld([8, 13].includes(number?.length) ? number : null, product.gtin ? 'gtin' : 'gtin13') };
  }
  const field = product.gtin13 ? 'gtin13' : 'gtin';
  const number = gtin(product[field]);
  return { ean: ld(number?.length === 13 || number?.length === 8 ? number : null, field),
    upc: ld(gtin(product.gtin12) ?? (number?.length === 12 ? number : null), product.gtin12 ? 'gtin12' : field) };
}

function structuredOffers(product, data, extra) {
  const candidates = asArray(product.offers).filter(value => value?.['@type'] === 'Offer');
  return candidates.map((offer, i) => {
    const status = availability(offer.availability);
    const field = key => `offers${Array.isArray(product.offers) ? `/${i}` : ''}.${key}`;
    return {
      key: `${data.market}:${clean(offer.sku ?? offer['@id']) ?? (i === 0 ? 'primary' : i)}`,
      fields: {
        sku: ld(clean(offer.sku ?? product.sku), offer.sku ? field('sku') : 'sku'),
        purchaseUrl: ld(data.url, offer.url ? field('url') : 'url'),
        market: [data.market, 'catalog locale and source', 'url'],
        price: ld(money(offer.price, offer.priceCurrency), field('price + priceCurrency')),
        availability: ld(status, field('availability')),
        availabilityRaw: ld(clean(offer.availability), field('availability')),
        preorderPossible: ld(status === 'preorder' ? true : status === 'unknown' ? null : false, field('availability')),
        condition: ld(condition(offer.itemCondition ?? product.itemCondition), offer.itemCondition ? field('itemCondition') : 'itemCondition'),
        shippingFinland: ld(shippingFi(offer.shippingDetails), field('shippingDetails')),
        ...extra(offer, candidates.length)
      }
    };
  });
}

export const scaleOf = value => clean(value)?.match(/\b1\s*\/\s*\d+\b/)?.[0].replace(/\s/g, '') ??
  (/\bnon[- ]scale\b/i.test(value ?? '') ? 'non-scale' : null);
export const heightOf = value => {
  const match = clean(value)?.match(/\b(?:H\s*)?(\d+(?:\.\d+)?)\s*(mm|cm)\b/i);
  return match ? Number(match[1]) * (match[2].toLowerCase() === 'cm' ? 10 : 1) : null;
};

export function normalizeStructuredProduct(address, product, facts, observedAt = new Date().toISOString()) {
  const { source, id, locale } = address;
  const canonical = absoluteUrl(product?.url ?? facts.canonical, address.url);
  let canonicalAddress;
  try { canonicalAddress = productAddress(canonical); } catch { /* A generic page or challenge can return HTTP 200. */ }
  if (!product || !canonicalAddress || canonicalAddress.source !== source || canonicalAddress.locale !== locale ||
      (id !== canonicalAddress.id && !(source === 'figuya' && /^\d+$/.test(id) && clean(product.sku) === id))) {
    throw new SourceError('shape', `Expected Product JSON-LD and a matching canonical product URL for ${source}`);
  }
  const url = canonicalAddress.url;
  const market = source === 'goodsmile' ? (locale === 'ja' ? 'JP' : 'global-jpy') : 'EU';
  const skuAsId = source === 'figuya' || source === 'goodsmile-europe' ? clean(product.sku) : null;
  const data = {
    source, sourceProductId: skuAsId ?? canonicalAddress.id, url, locale, observedAt, market,
    sourceProductIdEvidence: skuAsId ? ['Product.sku', 'json-ld'] : ['canonical product path', 'url']
  };
  const figure = {
    title: ld(clean(product.name), 'name'),
    englishTitle: ld(locale === 'en' ? clean(product.name) : null, 'name'),
    japaneseTitle: ld(locale === 'ja' ? clean(product.name) : null, 'name'),
    brand: ld(named(product.brand), 'brand'),
    manufacturer: ld(named(product.manufacturer), 'manufacturer'),
    type: ld(clean(product.category), 'category'),
    description: ld(facts.description, 'description')
  };
  const variant = gtinData(product, source === 'goodsmile' ? 'JP' : 'EU');
  const entries = asArray(product.image).map((value, i) => [value, i ? 'gallery' : 'main', 'Product.image', 'json-ld']);
  const { specs } = facts;
  let offerData = () => ({});

  if (source === 'goodsmile') {
    const related = specs('related information');
    const original = partialDate(related?.match(/\[Available:\s*([^\]]+)\]/i)?.[1]);
    const rerelease = partialDate(related?.match(/\[Rerelease:\s*([^\]]+)\]/i)?.[1]);
    const specification = specs('specifications');
    const { title, modelNumber, bonus, bonusImages, media } = facts;
    const bonusSet = new Set(bonusImages);
    for (const src of new Set([...media, ...bonusImages])) {
      entries.push([src, bonusSet.has(src) ? 'bonus' : 'gallery', 'product gallery / bonus', 'html']);
    }
    Object.assign(figure, {
      title: title ? html(title, '#product-name') : figure.title,
      franchise: html(specs('series'), 'dt: Series'),
      series: ld(clean(product.category), 'category'),
      manufacturer: html(specs('manufacturer'), 'dt: Manufacturer'),
      sculptor: html(specs('sculptor'), 'dt: Sculptor'),
      paintwork: html(specs('paintwork'), 'dt: Paintwork')
    });
    Object.assign(variant, {
      manufacturerId: html(modelNumber, '#tags-list .c-label--code'),
      specifications: html(specification, 'dt: Specifications'),
      scale: html(scaleOf(specification), 'dt: Specifications'),
      heightMm: html(heightOf(specification), 'dt: Specifications'),
      originalRelease: html(original, 'dt: Related Information / Available'),
      rereleaseOn: html(rerelease, 'dt: Related Information / Rerelease'),
      reissue: html(rerelease ? true : null, 'dt: Related Information / Rerelease'),
      release: html(rerelease ?? original, 'dt: Related Information')
    });
    offerData = (offer, count) => ({
      preorderStart: ld(availability(offer.availability) === 'preorder' ? partialDate(offer.availabilityStarts) : null, 'offers.availabilityStarts'),
      preorderEnd: ld(availability(offer.availability) === 'preorder' ? partialDate(offer.availabilityEnds) : null, 'offers.availabilityEnds'),
      orderBonus: html(count === 1 ? bonus : null, 'Good Smile Company Bonus')
    });
  }

  if (source === 'goodsmile-europe') {
    const release = partialDate(specs('release'));
    const { arrival, preorderEnd, vat, gallery } = facts;
    for (const [href, thumb] of gallery) entries.push([href, 'gallery', '.product-gallery-thumb[href]', 'html', thumb]);
    Object.assign(figure, {
      franchise: html(specs('series'), '.products-show-specs dt: Series'),
      series: html(specs('brand'), '.products-show-specs dt: Brand'),
      type: html(specs('type'), '.products-show-specs dt: Type')
    });
    Object.assign(variant, {
      release: html(release, '.products-show-specs dt: Release'),
      scale: html(scaleOf(specs('scale')), '.products-show-specs dt: Scale'),
      materials: html(materialList(specs('material')), '.products-show-specs dt: Material'),
      heightMm: html(heightOf(specs('size') ?? specs('height')), '.products-show-specs dt: Size / Height')
    });
    offerData = (_, count) => count === 1 ? {
      vatIncluded: html(/incl\.\s*VAT/i.test(vat ?? '') ? true : null, '#buy .price-note'),
      orderBonus: html(facts.bonus, '.products-show-exclusive'),
      preorderEnd: html(partialDate(preorderEnd), '.products-show-cta-dates [data-soon] time'),
      expectedArrival: html(partialDate(arrival?.replace(/^Expected to ship /, '')), '.products-show-cta-ship')
    } : {};
  }

  if (source === 'figuya') {
    const property = key => clean(asArray(product.additionalProperty).find(p => p.name === key)?.value);
    const original = partialDate(specs('first released'));
    const release = partialDate(specs('release date'));
    const { line } = facts;
    Object.assign(figure, {
      character: ld(property('Character'), 'additionalProperty.Character'),
      franchise: ld(property('Work'), 'additionalProperty.Work'),
      series: html(clean(line), 'dt: Manufacturer › Line / last link')
    });
    Object.assign(variant, {
      manufacturerId: ld(clean(product.mpn), 'mpn'),
      release: html(release, 'dt: Release date'),
      originalRelease: html(original, 'dt: First released'),
      rereleaseOn: html(original ? release : null, 'dt: First released + Release date'),
      reissue: html(original ? true : null, 'dt: First released'),
      releaseStatus: html(/^Released$/i.test(specs('release date') ?? '') ? 'released' : null, 'dt: Release date'),
      scale: html(scaleOf(specs('scale')), 'dt: Scale'),
      heightMm: ld(quantitative(product.height, { MMT: 1, CMT: 10, MTR: 1000 }), 'height'),
      weightG: ld(quantitative(product.weight, { GRM: 1, KGM: 1000 }), 'weight'),
      materials: html(materialList(specs('material')), 'dt: Material')
    });
  }

  return normalizeProduct({
    ...data, figure, variant, offers: structuredOffers(product, data, offerData), images: imageList(url, entries)
  });
}

