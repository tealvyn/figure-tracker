import { state } from './state.js';
import { H, uuid } from './utils.js';
import { t } from './i18n.js';
import { animatePopover, cancelMotion } from './animations.js';
import {
  cacheMediaBlob, extractDriveFileId, getCachedMediaBlobUrl, getDriveThumbnailUrl, getMediaKind, getMediaUrl,
  getUploadMediaType, isDriveUrl, isGifLikeMedia, refreshTelegramMediaUrl, uploadImage
} from './media-storage.js';
import {
  externalMedia, isMediaUrl, itemMediaEntries, itemMediaFields, mediaIdentity,
  originalMediaUrl, splitMediaUrls
} from './item-media.js';

const managers = new Map();
const label = key => t(`mediaManager.${key}`);
const accept = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
const button = (action, text, options = '') =>
  `<button type="button" class="btn" data-media-action="${action}" ${options}>${H(text)}</button>`;

function accessibleUrl(media) {
  if (media?.provider === 'telegram' && media.fileId) {
    const kind = getMediaKind(media);
    return `tg://${kind === 'image' ? 'photo' : kind}?id=${encodeURIComponent(media.fileId)}`;
  }
  return originalMediaUrl(media);
}

function cacheKey(media) {
  if (!media?.fileId) return '';
  if (media.provider === 'telegram') return media.fileId;
  return media.provider === 'drive' ? mediaIdentity(media) : '';
}

