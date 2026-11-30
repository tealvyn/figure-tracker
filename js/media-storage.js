// js/media-storage.js
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const MEDIA_SIZE_WARNING_BYTES = 10 * 1024 * 1024;
const STATIC_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ANIMATION_TYPES = new Set(['image/gif']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_UPLOAD_TYPES = new Set([
  ...STATIC_IMAGE_TYPES,
  ...ANIMATION_TYPES,
  ...VIDEO_TYPES
]);

function nowIso() {
  return new Date().toISOString();
}

function clean(value) {
  return value == null ? '' : String(value).trim();
}

export function isTelegramFileUrl(url = '') {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return trimmed.includes('api.telegram.org/file/bot') ||
    trimmed.startsWith('tg://') ||
    trimmed.startsWith('telegram:');
}

export function extractTelegramFileId(url = '') {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();

  if (trimmed.startsWith('tg://')) {
    const raw = trimmed.slice(5);
    const matchId = raw.match(/[?&](?:id|file_id)=([^&#]+)/i);
    if (matchId) return decodeURIComponent(matchId[1]);
    const cleanPath = raw.replace(/^file\?id=/i, '').split(/[?#]/)[0];
    return decodeURIComponent(cleanPath).replace(/^\/+/, '').replace(/^(?:file|video|photo|document|animation)\//i, '');
  }

  if (trimmed.startsWith('telegram:')) {
    const raw = trimmed.slice(9);
    const matchId = raw.match(/[?&](?:id|file_id)=([^&#]+)/i);
    if (matchId) return decodeURIComponent(matchId[1]);
    const cleanPath = raw.replace(/^file\?id=/i, '').split(/[?#]/)[0];
    return decodeURIComponent(cleanPath).replace(/^\/+/, '').replace(/^(?:file|video|photo|document|animation)\//i, '');
  }

  if (trimmed.includes('api.telegram.org')) {
    const matchFileId = trimmed.match(/[?&]file_id=([^&#]+)/i);
    if (matchFileId) return decodeURIComponent(matchFileId[1]);
    const matchFileParam = trimmed.match(/[?&]id=([^&#]+)/i);
    if (matchFileParam) return decodeURIComponent(matchFileParam[1]);
  }

  return '';
}

export function isDriveUrl(url = '') {
  return typeof url === 'string' && (url.includes('drive.google.com') || url.includes('googleusercontent.com/d/'));
}

export function extractDriveFileId(url = '') {
  if (!url || typeof url !== 'string') return '';
  const matchD = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (matchD) return matchD[1];
  const matchId = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (matchId) return matchId[1];
  const matchLh3 = url.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
  if (matchLh3) return matchLh3[1];
  const matchThumbnail = url.match(/drive\.google\.com\/thumbnail\?id=([a-zA-Z0-9_-]+)/);
  if (matchThumbnail) return matchThumbnail[1];
  return '';
}

export function getDriveDirectImageUrl(fileIdOrUrl) {
  const fileId = extractDriveFileId(fileIdOrUrl) || fileIdOrUrl;
  if (!fileId) return '';
  return `https://lh3.googleusercontent.com/d/${fileId}`;
}

export function getDriveThumbnailUrl(fileIdOrUrl, size = 1600) {
  const fileId = extractDriveFileId(fileIdOrUrl) || fileIdOrUrl;
  if (!fileId) return '';
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}`;
}

export function getDriveVideoPreviewUrl(fileIdOrUrl) {
  const fileId = extractDriveFileId(fileIdOrUrl) || fileIdOrUrl;
  if (!fileId) return '';
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

// Lightweight IndexedDB Cache for Offline / Fast Media Loading
const IDB_NAME = 'fct_media_cache_v1';
const IDB_STORE = 'blobs';
let idbInstance = null;

function getMediaDb() {
  if (idbInstance) return Promise.resolve(idbInstance);
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = (e) => {
        idbInstance = e.target.result;
        resolve(idbInstance);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getCachedMediaBlob(key) {
  if (!key) return null;
  const db = await getMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const blob = req.result;
        if (blob instanceof Blob) {
          resolve(blob);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedMediaBlobUrl(key) {
  const blob = await getCachedMediaBlob(key);
  return blob ? URL.createObjectURL(blob) : null;
}

export async function getCachedImageDataUrl(key) {
  const blob = await getCachedMediaBlob(key);
  if (!blob?.type.startsWith('image/')) return '';
  return readFileAsDataUrl(blob).catch(() => '');
}

export async function cacheMediaBlob(key, blob) {
  if (!key || !(blob instanceof Blob)) return false;
  const db = await getMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(blob, key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function safeTelegramError(message) {
  return clean(message).replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[hidden]');
}

function notifyProgress(options, message, stage) {
  if (typeof options?.onProgress === 'function') options.onProgress(message, stage);
}

function getFileMetadata(file, mediaType = '') {
  return {
    mediaType: clean(mediaType),
    name: clean(file?.name),
    mimeType: clean(file?.type),
    size: Number(file?.size || 0),
    originalName: clean(file?.name)
  };
}

function limitText(value, max = 180) {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

export function buildTelegramCaption(file, mediaType, extra = {}) {
  const metadata = {
    app: 'FigureTracker',
    mediaType: clean(mediaType),
    name: limitText(file?.name),
    mimeType: clean(file?.type),
    size: Number(file?.size || 0),
    uploadedAt: nowIso(),
    extra: extra && typeof extra === 'object' ? extra : {}
  };
  let caption = JSON.stringify(metadata);
  if (caption.length <= 950) return caption;

  metadata.extra = { truncated: true };
  metadata.name = limitText(file?.name, 100);
  caption = JSON.stringify(metadata);
  if (caption.length <= 950) return caption;

  metadata.name = limitText(file?.name, 40);
  return JSON.stringify(metadata);
}

export function getUploadMediaType(file) {
  const type = clean(file?.type).toLowerCase();
  if (STATIC_IMAGE_TYPES.has(type)) return 'photo';
  if (ANIMATION_TYPES.has(type)) return 'animation';
  if (VIDEO_TYPES.has(type)) return 'video';
  return '';
}

function assertUploadFile(file) {
  if (!file) throw new Error('Файл не выбран');
  const type = clean(file.type).toLowerCase();
  if (!ALLOWED_UPLOAD_TYPES.has(type)) {
    throw new Error('Можно загружать JPG, PNG, WebP, GIF или видео MP4/WebM/MOV.');
  }
  if (file.size > MEDIA_SIZE_WARNING_BYTES) {
    console.warn('[media-storage] Large media selected:', file.name, file.size);
  }
}

function readFileAsDataUrl(file, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const reader = new FileReader();
    const abort = () => reader.abort();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.onabort = () => reject(signal?.reason);
    reader.onloadend = () => signal?.removeEventListener('abort', abort);
    signal?.addEventListener('abort', abort, { once: true });
    reader.readAsDataURL(file);
  });
}

function getLargestTelegramPhoto(sendData) {
  const photos = sendData?.result?.photo;
  if (!Array.isArray(photos) || !photos.length) return null;
  return photos[photos.length - 1];
}

function getTelegramUploadConfig(mediaType) {
  if (mediaType === 'animation') {
    return {
      endpoint: 'sendAnimation',
      field: 'animation',
      resultField: 'animation',
      progress: 'Отправка GIF в Telegram...'
    };
  }
  if (mediaType === 'video') {
    return {
      endpoint: 'sendVideo',
      field: 'video',
      resultField: 'video',
      progress: 'Отправка видео в Telegram...'
    };
  }
  return {
    endpoint: 'sendPhoto',
    field: 'photo',
    resultField: 'photo',
    progress: 'Отправка фото в Telegram...'
  };
}

function getTelegramFileId(sendData, mediaType) {
  if (mediaType === 'photo') return clean(getLargestTelegramPhoto(sendData)?.file_id);
  const field = getTelegramUploadConfig(mediaType).resultField;
  return clean(sendData?.result?.[field]?.file_id);
}

export function isBase64Image(value) {
  return typeof value === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(value.trim());
}

export function createExternalImage(url) {
  return {
    provider: 'external',
    url: clean(url),
    fileId: '',
    thumbUrl: '',
    mediaType: '',
    createdAt: nowIso(),
    name: '',
    mimeType: '',
    size: 0,
    originalName: '',
    caption: ''
  };
}

export function createTelegramImage(data = {}) {
  return {
    provider: 'telegram',
    url: clean(data.url),
    fileId: clean(data.fileId),
    thumbUrl: clean(data.thumbUrl),
    mediaType: clean(data.mediaType),
    createdAt: data.createdAt || nowIso(),
    name: clean(data.name),
    mimeType: clean(data.mimeType),
    size: Number(data.size || 0),
    originalName: clean(data.originalName || data.name),
    caption: clean(data.caption)
  };
}

export function createDriveImage(data = {}) {
  return {
    provider: 'drive',
    url: clean(data.url),
    fileId: clean(data.fileId),
    thumbUrl: clean(data.thumbUrl),
    mediaType: clean(data.mediaType),
    createdAt: data.createdAt || nowIso(),
    name: clean(data.name),
    mimeType: clean(data.mimeType),
    size: Number(data.size || 0),
    originalName: clean(data.originalName || data.name),
    caption: clean(data.caption)
  };
}

export function normalizeImage(image) {
  if (!image) return null;
  if (typeof image === 'string') return createExternalImage(image);
  if (typeof image !== 'object') return null;

  const provider = clean(image.provider) || 'external';
  return {
    provider,
    url: clean(image.url),
    fileId: clean(image.fileId),
    thumbUrl: clean(image.thumbUrl),
    mediaType: clean(image.mediaType),
    createdAt: image.createdAt || nowIso(),
    name: clean(image.name),
    mimeType: clean(image.mimeType),
    size: Number(image.size || 0),
    originalName: clean(image.originalName || image.name),
    caption: clean(image.caption)
  };
}

export function getImageUrl(image) {
  return getMediaUrl(image);
}

export async function uploadImageToTelegram(file, settings = {}, options = {}) {
  assertUploadFile(file);
  const mediaType = getUploadMediaType(file);
  const uploadConfig = getTelegramUploadConfig(mediaType);

  const tgBotToken = clean(settings.tgBotToken);
  const tgChatId = clean(settings.tgChatId);
  if (!tgBotToken || !tgChatId) {
    throw new Error('Telegram не настроен: укажите bot token и chat id');
  }

  notifyProgress(options, uploadConfig.progress, 'telegram');
  const caption = buildTelegramCaption(file, mediaType, options?.captionExtra || {});
  const formData = new FormData();
  formData.append('chat_id', tgChatId);
  formData.append(uploadConfig.field, file);
  formData.append('caption', caption);

  const sendRes = await fetch(`${TELEGRAM_API_BASE}/bot${tgBotToken}/${uploadConfig.endpoint}`, {
    method: 'POST',
    body: formData,
    signal: options.signal
  });
  const sendData = await sendRes.json().catch(() => ({}));
  if (!sendData.ok) {
    throw new Error(safeTelegramError(sendData.description || 'Не удалось отправить файл в Telegram'));
  }

  const fileId = getTelegramFileId(sendData, mediaType);
  if (!fileId) throw new Error('Telegram не вернул file_id');

  notifyProgress(options, 'Получение ссылки Telegram...', 'telegramLink');
  const pathRes = await fetch(`${TELEGRAM_API_BASE}/bot${tgBotToken}/getFile?file_id=${encodeURIComponent(fileId)}`, { signal: options.signal });
  const pathData = await pathRes.json().catch(() => ({}));
  if (!pathData.ok) {
    throw new Error(safeTelegramError(pathData.description || 'Не удалось получить путь к файлу Telegram'));
  }

  const filePath = clean(pathData?.result?.file_path);
  if (!filePath) throw new Error('Telegram не вернул путь к файлу');

  // TODO: For public deployment, Telegram token must not be exposed in client-side URLs.
  const url = `${TELEGRAM_API_BASE}/file/bot${tgBotToken}/${filePath}`;
  return createTelegramImage({
    url,
    fileId,
    ...getFileMetadata(file, mediaType),
    caption
  });
}

export async function uploadImageToDrive(file, settings = {}, options = {}) {
  assertUploadFile(file);
  const mediaType = getUploadMediaType(file);

  const scriptUrl = clean(settings.scriptUrl);
  if (!scriptUrl) throw new Error('Google Script не настроен: укажите ссылку в настройках');

  notifyProgress(options, mediaType === 'video' ? 'Добавление видео на Google Диск...' : 'Добавление файла на Google Диск...', 'drive');
  const dataUrl = await readFileAsDataUrl(file, options.signal);
  const base64Content = dataUrl.split(',')[1] || '';
  const payload = {
    action: 'uploadImage',
    filename: file.name,
    mimeType: file.type,
    base64: base64Content
  };

  const response = await fetch(scriptUrl, {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options.signal
  });
  const result = await response.json().catch(() => ({}));
  const url = clean(result.url || result.webContentLink || result.webViewLink);

  if (result.ok === false || !url) {
    throw new Error(result.error || 'Не удалось получить ссылку Google Диска');
  }

  return createDriveImage({
    url,
    fileId: result.fileId || result.id || '',
    ...getFileMetadata(file, mediaType)
  });
}

export async function convertToWebP(file, onProgress, signal) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/webp') {
    return file;
  }
  if (onProgress) onProgress('Конвертация в WebP...');
  let source;
  try {
    source = await readFileAsDataUrl(file, signal);
  } catch {
    signal?.throwIfAborted();
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const finish = result => {
      signal?.removeEventListener('abort', abort);
      img.onload = img.onerror = null;
      resolve(result);
    };
    const abort = () => {
      finish(file);
      img.removeAttribute('src');
    };
    if (signal?.aborted) return finish(file);
    signal?.addEventListener('abort', abort, { once: true });
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return finish(file);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(blob => {
        if (!blob || signal?.aborted) return finish(file);
        const lastDot = file.name.lastIndexOf('.');
        const base = lastDot === -1 ? file.name : file.name.slice(0, lastDot);
        finish(new File([blob], `${base}.webp`, { type: 'image/webp', lastModified: Date.now() }));
      }, 'image/webp', 0.8);
    };
    img.onerror = () => finish(file);
    img.src = source;
  });
}

export async function uploadImage(file, settings = {}, options = {}) {
  const { signal } = options;
  signal?.throwIfAborted();
  assertUploadFile(file);

  const finalFile = await convertToWebP(file, message => notifyProgress(options, message, 'converting'), signal);
  signal?.throwIfAborted();

  const provider = settings.uploadProvider || 'telegram';
  const hasTelegram = Boolean(clean(settings.tgBotToken) && clean(settings.tgChatId));
  const hasDrive = Boolean(clean(settings.scriptUrl));

  if (!hasTelegram && !hasDrive) {
    throw new Error('Сначала укажите настройки Telegram или ссылку на Google Script в Настройках');
  }

  let primaryError = null;

  if (provider === 'drive' && hasDrive) {
    try {
      return await uploadImageToDrive(finalFile, settings, options);
    } catch (error) {
      signal?.throwIfAborted();
      primaryError = error;
      if (!hasTelegram) throw error;
      console.warn('[media-storage] Drive upload failed, trying Telegram fallback:', error?.message);
    }
  } else if (provider === 'telegram' && hasTelegram) {
    try {
      return await uploadImageToTelegram(finalFile, settings, options);
    } catch (error) {
      signal?.throwIfAborted();
      primaryError = error;
      if (!hasDrive) throw error;
      console.warn('[media-storage] Telegram upload failed, trying Drive fallback:', safeTelegramError(error?.message));
    }
  }

  // Fallback to the other provider if the primary one failed or wasn't configured
  if (provider === 'telegram' || primaryError) {
    if (hasDrive) {
      try {
        return await uploadImageToDrive(finalFile, settings, options);
      } catch (driveError) {
        signal?.throwIfAborted();
        if (primaryError) {
          throw new Error(`Оба провайдера (Telegram и Drive) не смогли загрузить файл: ${driveError.message}`);
        }
        throw driveError;
      }
    }
  } else if (provider === 'drive' || primaryError) {
    if (hasTelegram) {
      try {
        return await uploadImageToTelegram(finalFile, settings, options);
      } catch (telegramError) {
        signal?.throwIfAborted();
        if (primaryError) {
          throw new Error(`Оба провайдера (Drive и Telegram) не смогли загрузить файл: ${safeTelegramError(telegramError.message)}`);
        }
        throw telegramError;
      }
    }
  }

  throw new Error('Указанный провайдер не настроен, и запасной вариант недоступен.');
}

export async function uploadMediaBatch(filesInput, settings = {}, options = {}) {
  const files = Array.from(filesInput || []).filter(Boolean);
  if (!files.length) return [];

  const uploaded = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const prefix = `${index + 1}/${files.length}`;
    const media = await uploadImage(file, settings, {
      ...options,
      onProgress(message, stage) {
        notifyProgress(options, `${prefix}: ${message}`, stage);
      }
    });
    uploaded.push(media);
    if (typeof options?.onFileUploaded === 'function') {
      options.onFileUploaded(media, index, files.length);
    }
  }

  return uploaded;
}

export function isVideoUrl(url = '') {
  return /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(String(url));
}

export function isGifUrl(url = '') {
  return /\.gif(\?|#|$)/i.test(String(url));
}

export function isGifLikeMedia(media) {
  const values = [];
  if (typeof media === 'string') {
    values.push(media);
  } else if (media && typeof media === 'object') {
    if (media.isGif === true) return true;
    values.push(
      media.originalMediaType,
      media.originalMimeType,
      media.mimeType,
      media.mediaType,
      media.type,
      media.url,
      media.src,
      media.videoUrl,
      media.name,
      media.originalName
    );
  }

  return values
    .filter(Boolean)
    .map(value => String(value).toLowerCase())
    .some(value =>
      value === 'gif' ||
      value === 'image/gif' ||
      value === 'animation' ||
      value.startsWith('data:image/gif;') ||
      value.includes('/animations/') ||
      value.split(/[?#]/)[0].endsWith('.gif')
    );
}

export function getMediaUrl(media) {
  if (!media) return '';
  if (typeof media === 'string') {
    if (isDriveUrl(media)) {
      const fileId = extractDriveFileId(media);
      if (fileId) {
        return detectMediaKind(media) === 'video' ? getDriveVideoPreviewUrl(fileId) : getDriveDirectImageUrl(fileId);
      }
    }
    return media;
  }
  if (typeof media !== 'object') return '';

  const provider = clean(media.provider).toLowerCase();
  const fileId = clean(media.fileId) || extractDriveFileId(media.url || media.src);
  const mediaType = clean(media.mediaType || media.type).toLowerCase();
  const mimeType = clean(media.mimeType).toLowerCase();
  const isPlayableMedia =
    mediaType === 'video' ||
    mediaType === 'animation' ||
    mimeType.startsWith('video/') ||
    mimeType === 'image/gif' ||
    (!mediaType && detectMediaKind(media.url || media.src) === 'video');

  if (provider === 'drive' || isDriveUrl(media.url || media.src)) {
    if (fileId) {
      if (isPlayableMedia && mimeType !== 'image/gif') {
        return getDriveVideoPreviewUrl(fileId);
      }
      return getDriveDirectImageUrl(fileId);
    }
  }

  if (isPlayableMedia) {
    return clean(media.videoUrl) || clean(media.url) || clean(media.imageUrl) || clean(media.thumbUrl) || clean(media.src);
  }

  return clean(media.url) || clean(media.imageUrl) || clean(media.src) || clean(media.thumbUrl) || clean(media.videoUrl);
}

export function getMediaKind(media) {
  if (!media) return 'image';

  if (typeof media === 'object') {
    const mediaType = clean(media.mediaType).toLowerCase();
    const mimeType = clean(media.mimeType).toLowerCase();
    const name = clean(media.name).toLowerCase();
    const url = clean(media.url).toLowerCase();
    const type = clean(media.type).toLowerCase();

    if (isGifLikeMedia(media)) {
      const mediaUrl = getMediaUrl(media);
      return isVideoUrl(mediaUrl) || String(mediaUrl).includes('/animations/') ? 'animation' : 'image';
    }

    if (mediaType === 'photo' || mediaType === 'image' || type === 'image') return 'image';
    if (mediaType === 'video' || type === 'video') return 'video';

    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';

    return detectMediaKind(url || name, mimeType);
  }

  return isGifLikeMedia(media) ? (isVideoUrl(media) || String(media).includes('/animations/') ? 'animation' : 'image') : detectMediaKind(String(media));
}

export function renderMediaTag(media, className = '', alt = '') {
  const url = getMediaUrl(media);
  if (!url) return '';

  const kind = getMediaKind(media);
  const safeUrl = String(url).replace(/"/g, '&quot;');
  const safeAlt = String(alt || '').replace(/"/g, '&quot;');
  const stopEvents = 'data-no-card-open="true" onpointerdown="window.stopMediaEvent?.(event);event.stopPropagation()" ontouchstart="window.stopMediaEvent?.(event);event.stopPropagation()"';
  const previewVideoEvents = `${stopEvents} onclick="window.togglePreviewVideo?.(event);event.stopPropagation()" onplay="window.syncPreviewVideoToggle?.(this)" onpause="window.syncPreviewVideoToggle?.(this)" onended="window.syncPreviewVideoToggle?.(this)"`;

  // Telegram and Google Drive refresh/error recovery attributes
  let dataAttrs = '';
  if (typeof media === 'object' && media) {
    const isTg = media.provider === 'telegram' || isTelegramFileUrl(media.url || media.src);
    const isDrv = media.provider === 'drive' || isDriveUrl(media.url || media.src);
    const provider = media.provider || (isTg ? 'telegram' : (isDrv ? 'drive' : ''));
    const fileId = media.fileId || (isTg ? extractTelegramFileId(media.url || media.src) : (isDrv ? extractDriveFileId(media.url || media.src) : ''));
    const mediaType = media.mediaType || (kind === 'video' || kind === 'animation' ? kind : 'photo');

    if (provider) dataAttrs += ` data-provider="${String(provider).replace(/"/g, '&quot;')}"`;
    if (fileId) dataAttrs += ` data-file-id="${String(fileId).replace(/"/g, '&quot;')}"`;
    if (mediaType) dataAttrs += ` data-media-type="${String(mediaType).replace(/"/g, '&quot;')}"`;
  } else if (typeof media === 'string') {
    if (isTelegramFileUrl(media)) {
      const tgFileId = extractTelegramFileId(media);
      dataAttrs += ` data-provider="telegram"`;
      if (tgFileId) dataAttrs += ` data-file-id="${tgFileId.replace(/"/g, '&quot;')}"`;
      dataAttrs += ` data-media-type="${(kind === 'video' || kind === 'animation' ? kind : 'photo').replace(/"/g, '&quot;')}"`;
    } else if (isDriveUrl(media)) {
      const dId = extractDriveFileId(media);
      if (dId) dataAttrs += ` data-provider="drive" data-file-id="${dId}"`;
    }
  }
  const errorHandler = 'onerror="window.handleMediaLoadError?.(this)"';

  // Google Drive video preview (embed via iframe for reliable playback)
  if (typeof url === 'string' && url.includes('drive.google.com/file/d/') && url.includes('/preview')) {
    return `
      <div class="media-video-preview media-drive-preview" data-no-card-open="true">
        <iframe class="${className} media-drive-iframe" src="${safeUrl}" allow="autoplay; fullscreen" loading="lazy" frameborder="0" style="width:100%;height:100%;min-height:180px;border:none;pointer-events:auto;" ${stopEvents}></iframe>
      </div>
    `;
  }

  if (isGifLikeMedia(media)) {
    if (isVideoUrl(url) || String(url).includes('/animations/')) {
      return `<video class="${className} media-gif-video" src="${safeUrl}" autoplay loop muted playsinline preload="auto"${dataAttrs} data-no-card-open="true" ${errorHandler} onclick="event.stopPropagation()" onpointerdown="event.stopPropagation()" ontouchstart="event.stopPropagation()"></video>`;
    }

    return `<img class="${className} media-gif-img" src="${safeUrl}" alt="${safeAlt}" loading="lazy"${dataAttrs} ${errorHandler}>`;
  }

  if (kind === 'animation') {
    return `
      <div class="media-video-preview" data-no-card-open="true">
        <video class="${className} media-preview-video media-video" src="${safeUrl}" loop muted playsinline preload="metadata"${dataAttrs} ${errorHandler} ${previewVideoEvents}></video>
        <button class="media-video-toggle" type="button" aria-label="Play video" onclick="window.togglePreviewVideo?.(event)">▶</button>
        <button class="media-video-sound" type="button" aria-label="Sound" onclick="window.togglePreviewVideoSound?.(event)">🔇</button>
      </div>
    `;
  }

  if (kind === 'video') {
    return `
      <div class="media-video-preview" data-no-card-open="true">
        <video class="${className} media-preview-video media-video" src="${safeUrl}" preload="metadata" playsinline muted${dataAttrs} ${errorHandler} ${previewVideoEvents}></video>
        <button class="media-video-toggle" type="button" aria-label="Play video" onclick="window.togglePreviewVideo?.(event)">▶</button>
        <button class="media-video-sound" type="button" aria-label="Sound" onclick="window.togglePreviewVideoSound?.(event)">🔇</button>
      </div>
    `;
  }

  return `<img class="${className}" src="${safeUrl}" alt="${safeAlt}" loading="lazy"${dataAttrs} ${errorHandler}>`;
}

export function detectMediaKind(fileOrUrl, mimeType = '') {
  const name = (typeof fileOrUrl === 'string'
    ? fileOrUrl
    : fileOrUrl?.name || '').toLowerCase();

  const mime = (mimeType || fileOrUrl?.type || '').toLowerCase();

  if (name.includes('/animations/') || name.startsWith('tg://animation') || name.startsWith('telegram:animation')) {
    return 'animation';
  }

  if (mime === 'image/gif' || /\.gif(\?|#|$)/i.test(name)) {
    return 'animation';
  }

  if (mime.startsWith('image/')) {
    return 'image';
  }

  if (mime.startsWith('video/') || name.startsWith('tg://video') || name.startsWith('telegram:video') || /[?&](?:type|kind)=video/i.test(name)) {
    return 'video';
  }

  if (/\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(name)) {
    return 'video';
  }

  return 'image';
}

export async function refreshTelegramMediaUrl(media, token, signal) {
  if (!media) return '';
  const mediaObj = typeof media === 'string' ? { url: media, provider: 'telegram' } : media;
  const isTg = mediaObj.provider === 'telegram' || isTelegramFileUrl(mediaObj.url || mediaObj.src);
  if (!isTg) return mediaObj.url || '';
  const fileId = mediaObj.fileId || extractTelegramFileId(mediaObj.url || mediaObj.src || (typeof media === 'string' ? media : ''));
  if (!fileId) return mediaObj.url || '';
  if (!token) return mediaObj.url || '';

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`, { signal }
    );

    const data = await res.json();

    if (!data.ok || !data.result?.file_path) {
      console.warn('[Telegram getFile failed]', fileId, data);
      return mediaObj.url || '';
    }

    const freshUrl = `https://api.telegram.org/file/bot${token}/${data.result.file_path}`;

    if (typeof media === 'object' && media) {
      media.fileId = fileId;
      media.provider = 'telegram';
      media.url = freshUrl;
      media.src = freshUrl;

      if (media.mediaType === 'video' || String(media.mimeType || '').startsWith('video/')) {
        media.videoUrl = freshUrl;
        delete media.imageUrl;
      } else {
        media.imageUrl = freshUrl;
        delete media.videoUrl;
      }

      media.refreshedAt = new Date().toISOString();
    }

    return freshUrl;
  } catch (err) {
    if (signal?.aborted) return '';
    console.warn('[Telegram refresh error]', fileId, err);
    return (typeof media === 'object' ? media?.url : media) || '';
  }
}


export async function refreshAllTelegramMedia(state, settings) {
  console.warn('[Telegram] refreshAllTelegramMedia disabled to preserve media order');
  return {
    refreshed: 0,
    failed: 0,
    removedImageUrls: 0,
    disabled: true
  };
}
// export async function refreshAllTelegramMedia(state, token) {
//   if (!state || !token) return { refreshed: 0, failed: 0 };

//   const allItems = [
//     ...(state.items || []),
//     ...(state.wishlist || [])
//   ];

//   const cache = new Map();
//   let refreshed = 0;
//   let failed = 0;

//   async function getFreshUrl(fileId) {
//     if (!fileId) return '';
//     if (cache.has(fileId)) return cache.get(fileId);

//     try {
//       const res = await fetch(
//         `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
//       );

//       const data = await res.json();

//       if (!data.ok || !data.result?.file_path) {
//         console.warn('[Telegram getFile failed]', fileId, data);
//         cache.set(fileId, '');
//         failed++;
//         return '';
//       }

//       const url = `https://api.telegram.org/file/bot${token}/${data.result.file_path}`;
//       cache.set(fileId, url);
//       return url;
//     } catch (err) {
//       console.warn('[Telegram getFile error]', fileId, err);
//       cache.set(fileId, '');
//       failed++;
//       return '';
//     }
//   }

//   for (const item of allItems) {
//     const mediaList = Array.isArray(item.media) ? item.media : [];

//     for (const media of mediaList) {
//       if (!media || typeof media !== 'object') continue;
//       if (media.provider !== 'telegram') continue;
//       if (!media.fileId) continue;

//       const freshUrl = await getFreshUrl(media.fileId);
//       if (!freshUrl) continue;

//       if (media.url !== freshUrl) {
//         refreshed++;
//       }

//       media.url = freshUrl;
//       media.src = freshUrl;

//       if (media.mediaType === 'video' || String(media.mimeType || '').startsWith('video/')) {
//         media.videoUrl = freshUrl;
//         delete media.imageUrl;
//       } else {
//         media.imageUrl = freshUrl;
//         delete media.videoUrl;
//       }

//       media.refreshedAt = new Date().toISOString();
//     }

//     // ВАЖНО: Telegram-ссылки больше не держим в imageUrls.
//     if (Array.isArray(item.imageUrls)) {
//       item.imageUrls = item.imageUrls.filter(url =>
//         typeof url === 'string' &&
//         !url.includes('api.telegram.org/file/bot')
//       );
//     }

//     // Обложка: обычная внешняя картинка, если есть; иначе первое media.
//     const cover = item.imageUrls?.[0] || item.media?.[0]?.url || '';
//     if (cover) {
//       item.imageUrl = cover;
//       item.img = cover;
//     }
//   }

//   return { refreshed, failed };
// }
