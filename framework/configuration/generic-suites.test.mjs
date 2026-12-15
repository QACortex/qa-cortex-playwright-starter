import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { syntheticProject, syntheticSettings } from '../security/validation-fixture.mjs';
import { loadFrameworkVersion } from '../utilities/version.mjs';

const checkout = new URL('../../', import.meta.url);
const suites = {
  critical: { tag: '@priority-high', browsers: ['chromium'], workers: 1 },
  functional: { tag: '@functional', browsers: ['chromium', 'firefox'], workers: 2 },
  e2e: { tag: '@e2e', browsers: ['chromium', 'firefox', 'webkit'], workers: 2 },
  complete: { matchAll: true, browsers: ['chromium', 'firefox', 'webkit'], workers: 2 },
};
const execution = { ...syntheticSettings.execution, suites, defaultSuite: 'complete' };
const qualityGates = {
  gates: { deployment: ['critical', 'functional'], certification: ['critical', 'functional', 'e2e'] },
  failOnFlaky: true, failOnSkipped: true,
};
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
  for (const file of ['playwright.config.ts', 'package.json', '.nvmrc']) copyFileSync(new URL(file, checkout), join(fixture.root, file));
  for (const app of ['banking', 'payments']) mkdirSync(join(fixture.root, 'automation/tests', app), { recursive: true });
  writeFileSync(join(fixture.root, 'automation/tests/banking/banking.spec.ts'), `
import { test } from '@playwright/test';
test('critical case', { tag: ['@priority-high', '@e2e'] }, () => {
  if (process.env.SYNTHETIC_TEST_FAILURE) throw new Error('Synthetic test failure.');
});
test('extended tag case', { tag: '@priority-high-extra' }, () => {});
`);
  writeFileSync(join(fixture.root, 'automation/tests/payments/payments.spec.ts'), `
import { test } from '@playwright/test';
test('functional case', { tag: ['@functional', '@e2e'] }, () => {});
test('untagged case', () => {});
`);
  return fixture;
}

// A gate runs every stage and generates each stage's reports, so it receives the same budget as the gate validation in
// quality-gate.test.mjs. Under the validation runner's concurrent load a two-stage gate can take over 45 seconds.
const gateTimeout = 120_000;

