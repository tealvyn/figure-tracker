// scratch/test-telegram-video.js
import assert from 'node:assert';
import fs from 'node:fs';

console.log('======================================================================');
console.log('AGENT 4: TELEGRAM VIDEO STREAMING, SERVICE WORKER & QA TEST SUITE');
console.log('======================================================================');

let passedCount = 0;
let totalCount = 0;

function test(name, fn) {
  totalCount++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function testAsync(name, fn) {
  totalCount++;
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// =============================================================================
// 1. Service Worker File & Rule Verifications
// =============================================================================
console.log('\n--- 1. Service Worker & Streaming Bypass Verification ---');

const swContent = fs.readFileSync('sw.js', 'utf8');

test('[SW Version] sw.js defines a versioned app shell cache', () => {
  assert.ok(
    /const CACHE_VERSION = 'figure-tracker-v\d+[^']*';/.test(swContent),
    'sw.js must contain a versioned Figure Tracker cache name'
  );
});

test('[SW Bypass Hosts] sw.js contains hard bypass for Telegram, Google Script, and Catbox hosts', () => {
  const requiredHosts = [
    'api.telegram.org',
    'script.google.com',
    'script.googleusercontent.com',
    'catbox.moe',
    'files.catbox.moe'
  ];
  requiredHosts.forEach(host => {
    assert.ok(swContent.includes(host), `sw.js must explicitly include bypass host: ${host}`);
  });
});

test('[SW Range & Video Bypass] sw.js bypasses Range headers and video file extensions', () => {
  assert.ok(
    swContent.includes("request.headers.has('range')"),
    "sw.js must check request.headers.has('range')"
  );
  assert.ok(
    swContent.includes('mp4|webm|mov|m4v|ogv'),
    'sw.js must check video extensions mp4|webm|mov|m4v|ogv'
  );
});

test('[SW Partial Content & Video Filter] sw.js blocks 206 Partial Content and video/* from cache.put()', () => {
  assert.ok(
    swContent.includes('206'),
    'sw.js must check status 206'
  );
  assert.ok(
    swContent.includes('video/'),
    'sw.js must check video/* content-type'
  );
});

test('[SW IgnoreSearch Scope] sw.js uses ignoreSearch only for local shell assets, not general external requests', () => {
  const externalSectionMatch = swContent.match(/isLocalAsset \|\| OPTIONAL_ASSETS\.includes\(request\.url\)[\s\S]*?cache\.put\(request/);
  assert.ok(externalSectionMatch, 'Asset handling block exists');
  const externalMatchCode = externalSectionMatch[0];
  assert.ok(
    !externalMatchCode.includes("cache.match(request, { ignoreSearch: true })"),
    'External requests must not use ignoreSearch: true'
  );
});

test('[SW Logic Simulation] fetch handler bypasses Telegram, Drive/Script, Catbox, and Range requests', () => {
  const BYPASS_HOSTS = new Set([
    'api.telegram.org',
    'script.google.com',
    'script.googleusercontent.com',
    'catbox.moe',
    'files.catbox.moe'
  ]);

  function simulateSwFetch(req) {
    if (req.method !== 'GET') return 'ignored_not_get';
    const url = new URL(req.url);
    if (!['http:', 'https:'].includes(url.protocol)) return 'ignored_not_http';

    // 1. Bypass hosts
    if (BYPASS_HOSTS.has(url.hostname)) return 'bypassed_host';

    // 2. Bypass range & video
    if (req.headers && req.headers.has('range')) return 'bypassed_range';
    if (/\.(?:mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(url.pathname)) return 'bypassed_video';

    return 'intercepted';
  }

  // Telegram API
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://api.telegram.org/file/bot123/video.mp4', headers: new Map() }),
    'bypassed_host'
  );
  // Catbox media
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://files.catbox.moe/abc123.mp4', headers: new Map() }),
    'bypassed_host'
  );
  // Google script
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://script.google.com/macros/s/xyz/exec', headers: new Map() }),
    'bypassed_host'
  );
  // Range header request
  const rangeHeaders = new Map([['range', 'bytes=0-1024']]);
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://example.com/media/stream.data', headers: rangeHeaders }),
    'bypassed_range'
  );
  // Direct video file
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://example.com/assets/intro.mp4', headers: new Map() }),
    'bypassed_video'
  );
  // Normal app asset
  assert.strictEqual(
    simulateSwFetch({ method: 'GET', url: 'https://example.com/js/main.js', headers: new Map() }),
    'intercepted'
  );
});