class MediaManager {
  constructor(root) {
    this.root = root;
    this.entries = [];
    this.selected = new Set();
    this.running = null;
    this.removed = [];
    const inputId = `${root.id}Urls`;
    root.innerHTML = `
      <div class="media-toolbar glass-toolbar">
        <strong data-i18n="mediaManager.title">${H(label('title'))}</strong>
        ${button('files', label('files'), 'data-i18n="mediaManager.files"')}
        ${button('urls', label('urls'), 'data-i18n="mediaManager.urls" aria-expanded="false"')}
        <input type="file" accept="${accept}" multiple hidden>
      </div>
      <div class="media-url-editor glass-section" hidden>
        <label for="${inputId}" data-i18n="mediaManager.urlLabel">${H(label('urlLabel'))}</label>
        <textarea id="${inputId}" rows="2" spellcheck="false" autocapitalize="off" placeholder="https://…"></textarea>
        <div class="media-toolbar glass-actionbar">
          <label class="media-url-kind"><span data-i18n="mediaManager.kind">${H(label('kind'))}</span>
            <select aria-label="${H(label('kind'))}" data-i18n-aria-label="mediaManager.kind">
              <option value="" data-i18n="mediaManager.auto">${H(label('auto'))}</option>
              <option value="image" data-i18n="mediaManager.image">${H(label('image'))}</option>
              <option value="video" data-i18n="mediaManager.video">${H(label('video'))}</option>
            </select>
          </label>
          ${button('submitUrl', label('add'), 'data-i18n="mediaManager.add"')}
          ${button('cancelUrl', t('common.cancel'), 'data-i18n="common.cancel"')}
        </div>
      </div>
      <div class="media-actions media-toolbar glass-menu" data-material="liquid" data-rubber-scroll popover="manual" hidden></div>
      <p class="media-drop-hint" data-i18n="mediaManager.drop">${H(label('drop'))}</p>
      <div class="media-toolbar media-selection glass-actionbar" hidden>
        ${button('selectAll', label('selectAll'))}
        ${button('deleteSelected', label('deleteSelected'))}
      </div>
      <p class="media-status" role="status"></p>
      <div class="media-undo media-toolbar glass-actionbar" hidden><span></span>${button('undo', label('undo'), 'data-i18n="mediaManager.undo"')}</div>
      <div class="media-grid" aria-label="${H(label('title'))}" data-i18n-aria-label="mediaManager.title"></div>`;
    this.fileInput = root.querySelector('input[type="file"]');
    this.editor = root.querySelector('.media-url-editor');
    this.urlInput = this.editor.querySelector('textarea');
    this.kindInput = this.editor.querySelector('select');
    this.menu = root.querySelector('.media-actions');
    this.grid = root.querySelector('.media-grid');
    this.status = root.querySelector('.media-status');
    this.undo = root.querySelector('.media-undo');
    this.bulk = root.querySelector('.media-selection');

    this.observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(records => {
      for (const record of records) {
        if (!record.isIntersecting) continue;
        const entry = record.target.mediaEntry;
        this.observer.unobserve(record.target);
        if (entry?.node === record.target) this.loadThumbnail(entry);
      }
    }, { rootMargin: '96px' }) : null;

    this.fileInput.addEventListener('change', () => {
      this.addFiles(this.fileInput.files);
      this.fileInput.value = '';
    });
    root.addEventListener('click', event => this.click(event));
    root.addEventListener('change', event => {
      const entry = this.entryAt(event.target);
      if (entry && event.target.matches('input[type="checkbox"]')) {
        if (event.target.checked) this.selected.add(entry);
        else this.selected.delete(entry);
        this.update();
      }
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && (!this.editor.hidden || !this.menu.hidden)) {
        event.preventDefault();
        event.stopPropagation();
        if (!this.editor.hidden) this.closeEditor(true);
        else this.closeMenu(true);
      }
      if (event.target === this.urlInput && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.submitUrls();
      }
    });
    root.closest('.form-overlay')?.addEventListener('paste', event => this.paste(event));
    root.addEventListener('contextmenu', event => {
      const entry = this.entryAt(event.target);
      if (!entry) return;
      event.preventDefault();
      this.openMenu(entry);
    });
    this.bindDragging();
    window.addEventListener('fct:language-change', () => {
      for (const entry of this.entries) this.updateTile(entry);
      if (this.menuEntry) this.openMenu(this.menuEntry, false);
      this.update();
    });
  }

  entryAt(target) {
    return target?.closest?.('.media-tile')?.mediaEntry || null;
  }

  click(event) {
    if (this.suppressPointerClick && event.detail) {
      this.suppressPointerClick = false;
      event.preventDefault();
      return;
    }
    const control = event.target.closest('[data-media-action]');
    if (!control) return;
    const entry = this.entryAt(control) || this.menuEntry;
    const action = control.dataset.mediaAction;
    switch (action) {
      case 'files': this.fileInput.click(); break;
      case 'urls': this.openEditor(); break;
      case 'cancelUrl': this.closeEditor(true); break;
      case 'submitUrl': this.submitUrls(); break;
      case 'preview': this.preview(entry); break;
      case 'menu':
        if (this.menuEntry === entry) this.closeMenu(true);
        else this.openMenu(entry);
        break;
      case 'closeMenu': this.closeMenu(true); break;
      case 'remove': this.remove([entry]); break;
      case 'selectAll':
        this.selected = this.selected.size === this.entries.length ? new Set() : new Set(this.entries);
        this.update();
        break;
      case 'deleteSelected': this.remove([...this.selected]); break;
      case 'undo': this.undoRemoval(); break;
      case 'retry': this.retry(entry); break;
      case 'retryThumbnail': this.watchThumbnail(entry); break;
      case 'cover': this.move(entry, 0); this.closeMenu(true); break;
      case 'earlier': this.move(entry, this.entries.indexOf(entry) - 1); this.openMenu(entry, true, 'earlier'); break;
      case 'later': this.move(entry, this.entries.indexOf(entry) + 1); this.openMenu(entry, true, 'later'); break;
      case 'copy': this.copyUrl(entry); break;
      case 'edit': this.openEditor(entry); break;
    }
  }

  add(entry, index = this.entries.length) {
    const tile = document.createElement('div');
    tile.className = 'media-tile glass-section';
    tile.mediaEntry = entry;
    tile.innerHTML = `
      <div class="media-tile-image">
        <button type="button" class="media-preview" data-media-action="preview"><span class="media-thumbnail"></span></button>
        <input type="checkbox" class="media-check">
        ${button('remove', '×')}
        <span class="media-kind"></span>
        <span class="media-cover">${H(label('coverLabel'))}</span>
      </div>
      <div class="media-tile-actions">
        <button type="button" class="btn media-drag" draggable="true" data-media-action="menu">⠿</button>
        ${button('menu', '⋯', 'aria-expanded="false"')}
      </div>
      <p class="media-file-status"></p>
      <progress hidden></progress>
      ${button('retry', label('retry'), 'hidden')}
      ${button('retryThumbnail', label('retry'), 'hidden')}`;
    entry.node = tile;
    this.entries.splice(index, 0, entry);
    this.grid.insertBefore(tile, this.grid.children[index] || null);
    this.updateTile(entry);
    this.watchThumbnail(entry);
  }

  load(media) {
    this.clear();
    for (const { media: value } of itemMediaEntries({ mediaOrdered: true, media })) {
      this.add({ media: typeof value === 'object' ? { ...value } : externalMedia(value), status: 'ready' });
    }
    this.update();
  }

  clear() {
    this.running?.controller.abort();
    this.running = null;
    this.cancelPointer();
    this.suppressPointerClick = false;
    this.dragEntry = null;
    delete this.root.dataset.drop;
    this.closeEditor();
    this.closeMenu();
    for (const entry of this.entries) this.disposeTile(entry);
    this.entries = [];
    this.selected.clear();
    this.removed = [];
    this.summary = '';
    this.fileInput.value = '';
    this.update();
  }

  watchThumbnail(entry) {
    if (!entry?.node) return;
    this.releaseThumbnail(entry);
    if (this.observer) this.observer.observe(entry.node);
    else this.loadThumbnail(entry);
  }

  releaseThumbnail(entry) {
    entry.previewController?.abort();
    entry.previewController = null;
    const thumbnail = entry.node.querySelector('.media-thumbnail');
    const video = thumbnail.querySelector('video');
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
    thumbnail.replaceChildren();
    if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
    entry.blobUrl = '';
    entry.node.querySelector('[data-media-action="retryThumbnail"]').hidden = true;
  }

  disposeTile(entry) {
    this.observer?.unobserve(entry.node);
    this.releaseThumbnail(entry);
    entry.node.remove();
    entry.node.mediaEntry = null;
    entry.node = null;
  }

  async loadThumbnail(entry) {
    const node = entry.node;
    const controller = new AbortController();
    const { signal } = controller;
    entry.previewController = controller;
    const media = entry.media;
    const file = entry.file;
    const key = cacheKey(media);
    const slot = node.querySelector('.media-thumbnail');
    const isVideo = file ? file.type.startsWith('video/') : getMediaKind(media) !== 'image';
    const raw = originalMediaUrl(media);
    const driveId = (media?.provider === 'drive' || isDriveUrl(raw)) && (media.fileId || extractDriveFileId(raw));
    const url = getMediaUrl(media);
    let source = url;
    let usingPoster = false;
    if (file) source = entry.blobUrl = URL.createObjectURL(file);
    else if (driveId) {
      source = getDriveThumbnailUrl(driveId, 320);
      usingPoster = Boolean(source && source !== url);
    } else if (isVideo && media?.thumbUrl && media.thumbUrl !== url) {
      source = media.thumbUrl;
      usingPoster = true;
    }
    if (!source || !isMediaUrl(source, { legacy: true })) return;

    const load = (src, poster = false, fallback = false) => {
      if (signal.aborted) return;
      const preview = document.createElement(isVideo && !poster ? 'video' : 'img');
      if (preview.tagName === 'VIDEO') {
        preview.preload = 'metadata';
        preview.muted = true;
        preview.playsInline = true;
        preview.disablePictureInPicture = true;
      } else {
        preview.loading = 'lazy';
        preview.decoding = 'async';
        preview.alt = '';
      }
      preview.addEventListener('error', async () => {
        if (signal.aborted) return;
        if (!fallback && driveId && !isVideo && source !== url) return load(url, false, true);
        if (!fallback && media?.provider === 'telegram' && media.fileId && state.settings?.tgBotToken) {
          const fresh = await refreshTelegramMediaUrl({ ...media }, state.settings.tgBotToken, signal);
          if (fresh && fresh !== src) return load(fresh, false, true);
        }
        if (signal.aborted) return;
        slot.replaceChildren();
        node.querySelector('[data-media-action="retryThumbnail"]').hidden = false;
      }, { once: true, signal });
      slot.replaceChildren(preview);
      preview.src = src;
    };

    if (key && !isVideo) {
      const cached = await getCachedMediaBlobUrl(key);
      if (signal.aborted) {
        if (cached) URL.revokeObjectURL(cached);
        return;
      }
      if (cached) {
        entry.blobUrl = cached;
        return load(cached);
      }
    }
    if (driveId && isVideo && !usingPoster) return;
    load(source, usingPoster);
  }

  updateTile(entry) {
    const tile = entry.node;
    const kind = entry.file ? getUploadMediaType(entry.file) : getMediaKind(entry.media);
    const name = entry.file?.name || entry.media?.originalName || entry.media?.name || '';
    const type = kind === 'animation' || isGifLikeMedia(entry.media) ? 'GIF' : kind === 'video' ? label('video') : label('image');
    const description = name || type;
    const preview = tile.querySelector('.media-preview');
    preview.disabled = entry.status !== 'ready';
    preview.setAttribute('aria-label', `${label('preview')} · ${description}`);
    tile.querySelector('.media-kind').textContent = type;
    tile.querySelector('.media-cover').textContent = label('coverLabel');
    const remove = tile.querySelector('[data-media-action="remove"]');
    remove.title = t('common.delete');
    remove.setAttribute('aria-label', `${remove.title} · ${description}`);
    tile.querySelector('.media-check').setAttribute('aria-label', `${label('select')} · ${description}`);
    for (const control of tile.querySelectorAll('[data-media-action="menu"]')) {
      control.title = control.draggable ? label('move') : label('actions');
      control.setAttribute('aria-label', `${control.title} · ${description}`);
    }
    tile.querySelector('.media-file-status').textContent = entry.status === 'failed'
      ? `${label('failed')} ${entry.error}`
      : entry.status === 'uploading' ? label(entry.phase || 'uploading')
      : entry.status === 'queued' ? label('queued') : '';
    const progress = tile.querySelector('progress');
    progress.hidden = entry.status !== 'uploading';
    progress.setAttribute('aria-label', `${label('uploading')} · ${description}`);
    const retry = tile.querySelector('[data-media-action="retry"]');
    retry.hidden = entry.status !== 'failed';
    retry.textContent = label('retry');
    const retryThumbnail = tile.querySelector('[data-media-action="retryThumbnail"]');
    retryThumbnail.textContent = label('retryThumbnail');
    tile.dataset.status = entry.status;
  }

  update() {
    const first = this.entries.find(entry => entry.status === 'ready');
    for (const entry of this.entries) {
      const selected = this.selected.has(entry);
      entry.node.toggleAttribute('data-selected', selected);
      entry.node.toggleAttribute('data-cover', entry === first);
      entry.node.querySelector('.media-check').checked = selected;
    }
    this.bulk.hidden = !this.entries.length;
    this.bulk.querySelector('[data-media-action="selectAll"]').textContent =
      this.selected.size === this.entries.length ? label('clearSelection') : label('selectAll');
    const remove = this.bulk.querySelector('[data-media-action="deleteSelected"]');
    remove.disabled = !this.selected.size;
    remove.textContent = this.selected.size ? `${label('deleteSelected')} (${this.selected.size})` : label('deleteSelected');
    this.undo.hidden = !this.removed.length;
    this.undo.querySelector('span').textContent = t('mediaManager.removed', { count: this.removed.length });
    const pending = this.entries.filter(entry => entry.status === 'queued' || entry.status === 'uploading').length;
    this.status.textContent = this.summary || (pending ? t('mediaManager.pending', { count: pending }) : '');
  }

  changed() {
    this.summary = '';
    this.update();
    this.root.dispatchEvent(new Event('mediachange', { bubbles: true }));
  }

  openEditor(entry = null) {
    this.closeMenu();
    this.editEntry = entry;
    this.editor.hidden = false;
    this.root.querySelector('[data-media-action="urls"]').setAttribute('aria-expanded', 'true');
    this.urlInput.value = entry ? accessibleUrl(entry.media) : '';
    this.kindInput.value = entry ? (getMediaKind(entry.media) === 'image' ? 'image' : 'video') : '';
    this.editor.querySelector('[data-media-action="submitUrl"]').dataset.i18n = entry ? 'common.save' : 'mediaManager.add';
    this.editor.querySelector('[data-media-action="submitUrl"]').textContent = entry ? t('common.save') : label('add');
    this.urlInput.focus();
  }

  closeEditor(focus = false) {
    this.editor.hidden = true;
    this.editEntry = null;
    this.urlInput.value = '';
    const control = this.root.querySelector('[data-media-action="urls"]');
    control.setAttribute('aria-expanded', 'false');
    if (focus) control.focus();
  }

  submitUrls() {
    const urls = splitMediaUrls(this.urlInput.value);
    const entry = this.editEntry;
    if (!urls.length || urls.some(url => !isMediaUrl(url)) || (entry && urls.length !== 1)) {
      this.summary = label(entry ? 'oneUrl' : 'invalidUrl');
      this.update();
      this.urlInput.focus();
      return;
    }
    if (entry) {
      const url = urls[0];
      const currentKind = getMediaKind(entry.media) === 'image' ? 'image' : 'video';
      if (url !== accessibleUrl(entry.media) || (this.kindInput.value && this.kindInput.value !== currentKind)) {
        const replacement = url === accessibleUrl(entry.media)
          ? { ...entry.media, mediaType: this.kindInput.value === 'image' ? 'photo' : this.kindInput.value }
          : externalMedia(url, this.kindInput.value);
        if (this.entries.some(other => other !== entry && mediaIdentity(other.media) === mediaIdentity(replacement))) {
          this.summary = label('duplicate');
          this.update();
          return;
        }
        entry.media = replacement;
        entry.cacheFile = null;
        this.watchThumbnail(entry);
        this.updateTile(entry);
        this.changed();
      }
    } else {
      this.addUrls(urls, this.kindInput.value);
    }
    this.closeEditor(true);
  }

  addUrls(values, kind = '') {
    if (!values.length) return false;
    const known = new Set(this.entries.map(entry => mediaIdentity(entry.media)));
    let count = 0;
    for (const url of values) {
      if (!isMediaUrl(url)) continue;
      const media = externalMedia(url, kind);
      const key = mediaIdentity(media);
      if (known.has(key)) continue;
      known.add(key);
      this.add({ media, status: 'ready' });
      count++;
    }
    if (count) this.changed();
    else {
      this.summary = label('duplicate');
      this.update();
    }
    return Boolean(count);
  }

  addFiles(input) {
    let rejected = 0;
    for (const file of Array.from(input || [])) {
      if (!getUploadMediaType(file)) { rejected++; continue; }
      this.add({ file, status: 'queued', media: null });
    }
    this.summary = rejected ? t('mediaManager.unsupported', { count: rejected }) : '';
    this.update();
    this.uploadNext();
  }

  async uploadNext() {
    if (this.running) return;
    const entry = this.entries.find(item => item.status === 'queued');
    if (!entry) return;
    const controller = new AbortController();
    const job = { entry, controller };
    this.running = job;
    entry.status = 'uploading';
    this.updateTile(entry);
    try {
      const uploaded = await uploadImage(entry.file, state.settings, {
        signal: controller.signal,
        onProgress: (_message, stage) => {
          if (this.running !== job || !entry.node) return;
          entry.phase = stage;
          this.updateTile(entry);
        }
      });
      if (this.running !== job || !entry.node || controller.signal.aborted) return;
      const identity = mediaIdentity(uploaded);
      if (this.entries.some(other => other !== entry && mediaIdentity(other.media) === identity)) {
        this.entries.splice(this.entries.indexOf(entry), 1);
        this.selected.delete(entry);
        if (this.menuEntry === entry) this.closeMenu();
        this.disposeTile(entry);
        this.summary = label('duplicate');
        this.update();
        return;
      }
      entry.media = uploaded;
      if (cacheKey(uploaded) && getMediaKind(uploaded) === 'image' && entry.file.size <= 5 * 1024 * 1024) {
        entry.cacheFile = entry.file;
      }
      entry.file = null;
      entry.status = 'ready';
      this.watchThumbnail(entry);
      this.updateTile(entry);
      this.changed();
    } catch (error) {
      if (this.running !== job || !entry.node || controller.signal.aborted) return;
      entry.status = 'failed';
      entry.error = String(error?.message || '').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[hidden]');
      this.updateTile(entry);
      this.update();
    } finally {
      if (this.running === job) {
        this.running = null;
        this.uploadNext();
      }
    }
  }

  retry(entry) {
    if (entry?.status !== 'failed') return;
    entry.status = 'queued';
    entry.phase = '';
    this.updateTile(entry);
    this.summary = '';
    this.update();
    this.uploadNext();
  }

  remove(entries) {
    const targets = new Set(entries);
    this.removed = this.entries.flatMap((entry, index) => targets.has(entry) ? [{ entry, index }] : []);
    if (!this.removed.length) return;
    const hadFocus = this.removed.some(({ entry }) => entry.node.contains(document.activeElement)) ||
      this.menu.contains(document.activeElement);
    this.entries = this.entries.filter(entry => !targets.has(entry));
    for (const { entry } of this.removed) {
      if (entry === this.editEntry) this.closeEditor();
      if (entry === this.menuEntry) this.closeMenu();
      if (entry === this.running?.entry) this.running.controller.abort();
      if (entry.status === 'queued' || entry.status === 'uploading') {
        entry.status = 'failed';
        entry.error = label('cancelled');
      }
      this.selected.delete(entry);
      this.disposeTile(entry);
    }
    this.changed();
    if (hadFocus) this.undo.querySelector('button').focus();
  }

  undoRemoval() {
    const restored = this.removed;
    this.removed = [];
    for (const { entry, index } of restored) this.add(entry, Math.min(index, this.entries.length));
    this.changed();
    restored[0]?.entry.node.querySelector('[data-media-action="remove"]').focus();
  }

  move(entry, index) {
    const from = this.entries.indexOf(entry);
    if (from < 0 || index === from || index < 0 || index >= this.entries.length) return;
    this.entries.splice(from, 1);
    this.entries.splice(index, 0, entry);
    this.grid.insertBefore(entry.node, this.entries[index + 1]?.node || null);
    this.changed();
  }

  openMenu(entry, focus = true, action = '') {
    if (!entry?.node) return;
    if (this.menu.dataset.elasticPopover !== 'closing') this.closeMenu();
    if (focus) this.closeEditor();
    this.menuEntry = entry;
    const index = this.entries.indexOf(entry);
    const ready = entry.status === 'ready';
    const cover = this.entries.find(item => item.status === 'ready');
    this.menu.innerHTML = [
      button('earlier', label('earlier'), index === 0 ? 'disabled' : ''),
      button('later', label('later'), index === this.entries.length - 1 ? 'disabled' : ''),
      ...(ready ? [
        ...(getMediaKind(entry.media) === 'image' ? [button('cover', label('makeCover'), entry === cover ? 'disabled' : '')] : []),
        button('copy', label('copy')),
        button('edit', label('edit'))
      ] : []),
      button('closeMenu', t('common.close'))
    ].join('');
    this.menu.hidden = false;
    this.menu.inert = false;
    this.menu.id ||= `${this.root.id}Actions`;
    const toggle = entry.node.querySelector('[aria-expanded]');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-controls', this.menu.id);
    if (typeof this.menu.showPopover === 'function') {
      if (!this.menu.matches(':popover-open')) this.menu.showPopover();
      const bounds = toggle.getBoundingClientRect();
      const { offsetWidth, offsetHeight } = this.menu;
      const inset = 8;
      const left = Math.max(inset, Math.min(bounds.right - offsetWidth, innerWidth - offsetWidth - inset));
      const top = bounds.bottom + inset + offsetHeight <= innerHeight - inset
        ? bounds.bottom + inset
        : Math.max(inset, bounds.top - offsetHeight - inset);
      this.menu.style.left = `${left}px`;
      this.menu.style.top = `${top}px`;

      this.menuEvents = new AbortController();
      const options = { signal: this.menuEvents.signal, passive: true };
      document.addEventListener('pointerdown', event => {
        if (!this.menu.contains(event.target) && !entry.node.contains(event.target)) this.closeMenu(false, true);
      }, options);
      this.root.closest('.form-panel')?.addEventListener('scroll', () => this.closeMenu(), options);
      window.addEventListener('resize', () => this.closeMenu(), options);
    }
    animatePopover(this.menu, toggle, true);
    if (focus) {
      const preferred = action && this.menu.querySelector(`[data-media-action="${action}"]:not(:disabled)`);
      (preferred || this.menu.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
    }
  }

  closeMenu(focus = false, animate = focus) {
    const toggle = this.menuEntry?.node?.querySelector('[aria-expanded]');
    toggle?.setAttribute('aria-expanded', 'false');
    this.menuEvents?.abort();
    this.menuEvents = null;
    this.menuEntry = null;
    if (focus) toggle?.focus({ preventScroll: true });
    const finish = () => {
      if (typeof this.menu.hidePopover === 'function' && this.menu.matches(':popover-open')) this.menu.hidePopover();
      this.menu.hidden = true;
      this.menu.inert = false;
    };
    if (animate && !this.menu.hidden && animatePopover(this.menu, toggle, false, finish)) this.menu.inert = true;
    else {
      cancelMotion(this.menu);
      finish();
    }
  }

  async copyUrl(entry) {
    try {
      await navigator.clipboard.writeText(accessibleUrl(entry.media));
      if (this.menuEntry !== entry) return;
      this.summary = label('copied');
      this.update();
      this.closeMenu(true);
    } catch {
      if (this.menuEntry !== entry) return;
      this.openEditor(entry);
      this.urlInput.select();
    }
  }

  preview(entry) {
    if (entry?.status !== 'ready') return;
    const ready = this.entries.filter(item => item.status === 'ready');
    const items = ready.map(({ media }) => {
      const full = media.thumbUrl && originalMediaUrl(media) !== media.thumbUrl ? { ...media, thumbUrl: '' } : media;
      return { media: full, url: getMediaUrl(full), kind: getMediaKind(full) };
    });
    const sourcePhoto = entry.node.querySelector('.media-thumbnail img');
    window.openLightbox?.(entry.media, { items, index: ready.indexOf(entry), sourcePhoto, draft: true });
  }

  paste(event) {
    const clipboard = event.clipboardData;
    const files = Array.from(clipboard?.files || []);
    if (files.length) {
      event.preventDefault();
      this.addFiles(files);
      return;
    }
    if (event.target.closest('input, textarea, [contenteditable]')) return;
    const links = clipboard?.getData('text/uri-list').split('\n').filter(line => !line.startsWith('#')).join('\n');
    const values = splitMediaUrls(links || clipboard?.getData('text/plain'));
    if (values.length && values.every(url => isMediaUrl(url))) {
      event.preventDefault();
      this.addUrls(values);
    }
  }

  bindDragging() {
    const root = this.root;
    root.addEventListener('dragstart', event => {
      if (!event.target.closest('.media-drag')) return;
      this.dragEntry = this.entryAt(event.target);
      event.dataTransfer.setData('text/plain', 'Figure Tracker media');
      event.dataTransfer.effectAllowed = 'move';
    });
    root.addEventListener('dragend', () => {
      this.dragEntry = null;
      delete root.dataset.drop;
      this.markTarget(null);
    });
    root.addEventListener('dragover', event => {
      if (!this.dragEntry && !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = this.dragEntry ? 'move' : 'copy';
      root.dataset.drop = 'true';
      this.markTarget(this.dragEntry ? this.entryAt(event.target) : null);
    });
    root.addEventListener('dragleave', event => {
      if (root.contains(event.relatedTarget)) return;
      delete root.dataset.drop;
      this.markTarget(null);
    });
    root.addEventListener('drop', event => {
      if (!this.dragEntry && !event.dataTransfer.files.length) return;
      event.preventDefault();
      if (this.dragEntry) this.move(this.dragEntry, this.entries.indexOf(this.entryAt(event.target)));
      else this.addFiles(event.dataTransfer.files);
      this.dragEntry = null;
      delete root.dataset.drop;
      this.markTarget(null);
    });
    root.addEventListener('pointerdown', event => {
      this.suppressPointerClick = false;
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      const entry = this.entryAt(event.target);
      if (!entry || !event.target.closest('.media-drag, .media-preview')) return;
      this.cancelPointer();
      const handle = event.target.closest('.media-drag');
      this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, entry, handle };
      if (handle) handle.setPointerCapture(event.pointerId);
      else {
        this.pointer.timer = setTimeout(() => {
          this.suppressPointerClick = true;
          this.openMenu(entry);
        }, 500);
      }
    });
    root.addEventListener('pointermove', event => {
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 10 && !pointer.moved) return;
      pointer.moved = true;
      clearTimeout(pointer.timer);
      if (pointer.handle) this.markTarget(this.entryAt(document.elementFromPoint(event.clientX, event.clientY)));
    });
    root.addEventListener('pointerup', event => {
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      if (pointer.handle && pointer.moved) {
        const target = this.entryAt(document.elementFromPoint(event.clientX, event.clientY));
        this.move(pointer.entry, this.entries.indexOf(target));
        this.suppressPointerClick = true;
      }
      this.cancelPointer();
    });
    root.addEventListener('pointercancel', () => this.cancelPointer());
  }

  cancelPointer() {
    if (this.pointer) clearTimeout(this.pointer.timer);
    this.pointer = null;
    this.markTarget(null);
  }

  markTarget(entry) {
    this.dropTarget?.node?.removeAttribute('data-drop-target');
    this.dropTarget = entry;
    entry?.node?.setAttribute('data-drop-target', '');
  }

  draftMedia() {
    return this.entries.filter(entry => entry.status === 'ready').map(entry => entry.media);
  }

  fields() {
    if (this.entries.some(entry => entry.status !== 'ready')) {
      this.summary = label('finishUploads');
      this.update();
      this.status.scrollIntoView({ block: 'nearest' });
      return null;
    }
    if (!this.editor.hidden && this.urlInput.value.trim()) {
      this.submitUrls();
      if (!this.editor.hidden) return null;
    }
    return itemMediaFields(this.draftMedia());
  }

  cacheCommittedMedia() {
    for (const { media, cacheFile } of this.entries) {
      if (cacheFile) void cacheMediaBlob(cacheKey(media), cacheFile);
    }
  }
}

export function mediaManager(id) {
  if (managers.has(id)) return managers.get(id);
  const root = document.getElementById(id);
  if (!root?.matches?.('.media-manager')) return null;
  const manager = new MediaManager(root);
  managers.set(id, manager);
  return manager;
}

export function addImportedMedia(id, urls) {
  return mediaManager(id)?.addUrls(Array.isArray(urls) ? urls : splitMediaUrls(urls)) || false;
}
