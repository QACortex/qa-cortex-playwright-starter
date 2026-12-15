import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { browserExecutable, installCommand, skippedTests } from './run-browser-validation.mjs';

const script = fileURLToPath(new URL('./run-browser-validation.mjs', import.meta.url));

test('the browser validation script names every real-browser validation file', () => {
  const scripts = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts;
  const files = scripts['test:validation:browser'].split(' ').slice(2);
  assert.equal(scripts['test:validation:browser'].split(' ').slice(0, 2).join(' '), 'node framework/utilities/run-browser-validation.mjs');
  // Every validation file that reads QA_DASHBOARD_TEST_BROWSER to launch Chromium is included, and each is also in the
  // full suite. Files that only pass the variable to child processes, such as this one, are not real-browser tests.
  // The working tree is scanned directly, so committed and untracked files are treated alike and Git is not required.
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const readers = ['framework', 'automation']
    .flatMap(folder => readdirSync(join(root, folder), { recursive: true }).map(file => `${folder}/${file.replaceAll('\\', '/')}`))
    .filter(file => /\.test\.(?:mjs|cjs)$/.test(file) && !file.split('/').includes('node_modules'))
    // The escaped pattern cannot match its own source text.
    .filter(file => /process\.env\.QA_DASHBOARD_TEST_BROWSER\b/.test(readFileSync(join(root, file), 'utf8')));
  assert.ok(readers.length > 0, 'No real-browser validation file was found.');
  assert.deepEqual([...files].sort(), readers.sort());
  for (const file of files) assert.match(file, /^framework\/(configuration|reporting)\/[a-z-]+\.test\.mjs$/);
  assert.match(scripts['test:validation'], /framework\/configuration\/\*\.test\.mjs framework\/reporting\/\*\.test\.mjs/);
  assert.equal(/QA_DASHBOARD_TEST_BROWSER=|cross-env|\$env:|%[A-Z_]+%/.test(scripts['test:validation:browser']), false);
});

test('a missing Chromium executable fails clearly with the installation command', () => {
  assert.throws(() => browserExecutable({ QA_DASHBOARD_TEST_BROWSER: join(tmpdir(), 'missing-chromium', 'chrome') }),
    new RegExp(`^Error: Real-browser validation needs Chromium: QA_DASHBOARD_TEST_BROWSER points to a missing file\\. Install it with ${installCommand}`));
  const result = spawnSync(process.execPath, [script, 'framework/reporting/history-preview.test.mjs'], {
    cwd: new URL('../../', import.meta.url), encoding: 'utf8',
    env: { ...process.env, QA_DASHBOARD_TEST_BROWSER: join(tmpdir(), 'missing-chromium', 'chrome') } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Real-browser validation needs Chromium: .*npx playwright install chromium/);
  assert.doesNotMatch(result.stderr, /^\s+at /m);
});

test('a skipped browser test fails the browser validation run', () => {
  assert.equal(skippedTests('ok 1 - runs\n    ok 2 - nested # SKIP Set QA_DASHBOARD_TEST_BROWSER\nok 3 - other # TODO\n'), 1);
  const folder = mkdtempSync(join(tmpdir(), 'browser-skip-'));
  try {
    const file = join(folder, 'skipped.test.mjs');
    writeFileSync(file, "import { test } from 'node:test';\ntest('needs a browser', { skip: 'no browser' }, () => {});\n");
    const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8',
      env: { ...process.env, QA_DASHBOARD_TEST_BROWSER: process.execPath } });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /1 validation test\(s\) were skipped\. Real-browser validation requires every selected test to run\./);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
