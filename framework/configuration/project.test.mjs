import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import project from './project.cjs';
import { syntheticProject } from '../security/validation-fixture.mjs';

const secret = 'synthetic-secret-that-must-not-be-printed';

test('aggregates invalid settings and omits secret values and unknown keys', async () => {
  const fixture = syntheticProject({
    name: '',
    brandMark: null,
    repository: 'invalid repository',
    links: [{ label: '', url: 'http://example.invalid/', [secret]: true }],
    environments: { qa: { baseURL: `https://user:${secret}@example.invalid/`, labUrl: 'ftp://example.invalid/' } },
    defaultEnvironment: 'uat',
    publication: { repository: null, environment: 'uat', policy: 'automation/missing.mjs' },
    execution: {
      ...project.settings.execution,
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
      'environments[profile #1]:', 'environments[profile #1].baseURL:', 'environments[profile #1].labBaseURL:',
      'defaultEnvironment:', 'publication.repository:', 'publication.environment:', 'publication.policy:',
      'execution.browsers[1]:', 'execution.workers:', 'execution.timeout:', 'execution.assertionTimeout:',
      'execution.ciRetries:', 'execution.suites.smoke.browsers:', 'execution.suites.smoke.workers:',
      'execution.suites.sanity.browsers[0]:', 'execution.suites.regression:', 'execution.suites.all:',
    ]) assert.ok(error.message.includes(path), path);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});

test('rejects policy paths outside automation and leaves publication optional', async () => {
  const invalid = syntheticProject({ publication: { ...project.settings.publication, policy: '../outside.mjs' } });
  await assert.rejects(invalid.load('configuration/project.cjs'), /publication\.policy: expected an existing .mjs file under automation/);
  const local = syntheticProject({ publication: undefined });
  const { default: configured } = await local.load('configuration/project.cjs');
  assert.equal(configured.policyPath(), null);
});

test('invalid configuration fails both test entry points before loading any spec', () => {
  const fixture = syntheticProject({ execution: { ...project.settings.execution, workers: 0 } });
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

test('invalid runtime selector errors do not include its value', () => {
  assert.throws(() => project.resolveEnvironment({ ENV: secret }), error => {
    assert.match(error.message, /config\/project\.config\.ts: Unsupported ENV value/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});
