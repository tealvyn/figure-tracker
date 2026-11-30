import { absoluteUrl, SourceError } from '../addresses.mjs';
import { availability, clean, money, normalizeProduct, partialDate } from '../model.mjs';
import { catalogProductAddress } from '../../../js/catalog-sources.js';
import { asArray } from '../structured.mjs';
import { attribute, hasClass, identifyProduct, readHtml, tags, text } from './html.mjs';

const field = (value, path, method = 'html') => [value, path, method];
const paymentKeys = new Set(['attribute_payment', 'attribute_pa_payment']);
const knownCurrency = { '€': 'EUR', 'US$': 'USD', 'USD$': 'USD', '£': 'GBP', 'CA$': 'CAD', 'AU$': 'AUD' };
const variationPath = 'form.variations_form[data-product_variations]';

function readMoney(priceHtml, storeCurrency) {
  const value = text(/<bdi\b[^>]*>([\s\S]*?)<\/bdi>/i.exec(priceHtml ?? '')?.[1]);
  const parts = value?.replace(/\s+/g, '').match(/^(.*?)(\d+(?:,\d{3})*(?:\.\d{2})?)$/);
  if (!parts) return null;
  const currency = knownCurrency[parts[1]] ?? (/^[A-Z]{3}$/.test(parts[1]) ? parts[1]
    : parts[1] === '$' && storeCurrency === 'USD' ? 'USD' : null);
  return money(parts[2].replace(/,/g, ''), currency);
}

function labelOptions(form) {
  const labels = new Map();
  for (const [, attrs, body] of tags(form, 'select')) {
    const key = attribute(attrs, 'name');
    if (!key?.startsWith('attribute_') || labels.has(key)) continue;
    const options = new Map();
    for (const [, optionAttrs, caption] of tags(body, 'option')) {
      const value = attribute(optionAttrs, 'value');
      const label = text(caption);
      if (value && label) options.set(value, label);
    }
    labels.set(key, options);
  }
  return labels;
}