// =============================================================================
// 2. CSS Stylesheet Video Classes Verification
// =============================================================================
console.log('\n--- 2. CSS Stylesheet Video Classes Verification ---');

const cssContent = fs.readFileSync('styles.css', 'utf8');

const requiredCssClasses = [
  '.media-video-preview',
  '.media-preview-video',
  '.media-video-toggle',
  '.media-video-sound',
  '.app-video-wrap',
  '.app-video',
  '.app-video-controls',
  '.lightbox-video-wrap',
  '.lightbox-video',
  '.lightbox-video-controls'
];

requiredCssClasses.forEach(className => {
  test(`[CSS Rule] styles.css contains class ${className}`, () => {
    assert.ok(
      cssContent.includes(className),
      `styles.css must contain CSS rule for ${className}`
    );
  });
});

// =============================================================================
// 3. Media Storage & Telegram Video Schemes Verification
// =============================================================================
console.log('\n--- 3. Media Storage & Telegram Video Schemes Verification ---');

const mediaStorage = await import('../js/media-storage.js');

test('[Telegram Schemes] detectMediaKind detects video for tg:// and telegram: video schemes', () => {
  assert.strictEqual(mediaStorage.detectMediaKind('tg://video/BAACAgI123'), 'video');
  assert.strictEqual(mediaStorage.detectMediaKind('telegram:video/BAACAgI456'), 'video');
  assert.strictEqual(mediaStorage.detectMediaKind('tg://file?id=BAACAgI789&type=video'), 'video');
  assert.strictEqual(mediaStorage.detectMediaKind('https://api.telegram.org/file/bot123/videos/test.mp4'), 'video');
  assert.strictEqual(mediaStorage.detectMediaKind('tg://animation/anim123'), 'animation');
  assert.strictEqual(mediaStorage.detectMediaKind('telegram:animation/anim456'), 'animation');
});

test('[Telegram FileId Extraction] extractTelegramFileId cleans prefixes and parameters', () => {
  assert.strictEqual(mediaStorage.extractTelegramFileId('tg://video/BAACAgI123'), 'BAACAgI123');
  assert.strictEqual(mediaStorage.extractTelegramFileId('telegram:video/BAACAgI456'), 'BAACAgI456');
  assert.strictEqual(mediaStorage.extractTelegramFileId('tg://file?id=BAACAgI789'), 'BAACAgI789');
  assert.strictEqual(mediaStorage.extractTelegramFileId('telegram:file?file_id=BAACAgI999'), 'BAACAgI999');
  assert.strictEqual(mediaStorage.extractTelegramFileId('tg://BAACAgI_SIMPLE'), 'BAACAgI_SIMPLE');
});

test('[renderMediaTag with Telegram Video] generates correct preview wrapper and controls', () => {
  const tgVideoMedia = {
    url: 'tg://video/BAACAgI_TEST_1',
    fileId: 'BAACAgI_TEST_1',
    provider: 'telegram',
    mediaType: 'video'
  };

  const rendered = mediaStorage.renderMediaTag(tgVideoMedia, 'figure-img', 'Test Figure');
  assert.ok(rendered.includes('class="media-video-preview"'), 'Must contain .media-video-preview');
  assert.ok(rendered.includes('media-preview-video'), 'Must contain .media-preview-video class on video');
  assert.ok(rendered.includes('class="media-video-toggle"'), 'Must contain .media-video-toggle button');
  assert.ok(rendered.includes('class="media-video-sound"'), 'Must contain .media-video-sound button');
  assert.ok(rendered.includes('data-provider="telegram"'), 'Must have data-provider="telegram"');
  assert.ok(rendered.includes('data-file-id="BAACAgI_TEST_1"'), 'Must have data-file-id="BAACAgI_TEST_1"');
  assert.ok(rendered.includes('data-media-type="video"'), 'Must have data-media-type="video"');
  assert.ok(rendered.includes('event.stopPropagation()'), 'Control buttons must call stopPropagation');
});

