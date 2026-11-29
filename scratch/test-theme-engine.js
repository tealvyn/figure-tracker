// scratch/test-theme-engine.js
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('======================================================================');
console.log('AGENT 1: THEME ENGINE (DARK / LIGHT / AUTO) VERIFICATION SUITE');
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

// Setup simulated browser environment for unit testing
const listeners = [];
let prefersDark = true;

const mockMediaQuery = {
  get matches() {
    return prefersDark;
  },
  addEventListener: (event, cb) => {
    listeners.push(cb);
  },
  removeEventListener: (event, cb) => {
    const idx = listeners.indexOf(cb);
    if (idx >= 0) listeners.splice(idx, 1);
  }
};

const mockBody = {
  attributes: {},
  dataset: {},
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  },
  getAttribute(name) {
    return this.attributes[name];
  }
};

const elements = {
  sTheme: { value: 'dark' },
  themeToggle: {
    textContent: '',
    classes: new Set(),
    classList: {
      toggle(cls, state) {
        if (state) mockBody; elements.themeToggle.classes.add(cls);
        if (!state) elements.themeToggle.classes.delete(cls);
      }
    }
  }
};

global.localStorage = {
  _data: {},
  getItem(k) { return this._data[k] ?? null; },
  setItem(k, v) { this._data[k] = String(v); },
  removeItem(k) { delete this._data[k]; }
};

global.window = {
  localStorage: global.localStorage,
  matchMedia: (query) => {
    if (query === '(prefers-color-scheme: dark)') return mockMediaQuery;
    return { matches: false, addEventListener: () => {} };
  }
};

global.document = {
  body: mockBody,
  getElementById: (id) => elements[id] || null
};

// Import modules
const { state } = await import('../js/state.js');
const UI = await import('../js/ui.js');

test('applyUiTheme sets dark theme correctly', () => {
  UI.applyUiTheme('dark');
  assert.strictEqual(state.settings.theme, 'dark');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'dark');
  assert.strictEqual(mockBody.dataset.theme, 'dark');
  assert.strictEqual(elements.sTheme.value, 'dark');
});

test('applyUiTheme sets light theme correctly', () => {
  UI.applyUiTheme('light');
  assert.strictEqual(state.settings.theme, 'light');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'light');
  assert.strictEqual(mockBody.dataset.theme, 'light');
  assert.strictEqual(elements.sTheme.value, 'light');
});

test('applyUiTheme sets auto theme and resolves to prefers-color-scheme', () => {
  prefersDark = true;
  UI.applyUiTheme('auto');
  assert.strictEqual(state.settings.theme, 'auto');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'dark');
  assert.strictEqual(mockBody.dataset.theme, 'dark');

  prefersDark = false;
  UI.applyUiTheme('auto');
  assert.strictEqual(state.settings.theme, 'auto');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'light');
  assert.strictEqual(mockBody.dataset.theme, 'light');
});

test('System theme change listener dynamically updates body[data-theme] when theme is auto', () => {
  UI.applyUiTheme('auto');
  prefersDark = true;
  assert.ok(listeners.length > 0, 'matchMedia listener should be registered');
  
  // Simulate system switching to dark
  listeners.forEach(cb => cb({ matches: true }));
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'dark');
  assert.strictEqual(mockBody.dataset.theme, 'dark');

  // Simulate system switching to light
  listeners.forEach(cb => cb({ matches: false }));
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'light');
  assert.strictEqual(mockBody.dataset.theme, 'light');

  // When theme is explicitly 'dark', system switch does not override
  UI.applyUiTheme('dark');
  listeners.forEach(cb => cb({ matches: false }));
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'dark');
  assert.strictEqual(mockBody.dataset.theme, 'dark');
});

test('toggleTheme cycles between light and dark', () => {
  UI.applyUiTheme('light');
  UI.toggleTheme();
  assert.strictEqual(state.settings.theme, 'dark');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'dark');

  UI.toggleTheme();
  assert.strictEqual(state.settings.theme, 'light');
  assert.strictEqual(mockBody.getAttribute('data-theme'), 'light');
});

test('applyUiTheme is safe without DOM', () => {
  const origDoc = global.document;
  try {
    global.document = undefined;
    assert.doesNotThrow(() => {
      UI.applyUiTheme('dark');
    });
  } finally {
    global.document = origDoc;
  }
});

// Verify CSS Rules
const cssContent = fs.readFileSync(path.resolve('styles.css'), 'utf-8');

