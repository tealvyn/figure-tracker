import { load } from 'cheerio/slim';
import { clean, gtin, money, normalizeProduct, partialDate } from './model.mjs';
import { absoluteUrl, productAddress, productUrl, SourceError, sources } from './addresses.mjs';
import { asArray, heightOf, imageList, jsonLdProduct, materialList, normalizeStructuredProduct, scaleOf } from './structured.mjs';
export { absoluteUrl, productAddress, productUrl, SourceError, sources } from './addresses.mjs';

const json = (value, field) => [value, field, 'json'];

function definitions($, scope) {
  const entries = new Map();
  $(scope).each((_, element) => {
    const key = clean($(element).text())?.toLowerCase();
    const value = clean($(element).next('dd').text());
    if (key && value && !entries.has(key)) entries.set(key, value);
  });
  return key => entries.get(key.toLowerCase()) ?? null;
}

export function parseProductHtml(input, body, observedAt) {
  const address = productAddress(input);
  const { source } = address;
  if (sources[source].access) throw new SourceError('unsupported', 'No verified HTML parser for ' + source);
  const $ = load(body);
  const product = jsonLdProduct($('script[type="application/ld+json"]').toArray().map(element => $(element).text()));
  const specs = definitions($, source === 'goodsmile-europe' ? '.products-show-specs dt' : 'main dt');
  const facts = { specs, canonical: $('link[rel=canonical]').attr('href'),
    description: clean(load(clean(product?.description) ?? '', {}, false).text()) };
  if (source === 'goodsmile') {
    const bonusBody = $('main h2').filter((_, e) => /^Good Smile Company Bonus$/i.test(clean($(e).text()) ?? '')).first().next();
    Object.assign(facts, {
      title: clean($('#product-name').first().text()), modelNumber: clean($('#tags-list .c-label--code').first().text()),
      bonus: clean(bonusBody.find('p').first().text()), bonusImages: bonusBody.find('img[src]').toArray().map(e => $(e).attr('src')),
      media: $('main img[src*="/product/image/"]').toArray().map(e => $(e).attr('src'))
    });
  } else if (source === 'goodsmile-europe') {
    Object.assign(facts, {
      arrival: $('.products-show-cta-ship').toArray().map(e => clean($(e).text())).find(value => value?.startsWith('Expected to ship ')),
      preorderEnd: $('.products-show-cta-dates [data-soon] time[datetime]').first().attr('datetime'),
      vat: clean($('#buy .price-note').first().text()), bonus: clean($('.products-show-exclusive').first().text()),
      gallery: $('.product-gallery-thumb[href]').toArray().map(e => [$(e).attr('href'), $(e).find('img').attr('src')])
    });
  } else {
    facts.line = clean($('main dt').filter((_, e) => /^Manufacturer\s*›\s*Line$/i.test(clean($(e).text()) ?? ''))
      .first().next('dd').find('a').last().text());
  }
  return normalizeStructuredProduct(address, product, facts, observedAt);
}

export function parseAmiAmiCapture(response, observedAt = new Date().toISOString()) {
  const product = response?.item;
  if (response?.RSuccess !== true || !/^[A-Z][A-Z0-9-]{1,50}$/.test(product?.gcode ?? '') || !clean(product.gname)) {
    throw new SourceError('shape', 'Expected the public AmiAmi item JSON');
  }
  const url = productUrl('amiami', product.gcode);
  const assetBase = 'https://img.amiami.com/';
  const embedded = response._embedded ?? {};
  const status = [
    ['preorderitem', 'preorder'], ['backorderitem', 'backorder'], ['instock_flg', 'in_stock'],
    ['soldout_flg', 'sold_out']
  ].filter(([flag]) => Number(product[flag]) === 1);
  const [statusField, statusValue] = status.length === 1 ? status[0] : [];
  const specification = clean(product.spec);
  const fields = {
    price: json(money(product.price, 'JPY'), 'item.price'),
    msrp: json(money(product.c_price_taxed, 'JPY'), 'item.c_price_taxed'),
    sku: json(clean(product.scode), 'item.scode'),
    market: ['global-jpy', 'lang=eng / JPY catalog', 'url'],
    purchaseUrl: [url, 'public product URL', 'url'],
    availability: json(statusValue, `item.${statusField}`),
    availabilityRaw: json(clean(product.salestatus), 'item.salestatus'),
    preorderPossible: json(statusValue == null ? null : statusValue === 'preorder', `item.${statusField}`)
  };
  return normalizeProduct({
    source: 'amiami', sourceProductId: product.gcode, url, locale: 'en', observedAt, sourceProductIdEvidence: ['item.gcode', 'json'],
    figure: {
      title: json(clean(product.gname), 'item.gname'),
      englishTitle: json(clean(product.sname_simple), 'item.sname_simple'),
      japaneseTitle: json(clean(product.sname_simple_j), 'item.sname_simple_j'),
      brand: json(clean(product.maker_name), 'item.maker_name'),
      sculptor: json(clean(product.modeler), 'item.modeler'),
      description: json(clean(product.memo), 'item.memo'),
      manufacturer: json(clean(embedded.makers?.[0]?.name), '_embedded.makers[0].name'),
      franchise: json(clean(embedded.original_titles?.[0]?.name), '_embedded.original_titles[0].name'),
      character: json(clean(embedded.character_names?.[0]?.name), '_embedded.character_names[0].name'),
      series: json(clean(embedded.series_titles?.[0]?.name), '_embedded.series_titles[0].name')
    },
    variant: {
      release: json(partialDate(product.releasedate), 'item.releasedate'),
      releaseStatus: json(product.salestatus === 'Released' ? 'released' : null, 'item.salestatus'),
      jan: json(gtin(product.jancode), 'item.jancode'),
      specifications: json(specification, 'item.spec'),
      scale: json(scaleOf(specification), 'item.spec'),
      heightMm: json(heightOf(specification), 'item.spec'),
      materials: json(materialList(product.spec?.match(/(?:^|\n)Material:\s*([^\n]+)/i)?.[1]), 'item.spec / Material'),
      contents: json(clean(product.spec?.split('[Set Contents]')[1]), 'item.spec / Set Contents'),
      reissue: json(product.resale_flg === 1 ? true : null, 'item.resale_flg')
    },
    offers: [{ key: 'primary', fields }],
    images: imageList(url, [
      [absoluteUrl(product.main_image_url, assetBase), 'main', 'item.main_image_url', 'json', absoluteUrl(product.thumb_url, assetBase)],
      ...[['review_images', 'gallery'], ['bonus_images', 'bonus']].flatMap(([key, role]) =>
        asArray(embedded[key]).map(image => [
          absoluteUrl(image.image_url, assetBase), role, `_embedded.${key}`, 'json', absoluteUrl(image.thumb_url, assetBase)
        ]))
    ])
  });
}
