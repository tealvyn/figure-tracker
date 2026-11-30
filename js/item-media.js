import {
  createExternalImage, extractDriveFileId, extractTelegramFileId, getMediaKind,
  getDriveThumbnailUrl, getMediaUrl, isBase64Image, isDriveUrl, isTelegramFileUrl
} from './media-storage.js';

const legacyFields = ['imageUrl', 'imageUrls', 'media', 'img', 'imgs', 'images', 'photos', 'cover', 'thumbnail', 'image', 'videoUrl'];
const safeScheme = /^(?:https?:\/\/|tg:\/\/|telegram:|blob:)/i;

export function splitMediaUrls(value) {
  return String(value || '').trim().split(/\s+|,(?=\s|(?:https?:\/\/|tg:\/\/|telegram:|data:image\/|\/))/i)
    .map(part => part.trim().replace(/,$/, '')).filter(Boolean);
}

export function isMediaUrl(value, { legacy = false } = {}) {
  if (!value || /\s/.test(value) || /^(undefined|null)$/i.test(value)) return false;
  if (isBase64Image(value)) return true;
  if (safeScheme.test(value)) {
    if (value.startsWith('blob:')) return legacy;
    try { return Boolean(new URL(value).hostname || isTelegramFileUrl(value)); } catch { return false; }
  }
  if (!legacy) return /^\/(?![/\\])/.test(value);
  return !/^[a-z][a-z0-9+.-]*:|[<>\\]/i.test(value);
}

export function originalMediaUrl(media) {
  return typeof media === 'object'
    ? String(media?.videoUrl || media?.url || media?.src || media?.imageUrl || media?.thumbUrl || '').trim()
    : String(media || '').trim();
}

export function telegramMediaId(url) {
  try { return extractTelegramFileId(url); } catch { return ''; }
}

export function externalMedia(url, kind = '') {
  if (isTelegramFileUrl(url)) {
    return { ...createExternalImage(url), provider: 'telegram', fileId: telegramMediaId(url), mediaType: kind };
  }
  return { ...createExternalImage(url), mediaType: kind === 'image' ? 'photo' : kind };
}

function mediaAliases(media) {
  if (!media || typeof media !== 'object') return [media];
  return [media.url, media.src, media.imageUrl, media.videoUrl, media.thumbUrl];
}

export function mediaIdentity(media) {
  const url = originalMediaUrl(media);
  if (media?.provider === 'telegram' || isTelegramFileUrl(url)) {
    const id = media?.fileId || media?.telegramFileId || telegramMediaId(url);
    if (id) return `telegram:${id}`;
  }
  if (media?.provider === 'drive' || isDriveUrl(url)) {
    const id = media?.fileId || extractDriveFileId(url);
    if (id) return `drive:${id}`;
  }
  return url;
}

function candidates(value) {
  if (Array.isArray(value)) return value.flatMap(candidates);
  if (!value) return [];
  if (typeof value === 'object') {
    if (!originalMediaUrl(value) && (value.provider === 'telegram' || value.telegramFileId)) {
      const id = value.fileId || value.telegramFileId;
      if (id) return [{ ...value, provider: 'telegram', fileId: id, url: `tg://file?id=${encodeURIComponent(id)}` }];
    }
    const urls = splitMediaUrls(originalMediaUrl(value));
    return urls.length > 1 ? urls.map(url => ({ ...value, url, src: url })) : [value];
  }
  return splitMediaUrls(value);
}

export function itemMediaEntries(item) {
  if (!item) return [];
  const values = item.mediaOrdered && Array.isArray(item.media)
    ? candidates(item.media)
    : legacyFields.flatMap(key => candidates(item[key]));
  const metadata = new Map();
  for (const value of values) {
    if (!value || typeof value !== 'object') continue;
    for (const alias of [...mediaAliases(value), getMediaUrl(value), mediaIdentity(value)]) {
      if (alias && !metadata.has(alias)) metadata.set(alias, value);
    }
  }
  const entries = [];
  const seen = new Set();
  for (const value of values) {
    const media = metadata.get(value) || metadata.get(mediaIdentity(value)) || value;
    const url = getMediaUrl(media);
    const key = mediaIdentity(media) || url;
    if (!key || seen.has(key) || !isMediaUrl(url, { legacy: true })) continue;
    seen.add(key);
    entries.push({ url, media, kind: getMediaKind(media) });
  }
  return entries;
}

export function itemMediaFields(media) {
  const imageUrls = media.filter(entry => getMediaKind(entry) === 'image')
    .map(getMediaUrl).filter(url => url && !isTelegramFileUrl(url));
  const first = media[0];
  const cover = getMediaKind(first) === 'image' ? getMediaUrl(first) : '';
  return {
    mediaOrdered: true,
    media,
    imageUrls: [...new Set(imageUrls)],
    imageUrl: isTelegramFileUrl(cover) ? '' : cover
  };
}

export function itemCoverMedia(item) {
  const entries = itemMediaEntries(item);
  const first = entries[0];
  if (first?.kind === 'image') return first.media;
  const media = first?.media;
  const url = originalMediaUrl(media);
  const driveId = (media?.provider === 'drive' || isDriveUrl(url)) && (media?.fileId || extractDriveFileId(url));
  const poster = media?.thumbUrl || media?.poster || (driveId ? getDriveThumbnailUrl(driveId, 640) : '');
  if (isMediaUrl(poster, { legacy: true })) return { provider: 'external', url: poster, mediaType: 'photo' };
  return entries.find(entry => entry.kind === 'image')?.media || null;
}
