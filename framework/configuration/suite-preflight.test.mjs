import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject } from '../security/validation-fixture.mjs';

const path = 'automation/preflight.cjs';
const secret = 'synthetic-credential-must-not-appear';

function consumer(source, configured = true) {
  const fixture = syntheticProject({ suitePreflight: configured ? path : undefined, publication: undefined });
  if (source !== undefined) writeFileSync(join(fixture.root, path), source);
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
  mkdirSync(join(fixture.root, 'automation/tests'));
  writeFileSync(join(fixture.root, 'automation/tests/consumer.spec.ts'), `
import { expect, test } from '@playwright/test';
test('generic consumer', { tag: '@smoke' }, ({ baseURL }) => {
  expect(baseURL).toBe('https://qa.example.invalid/');
});`);
  return fixture;
}

function run(fixture, token, ...args) {
  const result = spawnSync(process.execPath,
    ['framework/configuration/test-suite.cjs', 'smoke', '--reporter=list', ...args], {
      cwd: fixture.root, env: { ...process.env, ENV: 'qa', ACCOUNT_TOKEN: token },
      encoding: 'utf8', timeout: 30_000,
    });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

test('a single-application consumer with only baseURL can discover and execute without a preflight', async () => {
  const fixture = consumer(undefined, false);
  const { default: project } = await fixture.load('configuration/project.cjs');
  assert.deepEqual(project.resolveEnvironment({}), { name: 'qa', baseURL: 'https://qa.example.invalid/' });
  for (const [args, expected] of [[['--list'], /Total: 1 test/], [[], /1 passed/]]) {
    const result = run(fixture, '', ...args);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, expected);
  }
});

test('named execution enforces consumer preflight while discovery stays credential-free', () => {
  const fixture = consumer(`
exports.validate = (suite, env) => {
  if (suite !== 'smoke' || env.ACCOUNT_TOKEN !== 'accepted') throw new Error(env.ACCOUNT_TOKEN);
};`);
  const listing = run(fixture, '', '--list');
  assert.equal(listing.status, 0, listing.output);
  assert.match(listing.output, /Total: 1 test/);
  const passing = run(fixture, 'accepted');
  assert.equal(passing.status, 0, passing.output);
  assert.match(passing.output, /1 passed/);
  const failed = run(fixture, secret);
  assert.equal(failed.status, 1);
  assert.match(failed.output, /Credential validation failed for smoke/);
  assert.ok(!failed.output.includes(secret));
  assert.doesNotMatch(failed.output, /Running 1 test/);
});

test('missing, malformed and throwing preflight modules fail safely before discovery', () => {
  for (const source of [undefined, 'module.exports = {}', 'exports.validate = async () => {}',
    `throw new Error('${secret}')`]) {
    const result = run(consumer(source), secret, '--list');
    assert.equal(result.status, 1);
    assert.match(result.output, /config\/project\.config\.ts:.*suitePreflight|config\/project\.config\.ts:\s*\n- suitePreflight/);
    assert.ok(!result.output.includes(secret));
    assert.doesNotMatch(result.output, /Total:/);
  }
});
