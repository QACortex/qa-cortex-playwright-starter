import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { validationConcurrency } from './run-validation.mjs';

export const installCommand = 'npx playwright install chromium';

// Resolves the Chromium executable for real-browser validation: QA_DASHBOARD_TEST_BROWSER when set,
// otherwise the Chromium build that matches the installed Playwright version.
export function browserExecutable(env = process.env) {
  const executable = env.QA_DASHBOARD_TEST_BROWSER || chromium.executablePath();
  if (!executable || !existsSync(executable)) {
    const source = env.QA_DASHBOARD_TEST_BROWSER ? 'QA_DASHBOARD_TEST_BROWSER points to a missing file' : 'Playwright Chromium is not installed';
    throw new Error(`Real-browser validation needs Chromium: ${source}. Install it with ${installCommand}` +
      (process.platform === 'linux' ? ' --with-deps' : '') + ', or set QA_DASHBOARD_TEST_BROWSER to a Chromium executable.');
  }
  return executable;
}

// Counts skipped tests in a TAP report, so mandatory browser tests can never be skipped silently.
export function skippedTests(tap) {
  return tap.split('\n').filter(line => /^\s*ok \d+ .*# SKIP/.test(line)).length;
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  try {
    if (!files.length) throw new Error('Name the validation test files that contain real-browser tests.');
    const missing = files.filter(file => !existsSync(file));
    if (missing.length) throw new Error('Validation test file not found: ' + missing.join(', ') + '.');
    const executable = browserExecutable();
    console.log(`Real-browser validation uses ${executable}.`);
    const reports = mkdtempSync(join(tmpdir(), 'browser-validation-'));
    try {
      const tap = join(reports, 'results.tap');
      const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${validationConcurrency()}`,
        '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${tap}`, ...files], {
        // Run as a top-level test run even when started from another test run, so the TAP report is written.
        stdio: 'inherit', env: { ...process.env, NODE_TEST_CONTEXT: undefined, QA_DASHBOARD_TEST_BROWSER: executable },
      });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      const skipped = existsSync(tap) ? skippedTests(readFileSync(tap, 'utf8')) : 0;
      if (skipped) {
        console.error(`${skipped} validation test(s) were skipped. Real-browser validation requires every selected test to run.`);
        process.exitCode = 1;
      }
    } finally {
      rmSync(reports, { recursive: true, force: true });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