function run(root, args, overrides = {}, timeout = 45_000) {
  const env = { ...process.env, GITHUB_ACTIONS: '', CI: '', ENV: 'sit', QA_TEST_SUITE: '', QA_CORTEX_HOSTED_SUITE: '', ...overrides };
  const npm = process.env.npm_execpath;
  const result = spawnSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, {
    cwd: root, shell: !npm && process.platform === 'win32', env, encoding: 'utf8', timeout,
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

test('the shared validation fixture uses its own baseline inside a consumer without gates', async () => {
  const outer = consumer({ qualityGates: undefined });
  const { syntheticProject: createFixture } = await outer.load('security/validation-fixture.mjs');
  const { default: config } = await createFixture().load('configuration/project.cjs');
  assert.equal(config.resolveEnvironment({}).name, 'qa');
  assert.equal(config.defaultSuite, 'all');
  assert.deepEqual(config.resolveGate('release'), ['smoke', 'sanity', 'regression']);
  assert.deepEqual(config.resolveSuite('regression').browsers, ['chromium', 'firefox', 'webkit']);
  assert.equal(config.settings.applications, undefined);
});

test('independent consumer config discovers custom suites, defaults and overrides on unmodified framework core', async () => {
  const fixture = consumer();
  const { root } = fixture;
  const baseline = coreHashes(fileURLToPath(new URL('framework/', checkout)));
  const { default: config } = await fixture.load('configuration/project.cjs');
  assert.equal(config.defaultSuite, 'complete');
  assert.deepEqual(config.resolveGate('deployment'), ['critical', 'functional']);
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
  assert.equal(summary.frameworkVersion, loadFrameworkVersion().version);
  assert.equal(summary.configurationSchemaVersion, syntheticSettings.configurationSchemaVersion);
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
    ...syntheticSettings.execution, defaultSuite: undefined,
    suites: Object.fromEntries(Object.entries(syntheticSettings.execution.suites)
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
  const gate = consumer({ qualityGates: { ...qualityGates, gates: { deployment: ['smoke'] } } });
  await assert.rejects(gate.load('configuration/project.cjs'), /qualityGates\.gates\.deployment.*IDs defined in execution\.suites/);
});

test('named gate validation is fail-closed and earlier schema 1 definitions remain usable', async () => {
  const invalid = consumer({ qualityGates: {
    gates: { ['../' + secret]: ['critical'], constructor: ['critical'],
      deployment: ['critical', 'critical'], certification: [] },
    quick: ['critical'], failOnFlaky: true, failOnSkipped: 'yes',
  } });
  await assert.rejects(invalid.load('configuration/project.cjs'), error => {
    assert.match(error.message, /unknown property/);
    assert.match(error.message, /safe lowercase gate ID/g);
    for (const path of ['gates.deployment:', 'gates.certification:', 'failOnSkipped:']) assert.ok(error.message.includes(path));
    assert.ok(!error.message.includes(secret));
    return true;
  });
  const legacy = consumer({ qualityGates: {
    quick: ['critical'], release: ['critical', 'functional'], failOnFlaky: true, failOnSkipped: false,
  } });
  assert.deepEqual((await legacy.load('configuration/project.cjs')).default.resolveGate('release'), ['critical', 'functional']);
  const withoutGates = consumer({ qualityGates: undefined });
  const { default: config } = await withoutGates.load('configuration/project.cjs');
  assert.throws(() => config.resolveGate('quick'), /none; configure qualityGates.gates/);
  const alias = run(withoutGates.root, ['run', 'gate:quick']);
  assert.equal(alias.status, 1);
  assert.match(alias.output, /none; configure qualityGates.gates/);
});

test('independent consumer runs custom gates in order and blocks safely at credential preflight', () => {
  const { root } = consumer({ suitePreflight: 'automation/preflight.cjs' });
  const baseline = coreHashes(fileURLToPath(new URL('framework/', checkout)));
  writeFileSync(join(root, 'automation/preflight.cjs'), `
exports.validate = (suite, env = process.env) => {
  if (suite === 'functional' && env.SYNTHETIC_PREFLIGHT_FAILURE) throw new Error(env.SYNTHETIC_PREFLIGHT_FAILURE);
};
`);
  function gate(id, overrides, expectedCode) {
    const execution = run(root, ['run', 'gate', '--', id], overrides, gateTimeout);
    assert.equal(execution.status, expectedCode, execution.output);
    const summaryPath = execution.output.match(/Gate \w+: (artifacts\/quality-gates\/gate-[a-f0-9]{32}\/terminal\.json)/)?.[1];
    assert.ok(summaryPath, execution.output);
    assert.ok(!execution.output.includes(secret));
    const summaryText = readFileSync(join(root, summaryPath), 'utf8');
    assert.ok(!summaryText.includes(secret));
    return JSON.parse(summaryText);
  }
  const passing = gate('deployment', { ENV: 'preprod' }, 0);
  assert.equal(passing.strategy, 'deployment');
  assert.equal(passing.environment, 'preprod');
  assert.deepEqual(passing.sequence, ['critical', 'functional']);
  assert.deepEqual(passing.stages.map(stage => stage.status), ['passed', 'passed']);
  for (const stage of passing.stages) {
    assert.ok(stage.artifacts.json.startsWith(stage.suite + '/'));
    assert.ok(existsSync(join(root, 'artifacts/quality-gates', passing.runId, stage.artifacts.json)));
  }
  const blocked = gate('certification', { SYNTHETIC_PREFLIGHT_FAILURE: secret }, 1);
  assert.equal(blocked.strategy, 'certification');
  assert.equal(blocked.blockingStage, 'functional');
  assert.deepEqual(blocked.stages.map(stage => stage.status), ['passed', 'blocked', 'not-executed']);
  assert.equal(blocked.stages[1].reason, 'credential-error');
  assert.equal(existsSync(join(root, 'artifacts/quality-gates', blocked.runId, 'e2e')), false);
  const unknown = run(root, ['run', 'gate', '--', 'unknown']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.output, /Available gates: deployment, certification/);
  const doctor = run(root, ['run', 'doctor'], { SYNTHETIC_PREFLIGHT_FAILURE: secret });
  assert.ok(!doctor.output.includes(secret));
  for (const suite of Object.keys(suites)) {
    assert.match(doctor.output, new RegExp('PASS.*' + suite + '.* test instance'));
  }
  assert.match(doctor.output, /WARN.*functional credentials/);
  assert.doesNotMatch(doctor.output, /smoke|sanity|regression/i);
  assert.deepEqual(coreHashes(join(root, 'framework')), baseline);
});

test('custom failed-test rerun replays recorded selectors and rejects changed or removed suites', () => {
  const { root } = consumer({ qualityGates: undefined });
  const failure = run(root, ['run', 'test:suite', '--', 'critical', '--app=banking'], {
    ENV: 'preprod', SYNTHETIC_TEST_FAILURE: '1',
  });
  assert.equal(failure.status, 1, failure.output);
  const sourceId = failure.output.match(/Independent run: (run-\S+)/)[1];
  const replay = () => run(root, ['run', 'test:failed', '--', '--run=' + sourceId]);
  const outcome = replay();
  assert.equal(outcome.status, 0, outcome.output);
  assert.match(outcome.output, /1 passed/);
  const rerunId = outcome.output.match(/Independent run: (run-\S+)/)[1];
  const recorded = JSON.parse(readFileSync(join(root, 'artifacts/runs', rerunId, 'summary.json'), 'utf8'));
  assert.deepEqual([recorded.sourceRunId, recorded.suite, recorded.environment, recorded.application, recorded.browsers],
    [sourceId, 'critical', 'preprod', 'banking', ['chromium']]);
  const sourcePath = join(root, 'artifacts/runs', sourceId, 'summary.json');
  const sourceText = readFileSync(sourcePath, 'utf8');
  const sourceSummary = JSON.parse(sourceText);
  delete sourceSummary.selectionFingerprint;
  writeFileSync(sourcePath, JSON.stringify(sourceSummary));
  const unverified = replay();
  assert.equal(unverified.status, 1);
  assert.match(unverified.output, /Cannot verify the source run/);
  assert.doesNotMatch(unverified.output, /Independent run:/);
  writeFileSync(sourcePath, sourceText);
  const configPath = join(root, 'config/project.config.ts');
  const config = readFileSync(configPath, 'utf8');
  writeFileSync(configPath, config.replace('"@priority-high"', '"@other"'));
  const changed = replay();
  assert.equal(changed.status, 1);
  assert.match(changed.output, /Cannot verify the source run/);
  assert.doesNotMatch(changed.output, /Independent run:/);
  const updated = JSON.parse(config.slice('module.exports = '.length));
  delete updated.execution.suites.critical;
  writeFileSync(configPath, 'module.exports = ' + JSON.stringify(updated));
  const removed = replay();
  assert.equal(removed.status, 1);
  assert.doesNotMatch(removed.output, /Independent run:/);
});

test('hosted launcher accepts configured consumer selections and binds the run to its synthetic workflow', () => {
  const { root } = consumer();
  const output = join(root, 'workflow-output.txt');
  const env = {
    ...process.env, ENV: 'preprod', SELECTED_SUITE: 'functional', SELECTED_APPLICATION: 'payments',
    GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '100', GITHUB_RUN_ATTEMPT: '2', GITHUB_REPOSITORY: 'example/synthetic-project',
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: 'a'.repeat(40),
    GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '', PRIVATE_DIAGNOSTICS: 'false',
  };
  const launch = overrides => spawnSync(process.execPath, ['framework/configuration/hosted-suite.mjs'], {
    cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 30_000,
  });
  const result = launch();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const workflowOutput = readFileSync(output, 'utf8');
  assert.match(workflowOutput, /demo_report_approved=false/);
  const id = workflowOutput.match(/managed_run_id=(run-\S+)/)[1];
  const summary = JSON.parse(readFileSync(join(root, 'artifacts/runs', id, 'summary.json'), 'utf8'));
  assert.deepEqual([summary.suite, summary.environment, summary.application, summary.hosted.workflowRun, summary.hosted.attempt],
    ['functional', 'preprod', 'payments', '100', '2']);
  for (const override of [{ SELECTED_SUITE: 'smoke' }, { SELECTED_APPLICATION: 'invalid' }, { ENV: 'prod' }]) {
    const invalid = launch(override);
    assert.ifError(invalid.error);
    assert.equal(invalid.status, 1);
    assert.equal(readFileSync(output, 'utf8'), workflowOutput);
  }
});