test('styles.css contains body[data-theme="dark"] variables', () => {
  assert.ok(cssContent.includes('body[data-theme="dark"]'), 'Missing body[data-theme="dark"]');
  assert.ok(cssContent.includes('--text: #f1f5f9;'), 'Missing --text override');
  assert.ok(cssContent.includes('--muted: #94a3b8;'), 'Missing --muted override');
  assert.ok(cssContent.includes('--line: rgba(255, 255, 255, 0.14);'), 'Missing --line override');
  assert.ok(cssContent.includes('--glass-surface: linear-gradient(135deg, rgba(15, 23, 42, 0.78) 0%, rgba(15, 23, 42, 0.58) 100%);'), 'Missing --glass-surface override');
  assert.ok(cssContent.includes('--glass-card: linear-gradient(135deg, rgba(30, 41, 59, 0.65) 0%, rgba(15, 23, 42, 0.42) 100%);'), 'Missing --glass-card override');
  assert.ok(cssContent.includes('--glass-border: rgba(255, 255, 255, 0.16);'), 'Missing --glass-border override');
  assert.ok(cssContent.includes('--glass-inner-shadow: inset 0 1px 1px 0 rgba(255, 255, 255, 0.15);'), 'Missing --glass-inner-shadow override');
});

test('styles.css contains body[data-theme="dark"][data-glass="clear"] variables', () => {
  assert.ok(cssContent.includes('body[data-theme="dark"][data-glass="clear"]'), 'Missing body[data-theme="dark"][data-glass="clear"]');
  assert.ok(cssContent.includes('--glass-surface: linear-gradient(135deg, rgba(15, 23, 42, 0.38) 0%, rgba(15, 23, 42, 0.18) 100%);'), 'Missing clear --glass-surface');
  assert.ok(cssContent.includes('--glass-card: linear-gradient(135deg, rgba(30, 41, 59, 0.35) 0%, rgba(15, 23, 42, 0.16) 100%);'), 'Missing clear --glass-card');
});

test('styles.css contains primary text and heading overrides for dark theme', () => {
  const headingsRegex = /body\[data-theme="dark"\]\s+h1[\s\S]*?\.stat-val[\s\S]*?\.order-name[\s\S]*?\.wish-name[\s\S]*?\.figure-name[\s\S]*?\.month-name[\s\S]*?\.text-slate-900[\s\S]*?color:\s*#f8fafc\s*!important/i;
  assert.ok(headingsRegex.test(cssContent), 'Headings and primary text should be #f8fafc !important');
});

test('styles.css contains secondary text overrides for dark theme', () => {
  const secondaryRegex = /body\[data-theme="dark"\]\s+\.stat-label[\s\S]*?\.stat-sub[\s\S]*?\.order-meta[\s\S]*?\.text-slate-600[\s\S]*?\.text-slate-500[\s\S]*?color:\s*#94a3b8\s*!important/i;
  assert.ok(secondaryRegex.test(cssContent), 'Secondary text should be #94a3b8 !important');
});

test('styles.css contains inputs, buttons, chips and modal boxes overrides for dark theme', () => {
  const inputsRegex = /body\[data-theme="dark"\]\s+input[\s\S]*?select[\s\S]*?textarea[\s\S]*?\.btn[\s\S]*?\.chip[\s\S]*?\.tag-chip[\s\S]*?\.modal-box[\s\S]*?\.form-panel[\s\S]*?\.product-detail-modal[\s\S]*?\.entity-detail-modal[\s\S]*?\.product-detail-row[\s\S]*?\.entity-note-form[\s\S]*?background:\s*rgba\(30,\s*41,\s*59,\s*0\.75\)\s*!important/i;
  assert.ok(inputsRegex.test(cssContent), 'Inputs, buttons and modals should have dark glass background');
  assert.ok(cssContent.includes('1px solid rgba(255, 255, 255, 0.16) !important'), 'Should have thin border');
});

test('Dock has themed ink, a selected state, and a fallback fill', () => {
  const spatial = fs.readFileSync(path.resolve('spatial.css'), 'utf-8');
  assert.match(spatial, /body\[data-theme="dark"\]\s*\{[^}]+--dock-ink: #c2cfde;[^}]+--dock-selected: #edfff8;/);
  assert.match(spatial, /\.nav-dock :is\(\.nav-tab, \.dock-more\)\.active\s*\{[^}]+var\(--dock-selected\)/);
  assert.match(spatial, /\.nav-dock:not\(\[data-nav-indicator\]\)[^}]+background:/);
  const motionCss = fs.readFileSync(path.resolve('animations.css'), 'utf-8');
  assert.match(motionCss, /body\[data-theme="dark"\]\s+#liquidNavIndicator\s*\{[^}]*background:/);
});

console.log('======================================================================');
console.log(`TOTAL TESTS: ${totalCount} | PASSED: ${passedCount} | FAILED: ${totalCount - passedCount}`);
console.log(`STATUS: ${passedCount === totalCount ? 'ALL TESTS PASSED! ✅' : 'FAILURES DETECTED! ❌'}`);
console.log('======================================================================');

if (passedCount !== totalCount) {
  process.exit(1);
}
