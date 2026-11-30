import { absoluteUrl, productAddress, SourceError } from './adapters.mjs';
import { availability, clean, gtin, money, normalizeProduct, partialDate } from './model.mjs';

const manual = (value, label) => [value, label, 'manual', 'medium'];

function inputFor(url, source, value, observedAt) {
  const address = productAddress(url);
  if (address.source !== source || !clean(value?.title)) throw new SourceError('input', `Expected a ${source} product URL and a title`);
  return {
    source, sourceProductId: address.id, url: address.url, locale: 'en', observedAt,
    figure: {
      title: manual(clean(value.title), 'product title'),
      character: manual(clean(value.character), 'character'),
      manufacturer: manual(clean(value.manufacturer), 'manufacturer'),
      franchise: manual(clean(value.franchise), 'franchise'),
      studio: manual(clean(value.studio), 'studio'),
      type: manual(clean(value.type), 'category'),
      sculptor: manual(clean(value.sculptor), 'sculptor'),
      paintwork: manual(clean(value.paintwork), 'paintwork')
    }
  };
}

export function importOrzGkObservation(url, value, observedAt = new Date().toISOString()) {
  const data = inputFor(url, 'orzgk', value, observedAt);
  if (!Array.isArray(value.versions) || !value.versions.length) throw new SourceError('input', 'Enter at least one named product version');
  const variants = [], offers = [], images = [], seen = new Set();
  for (const entry of value.versions) {
    const key = clean(entry?.id);
    const name = clean(entry?.name);
    if (!key || !/^[a-z0-9-]{1,80}$/i.test(key) || seen.has(key) || !name) {
      throw new SourceError('input', 'Each version needs a unique ID and a name');
    }
    seen.add(key);
    const phase = clean(entry.phase);
    const releaseStatus = ({ released: 'released', 'abandon production': 'cancelled' })[phase?.toLowerCase()] ?? null;
    const status = availability(entry.availability);
    const payment = key => money(entry[key]?.amount, entry[key]?.currency);
    variants.push({ key, fields: {
      name: manual(name, 'version'), edition: manual(name, 'version'),
      scale: manual(clean(entry.scale), 'version scale'),
      release: manual(partialDate(entry.release), 'estimated first batch'),
      releaseStatus: manual(releaseStatus, 'product phase')
    } });
    offers.push({ key, variantKey: key, fields: {
      purchaseUrl: manual(data.url, 'product page'), availability: manual(status, 'separately observed stock'),
      availabilityRaw: manual(clean(entry.availability), 'separately observed stock'),
      fullPrice: manual(payment('fullPrice'), 'Full Payment'), deposit: manual(payment('deposit'), 'Deposit'),
      balance: manual(payment('balance'), 'Balance')
    } });
    for (const image of Array.isArray(entry.images) ? entry.images : []) {
      const href = absoluteUrl(image, data.url);
      if (href) images.push({ variantKey: key, url: href, role: 'variant', thumbnailUrl: null, evidence: 'public version image', method: 'manual' });
    }
  }
  return normalizeProduct({ ...data, variants, offers, images });
}

export function importMfcObservation(url, value, observedAt = new Date().toISOString()) {
  const data = inputFor(url, 'myfigurecollection', value, observedAt);
  data.figure.mfcId = [data.sourceProductId, 'item number', 'url'];
  const releases = Array.isArray(value.releases) && value.releases.length ? value.releases : [{}];
  const seen = new Set();
  const variants = releases.map((entry, i) => {
    const release = partialDate(entry?.date);
    const jan = gtin(entry?.jan);
    const key = clean(entry?.id) ?? ([release?.value, jan].filter(Boolean).join('-') || `entry-${i + 1}`);
    if (!/^[a-z0-9-]{1,100}$/i.test(key) || seen.has(key)) throw new SourceError('input', 'Each release needs a distinct ID');
    seen.add(key);
    return { key, fields: {
      edition: manual(clean(entry?.edition ?? value.edition), 'version'),
      scale: manual(clean(value.scale), 'dimensions'),
      heightMm: manual(typeof value.heightMm === 'number' && Number.isFinite(value.heightMm) && value.heightMm > 0 ? value.heightMm : null, 'dimensions'),
      materials: manual(Array.isArray(value.materials) ? value.materials.map(clean).filter(Boolean) : null, 'materials'),
      release: manual(release, 'releases'),
      rereleaseOn: manual(entry?.reissue === true ? release : null, 'rerelease entry'),
      reissue: manual(typeof entry?.reissue === 'boolean' ? entry.reissue : null, 'release edition'),
      jan: manual(jan, 'release barcode')
    } };
  });
  return normalizeProduct({ ...data, variants });
}