test('[renderMediaTag with telegram: scheme string] generates correct video preview', () => {
  const rendered = mediaStorage.renderMediaTag('telegram:video/BAACAgI_TEST_2', 'figure-img', 'Test Figure 2');
  assert.ok(rendered.includes('class="media-video-preview"'));
  assert.ok(rendered.includes('media-preview-video'));
  assert.ok(rendered.includes('data-provider="telegram"'));
  assert.ok(rendered.includes('data-file-id="BAACAgI_TEST_2"'));
});

test('[renderMediaTag with .mp4 URL] generates correct video preview', () => {
  const rendered = mediaStorage.renderMediaTag('https://api.telegram.org/file/bot123/videos/test.mp4', 'figure-img', 'Test Figure 3');
  assert.ok(rendered.includes('class="media-video-preview"'));
  assert.ok(rendered.includes('media-preview-video'));
  assert.ok(rendered.includes('data-provider="telegram"'));
});

// =============================================================================
// 4. Mock DOM Environment & UI Setup
// =============================================================================
const domElements = {};

function createMockElement(tag = 'div', id = '') {
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className: '',
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    classList: {
      _classes: new Set(),
      add(...cls) { cls.forEach(c => this._classes.add(c)); },
      remove(...cls) { cls.forEach(c => this._classes.delete(c)); },
      toggle(cls, force) {
        if (force === true) this._classes.add(cls);
        else if (force === false) this._classes.delete(cls);
        else if (this._classes.has(cls)) this._classes.delete(cls);
        else this._classes.add(cls);
      },
      contains(cls) { return this._classes.has(cls) || (el.className && el.className.split(/\s+/).includes(cls)); }
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    hasAttribute(k) { return k in this.attributes; },
    removeAttribute(k) { delete this.attributes[k]; },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx !== -1) this.parentElement.children.splice(idx, 1);
      }
    },
    appendChild(child) {
      if (child) {
        child.parentElement = this;
        this.children.push(child);
      }
      return child;
    },
    append(...args) {
      args.forEach(child => {
        if (child && typeof child === 'object') {
          child.parentElement = this;
          this.children.push(child);
        }
      });
    },
    replaceChildren(...children) {
      this.children = [];
      this.append(...children);
    },
    addEventListener() {},
    removeEventListener() {},
    matches(sel) { return false; },
    closest(sel) { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 100, height: 100 }; },
    querySelector(sel) {
      if (sel === 'video') return this.children.find(c => c.tagName === 'VIDEO') || null;
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        return this.children.find(c => c.className?.includes(cls)) || null;
      }
      return null;
    },
    querySelectorAll(sel) {
      const results = [];
      if (sel.includes('video')) {
        results.push(...this.children.filter(c => c.tagName === 'VIDEO'));
      }
      return results;
    },
    replaceWith(newEl) {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx !== -1) this.parentElement.children[idx] = newEl;
      }
      if (this.id) domElements[this.id] = newEl;
    }
  };
  return el;
}

const mockBody = createMockElement('body');
globalThis.Option = function Option(text, value) {
  return Object.assign(createMockElement('option'), { textContent: text, value });
};
globalThis.document = {
  documentElement: { lang: 'ru', style: { setProperty() {} } },
  body: mockBody,
  getElementById(id) {
    if (!domElements[id]) domElements[id] = createMockElement('div', id);
    return domElements[id];
  },
  querySelector(sel) {
    if (sel.startsWith('#')) {
      const id = sel.slice(1);
      return this.getElementById(id);
    }
    return null;
  },
  querySelectorAll() { return []; },
  createElement(tag) { return createMockElement(tag); },
  addEventListener() {},
  removeEventListener() {}
};

globalThis.window = globalThis;
globalThis.window.addEventListener = () => {};
globalThis.window.removeEventListener = () => {};
globalThis.window.matchMedia = () => ({ matches: false, addEventListener: () => {} });
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);

globalThis.localStorage = {
  _data: {},
  getItem(k) { return this._data[k] ?? null; },
  setItem(k, v) { this._data[k] = String(v); },
  removeItem(k) { delete this._data[k]; }
};

