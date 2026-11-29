// scratch/test-power-suite.js
// Automated QA Test Suite for Power User Suite & Optical Polish
// figure-tracker-fixed

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const results = [];

function recordTest(suite, testName, passed, details = '') {
  results.push({
    suite,
    testName,
    passed,
    details
  });
  const status = passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] [${suite}] ${testName}${details ? ` -> ${details}` : ''}`);
}

async function runTestSuite() {
  console.log('='.repeat(70));
  console.log('STARTING QA POWER USER SUITE & OPTICAL POLISH VERIFICATION');
  console.log('='.repeat(70));

  // =========================================================================
  // SUITE 1: Module Exports Verification
  // =========================================================================
  try {
    const cpModule = await import('../js/command-palette.js');
    const glareModule = await import('../js/glass-glare.js');

    const expectedCpExports = [
      'initCommandPalette',
      'openCommandPalette',
      'closeCommandPalette',
      'toggleCommandPalette',
      'searchIndex',
      'fuzzyMatch',
      'scoreItem',
      'highlightMatches',
      'getSearchIndex',
      'formatItemPrice',
      'getThumbnailUrl'
    ];

    expectedCpExports.forEach(fnName => {
      const isFn = typeof cpModule[fnName] === 'function';
      recordTest(
        'Command Palette Exports',
        `exports ${fnName}()`,
        isFn,
        `Type: ${typeof cpModule[fnName]}`
      );
    });

    const isGlareFn = typeof glareModule.initGlassGlare === 'function';
    recordTest(
      'Glass Glare Exports',
      'exports initGlassGlare()',
      isGlareFn,
      `Type: ${typeof glareModule.initGlassGlare}`
    );
  } catch (err) {
    recordTest('Module Exports', 'Importing modules failed', false, err.message);
  }

  // =========================================================================
  // SUITE 2: Indexing & Search Capabilities
  // =========================================================================
  try {
    const { state } = await import('../js/state.js');
    const cp = await import('../js/command-palette.js');

    state.items = [
      {
        id: 'fig-sample-001',
        name: 'Hatsune Miku Symphony 2024',
        store: 'AmiAmi',
        tracking: 'EMS998877665JP',
        maker: 'Good Smile Company',
        tags: ['vocaloid', 'scale', 'concert'],
        priceOriginal: 24000,
        currency: 'JPY',
        img: 'https://images.example.com/miku-symphony.jpg'
      },
      {
        id: 'fig-sample-002',
        name: 'Asuka Langley Shikinami Radio Eva V2',
        store: 'Solaris Japan',
        tracking: 'DHL11223344',
        maker: 'Hobby Max',
        tags: ['evangelion', 'radio-eva'],
        priceOriginal: 160,
        currency: 'EUR',
        img: 'https://images.example.com/asuka.jpg'
      }
    ];

    state.wishlist = [
      {
        id: 'wish-sample-001',
        name: 'Rei Ayanami Radio Eva V2',
        store: 'AmiAmi',
        maker: 'Hobby Max',
        notes: 'Monochrome special edition',
        priceOriginal: 165,
        currency: 'EUR',
        img: 'https://images.example.com/rei.jpg'
      }
    ];

    const indexItems = cp.getSearchIndex();

    // Verify collection item indexed
    const mikuItem = indexItems.find(i => i.id === 'fig-sample-001');
    const mikuOk = mikuItem &&
      mikuItem.category === 'Коллекция' &&
      mikuItem.title === 'Hatsune Miku Symphony 2024' &&
      mikuItem.store === 'AmiAmi' &&
      mikuItem.tracking === 'EMS998877665JP' &&
      mikuItem.maker === 'Good Smile Company' &&
      typeof mikuItem.action === 'function';

    recordTest(
      'Search Indexer',
      'Indexes collection items (name, store, tracking, maker, price, action)',
      !!mikuOk,
      mikuItem ? `Indexed with title="${mikuItem.title}", store="${mikuItem.store}", tracking="${mikuItem.tracking}"` : 'Item not found'
    );

    // Verify wishlist item indexed
    const reiItem = indexItems.find(i => i.id === 'wish-sample-001');
    const reiOk = reiItem &&
      reiItem.category === 'Вишлист' &&
      reiItem.title === 'Rei Ayanami Radio Eva V2' &&
      reiItem.store === 'AmiAmi' &&
      reiItem.maker === 'Hobby Max' &&
      typeof reiItem.action === 'function';

    recordTest(
      'Search Indexer',
      'Indexes wishlist items (name, store, maker, action)',
      !!reiOk,
      reiItem ? `Indexed with title="${reiItem.title}", maker="${reiItem.maker}"` : 'Item not found'
    );

    // Verify quick actions indexed
    const actions = indexItems.filter(i => i.category === 'Действие' || i.category === 'Действия' || i.type === 'action');
    const hasAddFigure = actions.some(a => a.title.includes('Добавить') && (a.title.includes('заказ') || a.title.includes('фигурку') || a.keywords?.includes('добавить фигурку')));
    const hasAddWish = actions.some(a => a.title.includes('Добавить') && a.title.includes('вишлист'));
    const hasToggleGlass = actions.some(a => a.title.includes('стиль'));
    const hasExport = actions.some(a => a.title.includes('Экспорт') || a.title.includes('JSON'));

    recordTest(
      'Search Indexer',
      'Indexes quick actions (Add Figure/Order, Add Wish, Toggle Glass, Export JSON)',
      hasAddFigure && hasAddWish && hasToggleGlass && hasExport,
      `Found ${actions.length} action triggers: ${actions.map(a => a.title).join(', ')}`
    );

    // Verify navigation tabs indexed
    const navItems = indexItems.filter(i => i.category === 'Навигация' || i.type === 'navigation');
    recordTest(
      'Search Indexer',
      'Indexes navigation shortcuts (Collection, Wishlist, Gallery, etc.)',
      navItems.length >= 6,
      `Found ${navItems.length} navigation shortcuts`
    );
  } catch (err) {
    recordTest('Search Indexer', 'Indexing verification error', false, err.message);
  }

  // =========================================================================
  // SUITE 3: Fuzzy Matching & Ranking Verification
  // =========================================================================
  try {
    const cp = await import('../js/command-palette.js');

    const exactMatch = cp.fuzzyMatch('Hatsune Miku', 'Hatsune Miku');
    const prefixMatch = cp.fuzzyMatch('Hatsune Miku', 'Hatsune');
    const contiguousSubMatch = cp.fuzzyMatch('Hatsune Miku', 'Miku');
    const disjointMatch = cp.fuzzyMatch('Hatsune Miku', 'HMk');
    const nonMatch = cp.fuzzyMatch('Hatsune Miku', 'Zelda');

    recordTest(
      'Fuzzy Matching & Ranking',
      'Exact match yields highest score',
      exactMatch.matched && exactMatch.score > prefixMatch.score,
      `Exact: ${exactMatch.score} vs Prefix: ${prefixMatch.score}`
    );

    recordTest(
      'Fuzzy Matching & Ranking',
      'Contiguous substring matches rank significantly higher than disjoint fuzzy matches',
      contiguousSubMatch.matched && contiguousSubMatch.score > disjointMatch.score,
      `Contiguous Substring: ${contiguousSubMatch.score} vs Disjoint: ${disjointMatch.score}`
    );

    recordTest(
      'Fuzzy Matching & Ranking',
      'Disjoint fuzzy matches still match query characters in sequence',
      disjointMatch.matched && disjointMatch.score > 0,
      `Disjoint score: ${disjointMatch.score}`
    );

    recordTest(
      'Fuzzy Matching & Ranking',
      'Non-matching string returns matched: false with score 0',
      !nonMatch.matched && nonMatch.score === 0,
      `Non-match score: ${nonMatch.score}`
    );
  } catch (err) {
    recordTest('Fuzzy Matching & Ranking', 'Fuzzy matching test failed', false, err.message);
  }

  // =========================================================================
  // SUITE 4: Highlighting with <mark> & HTML Escaping
  // =========================================================================
  try {
    const cp = await import('../js/command-palette.js');

    const textToHighlight = 'Hatsune Miku 1/7 Scale';
    const highlighted = cp.highlightMatches(textToHighlight, 'Miku');

    const hasMarkTag = highlighted.includes('<mark') && highlighted.includes('Miku</mark>');
    const hasEmeraldStyle = highlighted.includes('bg-emerald-300') || highlighted.includes('<mark');

    recordTest(
      'Matching Highlighting',
      'Highlights query match with <mark> tags',
      hasMarkTag && hasEmeraldStyle,
      `Rendered: "${highlighted}"`
    );

    // Test XSS escaping
    const unsafeText = '<script>alert("xss")</script> & "quotes"';
    const highlightedUnsafe = cp.highlightMatches(unsafeText, 'alert');
    const safeEscaped = !highlightedUnsafe.includes('<script>') &&
                        highlightedUnsafe.includes('&lt;script&gt;') &&
                        highlightedUnsafe.includes('&amp;');

    recordTest(
      'Matching Highlighting',
      'Properly sanitizes and escapes special characters to prevent XSS',
      safeEscaped,
      `Escaped text: "${highlightedUnsafe}"`
    );
  } catch (err) {
    recordTest('Matching Highlighting', 'Highlighting test failed', false, err.message);
  }

  // =========================================================================
  // SUITE 5: HTML Elements in index.html
  // =========================================================================
  try {
    const htmlPath = path.join(projectRoot, 'index.html');
    const htmlContent = fs.readFileSync(htmlPath, 'utf8');

    const requiredHtmlElements = [
      { id: 'commandPaletteOverlay', pattern: /id=["']commandPaletteOverlay["']/ },
      { id: 'commandPaletteInput', pattern: /id=["']commandPaletteInput["']/ },
      { id: 'commandPaletteResults', pattern: /id=["']commandPaletteResults["']/ },
      { id: 'globalSearchInput', pattern: /id=["']globalSearchInput["']/ },
      { id: 'Alt K kbd badge', pattern: /<kbd[^>]*>Alt K<\/kbd>/i }
    ];

    requiredHtmlElements.forEach(item => {
      const exists = item.pattern.test(htmlContent);
      recordTest(
        'HTML Structure Verification',
        `Element ${item.id} exists in index.html`,
        exists,
        exists ? 'Found matching pattern' : 'Pattern not found in index.html'
      );
    });

    // Check existing modals remain intact
    const existingModals = [
      { id: 'modalOverlay', pattern: /id=["']modalOverlay["']/ },
      { id: 'formOverlay', pattern: /id=["']formOverlay["']/ },
      { id: 'wishFormOverlay', pattern: /id=["']wishFormOverlay["']/ }
    ];

    existingModals.forEach(item => {
      const exists = item.pattern.test(htmlContent);
      recordTest(
        'Modal Integrity Verification',
        `Existing modal #${item.id} remains intact`,
        exists,
        exists ? 'Found modal element in index.html' : 'Modal missing!'
      );
    });
  } catch (err) {
    recordTest('HTML Structure Verification', 'Failed reading index.html', false, err.message);
  }

  // =========================================================================
  // SUITE 6: CSS Rules in styles.css
  // =========================================================================
  try {
    const cssPath = path.join(projectRoot, 'styles.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const requiredCssSelectors = [
      { name: '.liquid-glass-card::before specular highlight', pattern: /\.liquid-glass-card::before/ },
      { name: '--mouse-x CSS variable usage', pattern: /var\(--mouse-x/ },
      { name: '--mouse-y CSS variable usage', pattern: /var\(--mouse-y/ },
      { name: '.command-palette-category', pattern: /\.command-palette-category/ },
      { name: '.command-palette-item', pattern: /\.command-palette-item/ },
      { name: '.command-palette-item.active or :hover', pattern: /\.command-palette-item\.active|\.command-palette-item:hover/ },
      { name: '.command-palette-item-icon', pattern: /\.command-palette-item-icon/ },
      { name: '.command-palette-item-title', pattern: /\.command-palette-item-title/ },
      { name: '.command-palette-item-sub', pattern: /\.command-palette-item-sub/ },
      { name: '.command-palette-item-badge', pattern: /\.command-palette-item-badge/ }
    ];

    requiredCssSelectors.forEach(item => {
      const exists = item.pattern.test(cssContent);
      recordTest(
        'CSS Stylesheet Verification',
        `CSS rule ${item.name} exists in styles.css`,
        exists,
        exists ? 'Rule verified' : 'CSS rule missing!'
      );
    });
  } catch (err) {
    recordTest('CSS Stylesheet Verification', 'Failed reading styles.css', false, err.message);
  }

  // =========================================================================
  // SUITE 7: Main.js Integration Verification
  // =========================================================================
  try {
    const mainPath = path.join(projectRoot, 'js', 'main.js');
    const mainContent = fs.readFileSync(mainPath, 'utf8');

    const mainChecks = [
      { name: 'Import command palette', pattern: /import\s*\{[^}]*initCommandPalette[^}]*\}\s*from\s*['"]\.\/command-palette\.js['"]/ },
      { name: 'Import glass glare', pattern: /import\s*\{[^}]*initGlassGlare[^}]*\}\s*from\s*['"]\.\/glass-glare\.js['"]/ },
      { name: 'window.openCommandPalette export', pattern: /window\.openCommandPalette\s*=\s*openCommandPalette/ },
      { name: 'window.closeCommandPalette export', pattern: /window\.closeCommandPalette\s*=\s*closeCommandPalette/ },
      { name: 'window.toggleCommandPalette export', pattern: /window\.toggleCommandPalette\s*=\s*toggleCommandPalette/ },
      { name: 'DOMContentLoaded initCommandPalette call', pattern: /initCommandPalette\(\)/ },
      { name: 'DOMContentLoaded initGlassGlare call', pattern: /initGlassGlare\(\)/ },
      { name: 'Global search trigger binding', pattern: /bindCommandPaletteTriggers|globalSearchInput/ }
    ];

    mainChecks.forEach(check => {
      const exists = check.pattern.test(mainContent);
      recordTest(
        'Main Integration Verification',
        check.name,
        exists,
        exists ? 'Pattern found in js/main.js' : 'Pattern missing from js/main.js'
      );
    });
  } catch (err) {
    recordTest('Main Integration Verification', 'Failed reading js/main.js', false, err.message);
  }

  // =========================================================================
  // SUMMARY REPORT
  // =========================================================================
  console.log('='.repeat(70));
  const total = results.length;
  const passed = results.filter(r => r.passed).length;
  const failed = total - passed;

  console.log(`TOTAL TESTS: ${total} | PASSED: ${passed} | FAILED: ${failed}`);
  console.log(`SUCCESS RATE: ${((passed / total) * 100).toFixed(1)}%`);
  console.log('='.repeat(70));

  if (failed > 0) {
    console.error('FAILURES DETECTED:');
    results.filter(r => !r.passed).forEach(f => {
      console.error(`- [${f.suite}] ${f.testName}: ${f.details}`);
    });
    process.exit(1);
  } else {
    console.log('ALL TESTS PASSED! Quality assurance verification complete.');
    process.exit(0);
  }
}

runTestSuite();
