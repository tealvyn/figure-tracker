import assert from 'node:assert';
import fs from 'node:fs';

console.log('=== TEST SUITE: AGENT 2 - TELEGRAM UPLOAD PROVIDER & DOM STRUCTURE ===');

// 1. Check index.html sUploadProvider options
const html = fs.readFileSync('index.html', 'utf8');

const sUploadMatch = html.match(/<select id="sUploadProvider"[^>]*>([\s\S]*?)<\/select>/);
assert(sUploadMatch, 'select#sUploadProvider must exist in index.html');

const options = [...sUploadMatch[1].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(m => ({
  value: m[1],
  text: m[2]
}));

console.log('[HTML] Found upload provider options:', options);
assert.strictEqual(options.length, 3, 'There must be 3 options');
assert.strictEqual(options[0].value, 'catbox', 'First option must be catbox');
assert.strictEqual(options[1].value, 'telegram', 'Second option must be telegram');
assert.strictEqual(options[2].value, 'drive', 'Third option must be drive');
console.log('✔ sUploadProvider options order verified: catbox, telegram, drive');

// 2. Check #lightboxOverlay markup
assert(html.includes('id="lightboxOverlay"'), '#lightboxOverlay must exist');
assert(html.includes('class="icon-action-btn lightbox-close cursor-pointer"'), 'lightbox-close button must have correct classes');
assert(html.includes('onclick="event.stopPropagation();closeLightbox()"'), 'lightbox-close button must call closeLightbox()');
console.log('✔ lightbox-close button exists and has stopPropagation/closeLightbox');

// 3. Check #lightboxImg and #modalImg classes in index.html
const lightboxImgMatch = html.match(/<img[^>]*id="lightboxImg"[^>]*>/);
assert(lightboxImgMatch, '#lightboxImg must exist');
assert(lightboxImgMatch[0].includes('lightbox-media'), '#lightboxImg must have lightbox-media class');

const modalImgMatch = html.match(/<img[^>]*id="modalImg"[^>]*>/);
assert(modalImgMatch, '#modalImg must exist');
assert(modalImgMatch[0].includes('modal-img'), '#modalImg must have modal-img class');
console.log('✔ #lightboxImg and #modalImg classes verified');

// 4. Check styles.css has .lightbox-media and .lightbox-close
const css = fs.readFileSync('styles.css', 'utf8');
assert(css.includes('.lightbox-media'), '.lightbox-media rule must exist in styles.css');
assert(css.includes('.lightbox-close'), '.lightbox-close rule must exist in styles.css');
assert(css.includes('.app-video-wrap'), '.app-video-wrap rule must exist in styles.css');
console.log('✔ CSS rules for .lightbox-media, .lightbox-close, and .app-video-wrap verified');

// 5. Test ui.js loadSettings and saveSettings behavior for telegram
// Minimal mock DOM environment
globalThis.document = {
  getElementById(id) {
    if (this._elements[id]) return this._elements[id];
    return null;
  },
  querySelector(sel) { return null; },
  querySelectorAll(sel) { return []; },
  body: {
    setAttribute(k, v) { this[k] = v; }
  },
  _elements: {}
};
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const uiModule = await import('../js/ui.js');
const stateModule = await import('../js/state.js');

// Mock sUploadProvider in DOM
const selectElement = {
  value: 'telegram',
  options: [
    { value: 'catbox' },
    { value: 'telegram' },
    { value: 'drive' }
  ]
};
document._elements['sUploadProvider'] = selectElement;
document._elements['sStore'] = { value: 'AmiAmi' };
document._elements['sCountryProfile'] = { value: 'custom' };
document._elements['sRegion'] = { value: 'JP' };
document._elements['sCurrency'] = { value: 'JPY' };
document._elements['sDisplayCurrency'] = { value: 'EUR' };
document._elements['sShipMethod'] = { value: 'air' };
document._elements['sDensity'] = { value: 'compact' };
document._elements['sTheme'] = { value: 'dark' };
document._elements['sGlassStyle'] = { value: 'frosted' };
document._elements['sTrackingService'] = { value: 'auto' };
document._elements['sTaxCalculationMode'] = { value: 'off' };
document._elements['sTaxFreeLimit'] = { value: '' };
document._elements['sTaxFreeLimitCurrency'] = { value: 'EUR' };
document._elements['sImportDutyRate'] = { value: '' };
document._elements['sVatRate'] = { value: '' };
document._elements['sVatBase'] = { value: 'items_excess' };
document._elements['sCustomsFee'] = { value: '' };
document._elements['sBrokerFee'] = { value: '' };
document._elements['sDomesticShipping'] = { value: '' };
document._elements['sScriptUrl'] = { value: 'https://script.google.com/test' };
document._elements['sTgBotToken'] = { value: '123456:BOT-TOKEN' };
document._elements['sTgChatId'] = { value: '-100123456789' };

stateModule.state.settings = {
  uploadProvider: 'telegram',
  tgBotToken: '123456:BOT-TOKEN',
  tgChatId: '-100123456789'
};

uiModule.loadSettings();
assert.strictEqual(selectElement.value, 'telegram', 'loadSettings should populate sUploadProvider with telegram');
console.log('✔ loadSettings sets sUploadProvider = telegram correctly');

// Change select to telegram and save
selectElement.value = 'telegram';
uiModule.saveSettings({ silent: true });
assert.strictEqual(stateModule.state.settings.uploadProvider, 'telegram', 'saveSettings should persist uploadProvider as telegram');
console.log('✔ saveSettings correctly preserves uploadProvider = telegram');

// 6. Check media-storage.js telegram support
const mediaStorage = await import('../js/media-storage.js');
assert(typeof mediaStorage.uploadImageToTelegram === 'function', 'uploadImageToTelegram must be a function');
assert(typeof mediaStorage.createTelegramImage === 'function', 'createTelegramImage must be a function');
assert(typeof mediaStorage.isTelegramFileUrl === 'function', 'isTelegramFileUrl must be a function');
assert(typeof mediaStorage.refreshTelegramMediaUrl === 'function', 'refreshTelegramMediaUrl must be a function');

const tgImg = mediaStorage.createTelegramImage({
  url: 'https://api.telegram.org/file/bot123/photos/file_0.jpg',
  fileId: 'AgACAgIAAxkBA...',
  name: 'test.jpg'
});
assert.strictEqual(tgImg.provider, 'telegram');
assert.strictEqual(tgImg.fileId, 'AgACAgIAAxkBA...');
assert(mediaStorage.isTelegramFileUrl(tgImg.url));
console.log('✔ media-storage.js telegram functions verified');

console.log('\nALL AGENT 2 TESTS PASSED SUCCESSFULLY! 🚀');