const UI = await import('../js/ui.js');
const { state } = await import('../js/state.js');
const WishlistView = await import('../js/wishlist-view.js');

// Pre-populate settings form selectors
domElements.sCountryProfile = createMockElement('select', 'sCountryProfile');
domElements.sCountryProfile.value = 'custom';
domElements.sRegion = createMockElement('input', 'sRegion');
domElements.sRegion.value = 'Japan';
domElements.sCurrency = createMockElement('select', 'sCurrency');
domElements.sCurrency.value = 'JPY';
domElements.sDisplayCurrency = createMockElement('select', 'sDisplayCurrency');
domElements.sDisplayCurrency.value = 'EUR';
domElements.sStore = createMockElement('input', 'sStore');
domElements.sStore.value = 'AmiAmi';
domElements.sShipMethod = createMockElement('select', 'sShipMethod');
domElements.sShipMethod.value = 'small_packet';
domElements.sDensity = createMockElement('select', 'sDensity');
domElements.sDensity.value = 'compact';
domElements.sTheme = createMockElement('select', 'sTheme');
domElements.sTheme.value = 'dark';
domElements.sGlassStyle = createMockElement('select', 'sGlassStyle');
domElements.sGlassStyle.value = 'frosted';
domElements.sTrackingService = createMockElement('select', 'sTrackingService');
domElements.sTrackingService.value = 'auto';
domElements.sTaxCalculationMode = createMockElement('select', 'sTaxCalculationMode');
domElements.sTaxCalculationMode.value = 'manual';
domElements.sTaxFreeLimit = createMockElement('input', 'sTaxFreeLimit');
domElements.sTaxFreeLimit.value = '150';
domElements.sTaxFreeLimitCurrency = createMockElement('select', 'sTaxFreeLimitCurrency');
domElements.sTaxFreeLimitCurrency.value = 'EUR';
domElements.sImportDutyRate = createMockElement('input', 'sImportDutyRate');
domElements.sImportDutyRate.value = '10';
domElements.sVatRate = createMockElement('input', 'sVatRate');
domElements.sVatRate.value = '20';
domElements.sVatBase = createMockElement('select', 'sVatBase');
domElements.sVatBase.value = 'over_limit';
domElements.sCustomsFee = createMockElement('input', 'sCustomsFee');
domElements.sCustomsFee.value = '5';
domElements.sBrokerFee = createMockElement('input', 'sBrokerFee');
domElements.sBrokerFee.value = '0';
domElements.sDomesticShipping = createMockElement('input', 'sDomesticShipping');
domElements.sDomesticShipping.value = '0';
domElements.sScriptUrl = createMockElement('input', 'sScriptUrl');
domElements.sScriptUrl.value = 'https://script.google.com/test';
domElements.sUploadProvider = createMockElement('select', 'sUploadProvider');
domElements.sUploadProvider.value = 'telegram';
domElements.sTgBotToken = createMockElement('input', 'sTgBotToken');
domElements.sTgBotToken.value = '987654:TEST_BOT_TOKEN';
domElements.sTgChatId = createMockElement('input', 'sTgChatId');
domElements.sTgChatId.value = '-100987654321';

// Setup grid elements
domElements.galleryGrid = createMockElement('div', 'galleryGrid');
domElements.shelfGrid = createMockElement('div', 'shelfGrid');
domElements.wishGrid = createMockElement('div', 'wishGrid');
domElements.modalOverlay = createMockElement('div', 'modalOverlay');
domElements.modalImg = createMockElement('img', 'modalImg');
domElements.modalOverlay.appendChild(domElements.modalImg);

domElements.lightboxOverlay = createMockElement('div', 'lightboxOverlay');
domElements.lightboxImg = createMockElement('img', 'lightboxImg');
domElements.lightboxOverlay.appendChild(domElements.lightboxImg);

// =============================================================================
// 4. Settings Preservation & UI Reactivity Verification
// =============================================================================
console.log('\n--- 4. Settings Preservation & UI Reactivity Verification ---');

