import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject, syntheticSettings } from '../security/validation-fixture.mjs';
import { chromium } from '@playwright/test';

const secret = 'synthetic-secret-that-must-not-be-printed';

test('aggregates invalid settings and omits secret values and unknown keys', async () => {
  const fixture = syntheticProject({
    name: '',
    brandMark: null,
    repository: 'invalid repository',
    links: [{ label: '', url: 17, [secret]: true }],
    environments: { qa: { baseURL: `https://user:${secret}@example.invalid/`, extra: true, targets: { [secret + '!']: 'ftp://example.invalid/' } } },
    defaultEnvironment: 'uat',
    publication: { repository: null, environment: 'uat', policy: 'automation/missing.mjs' },
    execution: {
      ...syntheticSettings.execution,
      browsers: ['chromium', secret],
      workers: 0,
      timeout: 1.5,
      assertionTimeout: '5000',
      ciRetries: -1,
      suites: { smoke: { browsers: [], workers: 0 }, sanity: { browsers: ['firefox'], workers: 1 } },
    },
  });
  await assert.rejects(fixture.load('configuration/project.cjs'), error => {
    assert.match(error.message, /^Invalid configuration in config\/project\.config\.ts:/);
    for (const path of [
      'name:', 'brandMark:', 'repository:', 'links[0]:', 'links[0].label:', 'links[0].url:',
      'environments[profile #1]:', 'environments[profile #1].baseURL:', 'environments[profile #1].targets[target #1] name:', 'environments[profile #1].targets[target #1]:',
      'defaultEnvironment:', 'publication.repository:', 'publication.environment:', 'publication.policy:',
      'execution.browsers[1]:', 'execution.workers:', 'execution.timeout:', 'execution.assertionTimeout:',
      'execution.ciRetries:', 'execution.suites.smoke.browsers:', 'execution.suites.smoke.workers:',
      'execution.suites.sanity.browsers[0]:', 'execution.defaultSuite:', 'qualityGates.gates.release:',
    ]) assert.ok(error.message.includes(path), path);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});

test('rejects policy paths outside automation and leaves publication optional', async () => {
  const invalid = syntheticProject({ publication: { ...syntheticSettings.publication, policy: '../outside.mjs' } });
  await assert.rejects(invalid.load('configuration/project.cjs'), /publication\.policy: expected an existing .mjs file under automation/);
  const local = syntheticProject({ publication: undefined });
  const { default: configured } = await local.load('configuration/project.cjs');
  assert.equal(configured.policyPath(), null);
});

test('invalid configuration fails both test entry points before loading any spec', () => {
  const fixture = syntheticProject({ execution: { ...syntheticSettings.execution, workers: 0 } });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
  const spec = join(fixture.root, 'automation', 'tests');
  // Use a sentinel to detect even discovery or evaluation of test files.
  const marker = 'SYNTHETIC_SPEC_WAS_LOADED';
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const configPath = join(fixture.root, 'playwright.config.ts');
  // The production runner discovers automation/tests, so put the sentinel there.
  mkdirSync(spec);
  writeFileSync(join(spec, 'sentinel.spec.ts'), `throw new Error('${marker}');`);
  for (const argv of [[cli, 'test', '--config', configPath], ['framework/configuration/test-suite.cjs', 'smoke']]) {
    const result = spawnSync(process.execPath, argv, { cwd: fixture.root, encoding: 'utf8', timeout: 30_000 });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /execution\.workers: expected a positive integer/);
    assert.ok(!output.includes(marker), output);
  }
});

test('invalid runtime selector errors do not include its value', async () => {
  const { default: configured } = await syntheticProject().load('configuration/project.cjs');
  assert.throws(() => configured.resolveEnvironment({ ENV: secret }), error => {
    assert.match(error.message, /config\/project\.config\.ts: Unsupported ENV value/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});

test('rejects invalid Playwright option values at configuration load', async () => {
  const fixture = syntheticProject({
    execution: { ...syntheticSettings.execution, fullyParallel: 'true', timeout: 0, assertionTimeout: 0, localRetries: -1 },
    browser: { headless: 1, testIdAttribute: ' ', actionTimeout: -1, navigationTimeout: 0.5 },
    evidence: { screenshot: 'retain-on-failure', video: 'only-on-failure', trace: { mode: 'on' } },
  });
  await assert.rejects(fixture.load('configuration/project.cjs'), error => {
    for (const path of [
      'execution.fullyParallel', 'execution.timeout', 'execution.assertionTimeout', 'execution.localRetries',
      'browser.headless', 'browser.testIdAttribute', 'browser.actionTimeout',
      'browser.navigationTimeout', 'evidence.screenshot', 'evidence.video', 'evidence.trace',
    ]) assert.ok(error.message.includes(path + ':'), path);
    return true;
  });
});

test('resolves the starter timeout budgets, retry counts and failure evidence modes from an explicit fixture', async () => {
  const { default: configured } = await syntheticProject().load('configuration/project.cjs');
  const { execution, browser, evidence } = configured.settings;
  assert.equal(execution.timeout, 30_000);
  assert.equal(execution.assertionTimeout, 5_000);
  assert.equal(browser.actionTimeout, 10_000);
  assert.equal(browser.navigationTimeout, 30_000);
  assert.equal(execution.localRetries, 0);
  assert.equal(execution.ciRetries, 2);
  assert.deepEqual(evidence, { screenshot: 'only-on-failure', video: 'retain-on-failure', trace: 'retain-on-failure' });
});

test('passes consumer Playwright options through to a resolved browser project', () => {
  const browser = { headless: false, testIdAttribute: 'data-qa', actionTimeout: 1_000, navigationTimeout: 2_000 };
  const evidence = { screenshot: 'on-first-failure', video: 'off', trace: 'on-first-retry' };
  const fixture = syntheticProject({
    execution: { ...syntheticSettings.execution, fullyParallel: false },
    browser,
    evidence,
  });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
  const spec = join(fixture.root, 'automation', 'tests');
  mkdirSync(spec);
  writeFileSync(join(spec, 'synthetic.spec.ts'), "import { test } from '@playwright/test'; test('no browser required', () => {});");
  const reporter = join(fixture.root, 'probe.cjs');
  writeFileSync(reporter, `module.exports = class {
    onBegin(config) {
      const chromium = config.projects.find(project => project.name === 'chromium');
      console.log('PROBE ' + JSON.stringify({ fullyParallel: config.fullyParallel, use: chromium.use }));
    }
  };`);
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const result = spawnSync(process.execPath, [cli, 'test', '--project=chromium', '--reporter=./probe.cjs'], {
    cwd: fixture.root, encoding: 'utf8', timeout: 30_000, env: { ...process.env, ENV: 'uat', CI: '' },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const line = result.stdout.split(/\r?\n/).find(line => line.startsWith('PROBE '));
  assert.ok(line, result.stdout);
  const resolved = JSON.parse(line.slice('PROBE '.length));
  assert.equal(resolved.fullyParallel, false);
  for (const [key, value] of Object.entries({ ...browser, ...evidence })) assert.equal(resolved.use[key], value, key);
  assert.equal(resolved.use.baseURL, 'https://uat.example.invalid/');
});

test('getByTestId uses the consumer attribute or the data-testid default', {
  skip: !existsSync(process.env.QA_DASHBOARD_TEST_BROWSER || chromium.executablePath()),
}, () => {
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const executable = process.env.QA_DASHBOARD_TEST_BROWSER;
  for (const setting of ['data-qa', undefined]) {
    const fixture = syntheticProject({ browser: { ...syntheticSettings.browser, testIdAttribute: setting } });
    copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
    const spec = join(fixture.root, 'automation', 'tests');
    mkdirSync(spec);
    writeFileSync(join(spec, 'locator.spec.ts'), `
      import { test, expect } from '@playwright/test';
      ${executable ? 'test.use({ launchOptions: { executablePath: ' + JSON.stringify(executable) + ' } });' : ''}
      test('resolves the configured attribute', async ({ page }) => {
        await page.setContent('<button ${setting ?? 'data-testid'}="confirm">Confirm</button>');
        await expect(page.getByTestId('confirm')).toHaveText('Confirm');
      });
    `);
    const result = spawnSync(process.execPath, [cli, 'test', '--project=chromium', '--reporter=list'], {
      cwd: fixture.root, encoding: 'utf8', timeout: 90_000, env: { ...process.env, ENV: 'uat', CI: '' },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
