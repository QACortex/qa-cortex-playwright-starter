import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import project from './project.cjs';
import { syntheticProject } from '../security/validation-fixture.mjs';

const checkout = new URL('../../', import.meta.url);
const suites = {
  critical: { tag: '@priority-high', browsers: ['chromium'], workers: 1 },
  functional: { tag: '@functional', browsers: ['chromium', 'firefox'], workers: 2 },
  e2e: { tag: '@e2e', browsers: ['chromium', 'firefox', 'webkit'], workers: 2 },
  complete: { matchAll: true, browsers: ['chromium', 'firefox', 'webkit'], workers: 2 },
};
const execution = { ...project.settings.execution, suites, defaultSuite: 'complete' };
const qualityGates = { quick: ['critical'], release: ['functional', 'e2e'], failOnFlaky: true, failOnSkipped: true };
const secret = 'PRIVATE-SYNTHETIC-FILTER';
const profile = name => ({
  baseURL: `https://${name}.example.invalid/`,
  targets: { payments: `https://payments-${name}.example.invalid/` },
});

function consumer(overrides = {}) {
  const fixture = syntheticProject({
    execution, qualityGates, publication: undefined, defaultEnvironment: 'sit',
    environments: { sit: profile('sit'), preprod: profile('preprod') },
    applications: {
      banking: { name: 'Banking', testDir: 'automation/tests/banking' },
      payments: { name: 'Payments', testDir: 'automation/tests/payments', target: 'payments' },
    },
    ...overrides,
  });
  for (const file of ['playwright.config.ts', 'package.json']) copyFileSync(new URL(file, checkout), join(fixture.root, file));
  for (const app of ['banking', 'payments']) mkdirSync(join(fixture.root, 'automation/tests', app), { recursive: true });
  writeFileSync(join(fixture.root, 'automation/tests/banking/banking.spec.ts'), `
import { test } from '@playwright/test';
test('critical case', { tag: ['@priority-high', '@e2e'] }, () => {});
test('extended tag case', { tag: '@priority-high-extra' }, () => {});
`);
  writeFileSync(join(fixture.root, 'automation/tests/payments/payments.spec.ts'), `
import { test } from '@playwright/test';
test('functional case', { tag: ['@functional', '@e2e'] }, () => {});
test('untagged case', () => {});
`);
  return fixture;
}