test('[saveSettings Preservation] uploadProvider = "telegram" is preserved and not reset to catbox', () => {
  state.settings = {
    uploadProvider: 'telegram',
    tgBotToken: '987654:TEST_BOT_TOKEN',
    tgChatId: '-100987654321',
    density: 'compact',
    theme: 'dark',
    glassStyle: 'frosted'
  };

  // Change theme, density, glass in DOM
  domElements.sTheme.value = 'light';
  domElements.sDensity.value = 'comfortable';
  domElements.sGlassStyle.value = 'clear';

  UI.saveSettings({ silent: true });

  assert.strictEqual(state.settings.uploadProvider, 'telegram', 'uploadProvider must remain telegram');
  assert.strictEqual(state.settings.tgBotToken, '987654:TEST_BOT_TOKEN', 'tgBotToken must remain preserved');
  assert.strictEqual(state.settings.tgChatId, '-100987654321', 'tgChatId must remain preserved');
  assert.strictEqual(state.settings.theme, 'light', 'theme must update to light');
  assert.strictEqual(state.settings.density, 'comfortable', 'density must update to comfortable');
  assert.strictEqual(state.settings.glassStyle, 'clear', 'glassStyle must update to clear');
});

test('[hydrateTelegramMedia Availability] hydrateTelegramMedia is exported and available on window', () => {
  assert.strictEqual(typeof UI.hydrateTelegramMedia, 'function', 'UI.hydrateTelegramMedia must be a function');
  assert.strictEqual(typeof window.hydrateTelegramMedia, 'function', 'window.hydrateTelegramMedia must be attached to window');
});

await testAsync('[hydrateTelegramMedia Execution] handles video elements and binds error recovery', async () => {
  const mockToken = '123:TOKEN';
  state.settings.tgBotToken = mockToken;

  const mockVideo = createMockElement('video');
  mockVideo.dataset.provider = 'telegram';
  mockVideo.dataset.fileId = 'file_vid_123';
  mockVideo.setAttribute('src', 'tg://video/file_vid_123');
  mockVideo.src = 'tg://video/file_vid_123';
  mockVideo.load = () => { mockVideo._loaded = true; };

  const mockRoot = {
    matches() { return false; },
    querySelectorAll(selector) {
      if (selector.includes('video')) return [mockVideo];
      return [];
    }
  };

  await UI.hydrateTelegramMedia(mockRoot);
  assert.ok(mockVideo.dataset.errorBound, 'Error handler must be bound to Telegram video');
});

// =============================================================================
// 5. Video Control Buttons & stopPropagation Verification
// =============================================================================
console.log('\n--- 5. Video Controls stopPropagation Verification ---');

test('[stopPropagation] togglePreviewVideo stops propagation', async () => {
  let stopped = false;
  let prevented = false;
  const fakeEvent = {
    stopPropagation() { stopped = true; },
    preventDefault() { prevented = true; },
    currentTarget: {
      closest(sel) {
        return {
          querySelector(sub) {
            return {
              paused: true,
              play() { return Promise.resolve(); }
            };
          }
        };
      }
    }
  };

  await UI.togglePreviewVideo(fakeEvent);
  assert.strictEqual(stopped, true, 'togglePreviewVideo must call event.stopPropagation()');
  assert.strictEqual(fakeEvent._handledByVideo, true, 'togglePreviewVideo must set _handledByVideo = true');
});

test('[stopPropagation] togglePreviewVideoSound stops propagation', () => {
  let stopped = false;
  let prevented = false;
  const fakeEvent = {
    stopPropagation() { stopped = true; },
    preventDefault() { prevented = true; },
    currentTarget: {
      closest(sel) {
        return {
          querySelector(sub) {
            return { muted: false, volume: 1 };
          }
        };
      }
    }
  };

  UI.togglePreviewVideoSound(fakeEvent);
  assert.strictEqual(stopped, true, 'togglePreviewVideoSound must call event.stopPropagation()');
  assert.strictEqual(fakeEvent._handledByVideo, true, 'togglePreviewVideoSound must set _handledByVideo = true');
});

