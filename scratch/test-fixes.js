// scratch/test-fixes.js
// Automated QA Test Suite for saveForm & setSelectOptions fixes
// figure-tracker-fixed

import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const results = [];

function recordTest(suite, testName, passed, details = '') {
  results.push({ suite, testName, passed, details });
  const status = passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] [${suite}] ${testName}${details ? ` -> ${details}` : ''}`);
}

// =========================================================================
// SETUP MOCK BROWSER ENVIRONMENT BEFORE MODULE IMPORTS
// =========================================================================

class MockHTMLSelectElement {}
class MockHTMLInputElement {}
globalThis.HTMLSelectElement = MockHTMLSelectElement;
globalThis.HTMLInputElement = MockHTMLInputElement;

const domRegistry = new Map();

function createMockElement(id, tagName = 'div', initialProps = {}) {
  const isSelect = tagName.toUpperCase() === 'SELECT';
  const isInput = tagName.toUpperCase() === 'INPUT';

  let rawInnerHTML = initialProps.innerHTML || '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    value: initialProps.value || '',
    textContent: initialProps.textContent || '',
    dataset: initialProps.dataset || {},
    style: initialProps.style || {},
    classList: {
      _classes: new Set(initialProps.classes || []),
      add(...cls) { cls.forEach(c => this._classes.add(c)); },
      remove(...cls) { cls.forEach(c => this._classes.delete(c)); },
      toggle(c, force) {
        if (force === true) this._classes.add(c);
        else if (force === false) this._classes.delete(c);
        else if (this._classes.has(c)) this._classes.delete(c);
        else this._classes.add(c);
      },
      contains(c) { return this._classes.has(c); }
    },
    setAttribute(k, v) { this[k] = v; },
    getAttribute(k) { return this[k] || null; },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    prepend() {},
    appendChild() {},
    remove() {}
  };

  if (isSelect) {
    Object.setPrototypeOf(el, MockHTMLSelectElement.prototype);
    el.options = initialProps.options || [];

    Object.defineProperty(el, 'innerHTML', {
      get() { return rawInnerHTML; },
      set(html) {
        rawInnerHTML = html;
        const matches = [...html.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)];
        el.options = matches.map(m => ({ value: m[1], text: m[2], label: m[2] }));
      }
    });

    el.insertAdjacentHTML = function(pos, html) {
      const matches = [...html.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)];
      const parsed = matches.map(m => ({ value: m[1], text: m[2], label: m[2] }));
      if (pos === 'afterbegin') {
        el.options.unshift(...parsed);
      } else {
        el.options.push(...parsed);
      }
    };
  } else if (isInput) {
    Object.setPrototypeOf(el, MockHTMLInputElement.prototype);
    // Explicitly confirm: INPUT elements do NOT have .options property!
    el.options = undefined;
    Object.defineProperty(el, 'innerHTML', {
      get() { return rawInnerHTML; },
      set(html) { rawInnerHTML = html; }
    });
  } else {
    Object.defineProperty(el, 'innerHTML', {
      get() { return rawInnerHTML; },
      set(html) { rawInnerHTML = html; }
    });
  }

  domRegistry.set(id, el);
  return el;
}

const mockBody = {
  innerText: '',
  innerHTML: '',
  appendChild(child) { return child; },
  removeChild(child) { return child; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {},
  removeEventListener() {},
  classList: {
    add() {},
    remove() {},
    toggle() {},
    contains() { return false; }
  },
  style: {},
  dataset: {}
};

const mockDocument = {
  getElementById(id) {
    return domRegistry.get(id) || null;
  },
  querySelector(selector) {
    if (selector.startsWith('#')) {
      return this.getElementById(selector.slice(1));
    }
    return null;
  },
  querySelectorAll() { return []; },
  createElement(tag) { return createMockElement(`dyn-${Date.now()}-${Math.random()}`, tag); },
  addEventListener() {},
  removeEventListener() {},
  body: mockBody,
  documentElement: {
    lang: 'ru',
    setAttribute(k, v) { this[k] = v; },
    getAttribute(k) { return this[k] || null; },
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; }
    }
  },
  title: 'Figure Tracker'
};

const mockLocalStorage = {
  _store: new Map(),
  getItem(k) { return this._store.has(k) ? this._store.get(k) : null; },
  setItem(k, v) { this._store.set(k, String(v)); },
  removeItem(k) { this._store.delete(k); },
  clear() { this._store.clear(); }
};

let lastAlertMessage = null;
const mockWindow = {
  document: mockDocument,
  location: { href: 'http://localhost/' },
  localStorage: mockLocalStorage,
  sessionStorage: mockLocalStorage,
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame(cb) { return setTimeout(cb, 0); },
  cancelAnimationFrame(id) { clearTimeout(id); },
  alert(msg) { lastAlertMessage = msg; }
};

globalThis.window = mockWindow;
globalThis.document = mockDocument;
globalThis.localStorage = mockLocalStorage;
globalThis.sessionStorage = mockLocalStorage;
globalThis.requestAnimationFrame = mockWindow.requestAnimationFrame;
globalThis.cancelAnimationFrame = mockWindow.cancelAnimationFrame;
globalThis.alert = mockWindow.alert;

// =========================================================================
// RUN TESTS
// =========================================================================

async function runAllTests() {
  console.log('='.repeat(75));
  console.log('AGENT 3: QA VERIFICATION & RUNTIME INTEGRITY TEST SUITE');
  console.log('Verifying saveForm and setSelectOptions / clearForm fixes');
  console.log('='.repeat(75));

  // -----------------------------------------------------------------------
  // SUITE 1: Node.js Syntax Checks
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 1: SYNTAX VALIDATION ---');
  const filesToCheck = ['js/ui.js', 'js/main.js', 'js/events.js'];
  for (const relPath of filesToCheck) {
    try {
      execSync(`node --check ${relPath}`, { cwd: projectRoot, stdio: 'pipe' });
      recordTest('Syntax Check', `node --check ${relPath}`, true, 'Exit code 0');
    } catch (err) {
      recordTest('Syntax Check', `node --check ${relPath}`, false, err.message);
    }
  }

  // -----------------------------------------------------------------------
  // SUITE 2: setSelectOptions Verification
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 2: setSelectOptions FUNCTIONALITY & SAFETY ---');
  let UI;
  try {
    UI = await import('../js/ui.js');
    recordTest('Module Import', 'Import js/ui.js successfully', true);
  } catch (err) {
    recordTest('Module Import', 'Import js/ui.js failed', false, err.message);
    return printFinalSummary();
  }

  const { setSelectOptions } = UI;

  // Subtest 2.1: Mock SELECT element with .options
  try {
    const selectEl = createMockElement('testSelect', 'SELECT');
    const options = ['EUR', 'USD', 'JPY', 'UAH'];
    setSelectOptions(selectEl, options, 'USD');

    const hasOptions = Array.isArray(selectEl.options) && selectEl.options.length === 4;
    const valueSet = selectEl.value === 'USD';
    const htmlPopulated = selectEl.innerHTML.includes('<option value="USD">USD</option>');

    recordTest(
      'setSelectOptions',
      'Select element with .options populates options and sets value',
      hasOptions && valueSet && htmlPopulated,
      `options.length=${selectEl.options?.length}, value=${selectEl.value}`
    );
  } catch (err) {
    recordTest('setSelectOptions', 'Select element with .options failed', false, err.message);
  }

  // Subtest 2.2: Mock INPUT element lacking .options
  try {
    const inputEl = createMockElement('testInput', 'INPUT', { value: '' });
    let threw = false;
    try {
      setSelectOptions(inputEl, ['Air Small Packet', 'EMS', 'DHL'], 'Air Small Packet');
    } catch (e) {
      threw = true;
      throw e;
    }

    const valueHandled = inputEl.value === 'Air Small Packet';
    const noCrash = !threw;

    recordTest(
      'setSelectOptions',
      'Input element lacking .options does not throw and handles value',
      noCrash && valueHandled,
      `threw=${threw}, input.value=${inputEl.value}`
    );
  } catch (err) {
    recordTest('setSelectOptions', 'Input element lacking .options failed', false, err.message);
  }

  // Subtest 2.3: Robustness on null, undefined, and missing ID
  try {
    let nullThrew = false;
    try { setSelectOptions(null, ['A', 'B'], 'A'); } catch (e) { nullThrew = true; }

    let undefThrew = false;
    try { setSelectOptions(undefined, ['A', 'B'], 'A'); } catch (e) { undefThrew = true; }

    let missingIdThrew = false;
    try { setSelectOptions('nonExistentElementId', ['A', 'B'], 'A'); } catch (e) { missingIdThrew = true; }

    recordTest(
      'setSelectOptions',
      'Robustness with null / undefined / non-existent ID',
      !nullThrew && !undefThrew && !missingIdThrew,
      `nullThrew=${nullThrew}, undefThrew=${undefThrew}, missingIdThrew=${missingIdThrew}`
    );
  } catch (err) {
    recordTest('setSelectOptions', 'Null/undefined guard test failed', false, err.message);
  }

  // -----------------------------------------------------------------------
  // SUITE 3: clearForm() Verification with Mocked DOM
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 3: clearForm() DOM SIMULATION & DEFAULTS ---');
  try {
    // Populate the mock DOM with all elements clearForm touches:
    // Notice: sShipMethod and fShipMethod are explicitly INPUT elements (matching index.html)
    createMockElement('sShipMethod', 'INPUT', { value: 'Dirty Old Method' });
    createMockElement('fShipMethod', 'INPUT', { value: 'Dirty Old Method' });

    createMockElement('sRegion', 'SELECT');
    createMockElement('fRegion', 'SELECT');
    createMockElement('sCurrency', 'SELECT');
    createMockElement('fCurrency', 'SELECT');
    createMockElement('wCurrency', 'SELECT');
    createMockElement('sDisplayCurrency', 'SELECT');
    createMockElement('sCountryProfile', 'SELECT');
    createMockElement('sTrackingService', 'INPUT', { value: 'auto' });

    createMockElement('fShippingLabel', 'DIV');
    createMockElement('fDepositLabel', 'DIV');

    const formFieldIds = [
      'fName', 'fOrder', 'fOrderName', 'fStore', 'fShopUrl',
      'fPrice', 'fShipping', 'fDeposit', 'fMaker', 'fDateYear', 'fTags',
      'fTracking', 'fOrderDate', 'fShipDate', 'fScale', 'fJan', 'fSku',
      'fPreorderStart', 'fPreorderEnd', 'fSource', 'fSourceUrl'
    ];

    formFieldIds.forEach(id => {
      createMockElement(id, 'INPUT', { value: `DirtyVal-${id}` });
    });

    createMockElement('fStatus', 'INPUT', { value: 'Получено' });
    createMockElement('fReleaseStatus', 'INPUT', { value: 'released' });
    createMockElement('eurPreview', 'SPAN', { textContent: '€150.00' });
    createMockElement('formTitle', 'DIV', { textContent: 'Old Title', dataset: { i18n: 'old' } });
    createMockElement('fDateMonth', 'INPUT', { value: '12' });
    createMockElement('tagSuggestions', 'DIV', { innerHTML: '<span>old</span>' });
    createMockElement('wishTagSuggestions', 'DIV', { innerHTML: '<span>old</span>' });

    // Call clearForm()
    let clearFormError = null;
    try {
      UI.clearForm();
    } catch (e) {
      clearFormError = e;
    }

    recordTest(
      'clearForm Execution',
      'clearForm() executes without throwing errors',
      clearFormError === null,
      clearFormError ? `Threw: ${clearFormError.message}` : 'No exception'
    );

    // Verify fields were cleared
    const allCleared = formFieldIds.every(id => {
      const el = domRegistry.get(id);
      return el && el.value === '';
    });

    recordTest(
      'clearForm Field Reset',
      'All input fields cleared to empty string',
      allCleared,
      `Checked ${formFieldIds.length} fields`
    );

    // Verify defaults
    const statusVal = domRegistry.get('fStatus')?.value;
    const releaseStatusVal = domRegistry.get('fReleaseStatus')?.value;
    const formTitleKey = domRegistry.get('formTitle')?.dataset?.i18n;
    const eurPreviewVal = domRegistry.get('eurPreview')?.textContent;
    const fShipMethodVal = domRegistry.get('fShipMethod')?.value;
    const fCurrencyVal = domRegistry.get('fCurrency')?.value;
    const fRegionVal = domRegistry.get('fRegion')?.value;

    const defaultsCorrect =
      (statusVal === 'Не оплачено' || statusVal === 'Не получено') &&
      releaseStatusVal === 'unknown' &&
      formTitleKey === 'form.addFigure' &&
      eurPreviewVal === '' &&
      Boolean(fShipMethodVal) &&
      Boolean(fCurrencyVal) &&
      Boolean(fRegionVal);

    recordTest(
      'clearForm Defaults',
      'Proper defaults populated (status, releaseStatus, title, shipMethod, currency, region)',
      defaultsCorrect,
      `fStatus="${statusVal}", fShipMethod="${fShipMethodVal}", fCurrency="${fCurrencyVal}", fRegion="${fRegionVal}"`
    );
  } catch (err) {
    recordTest('clearForm Suite', 'clearForm simulation encountered error', false, err.message);
  }

  // -----------------------------------------------------------------------
  // SUITE 4: saveForm & saveItem Aliasing Verification
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 4: saveForm & saveItem ALIASING ---');
  try {
    const isSaveFormFn = typeof UI.saveForm === 'function';
    recordTest(
      'saveForm Export',
      'UI.saveForm exists and is a function',
      isSaveFormFn,
      `typeof UI.saveForm = ${typeof UI.saveForm}`
    );

    const isWindowSaveFormFn = typeof window.saveForm === 'function';
    recordTest(
      'saveForm Global',
      'window.saveForm exists and is a function',
      isWindowSaveFormFn,
      `typeof window.saveForm = ${typeof window.saveForm}`
    );

    // Verify saveForm delegates to saveItem
    lastAlertMessage = null;
    // With fName empty, saveItem/saveForm will call alert with 'Название обязательно' (or i18n equivalent)
    domRegistry.get('fName').value = '';
    domRegistry.get('fOrder').value = 'ORD-001';

    UI.saveForm();
    const saveFormTriggeredValidation = Boolean(lastAlertMessage);
    const alertMsg1 = lastAlertMessage;

    lastAlertMessage = null;
    UI.saveItem();
    const alertMsg2 = lastAlertMessage;

    const behavesIdentically = saveFormTriggeredValidation && (alertMsg1 === alertMsg2);
    recordTest(
      'saveForm Aliasing',
      'saveForm delegates directly to saveItem behavior',
      behavesIdentically,
      `saveForm alert="${alertMsg1}", saveItem alert="${alertMsg2}"`
    );
  } catch (err) {
    recordTest('saveForm Suite', 'saveForm verification failed', false, err.message);
  }

  // -----------------------------------------------------------------------
  // SUITE 5: Modal Handlers on window Verification
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 5: MODAL HANDLERS ON WINDOW ---');
  const modalHandlers = [
    'editCurrentModalItem',
    'deleteCurrentModalItem',
    'markItemReceived',
    'moveItemPrompt',
    'changeModalImg'
  ];

  for (const handlerName of modalHandlers) {
    const fnOnUI = typeof UI[handlerName] === 'function';
    const fnOnWindow = typeof window[handlerName] === 'function';
    recordTest(
      'Modal Handlers',
      `Handler "${handlerName}" exists on UI and window`,
      fnOnUI && fnOnWindow,
      `UI: ${fnOnUI}, window: ${fnOnWindow}`
    );
  }

  // Test calling modal handlers safely when no modal is open (should not throw)
  try {
    let callError = null;
    try {
      window.changeModalImg(-1);
      window.changeModalImg(1);
      window.editCurrentModalItem();
      window.deleteCurrentModalItem();
      window.moveItemPrompt();
    } catch (e) {
      callError = e;
    }

    recordTest(
      'Modal Handlers Runtime',
      'Modal handlers execute safely without exceptions when idle',
      callError === null,
      callError ? `Threw: ${callError.message}` : 'Safe execution'
    );
  } catch (err) {
    recordTest('Modal Handlers Runtime', 'Runtime execution test failed', false, err.message);
  }

  // Test markItemReceived functionality
  try {
    const { state, appState } = await import('../js/state.js');
    createMockElement('modalOverlay', 'DIV');
    createMockElement('shelfGrid', 'DIV');
    createMockElement('shelfHero', 'DIV');
    createMockElement('shelfStats', 'DIV');
    createMockElement('ordersGrid', 'DIV');
    createMockElement('ordersContainer', 'DIV');
    createMockElement('sidebarTagCloud', 'DIV');
    createMockElement('sidebarStats', 'DIV');
    createMockElement('collectionStats', 'DIV');
    createMockElement('wishlistGrid', 'DIV');
    createMockElement('wishlistBadge', 'SPAN');
    createMockElement('ratesBadge', 'DIV');
    createMockElement('modalClose', 'DIV');
    createMockElement('modalReceive', 'BUTTON');
    createMockElement('modalMove', 'BUTTON');
    createMockElement('modalImgPrev', 'BUTTON');
    createMockElement('modalImgNext', 'BUTTON');
    createMockElement('modalImgCounter', 'SPAN');

    state.items = [
      { id: 'fig-qa-001', name: 'Test QA Figure', status: 'В пути', orderNumber: 'ORD-QA' }
    ];
    appState.modalItemId = 'fig-qa-001';

    let markThrew = false;
    let markError = null;
    try {
      window.markItemReceived();
    } catch (e) {
      markThrew = true;
      markError = e;
    }

    const updatedItem = state.items.find(i => i.id === 'fig-qa-001');
    const wasReceived = updatedItem?.status === 'Получено';

    recordTest(
      'markItemReceived Functionality',
      'markItemReceived updates item status to "Получено"',
      !markThrew && wasReceived,
      `status="${updatedItem?.status}", markThrew=${markThrew}${markError ? ` error=${markError.message}` : ''}`
    );
  } catch (err) {
    recordTest('markItemReceived Functionality', 'Execution error', false, err.message);
  }

  // -----------------------------------------------------------------------
  // SUITE 6: Full Integration with main.js
  // -----------------------------------------------------------------------
  console.log('\n--- SUITE 6: main.js EXPLICIT WINDOW EXPORTS ---');
  try {
    await import('../js/main.js');

    const expectedWindowBindings = [
      'saveForm',
      'saveItem',
      'openForm',
      'closeForm',
      'saveWish',
      'openWishForm',
      'closeWishForm',
      'closeModal',
      'editCurrentModalItem',
      'deleteCurrentModalItem',
      'markItemReceived',
      'moveItemPrompt',
      'changeModalImg',
      'openLightboxFromDetail',
      'syncWithGoogleDrive'
    ];

    let allBound = true;
    const missing = [];
    for (const name of expectedWindowBindings) {
      if (typeof window[name] !== 'function') {
        allBound = false;
        missing.push(name);
      }
    }

    recordTest(
      'main.js Bindings',
      'All inline handler targets are functions on window',
      allBound,
      allBound ? `All ${expectedWindowBindings.length} verified` : `Missing: ${missing.join(', ')}`
    );
  } catch (err) {
    recordTest('main.js Bindings', 'Importing main.js failed', false, err.message);
  }

  printFinalSummary();
}

function printFinalSummary() {
  console.log('\n' + '='.repeat(75));
  console.log('FINAL TEST EXECUTION SUMMARY');
  console.log('='.repeat(75));

  const total = results.length;
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;

  console.log(`TOTAL TESTS : ${total}`);
  console.log(`PASSED      : ${passed}`);
  console.log(`FAILED      : ${failed}`);

  if (failed > 0) {
    console.log('\nFAILED TESTS:');
    results.filter(r => !r.passed).forEach(r => {
      console.log(` - [${r.suite}] ${r.testName}: ${r.details}`);
    });
    console.log('\nOVERALL STATUS: FAIL ❌');
    process.exit(1);
  } else {
    console.log('\nOVERALL STATUS: ALL TESTS PASSED! ✅');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test runner failure:', err);
  process.exit(1);
});
