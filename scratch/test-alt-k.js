// scratch/test-alt-k.js
// Automated QA Test Suite for Shortcut Replacement to Alt+K & Ctrl+Space
// Figure Tracker - AGENT 3 QA & Syntax Check Specialist

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const testResults = [];

function recordTest(suite, testName, passed, details = '') {
  testResults.push({ suite, testName, passed, details });
  const status = passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] [${suite}] ${testName}${details ? ` -> ${details}` : ''}`);
}

async function runAllTests() {
  console.log('='.repeat(75));
  console.log('AGENT 3: QA VERIFICATION FOR ALT+K & CTRL+SPACE SHORTCUT REPLACEMENT');
  console.log('='.repeat(75));

  // =========================================================================
  // SUITE 1: Syntax Verification via node --check
  // =========================================================================
  const filesToCheck = [
    'js/command-palette.js',
    'js/main.js',
    'js/ui.js'
  ];

  for (const relPath of filesToCheck) {
    const fullPath = path.join(projectRoot, relPath);
    try {
      execSync(`node --check "${fullPath}"`, { stdio: 'pipe' });
      recordTest('Syntax Check', `node --check ${relPath}`, true, 'Exit code 0');
    } catch (err) {
      recordTest('Syntax Check', `node --check ${relPath}`, false, err.stderr?.toString() || err.message);
    }
  }

  // =========================================================================
  // SUITE 2: Static Analysis / Regex Verification in js/command-palette.js
  // =========================================================================
  try {
    const cpPath = path.join(projectRoot, 'js/command-palette.js');
    const cpContent = fs.readFileSync(cpPath, 'utf8');

    // 1. isAltK logic verifies KeyK, k, K, л, Л
    const hasAltKVar = /const\s+isAltK\s*=\s*e\.altKey/m.test(cpContent) || /isAltK/.test(cpContent);
    const hasKeyK = /['"]KeyK['"]/.test(cpContent);
    const hasLowerK = /e\.(?:key|code)\s*===\s*['"]k['"]/.test(cpContent);
    const hasUpperK = /e\.(?:key|code)\s*===\s*['"]K['"]/.test(cpContent);
    const hasCyrillicLowerL = /e\.key\s*===\s*['"]л['"]/.test(cpContent);
    const hasCyrillicUpperL = /e\.key\s*===\s*['"]Л['"]/.test(cpContent);

    recordTest(
      'command-palette.js Analysis',
      'isAltK handles KeyK, k, K, л, Л',
      hasAltKVar && hasKeyK && hasLowerK && hasUpperK && hasCyrillicLowerL && hasCyrillicUpperL,
      `KeyK:${hasKeyK}, k:${hasLowerK}, K:${hasUpperK}, л:${hasCyrillicLowerL}, Л:${hasCyrillicUpperL}`
    );

    // 2. isCtrlSpace handles Space
    const hasCtrlSpace = /const\s+isCtrlSpace\s*=/.test(cpContent);
    const hasSpaceKey = /['"]Space['"]/.test(cpContent) && /['"] ['"]/.test(cpContent);
    recordTest(
      'command-palette.js Analysis',
      'isCtrlSpace handles Space and e.key " "',
      hasCtrlSpace && hasSpaceKey,
      `isCtrlSpace declared: ${hasCtrlSpace}, Space key check: ${hasSpaceKey}`
    );

    // 3. e.preventDefault() and e.stopPropagation() are called on shortcut trigger
    const shortcutBlockMatch = cpContent.match(/if\s*\((?:isAltK\s*\|\|\s*isCtrlSpace|isCtrlSpace\s*\|\|\s*isAltK)\)\s*\{([^}]+)\}/);
    let hasPreventDefault = false;
    let hasStopPropagation = false;
    let hasTogglePalette = false;

    if (shortcutBlockMatch) {
      const blockBody = shortcutBlockMatch[1];
      hasPreventDefault = /e\.preventDefault\(\)/.test(blockBody);
      hasStopPropagation = /e\.stopPropagation\(\)/.test(blockBody);
      hasTogglePalette = /toggleCommandPalette\(\)/.test(blockBody);
    }

    recordTest(
      'command-palette.js Analysis',
      'Shortcut handler calls preventDefault(), stopPropagation(), toggleCommandPalette()',
      hasPreventDefault && hasStopPropagation && hasTogglePalette,
      `preventDefault:${hasPreventDefault}, stopPropagation:${hasStopPropagation}, toggle:${hasTogglePalette}`
    );

    // 4. Ctrl+K no longer activates palette (avoiding browser search interception in Firefox/Floorp)
    const hasCtrlKActivation = /\(e\.ctrlKey[^)]*\)\s*&&\s*\(e\.key\s*===\s*['"]k['"]\s*\|\|\s*e\.key\s*===\s*['"]K['"]\)/.test(cpContent);
    recordTest(
      'command-palette.js Analysis',
      'Ctrl+K no longer activates palette (preventing Firefox/Floorp interception)',
      !hasCtrlKActivation,
      `Ctrl+K activation present: ${hasCtrlKActivation}`
    );

    // 5. Escape handling closes palette
    const escapeBlockMatch = cpContent.match(/if\s*\(e\.key\s*===\s*['"]Escape['"]\)\s*\{([\s\S]*?closeCommandPalette\(\);[\s\S]*?)\}/);
    const hasEscapeClose = escapeBlockMatch !== null && /closeCommandPalette\(\)/.test(escapeBlockMatch[1]);
    const hasEscapePrevent = escapeBlockMatch !== null && /e\.preventDefault\(\)/.test(escapeBlockMatch[1]);
    const hasEscapeStopProp = escapeBlockMatch !== null && /e\.stopPropagation\(\)/.test(escapeBlockMatch[1]);

    recordTest(
      'command-palette.js Analysis',
      'Escape key closes palette with preventDefault() and stopPropagation()',
      hasEscapeClose && hasEscapePrevent && hasEscapeStopProp,
      `closes:${hasEscapeClose}, preventDefault:${hasEscapePrevent}, stopProp:${hasEscapeStopProp}`
    );

  } catch (err) {
    recordTest('command-palette.js Analysis', 'Static code analysis failed', false, err.message);
  }

  // =========================================================================
  // SUITE 3: HTML Verification in index.html
  // =========================================================================
  try {
    const htmlPath = path.join(projectRoot, 'index.html');
    const htmlContent = fs.readFileSync(htmlPath, 'utf8');

    // 1. <kbd> badge contains 'Alt K'
    const kbdBadgeRegex = /<kbd[^>]*>\s*Alt\s+K\s*<\/kbd>/i;
    const hasKbdBadge = kbdBadgeRegex.test(htmlContent);
    recordTest(
      'index.html Verification',
      '<kbd> badge contains "Alt K"',
      hasKbdBadge,
      hasKbdBadge ? 'Found <kbd>Alt K</kbd>' : 'Pattern missing in index.html'
    );

    // 2. placeholder contains 'Alt+K'
    const placeholderRegex = /placeholder="[^"]*Alt\+K[^"]*"/i;
    const hasPlaceholder = placeholderRegex.test(htmlContent);
    recordTest(
      'index.html Verification',
      'Command Palette placeholder contains "Alt+K"',
      hasPlaceholder,
      hasPlaceholder ? 'Found placeholder with Alt+K' : 'Pattern missing in index.html'
    );

    // 3. footer hint contains 'Alt + K для закрытия, Esc для выхода'
    const footerHintText = 'Alt + K для закрытия, Esc для выхода';
    const hasFooterHint = htmlContent.includes(footerHintText);
    recordTest(
      'index.html Verification',
      `Footer hint contains "${footerHintText}"`,
      hasFooterHint,
      hasFooterHint ? 'Found footer hint text' : 'Footer hint text missing in index.html'
    );

  } catch (err) {
    recordTest('index.html Verification', 'Failed verifying index.html', false, err.message);
  }

  // =========================================================================
  // SUITE 4: Interactive Runtime Event Simulation
  // =========================================================================
  try {
    // Setup Mock DOM
    let toggleCalls = 0;
    let closeCalls = 0;

    let overlayVisible = false;
    const overlayMock = {
      id: 'commandPaletteOverlay',
      style: {
        get display() {
          return overlayVisible ? 'flex' : 'none';
        },
        set display(v) {
          overlayVisible = (v !== 'none' && v !== '');
        }
      },
      addEventListener: () => {}
    };

    const inputMock = {
      id: 'commandPaletteInput',
      addEventListener: () => {},
      focus: () => {}
    };

    const listeners = {};
    const mockWindow = {
      addEventListener: (evt, handler, capture) => {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(handler);
      }
    };

    const mockDocument = {
      readyState: 'complete',
      getElementById: (id) => {
        if (id === 'commandPaletteOverlay') return overlayMock;
        if (id === 'commandPaletteInput') return inputMock;
        return null;
      },
      addEventListener: () => {}
    };

    // Extract the keydown handler from js/command-palette.js or simulate using exact logic
    // We can evaluate the handler logic extracted directly from command-palette.js
    const cpPath = path.join(projectRoot, 'js/command-palette.js');
    const cpContent = fs.readFileSync(cpPath, 'utf8');

    // Extract window keydown handler function body
    const keydownMatch = cpContent.match(/window\.addEventListener\('keydown',\s*\((?:e|evt)\)\s*=>\s*\{([\s\S]*?)\},\s*true\);/);
    if (!keydownMatch) {
      throw new Error('Unable to extract keydown listener block from command-palette.js');
    }

    const { isMotionVisible } = await import('../js/animations.js');
    const handlerFn = new Function('e', 'window', 'document', 'toggleCommandPalette', 'closeCommandPalette', 'isMotionVisible', keydownMatch[1]);

    function dispatchKeyEvent(eventData) {
      let prevented = false;
      let stopped = false;
      const eventObj = {
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        code: '',
        key: '',
        keyCode: 0,
        preventDefault: () => { prevented = true; },
        stopPropagation: () => { stopped = true; },
        ...eventData
      };

      handlerFn(
        eventObj,
        mockWindow,
        mockDocument,
        () => { toggleCalls++; },
        () => { closeCalls++; },
        isMotionVisible
      );

      return { prevented, stopped };
    }

    // Test 1: Alt + KeyK
    toggleCalls = 0;
    const resAltKeyK = dispatchKeyEvent({ altKey: true, code: 'KeyK', key: 'k', keyCode: 75 });
    recordTest(
      'Runtime Simulation',
      'Alt + KeyK triggers toggle, preventsDefault and stopsPropagation',
      toggleCalls === 1 && resAltKeyK.prevented && resAltKeyK.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resAltKeyK.prevented}`
    );

    // Test 2: Alt + 'л' (Russian keyboard layout)
    toggleCalls = 0;
    const resAltRuL = dispatchKeyEvent({ altKey: true, code: 'KeyK', key: 'л', keyCode: 75 });
    recordTest(
      'Runtime Simulation',
      'Alt + Russian "л" triggers toggle, preventsDefault and stopsPropagation',
      toggleCalls === 1 && resAltRuL.prevented && resAltRuL.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resAltRuL.prevented}`
    );

    // Test 3: Alt + 'Л' (Russian keyboard layout uppercase)
    toggleCalls = 0;
    const resAltRuUpperL = dispatchKeyEvent({ altKey: true, code: 'KeyK', key: 'Л', keyCode: 75 });
    recordTest(
      'Runtime Simulation',
      'Alt + Russian "Л" (uppercase) triggers toggle, preventsDefault and stopsPropagation',
      toggleCalls === 1 && resAltRuUpperL.prevented && resAltRuUpperL.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resAltRuUpperL.prevented}`
    );

    // Test 4: Ctrl + Space
    toggleCalls = 0;
    const resCtrlSpace = dispatchKeyEvent({ ctrlKey: true, code: 'Space', key: ' ', keyCode: 32 });
    recordTest(
      'Runtime Simulation',
      'Ctrl + Space triggers toggle, preventsDefault and stopsPropagation',
      toggleCalls === 1 && resCtrlSpace.prevented && resCtrlSpace.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resCtrlSpace.prevented}`
    );

    // Test 5: Cmd/Meta + Space
    toggleCalls = 0;
    const resMetaSpace = dispatchKeyEvent({ metaKey: true, code: 'Space', key: ' ', keyCode: 32 });
    recordTest(
      'Runtime Simulation',
      'Cmd/Meta + Space triggers toggle, preventsDefault and stopsPropagation',
      toggleCalls === 1 && resMetaSpace.prevented && resMetaSpace.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resMetaSpace.prevented}`
    );

    // Test 6: Ctrl + K (MUST NOT trigger toggle, MUST NOT prevent default)
    toggleCalls = 0;
    const resCtrlK = dispatchKeyEvent({ ctrlKey: true, code: 'KeyK', key: 'k', keyCode: 75 });
    recordTest(
      'Runtime Simulation',
      'Ctrl + K does NOT trigger toggle and does NOT preventDefault (browser search free)',
      toggleCalls === 0 && !resCtrlK.prevented && !resCtrlK.stopped,
      `toggleCalls:${toggleCalls}, prevented:${resCtrlK.prevented}`
    );

    // Test 7: Escape when overlay is visible -> closes palette
    closeCalls = 0;
    overlayVisible = true;
    const resEscapeOpen = dispatchKeyEvent({ key: 'Escape' });
    recordTest(
      'Runtime Simulation',
      'Escape when overlay is open triggers close, preventsDefault and stopsPropagation',
      closeCalls === 1 && resEscapeOpen.prevented && resEscapeOpen.stopped,
      `closeCalls:${closeCalls}, prevented:${resEscapeOpen.prevented}`
    );

    // Test 8: Escape when overlay is closed -> does nothing
    closeCalls = 0;
    overlayVisible = false;
    const resEscapeClosed = dispatchKeyEvent({ key: 'Escape' });
    recordTest(
      'Runtime Simulation',
      'Escape when overlay is closed does NOT trigger close or preventDefault',
      closeCalls === 0 && !resEscapeClosed.prevented,
      `closeCalls:${closeCalls}, prevented:${resEscapeClosed.prevented}`
    );

  } catch (err) {
    recordTest('Runtime Simulation', 'Runtime event simulation failed', false, err.message);
  }

  // =========================================================================
  // SUITE 5: Regression Verification - scratch/test-power-suite.js
  // =========================================================================
  try {
    const powerSuiteOutput = execSync(`node "${path.join(projectRoot, 'scratch/test-power-suite.js')}"`, { encoding: 'utf8' });
    const isSuccess = powerSuiteOutput.includes('ALL TESTS PASSED!') && !powerSuiteOutput.includes('[FAIL]') && !powerSuiteOutput.includes('FAILURES DETECTED');
    const totalMatch = powerSuiteOutput.match(/TOTAL TESTS:\s*(\d+)\s*\|\s*PASSED:\s*(\d+)/i);
    const details = totalMatch ? `Total: ${totalMatch[1]}, Passed: ${totalMatch[2]}` : 'Completed successfully';

    recordTest(
      'Regression Verification',
      'scratch/test-power-suite.js passes all assertions',
      isSuccess,
      details
    );
  } catch (err) {
    recordTest('Regression Verification', 'scratch/test-power-suite.js failed', false, err.stdout || err.message);
  }

  // =========================================================================
  // SUITE 6: Regression Verification - scratch/test-fixes.js
  // =========================================================================
  try {
    const fixesOutput = execSync(`node "${path.join(projectRoot, 'scratch/test-fixes.js')}"`, { encoding: 'utf8' });
    const isSuccess = fixesOutput.includes('ALL TESTS PASSED!') && !fixesOutput.includes('[FAIL]');
    const totalMatch = fixesOutput.match(/TOTAL TESTS\s*:\s*(\d+)[\s\S]*?PASSED\s*:\s*(\d+)/i);
    const details = totalMatch ? `Total: ${totalMatch[1]}, Passed: ${totalMatch[2]}` : 'Completed successfully';

    recordTest(
      'Regression Verification',
      'scratch/test-fixes.js passes all 21 assertions',
      isSuccess && (totalMatch ? totalMatch[2] === '21' : true),
      details
    );
  } catch (err) {
    recordTest('Regression Verification', 'scratch/test-fixes.js failed', false, err.stdout || err.message);
  }

  // =========================================================================
  // SUMMARY REPORT
  // =========================================================================
  console.log('='.repeat(75));
  console.log('FINAL TEST EXECUTION SUMMARY');
  console.log('='.repeat(75));
  const total = testResults.length;
  const passed = testResults.filter(t => t.passed).length;
  const failed = total - passed;

  console.log(`TOTAL TESTS : ${total}`);
  console.log(`PASSED      : ${passed}`);
  console.log(`FAILED      : ${failed}`);
  console.log(`SUCCESS RATE: ${((passed / total) * 100).toFixed(1)}%`);

  if (failed === 0) {
    console.log('\nOVERALL STATUS: ALL TESTS PASSED! ALL REQUIREMENTS FULLY SATISFIED. \u2705');
  } else {
    console.log('\nOVERALL STATUS: SOME TESTS FAILED. \u274C');
    process.exitCode = 1;
  }
}

runAllTests();