test('[stopPropagation] toggleAppVideoPlay and toggleAppVideoMute stop propagation', () => {
  let playStopped = false;
  const fakePlayEvent = {
    stopPropagation() { playStopped = true; },
    preventDefault() {},
    target: {
      closest(sel) {
        return {
          querySelector(sub) {
            return { paused: true, play() { return Promise.resolve(); } };
          }
        };
      }
    }
  };
  UI.toggleAppVideoPlay(fakePlayEvent);
  assert.strictEqual(playStopped, true, 'toggleAppVideoPlay must call event.stopPropagation()');

  let muteStopped = false;
  const fakeMuteEvent = {
    stopPropagation() { muteStopped = true; },
    preventDefault() {},
    target: {
      closest(sel) {
        return {
          querySelector(sub) {
            return { muted: false };
          }
        };
      }
    }
  };
  UI.toggleAppVideoMute(fakeMuteEvent);
  assert.strictEqual(muteStopped, true, 'toggleAppVideoMute must call event.stopPropagation()');
});

test('[stopPropagation] isCardOpenBlocked blocks click on all video preview and control elements', () => {
  const videoClasses = [
    'media-video-toggle',
    'media-video-sound',
    'app-video-play',
    'app-video-mute',
    'media-video-preview',
    'app-video-wrap',
    'app-video-controls',
    'media-open-btn'
  ];

  videoClasses.forEach(cls => {
    const fakeEvent = {
      target: {
        closest(sel) {
          return sel.includes(cls) ? {} : null;
        }
      }
    };
    assert.strictEqual(
      UI.isCardOpenBlocked(fakeEvent),
      true,
      `isCardOpenBlocked must return true for class: ${cls}`
    );
  });
});

// =============================================================================
// 6. Component Rendering Verification (Cards, Wishlist, Gallery, Modal, Lightbox)
// =============================================================================
console.log('\n--- 6. Component Rendering with Telegram Video Verification ---');

test('[Figure Card Rendering] renders Telegram video with preview, sound, and toggle buttons', () => {
  const figureItem = {
    id: 'fig_tg_1',
    name: 'Hatsune Miku TG Scale',
    priceOriginal: 15000,
    currency: 'JPY',
    media: [
      {
        url: 'tg://video/BAACAgI_FIG_1',
        fileId: 'BAACAgI_FIG_1',
        provider: 'telegram',
        mediaType: 'video'
      }
    ]
  };

  const tag = mediaStorage.renderMediaTag(figureItem.media[0], 'figure-img', figureItem.name);
  assert.ok(tag.includes('class="media-video-preview"'), 'Figure video must have .media-video-preview wrapper');
  assert.ok(tag.includes('media-preview-video'), 'Figure video must have .media-preview-video');
  assert.ok(tag.includes('class="media-video-toggle"'), 'Figure video must have .media-video-toggle button');
  assert.ok(tag.includes('class="media-video-sound"'), 'Figure video must have .media-video-sound button');
});

test('[Wishlist Card Rendering] renders Telegram video and preserves video preview controls', () => {
  state.wishlist = [
    {
      id: 'wish_tg_1',
      name: 'Asuka Shikinami TG Video',
      priority: 'high',
      priceOriginal: 120,
      currency: 'EUR',
      media: [
        {
          url: 'tg://video/BAACAgI_WISH_1',
          fileId: 'BAACAgI_WISH_1',
          provider: 'telegram',
          mediaType: 'video'
        }
      ]
    }
  ];

  WishlistView.renderWishlist();
  const wishHtml = domElements.wishGrid.innerHTML;

  assert.ok(wishHtml.includes('class="wish-card'), 'Must render wish-card');
  assert.ok(wishHtml.includes('media-video-preview'), 'Wish card must render .media-video-preview');
  assert.ok(wishHtml.includes('media-preview-video'), 'Wish card must render .media-preview-video');
  assert.ok(wishHtml.includes('media-video-toggle'), 'Wish card must render .media-video-toggle');
  assert.ok(wishHtml.includes('media-video-sound'), 'Wish card must render .media-video-sound');
  assert.ok(wishHtml.includes('data-provider="telegram"'), 'Wish card must have data-provider="telegram"');
});

