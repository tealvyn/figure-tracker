// scratch/test-density-engine.js
import assert from 'node:assert';
import fs from 'node:fs';

console.log('======================================================================');
console.log('AGENT 2: INTERFACE DENSITY ENGINE (COMPACT vs COMFORTABLE) TEST SUITE');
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

// Simulated environment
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
  sDensity: { value: 'compact' }
};

globalThis.document = {
  body: mockBody,
  getElementById(id) {
    return elements[id] || null;
  }
};

globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

// Import ui module
const UI = await import('../js/ui.js');
const { state } = await import('../js/state.js');

test('applyUiDensity sets compact mode correctly on document.body and dataset', () => {
  UI.applyUiDensity('compact');
  assert.strictEqual(mockBody.getAttribute('data-density'), 'compact');
  assert.strictEqual(mockBody.dataset.density, 'compact');
  assert.strictEqual(state.settings.density, 'compact');
  assert.strictEqual(elements.sDensity.value, 'compact');
});

test('applyUiDensity sets comfortable mode correctly on document.body and dataset', () => {
  UI.applyUiDensity('comfortable');
  assert.strictEqual(mockBody.getAttribute('data-density'), 'comfortable');
  assert.strictEqual(mockBody.dataset.density, 'comfortable');
  assert.strictEqual(state.settings.density, 'comfortable');
  assert.strictEqual(elements.sDensity.value, 'comfortable');
});

test('applyUiDensity synchronizes #sDensity select element if its value differs', () => {
  elements.sDensity.value = 'compact';
  UI.applyUiDensity('comfortable');
  assert.strictEqual(elements.sDensity.value, 'comfortable');
});

test('applyUiDensity without arguments falls back to state.settings.density', () => {
  state.settings.density = 'comfortable';
  elements.sDensity.value = 'compact';
  UI.applyUiDensity();
  assert.strictEqual(mockBody.getAttribute('data-density'), 'comfortable');
  assert.strictEqual(mockBody.dataset.density, 'comfortable');
  assert.strictEqual(elements.sDensity.value, 'comfortable');
});

test('applyUiDensity handles invalid values by falling back to safe density', () => {
  delete state.settings.density;
  elements.sDensity.value = 'invalid-density';
  UI.applyUiDensity('unknown');
  assert.strictEqual(mockBody.getAttribute('data-density'), 'compact');
  assert.strictEqual(mockBody.dataset.density, 'compact');
  assert.strictEqual(state.settings.density, 'compact');
});

test('applyUiDensity is safe when document is undefined', () => {
  const origDoc = globalThis.document;
  delete globalThis.document;
  try {
    const res = UI.applyUiDensity('compact');
    assert.strictEqual(res, 'compact');
  } finally {
    globalThis.document = origDoc;
  }
});

// CSS verification
const css = fs.readFileSync('styles.css', 'utf8');

const spatial = fs.readFileSync('spatial.css', 'utf8');

test('Dock hit area remains 46px in either density', () => {
  assert.match(spatial, /--dock-hit: 46px/);
  assert.doesNotMatch(spatial, /body\[data-density[^}]+--dock-hit:/);
});

test('Order grid reads layout tokens for compact and comfortable density', () => {
  assert.match(spatial, /--catalog-min: 225px;[\s\n]*--catalog-gap: 16px/);
  assert.match(spatial, /body\[data-density="comfortable"\][^}]+--catalog-min: 270px;\s*--catalog-gap: 22px/);
  assert.match(spatial, /\.orders-grid\s*\{[^}]+minmax\(min\(100%, var\(--catalog-min\)\), 1fr\)[^}]+gap: var\(--catalog-gap\)/);
});

test('styles.css contains compact .stat and .stat-val rules', () => {
  assert.match(css, /body\[data-density="compact"\]\s+\.stat\s*\{[^}]*padding:\s*10px\s+12px\s*!important/);
  assert.match(css, /body\[data-density="compact"\]\s+\.stat-val\s*\{[^}]*font-size:\s*19px\s*!important/);
});

test('styles.css contains compact .wish-grid and .shelf-grid rules', () => {
  assert.match(css, /body\[data-density="compact"\]\s+\.wish-grid[^{]*\{[^}]*minmax\(145px,\s*1fr\)/);
  assert.match(css, /body\[data-density="compact"\]\s+\.shelf-grid[^{]*\{[^}]*gap:\s*10px\s*!important/);
});

test('styles.css contains compact cards padding 8px rules', () => {
  assert.match(css, /body\[data-density="compact"\]\s+\.order-grid-card[^{]*\{[^}]*padding:\s*8px\s*!important/);
  assert.match(css, /body\[data-density="compact"\]\s+\.wish-card[^{]*\{[^}]*padding:\s*8px\s*!important/);
  assert.match(css, /body\[data-density="compact"\]\s+\.figure-card[^{]*\{[^}]*padding:\s*8px\s*!important/);
});

test('styles.css contains comfortable .stat and .stat-val rules', () => {
  assert.match(css, /body\[data-density="comfortable"\]\s+\.stat\s*\{[^}]*padding:\s*16px\s*!important/);
  assert.match(css, /body\[data-density="comfortable"\]\s+\.stat-val\s*\{[^}]*font-size:\s*28px\s*!important/);
});

test('styles.css contains comfortable .wish-grid and .shelf-grid rules', () => {
  assert.match(css, /body\[data-density="comfortable"\]\s+\.wish-grid[^{]*\{[^}]*minmax\(200px,\s*1fr\)/);
  assert.match(css, /body\[data-density="comfortable"\]\s+\.shelf-grid[^{]*\{[^}]*gap:\s*18px\s*!important/);
});

test('styles.css contains comfortable cards padding 16px rules', () => {
  assert.match(css, /body\[data-density="comfortable"\]\s+\.order-grid-card[^{]*\{[^}]*padding:\s*16px\s*!important/);
  assert.match(css, /body\[data-density="comfortable"\]\s+\.wish-card[^{]*\{[^}]*padding:\s*16px\s*!important/);
  assert.match(css, /body\[data-density="comfortable"\]\s+\.figure-card[^{]*\{[^}]*padding:\s*16px\s*!important/);
});

console.log('======================================================================');
console.log(`TOTAL TESTS: ${totalCount} | PASSED: ${passedCount} | FAILED: ${totalCount - passedCount}`);
if (passedCount === totalCount) {
  console.log('STATUS: ALL TESTS PASSED! ✅');
} else {
  console.error('STATUS: SOME TESTS FAILED! ❌');
  process.exit(1);
}
console.log('======================================================================');
