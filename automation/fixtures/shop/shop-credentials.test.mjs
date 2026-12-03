import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import shop from './shop-credentials.cjs';
import project from '../../../framework/configuration/project.cjs';
import { syntheticProject } from '../../../framework/security/validation-fixture.mjs';

const { requireShopCredentials, validateShopSuiteCredentials } = shop;
const shopModule = 'automation/fixtures/shop/shop-credentials.cjs';
const qa = { QA_USERNAME: 'qa-user@example.invalid', QA_PASSWORD: 'synthetic-qa-password' };
const uat = {
  ENV: 'uat', UAT_USERNAME: 'uat-user@example.invalid', UAT_PASSWORD: 'synthetic-uat-password',
  UAT_REGISTRATION_EMAIL: 'uat-registration@example.invalid', UAT_REGISTRATION_PASSWORD: 'synthetic-registration-password',
};

test('uses the selected credential prefix without cross-environment fallback', () => {
  assert.deepEqual(requireShopCredentials('existing', qa), { email: qa.QA_USERNAME, password: qa.QA_PASSWORD });
  assert.deepEqual(requireShopCredentials('existing', { ...qa, ...uat }), {
    email: uat.UAT_USERNAME, password: uat.UAT_PASSWORD,
  });
  assert.deepEqual(requireShopCredentials('registration', uat), {
    email: uat.UAT_REGISTRATION_EMAIL, password: uat.UAT_REGISTRATION_PASSWORD,
  });
  assert.throws(() => requireShopCredentials('existing', { ...qa, ENV: 'uat' }), /UAT_USERNAME, UAT_PASSWORD/);
});

test('custom profiles get distinct shell-safe prefixes', async () => {
  const targets = project.settings.environments.qa;
  const fixture = syntheticProject({
    environments: { ...project.settings.environments, 'team-preview': targets, team_preview: targets, 'qa-registration': targets },
  });
  mkdirSync(dirname(join(fixture.root, shopModule)), { recursive: true });
  copyFileSync(new URL('./shop-credentials.cjs', import.meta.url), join(fixture.root, shopModule));
  const { default: configured } = await fixture.load('../automation/fixtures/shop/shop-credentials.cjs');
  for (const [ENV, prefix] of [
    ['team-preview', 'TEAM_HPREVIEW'], ['team_preview', 'TEAM_UPREVIEW'], ['qa-registration', 'QA_HREGISTRATION'],
  ]) {
    const env = { ...qa, ENV, [prefix + '_USERNAME']: 'preview@example.invalid', [prefix + '_PASSWORD']: 'synthetic-preview' };
    assert.deepEqual(configured.requireShopCredentials('existing', env), {
      email: env[prefix + '_USERNAME'], password: env[prefix + '_PASSWORD'],
    });
  }
});

test('validates only required keys and reports missing or duplicate accounts without values', () => {
  assert.doesNotThrow(() => validateShopSuiteCredentials('smoke', { ENV: 'uat' }));
  assert.doesNotThrow(() => validateShopSuiteCredentials('sanity', qa));
  for (const suite of ['regression', 'all']) {
    assert.doesNotThrow(() => validateShopSuiteCredentials(suite, uat));
    assert.throws(() => validateShopSuiteCredentials(suite, { ...uat, UAT_REGISTRATION_PASSWORD: '  ' }),
      /Missing Shop credentials.*UAT_REGISTRATION_PASSWORD\./);
  }
  assert.throws(() => validateShopSuiteCredentials('all', { ...qa, ENV: 'uat', UAT_PASSWORD: uat.UAT_PASSWORD }), error => {
    assert.match(error.message, /UAT_USERNAME, UAT_REGISTRATION_EMAIL, UAT_REGISTRATION_PASSWORD/);
    assert.ok(!error.message.includes(uat.UAT_PASSWORD));
    assert.ok(!error.message.includes(qa.QA_USERNAME));
    return true;
  });
  const shared = { ...uat, UAT_REGISTRATION_EMAIL: ` ${uat.UAT_USERNAME.toUpperCase()} ` };
  for (const action of [
    () => validateShopSuiteCredentials('regression', shared), () => requireShopCredentials('registration', shared),
  ]) {
    assert.throws(action, error => {
      assert.match(error.message, /UAT_USERNAME and UAT_REGISTRATION_EMAIL must differ/);
      assert.ok(!error.message.toLowerCase().includes(uat.UAT_USERNAME));
      return true;
    });
  }
});

test('Playwright honours shell precedence and checks only the selected Shop fixture', () => {
  const fixture = syntheticProject({ suitePreflight: shopModule });
  const checkout = new URL('../../../', import.meta.url);
  const files = [
    'playwright.config.ts', 'automation/fixtures/shop/shop.fixture.ts', shopModule,
    'automation/pages/shop/auth.page.ts', 'automation/pages/shop/shop-url.ts',
  ];
  for (const file of files) {
    mkdirSync(dirname(join(fixture.root, file)), { recursive: true });
    copyFileSync(new URL(file, checkout), join(fixture.root, file));
  }
  const specs = join(fixture.root, 'automation', 'tests');
  mkdirSync(specs);
  writeFileSync(join(fixture.root, '.env'), 'ENV=qa\nUAT_USERNAME=file-user@example.invalid\nUAT_PASSWORD=file-password\n');
  writeFileSync(join(specs, 'credentials.spec.ts'), `
import { test as lab } from '@playwright/test';
import { expect, registrationTest, test } from '../fixtures/shop/shop.fixture';
lab('Lab smoke', { tag: '@smoke' }, () => {});
test('Shop existing', ({ shopCredentials }) => {
  expect(shopCredentials).toEqual({ email: 'shell-user@example.invalid', password: 'file-password' });
});
registrationTest.extend({ page: async () => { throw new Error('PAGE_FIXTURE_STARTED'); } })
  ('Shop registration', ({ page }) => { void page; });
`);
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const env = {
    ...process.env, ...qa, ENV: 'uat', QA_TEST_SUITE: '', UAT_USERNAME: 'shell-user@example.invalid',
    UAT_REGISTRATION_EMAIL: '', UAT_REGISTRATION_PASSWORD: '',
  };
  delete env.UAT_PASSWORD;
  const run = (variables, ...flags) => {
    const result = spawnSync(process.execPath, [cli, 'test', '--project=chromium', '--reporter=list', ...flags], {
      cwd: fixture.root, env: variables, encoding: 'utf8', timeout: 30_000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const existing = run(env, '--grep', 'Shop existing');
  assert.equal(existing.status, 0, existing.output);
  assert.match(existing.output, /1 passed/);
  const registration = run(env, '--grep', 'Shop registration');
  assert.equal(registration.status, 1, registration.output);
  assert.match(registration.output, /UAT_REGISTRATION_EMAIL, UAT_REGISTRATION_PASSWORD/);
  assert.doesNotMatch(registration.output, /PAGE_FIXTURE_STARTED|shell-user@example\.invalid|file-password/);
  const blank = { ...env, UAT_USERNAME: '', UAT_PASSWORD: '' };
  const missing = run(blank, '--grep', 'Shop existing');
  assert.equal(missing.status, 1, missing.output);
  assert.match(missing.output, /UAT_USERNAME, UAT_PASSWORD/);
  const discovery = run({ ...blank, QA_TEST_SUITE: 'all' }, '--list');
  assert.equal(discovery.status, 0, discovery.output);
  assert.match(discovery.output, /Total: 3 tests in 1 file/);
  const lab = run(blank, '--grep', '@smoke');
  assert.equal(lab.status, 0, lab.output);
  assert.match(lab.output, /1 passed/);
});