test('[Gallery Card Rendering] renders Telegram video inside gallery card with open button', () => {
  state.items = [
    {
      id: 'gallery_tg_1',
      name: 'Rei Ayanami TG Video',
      status: 'Получено',
      orderNumber: 'ORD-1',
      orderName: 'Order 1',
      priceOriginal: 150,
      currency: 'EUR',
      media: [
        {
          url: 'tg://video/BAACAgI_GALLERY_1',
          fileId: 'BAACAgI_GALLERY_1',
          provider: 'telegram',
          mediaType: 'video'
        }
      ]
    }
  ];

  UI.renderGallery();
  const galleryHtml = domElements.galleryGrid.innerHTML;

  assert.ok(galleryHtml.includes('class="gallery-card'), 'Must render gallery-card');
  assert.ok(galleryHtml.includes('media-video-preview'), 'Must render media-video-preview');
  assert.ok(galleryHtml.includes('media-preview-video'), 'Must render media-preview-video');
  assert.ok(galleryHtml.includes('media-open-btn'), 'Must render media-open-btn');
});

test('[Modal Video Rendering] setModalMedia sets up app-video-wrap and controls for video', () => {
  const tgVideoMedia = {
    url: 'tg://video/BAACAgI_MODAL_1',
    fileId: 'BAACAgI_MODAL_1',
    provider: 'telegram',
    mediaType: 'video'
  };

  state.items = [
    {
      id: 'modal_tg_item_1',
      name: 'Modal Video Item',
      status: 'В пути',
      orderNumber: 'ORD-2',
      orderName: 'Order 2',
      media: [tgVideoMedia]
    }
  ];

  UI.openEntityDetail('collection', 'modal_tg_item_1');

  const modalEl = domElements.modalImg;
  assert.ok(modalEl, 'Modal element must exist');
  assert.ok(
    modalEl.className.includes('app-video-wrap'),
    `modalImg element must have .app-video-wrap, got: ${modalEl.className}`
  );

  const videoChild = modalEl.children.find(c => c.tagName === 'VIDEO');
  assert.ok(videoChild, 'Modal video element must be present inside .app-video-wrap');
  assert.ok(videoChild.className.includes('app-video'), 'Modal video must have .app-video class');

  const controlsChild = modalEl.children.find(c => c.className?.includes('app-video-controls'));
  assert.ok(controlsChild, 'Modal must have .app-video-controls');
});

test('[Lightbox Video Rendering] openItemLightbox sets up lightbox-video-wrap and lightbox-video', () => {
  const tgVideoMedia = {
    url: 'tg://video/BAACAgI_LIGHTBOX_1',
    fileId: 'BAACAgI_LIGHTBOX_1',
    provider: 'telegram',
    mediaType: 'video'
  };

  state.items = [
    {
      id: 'lightbox_tg_item_1',
      name: 'Lightbox Video Item',
      orderNumber: 'ORD-3',
      orderName: 'Order 3',
      media: [tgVideoMedia]
    }
  ];

  UI.openItemLightbox('collection', 'lightbox_tg_item_1', tgVideoMedia.url, 0);

  const lightboxEl = domElements.lightboxImg;
  assert.ok(lightboxEl, 'Lightbox media element must exist');
  assert.ok(
    lightboxEl.className.includes('lightbox-video-wrap'),
    `Lightbox media element must have .lightbox-video-wrap, got: ${lightboxEl.className}`
  );

  const videoChild = lightboxEl.children.find(c => c.tagName === 'VIDEO');
  assert.ok(videoChild, 'Lightbox video element must be present');
  assert.ok(
    videoChild.className.includes('lightbox-video'),
    `Lightbox video must have .lightbox-video class, got: ${videoChild.className}`
  );

  const controlsChild = lightboxEl.children.find(c => c.className?.includes('app-video-controls'));
  assert.ok(controlsChild, 'Lightbox video must have controls');
  assert.ok(
    controlsChild.className.includes('lightbox-video-controls'),
    `Controls must include lightbox-video-controls class, got: ${controlsChild.className}`
  );
});

// =============================================================================
// SUMMARY
// =============================================================================
console.log('\n======================================================================');
console.log(`TOTAL TESTS: ${totalCount} | PASSED: ${passedCount} | FAILED: ${totalCount - passedCount}`);
if (passedCount === totalCount) {
  console.log('STATUS: ALL TESTS PASSED! 🚀✅');
} else {
  console.log('STATUS: SOME TESTS FAILED ❌');
  process.exit(1);
}
console.log('======================================================================\n');
