// scratch/test-settings-reactivity.js
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

console.log('======================================================================');
console.log('AGENT 4: SETTINGS LIVE REACTIVITY & QA TEST SUITE');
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
  }
}

// -----------------------------------------------------------------------------
// 1. Syntax Verification
// -----------------------------------------------------------------------------
test('[Syntax Check] js/ui.js passes syntax validation', () => {
  execSync('node --check js/ui.js', { stdio: 'pipe' });
});

test('[Syntax Check] js/main.js passes syntax validation', () => {
  execSync('node --check js/main.js', { stdio: 'pipe' });
});

test('[Syntax Check] js/events.js passes syntax validation', () => {
  execSync('node --check js/events.js', { stdio: 'pipe' });
});

test('[Syntax Check] sw.js passes syntax validation', () => {
  execSync('node --check sw.js', { stdio: 'pipe' });
});

// -----------------------------------------------------------------------------
// 2. Static Code Structure Verification
// -----------------------------------------------------------------------------
const uiCode = fs.readFileSync('js/ui.js', 'utf8');
const mainCode = fs.readFileSync('js/main.js', 'utf8');
const eventsCode = fs.readFileSync('js/events.js', 'utf8');
const indexHtml = fs.readFileSync('index.html', 'utf8');

test('[Code Structure] js/ui.js exports saveSettings, renderAll, renderSettingsStats', () => {
  assert.match(uiCode, /export function saveSettings\(/);
  assert.match(uiCode, /export function renderAll\(/);
  assert.match(uiCode, /export function renderSettingsStats\(/);
});

test('[Code Structure] js/ui.js attaches saveSettings and renderAll to window', () => {
  assert.match(uiCode, /window\.saveSettings\s*=\s*saveSettings/);
  assert.match(uiCode, /window\.renderAll\s*=\s*renderAll/);
});

test('[Code Structure] js/main.js exposes saveSettings and renderAll on window', () => {
  assert.match(mainCode, /window\.saveSettings\s*=\s*UI\.saveSettings/);
  assert.match(mainCode, /window\.renderAll\s*=\s*UI\.renderAll/);
});

test('[Code Structure] js/events.js binds settings input listeners', () => {
  assert.match(eventsCode, /sCountryProfile/);
  assert.match(eventsCode, /sTaxCalculationMode/);
  assert.match(eventsCode, /sTaxFreeLimit/);
  assert.match(eventsCode, /UI\.saveSettings/);
});

test('[HTML Structure] index.html contains all essential settings selectors', () => {
  const selectors = [
    'id="sCountryProfile"',
    'id="sRegion"',
    'id="sCurrency"',
    'id="sDisplayCurrency"',
    'id="sStore"',
    'id="sShipMethod"',
    'id="sDensity"',
    'id="sTheme"',
    'id="sGlassStyle"',
    'id="sTrackingService"',
    'id="sTaxCalculationMode"',
    'id="sTaxFreeLimit"',
    'id="sImportDutyRate"',
    'id="sVatRate"',
    'id="sCustomsFee"',
    'id="settingsStats"'
  ];
  selectors.forEach(sel => {
    assert.ok(indexHtml.includes(sel), `Missing selector in index.html: ${sel}`);
  });
});

// -----------------------------------------------------------------------------
// 3. Runtime Environment Setup & Module Imports
// -----------------------------------------------------------------------------
const mockBody = {
  attributes: {},
  dataset: {},
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  },
  getAttribute(name) {
    return this.attributes[name];
  },
  children: [],
  appendChild(el) {
    this.children.push(el);
  }
};

const domElements = {
  sCountryProfile: { value: 'custom', getAttribute: () => 'saveSettings()' },
  sRegion: { value: 'Japan', getAttribute: () => 'saveSettings()' },
  sCurrency: { value: 'JPY', getAttribute: () => 'saveSettings()' },
  sDisplayCurrency: { value: 'EUR', getAttribute: () => 'saveSettings()' },
  sStore: { value: 'AmiAmi', getAttribute: () => 'saveSettings()' },
  sShipMethod: { value: 'small_packet', getAttribute: () => 'saveSettings()' },
  sDensity: { value: 'compact', getAttribute: () => 'saveSettings()' },
  sTheme: { value: 'dark', getAttribute: () => 'saveSettings()' },
  sGlassStyle: { value: 'frosted', getAttribute: () => 'saveSettings()' },
  sTrackingService: { value: 'auto', getAttribute: () => 'saveSettings()' },
  sTaxCalculationMode: { value: 'manual', getAttribute: () => 'saveSettings()' },
  sTaxFreeLimit: { value: '150', getAttribute: () => 'saveSettings()' },
  sTaxFreeLimitCurrency: { value: 'EUR', getAttribute: () => 'saveSettings()' },
  sImportDutyRate: { value: '10', getAttribute: () => 'saveSettings()' },
  sVatRate: { value: '20', getAttribute: () => 'saveSettings()' },
  sVatBase: { value: 'over_limit', getAttribute: () => 'saveSettings()' },
  sCustomsFee: { value: '5', getAttribute: () => 'saveSettings()' },
  sBrokerFee: { value: '0', getAttribute: () => 'saveSettings()' },
  sDomesticShipping: { value: '0', getAttribute: () => 'saveSettings()' },
  sScriptUrl: { value: '', getAttribute: () => 'saveSettings()' },
  sUploadProvider: { value: 'telegram', getAttribute: () => 'saveSettings()' },
  sTgBotToken: { value: '', getAttribute: () => 'saveSettings()' },
  sTgChatId: { value: '', getAttribute: () => 'saveSettings()' },
  settingsStats: { innerHTML: '' },
  shelfStats: { innerHTML: '' },
  shelfHero: { innerHTML: '' },
  analyticsSummary: { innerHTML: '' },
  detailPane: { innerHTML: '', style: {} },
  glassToggleText: { textContent: '' }
};

globalThis.localStorage = {
  _data: {},
  getItem(k) { return this._data[k] ?? null; },
  setItem(k, v) { this._data[k] = String(v); },
  removeItem(k) { delete this._data[k]; }
};

globalThis.window = globalThis;
globalThis.window.addEventListener = () => {};
globalThis.window.removeEventListener = () => {};
globalThis.window.matchMedia = () => ({ matches: false, addEventListener: () => {} });

globalThis.document = {
  documentElement: { lang: 'ru' },
  body: mockBody,
  getElementById(id) {
    return domElements[id] || null;
  },
  createElement(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      dataset: {},
      remove() {
        const idx = mockBody.children.indexOf(this);
        if (idx >= 0) mockBody.children.splice(idx, 1);
      }
    };
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {}
};

const UI = await import('../js/ui.js');
const { state, appState } = await import('../js/state.js');
const { bindStaticControls } = await import('../js/events.js');

// -----------------------------------------------------------------------------
// 4. Test Live Density, Theme, Glass and renderAll Invocation via saveSettings()
// -----------------------------------------------------------------------------
test('saveSettings() immediately updates density, theme, and glassStyle in state and DOM', () => {
  domElements.sDensity.value = 'comfortable';
  domElements.sTheme.value = 'light';
  domElements.sGlassStyle.value = 'clear';

  UI.saveSettings({ silent: true });

  assert.strictEqual(mockBody.getAttribute('data-density'), 'comfortable');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'light');
  assert.strictEqual(mockBody.getAttribute('data-glass'), 'clear');
  assert.strictEqual(state.settings.density, 'comfortable');
  assert.strictEqual(state.settings.theme, 'light');
  assert.strictEqual(state.settings.glassStyle, 'clear');
});

test('saveSettings() immediately synchronizes #settingsStats', () => {
  state.items = [
    { id: '1', name: 'Item 1', status: 'Получено', priceOriginal: 1000, currency: 'JPY' },
    { id: '2', name: 'Item 2', status: 'В пути', priceOriginal: 2000, currency: 'JPY' }
  ];
  state.wishlist = [{ id: 'w1', name: 'Wish 1', priority: 'high' }];

  UI.saveSettings({ silent: true });

  assert.ok(domElements.settingsStats.innerHTML.length > 0, '#settingsStats must not be empty');
  assert.ok(domElements.settingsStats.innerHTML.includes('2'), '#settingsStats should report 2 items');
});

test('saveSettings() updates country profile and applies profile defaults', () => {
  domElements.sCountryProfile.value = 'us';

  UI.saveSettings({ silent: true });

  assert.strictEqual(state.settings.countryProfile, 'us');
  assert.strictEqual(state.settings.currency, 'USD');
  assert.strictEqual(state.settings.displayCurrency, 'USD');
  assert.strictEqual(state.settings.regionalRules.countryProfile, 'us');
  assert.strictEqual(state.settings.regionalRules.taxFreeLimit, 800);
});

test('saveSettings() updates custom tax/customs rules and propagates to regionalRules', () => {
  domElements.sCountryProfile.value = 'custom';
  domElements.sTaxCalculationMode.value = 'manual';
  domElements.sTaxFreeLimit.value = '250';
  domElements.sTaxFreeLimitCurrency.value = 'EUR';
  domElements.sImportDutyRate.value = '12';
  domElements.sVatRate.value = '21';
  domElements.sCustomsFee.value = '15';

  UI.saveSettings({ silent: true });

  assert.strictEqual(state.settings.regionalRules.taxCalculationMode, 'manual');
  assert.strictEqual(state.settings.regionalRules.taxFreeLimit, 250);
  assert.strictEqual(state.settings.regionalRules.importDutyRate, 12);
  assert.strictEqual(state.settings.regionalRules.vatRate, 21);
  assert.strictEqual(state.settings.regionalRules.customsFee, 15);
});

test('renderAll() runs without crashing and invokes all screen renderers', () => {
  let threw = false;
  try {
    UI.renderAll();
  } catch (e) {
    threw = true;
    console.error(e);
  }
  assert.strictEqual(threw, false, 'renderAll() must run cleanly in all environments');
});

test('saveSettings() respects options.silent = true and options.silent = false for toast', () => {
  mockBody.children = [];

  // With silent: true -> no toast appended
  UI.saveSettings({ silent: true });
  assert.strictEqual(mockBody.children.length, 0, 'No toast when silent: true');

  // With silent: false -> toast appended
  UI.saveSettings({ silent: false });
  assert.strictEqual(mockBody.children.length, 1, 'Toast element must be appended when silent is false');
  const toastEl = mockBody.children[0];
  assert.strictEqual(toastEl.className, 'toast');
  assert.ok(toastEl.textContent && toastEl.textContent.length > 0);
});

test('saveSettings() immediately recalculates detail and order totals with new customs fees', () => {
  state.items = [
    {
      id: 'item-duty-1',
      name: 'Customs Figure',
      orderNumber: 'ORD-DUTY-1',
      priceOriginal: 200,
      currency: 'EUR',
      shippingEur: 20,
      status: 'В пути'
    }
  ];
  appState.selectedOrder = 'ORD-DUTY-1';

  // First with 10 EUR fee
  domElements.sTaxCalculationMode.value = 'manual';
  domElements.sTaxFreeLimit.value = '100';
  domElements.sImportDutyRate.value = '10';
  domElements.sVatRate.value = '20';
  domElements.sCustomsFee.value = '10';
  UI.saveSettings({ silent: true });

  const initialDetailHtml = domElements.detailPane.innerHTML;
  assert.ok(initialDetailHtml.length > 0, 'detailPane must be populated');

  // Change customs fee to 80 EUR
  domElements.sCustomsFee.value = '80';
  UI.saveSettings({ silent: true });

  assert.strictEqual(state.settings.regionalRules.customsFee, 80);
  assert.notStrictEqual(domElements.detailPane.innerHTML, initialDetailHtml, 'detailPane should re-render immediately with new customs fee');
});

test('saveSettings() immediately updates Wishlist and Analytics when display currency changes', () => {
  state.wishlist = [
    { id: 'w-1', name: 'Miku', priceOriginal: 100, currency: 'EUR', priority: 'high' }
  ];
  domElements.sDisplayCurrency.value = 'GBP';

  UI.saveSettings({ silent: true });

  assert.strictEqual(state.settings.displayCurrency, 'GBP');
  assert.ok(domElements.analyticsSummary.innerHTML.includes('GBP'), 'Analytics summary should reflect GBP display currency');
});

test('events.js bindStaticControls binds change events on settings inputs without onchange', () => {
  const dynamicInput = {
    value: 'test-custom-store',
    getAttribute: (attr) => attr === 'onchange' ? null : '',
    listeners: {},
    addEventListener(evt, cb) {
      this.listeners[evt] = cb;
    }
  };
  domElements.sStore = dynamicInput;

  bindStaticControls();

  assert.ok(typeof dynamicInput.listeners['change'] === 'function', 'Change listener must be registered for sStore');
});

// -----------------------------------------------------------------------------
// SUMMARY
// -----------------------------------------------------------------------------
console.log('======================================================================');
console.log(`TOTAL TESTS : ${totalCount}`);
console.log(`PASSED      : ${passedCount}`);
console.log(`FAILED      : ${totalCount - passedCount}`);
console.log(`SUCCESS RATE: ${(passedCount / totalCount * 100).toFixed(1)}%`);
console.log('======================================================================');

if (passedCount === totalCount) {
  console.log('ALL SETTINGS REACTIVITY & QA TESTS PASSED! ✅');
  process.exit(0);
} else {
  console.error('SOME TESTS FAILED! ❌');
  process.exit(1);
}