function readLabels(html) {
  const meta = new Map();
  for (const [, label, body] of html.matchAll(/<div class=["']product_meta_r["']>\s*<span[^>]*>\s*([^:<]+):([\s\S]{0,1500}?)<\/div>/gi)) {
    meta.set(clean(label)?.toLowerCase(), text(body));
  }
  const marker = html.indexOf('woocommerce-Tabs-panel--description');
  const desc = marker < 0 ? '' : html.slice(marker, marker + 18_000);
  const paragraphs = [];
  for (const [, , body] of tags(desc, 'p')) {
    for (const segment of body.split(/<br\b[^>]*>/gi)) {
      const value = text(segment);
      if (value && value.length <= 450) paragraphs.push(value);
    }
    if (paragraphs.length >= 45) break;
  }
  const valueOf = pattern => {
    const line = paragraphs.find(value => pattern.test(value));
    return clean(line?.slice(line.indexOf(':') + 1));
  };
  return { meta, paragraphs, valueOf };
}

function sizeOf(value) {
  if (!value) return null;
  const dimensions = { widthMm: null, depthMm: null, heightMm: null };
  const fields = { W: 'widthMm', D: 'depthMm', H: 'heightMm', L: 'depthMm' };
  const measures = /(?:\(([HDWL])\)|\b([HDWL])\s*:)\s*(\d+(?:\.\d+)?)\s*(mm|cm)\b|(\d+(?:\.\d+)?)\s*(mm|cm)\s*\(([HDWL])\)/gi;
  for (const [, parenthetical, prefix, prefixNumber, prefixUnit, number, unit, suffix] of value.matchAll(measures)) {
    dimensions[fields[(parenthetical ?? prefix ?? suffix).toUpperCase()]] = Number(prefixNumber ?? number) *
      ((prefixUnit ?? unit).toLowerCase() === 'cm' ? 10 : 1);
  }
  return Object.values(dimensions).some(value => value !== null) ? dimensions : null;
}

function variantSize(group, groups, paragraphs, valueOf) {
  const generic = valueOf(/^(?:Est\.?\s*)?(?:Product )?Size:/i);
  if (groups.length === 1) return generic;
  if (!group.name) return null;
  const names = group.name.replace(/^(.+) Version$/i, 'Version $1');
  const escapes = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const leading = new RegExp(`^${escapes(names)}(?=\\s|:|$)`, 'i');
  const specific = paragraphs.find(value => leading.test(value) && sizeOf(value));
  if (specific) return specific;
  if (generic) {
    const labels = groups.filter(candidate => candidate.name).map(candidate => {
      const found = new RegExp(`(?:^|\\s)${escapes(candidate.name)}(?=\\s*[:(]|\\s+\\d)`, 'i').exec(generic);
      return { candidate, index: found?.index ?? -1 };
    }).filter(entry => entry.index >= 0).sort((a, b) => a.index - b.index);
    const index = labels.findIndex(entry => entry.candidate === group);
    if (index >= 0) {
      return generic.slice(labels[index].index, labels[index + 1]?.index).trim();
    }
  }
  return null;
}

function productVariations(rows, labels) {
  const groups = new Map();
  const seenIds = new Set();
  const physicalAxes = [...labels.keys()].filter(key => !paymentKeys.has(key));
  for (const row of rows) {
    const id = row?.variation_id;
    if (!Number.isSafeInteger(id) || id <= 0 || seenIds.has(id) || !row.attributes || typeof row.attributes !== 'object') {
      throw new SourceError('shape', 'Invalid OrzGK variation');
    }
    seenIds.add(id);
    const choices = Object.entries(row.attributes).filter(([name]) => !paymentKeys.has(name)).sort(([a], [b]) => a.localeCompare(b));
    const axes = new Map(choices);
    const wildcard = choices.some(([, value]) => typeof value !== 'string' || !value.trim()) ||
      physicalAxes.some(key => !axes.get(key));
    const key = wildcard ? `unresolved-${id}` : JSON.stringify(choices);
    const name = choices.map(([axis, value]) => labels.get(axis)?.get(value) ?? value).filter(Boolean).join(' · ');
    const entry = groups.get(key) ?? { key: `v-${id}`, name: clean(name), wildcard, rows: [] };
    entry.rows.push(row);
    groups.set(key, entry);
  }
  return [...groups.values()];
}

function variationOffers(group, storeCurrency, url, phase, state, preorderStart, structuredPrice) {
  const rows = group.rows.filter(row => row.variation_is_visible !== false).map(row => ({
    row,
    plan: clean(row.attributes.attribute_pa_payment ?? row.attributes.attribute_payment)?.toLowerCase().replace(/\s+/g, '-') ?? 'full-payment',
    price: readMoney(row.price_html, storeCurrency)
  })).filter(({ plan }) => !plan.includes('tbd'));
  const regular = rows.filter(({ plan }) => plan === 'full-payment');
  const deposits = rows.filter(({ plan }) => plan === 'deposit');
  const balances = rows.filter(({ plan }) => plan === 'balance');
  const sameCurrency = (a, b) => a?.price && b?.price && a.price.currency === b.price.currency;
  const paired = !group.wildcard && regular.length === 1 && deposits.length === 1 && sameCurrency(regular[0], deposits[0]) &&
    regular[0].price.amount >= deposits[0].price.amount;
  return rows.filter(option => !paired || option !== deposits[0]).map(option => {
    const { row, plan } = option;
    const fallback = plan === 'full-payment' && !option.price ? structuredPrice : null;
    const price = option.price ?? fallback;
    const isPayment = /^full-payment(?:$|-)/.test(plan);
    const deposit = plan === 'deposit' ? price : paired && option === regular[0] ? deposits[0].price : null;
    const balance = plan === 'balance' ? price : deposit && isPayment && price
      ? balances.length === 1 && sameCurrency(option, balances[0]) ? balances[0].price
        : money((price.amount - deposit.amount).toFixed(2), price.currency)
      : null;
    const pairedDepositOrderable = paired && option === regular[0] &&
      deposits[0].row.is_in_stock === true && deposits[0].row.is_purchasable === true && deposits[0].row.variation_is_active !== false;
    const canOrder = row.is_in_stock === true && row.is_purchasable === true && row.variation_is_active !== false || pairedDepositOrderable;
    const status = phase === 'abandon production' ? 'discontinued'
      : !canOrder && phase === 'pre-order close' ? 'preorder_closed'
      : !canOrder && (row.is_in_stock === false || row.variation_is_active === false) ? 'out_of_stock'
      : !canOrder ? 'unknown'
      : /^pre-order$|^early bird$/.test(phase) && state === 'orderable' ? 'preorder'
      : /\blimited order\b/i.test(row.availability_html ?? '') ? 'in_stock'
      : ['in_stock', 'backorder'].includes(availability(state)) ? availability(state) : 'unknown';
    const from = name => field(name, variationPath, 'json');
    return { key: String(row.variation_id), variantKey: group.key, fields: {
      purchaseUrl: field(url, 'canonical product URL', 'url'),
      sku: from(clean(row.sku)),
      price: fallback ? field(fallback, 'Product.offers.price', 'json-ld') : from(isPayment ? price : null),
      fullPrice: fallback ? field(fallback, 'Product.offers.price', 'json-ld') : from(isPayment ? price : null),
      deposit: from(deposit), balance: field(balance, plan === 'balance' ? variationPath
        : 'Same variant and currency: explicit balance or full payment minus deposit', 'json'),
      paymentLabel: from(plan.replaceAll('-', ' ')),
      market: fallback ? field('structured-listing', 'Product.offers.price', 'json-ld') : field('quote-shown', variationPath, 'json'),
      availability: from(status), availabilityRaw: field([phase, state].filter(Boolean).join(' · '), '.product_meta_r'),
      preorderPossible: from(status === 'preorder' ? true : status === 'unknown' ? null : false),
      preorderStart: field(preorderStart, '.product_meta_r Pre-order Start Date')
    } };
  });
}

export async function parseOrzgkProduct(response, url, observedAt = new Date().toISOString()) {
  const document = await readHtml(response, { stopAtMain: false });
  const product = identifyProduct(document);
  const mainEnd = document.indexOf('</main>');
  const html = mainEnd < 0 ? document : document.slice(0, mainEnd);
  const address = catalogProductAddress(url);
  const canonical = catalogProductAddress(product?.url);
  const form = /<form\b([^>]*\bdata-product_variations=[^>]*)>([\s\S]*?)<\/form>/i.exec(html);
  const raw = attribute(form?.[1], 'data-product_variations');
  const productId = attribute(form?.[1], 'data-product_id');
  let rows;
  try { rows = raw && raw.length <= 300_000 ? JSON.parse(raw) : null; } catch {}
  if (canonical?.source !== 'orzgk' || canonical.id !== address?.id || !/^\d+$/.test(productId ?? '') ||
      !Array.isArray(rows) || !rows.length || rows.length > 100) {
    throw new SourceError('shape', 'Expected a matching OrzGK product with published variants');
  }
  const { meta, paragraphs, valueOf } = readLabels(html);
  const phase = meta.get('product phase')?.toLowerCase() ?? '';
  const state = meta.get('product state')?.toLowerCase() ?? '';
  const preorderStart = partialDate(meta.get('pre-order start date'));
  const release = partialDate(meta.get('est released time')) ?? partialDate(valueOf(/^(?:Est\.?(?:imated)?\s*)?Completion(?: time)?:/i));
  const releaseStatus = phase === 'released' ? 'released' : phase === 'abandon production' ? 'cancelled' : 'unknown';
  const studio = valueOf(/^(?:\[[^\]]+\]\s*)?(?:Product )?Studio:/i) ?? meta.get('brand');
  const scale = clean(meta.get('scale'))?.match(/^1\s*\/\s*\d+$/)?.[0] ??
    valueOf(/^(?:Product )?(?:Ratio|Scale):/i)?.match(/^1\s*\/\s*\d+\b/)?.[0];
  const materials = valueOf(/^(?:Product )?Materials?:/i)?.split(/\s*[,;+&]\s*/).filter(item => item !== '--') ?? null;
  const labels = labelOptions(form[2]);
  const groups = productVariations(rows, labels);
  const variants = groups.map(group => {
    const size = variantSize(group, groups, paragraphs, valueOf);
    const dimensions = sizeOf(size);
    return { key: group.key, fields: {
      name: field(group.name, variationPath, 'json'), edition: field(group.name, variationPath, 'json'),
      scale: field(size?.match(/\b1\s*\/\s*\d+\b/)?.[0] ?? scale, 'Variant size / .product_meta_r Scale'),
      release: field(release, 'Est Released Time / Est. Completion'),
      releaseStatus: field(releaseStatus, 'Product Phase'), specifications: field(size, 'Product description Size'),
      dimensions: field(dimensions, 'Product description Size'), heightMm: field(dimensions?.heightMm, 'Product description Size'),
      materials: field(materials, 'Product description Material')
    } };
  });
  const images = [];
  const added = new Set();
  function addImage(value, variantKey, role, thumbnail, evidence, method, shared = false) {
    const href = absoluteUrl(value, url);
    const key = `${variantKey ?? ''}:${href}`;
    if (!href || added.has(key)) return;
    added.add(key);
    images.push({ url: href, variantKey, role, shared, thumbnailUrl: absoluteUrl(thumbnail, url), evidence, method });
  }
  for (const group of groups) {
    for (const { image } of group.rows) {
      addImage(image?.full_src ?? image?.src, group.key, 'variant',
        image?.gallery_thumbnail_src, variationPath, 'json');
    }
  }
  const primaryImage = asArray(product.image)[0];
  addImage(typeof primaryImage === 'object' ? primaryImage?.url ?? primaryImage?.contentUrl : primaryImage,
    groups.length === 1 ? groups[0].key : undefined, 'main', null,
    'Product.image', 'json-ld', groups.length > 1);
  for (const [, attrs] of html.matchAll(/<img\b([^>]*\bdata-large_image=[^>]*)>/gi)) {
    if (images.length >= 80) break;
    addImage(attribute(attrs, 'data-large_image'), groups.length === 1 ? groups[0].key : undefined, 'gallery',
      attribute(attrs, 'src'), '.woocommerce-product-gallery img[data-large_image]', 'html', groups.length > 1);
  }
  const structuredOffers = asArray(product.offers);
  const storeCurrency = structuredOffers[0]?.priceCurrency;
  const exactOffer = rows.length === 1 && structuredOffers.length === 1 && structuredOffers[0]['@type'] === 'Offer' &&
    catalogProductAddress(structuredOffers[0].url)?.url === canonical.url ? structuredOffers[0] : null;
  const structuredPrice = exactOffer ? money(exactOffer.price, exactOffer.priceCurrency) : null;
  return normalizeProduct({
    source: 'orzgk', sourceProductId: productId, url: canonical.url, locale: 'en', observedAt,
    sourceProductIdEvidence: ['form[data-product_id]', 'html'],
    figure: {
      title: field(clean(product.name), 'Product.name', 'json-ld'), englishTitle: field(clean(product.name), 'Product.name', 'json-ld'),
      studio: field(studio, 'Product description Studio / Brand'), manufacturer: field(studio, 'Product description Studio / Brand'),
      brand: field(meta.get('brand'), '.product_meta_r Brand'), character: field(meta.get('character'), '.product_meta_r Character'),
      franchise: field(valueOf(/^Product IP:/i) ?? meta.get('from'), 'Product IP / .product_meta_r From'),
      type: field(meta.get('type'), '.product_meta_r Type'), description: field(clean(product.description), 'Product.description', 'json-ld')
    },
    variants, offers: groups.flatMap(group => variationOffers(group, storeCurrency, canonical.url, phase, state, preorderStart, structuredPrice)), images
  });
}