function run(root, args, overrides = {}) {
  const env = { ...process.env, GITHUB_ACTIONS: '', CI: '', ENV: 'sit', QA_TEST_SUITE: '', QA_CORTEX_HOSTED_SUITE: '', ...overrides };
  const npm = process.env.npm_execpath;
  const result = spawnSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, {
    cwd: root, shell: !npm && process.platform === 'win32', env, encoding: 'utf8', timeout: 45_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

function coreHashes(root) {
  const hashes = new Map();
  function visit(folder, prefix = '') {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const absolute = join(folder, entry.name);
      const relative = prefix + entry.name;
      if (entry.isDirectory()) visit(absolute, relative + '/');
      else if (entry.isFile() && !/\.test\.(?:mjs|cjs)$/.test(entry.name)) {
        hashes.set(relative, createHash('sha256').update(readFileSync(absolute)).digest('hex'));
      }
    }
  }
  visit(root);
  return hashes;
}

test('independent consumer config discovers custom suites, defaults and overrides on unmodified framework core', async () => {
  const fixture = consumer();
  const { root } = fixture;
  const baseline = coreHashes(fileURLToPath(new URL('framework/', checkout)));
  const { default: config } = await fixture.load('configuration/project.cjs');
  assert.equal(config.defaultSuite, 'complete');
  assert.equal(config.resolveEnvironment({}).name, 'sit');
  assert.equal(config.applicationBaseURL('payments', { ENV: 'preprod' }), 'https://payments-preprod.example.invalid/');
  assert.throws(() => config.resolveEnvironment({ ENV: 'production' }), /Unsupported ENV value/);
  assert.equal(config.gateStage({ QA_CORTEX_GATE_RUN: 'gate-' + 'a'.repeat(32), QA_CORTEX_GATE_STAGE: 'critical' }).stage, 'critical');
  const discover = (args, overrides) => run(root, [...args, '--list'], overrides);
  for (const [suite, total] of [['critical', 1], ['functional', 2], ['e2e', 6], ['complete', 12]]) {
    const direct = discover(['run', 'test:suite', '--', suite]);
    assert.equal(direct.status, 0, direct.output);
    assert.match(direct.output, new RegExp('Total: ' + total + ' test'));
    if (suite === 'critical') {
      assert.match(direct.output, /critical case/);
      assert.doesNotMatch(direct.output, /extended tag case/);
    }
    if (suite === 'complete') assert.match(direct.output, /untagged case/);
  }
  const defaultRun = discover(['test', '--']);
  assert.equal(defaultRun.status, 0, defaultRun.output);
  assert.match(defaultRun.output, /Total: 12 tests/);
  const fresh = discover(['run', 'test:fresh', '--']);
  assert.equal(fresh.status, 0, fresh.output);
  assert.match(fresh.output, /Total: 12 tests/);
  const override = discover(['run', 'test:suite', '--', 'functional', '--project=webkit', '--workers=3',
    '--app=payments', '--grep=functional'], { ENV: 'preprod' });
  assert.equal(override.status, 0, override.output);
  assert.match(override.output, /\[webkit\].*functional case/);
  assert.match(override.output, /Total: 1 test/);
  for (const args of [['run', 'test:smoke', '--'], ['run', 'test:suite', '--', 'unknown']]) {
    const rejected = discover(args);
    assert.equal(rejected.status, 1, rejected.output);
    assert.match(rejected.output, /npm run test:suite -- <suite>.*critical, functional, e2e, complete/);
  }
  const blocked = discover(['run', 'test:suite', '--', 'critical'], { ENV: 'prod-eu' });
  assert.equal(blocked.status, 1, blocked.output);
  assert.match(blocked.output, /Unsupported ENV value/);
  assert.deepEqual(coreHashes(join(root, 'framework')), baseline);
});

test('a custom suite preserves managed execution metadata and keeps raw filters out of its summary', () => {
  const { root } = consumer();
  const result = run(root, ['run', 'test:suite', '--', 'critical', '--grep=critical.*case', '--app=banking'], { ENV: 'preprod' });
  assert.equal(result.status, 0, result.output);
  const id = result.output.match(/Independent run: (run-\S+)/)[1];
  const summary = JSON.parse(readFileSync(join(root, 'artifacts/runs', id, 'summary.json'), 'utf8'));
  assert.equal(summary.suite, 'critical');
  assert.equal(summary.selectionScope, 'filtered');
  assert.equal(summary.environment, 'preprod');
  assert.equal(summary.application, 'banking');
  assert.deepEqual(summary.browsers, ['chromium']);
  assert.equal(summary.frameworkVersion, project.frameworkVersion.version);
  assert.equal(summary.configurationSchemaVersion, project.configurationSchemaVersion);
  assert.equal(summary.outcome, 'passed');
  assert.ok(!JSON.stringify(summary).includes('critical.*case'));
});

test('explicit selection controls a suite called all and earlier schema 1 configs keep their filters', async () => {
  const modern = consumer({ execution: {
    ...execution, defaultSuite: 'all', suites: { ...suites, all: { ...suites.critical, tag: '@e2e' } },
  } });
  const explicit = await modern.load('configuration/project.cjs');
  assert.ok(explicit.default.resolveSuite('all').grep.test('Spec @e2e @another'));
  assert.equal(explicit.default.resolveSuite('complete').grep, undefined);
  const previous = syntheticProject({ execution: {
    ...project.settings.execution, defaultSuite: undefined,
    suites: Object.fromEntries(Object.entries(project.settings.execution.suites)
      .map(([id, { browsers, workers }]) => [id, { browsers, workers }])),
  } });
  const legacy = (await previous.load('configuration/project.cjs')).default;
  assert.equal(legacy.configurationSchemaVersion, 1);
  assert.equal(legacy.defaultSuite, 'all');
  assert.equal(legacy.resolveSuite('all').grep, undefined);
  assert.ok(legacy.resolveSuite('smoke').grep.test('Spec @smoke-extra'));
});

test('rejects missing or unsafe generic suite definitions and validates gate references', async () => {
  for (const [overrides, expected] of [
    [{ suites: {} }, /at least one configured suite/],
    [{ defaultSuite: 'nonexistent' }, /execution\.defaultSuite/],
    [{ defaultSuite: undefined }, /execution\.defaultSuite/],
    [{ suites: { ...suites, ['../' + secret]: suites.critical, nul: suites.critical } }, /safe lowercase suite ID/],
    [{ suites: { ...suites, critical: { ...suites.critical, tag: '@(' + secret + ')' } } }, /critical\.tag/],
    [{ suites: { ...suites, critical: { ...suites.critical, matchAll: true } } }, /exactly one of tag or matchAll/],
    [{ suites: { ...suites, critical: { ...suites.critical, tag: undefined, matchAll: false } } }, /critical\.matchAll/],
    [{ suites: { ...suites, critical: { browsers: ['chromium'], workers: 1 } } }, /exactly one of tag or matchAll/],
    [{ suites: { ...suites, critical: { ...suites.critical, browsers: ['unsupported'] } } }, /critical\.browsers/],
    [{ suites: { ...suites, critical: { ...suites.critical, workers: 0, [secret]: true } } }, /unknown property/],
  ]) {
    const fixture = consumer({ execution: { ...execution, ...overrides } });
    await assert.rejects(fixture.load('configuration/project.cjs'), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    });
  }
  const gate = consumer({ qualityGates: { ...qualityGates, quick: ['smoke'] } });
  await assert.rejects(gate.load('configuration/project.cjs'), /qualityGates\.quick.*IDs defined in execution\.suites/);
});
