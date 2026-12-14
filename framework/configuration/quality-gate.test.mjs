import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { evaluateStage, fingerprintTestPopulation, gateAccounting, readTestInstances, stageAccounting } from './gate-results.mjs';
import { renameFaultInjector, saveLegacyGate, repository, syntheticProject, syntheticSettings } from '../security/validation-fixture.mjs';
import { loadFrameworkVersion } from '../utilities/version.mjs';

const strict = { failOnFlaky: true, failOnSkipped: true };
const env = {
  ...process.env, ENV: 'qa', CI: '', GITHUB_ACTIONS: 'false', GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '',
  PRIVATE_DIAGNOSTICS: 'false', QA_ACCOUNT_TOKEN: 'fixture-private-password', QA_SERVICE_TOKEN: 'fixture-private-service-token',
};
const launch = 'framework/configuration/quality-gate.mjs';

test('strict decisions distinguish flaky tests, skipped tests, interrupted results, and invalid data', () => {
  const one = (status, attempts, expectedStatus = 'passed') => ({
    id: 'test', file: 'test.spec.ts', title: 'case', line: 1, column: 1,
    tests: [{ projectName: 'chromium', status, expectedStatus,
      results: attempts.map((outcome, retry) => ({ status: outcome, retry })) }],
  });
  const makeReport = (...specs) => {
    const report = { errors: [], suites: [{ specs }], stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 } };
    for (const spec of specs) report.stats[spec.tests[0].status]++;
    return report;
  };
  const flaky = makeReport(one('flaky', ['failed', 'passed']));
  assert.equal(evaluateStage(flaky, readTestInstances(flaky), 0, strict).reason, 'flaky-tests');
  assert.equal(evaluateStage(flaky, readTestInstances(flaky), 0, strict).retries, 1);
  assert.equal(evaluateStage(flaky, readTestInstances(flaky), 0, { ...strict, failOnFlaky: false }).reason, null);
  const pass = { ...one('expected', ['passed']), line: 2 };
  for (const expected of ['passed', 'skipped']) {
    const skipped = makeReport(pass, one('skipped', ['skipped'], expected));
    assert.equal(evaluateStage(skipped, readTestInstances(skipped), 0, strict).reason,
      expected === 'passed' ? 'unexpected-skips' : null);
    assert.equal(evaluateStage(skipped, readTestInstances(skipped), 0, { ...strict, failOnSkipped: false }).reason, null);
  }
  const runtimeSkip = makeReport(pass, one('skipped', ['skipped'], 'skipped'));
  const runtimePlan = readTestInstances(makeReport(pass, one('skipped', [])));
  assert.equal(evaluateStage(runtimeSkip, runtimePlan, 0, strict).reason, 'unexpected-skips');
  const interrupted = makeReport(one('unexpected', ['interrupted']));
  assert.equal(evaluateStage(interrupted, readTestInstances(interrupted), 130, strict).reason, 'interrupted');
  assert.equal(evaluateStage(interrupted, readTestInstances(interrupted), 130, strict).accounting.interruptedInstances, 1);
  const nativeSkipped = makeReport(one('skipped', ['interrupted']), { ...one('skipped', ['skipped'], 'skipped'), line: 2 });
  const interruptedStage = evaluateStage(nativeSkipped, readTestInstances(nativeSkipped), 130, strict);
  assert.equal(interruptedStage.counts.skipped, 2);
  const reconciled = stageAccounting({ ...interruptedStage, status: 'interrupted', planned: 2 });
  assert.equal(reconciled.skipped, 1);
  assert.equal(reconciled.expectedSkipped, 1);
  assert.equal(reconciled.unexpectedSkipped, 0);
  assert.equal(reconciled.interruptedInstances, 1);
  assert.throws(() => evaluateStage(flaky, new Map(), 0, strict), /did not match discovery/);
  assert.throws(() => evaluateStage({ ...flaky, stats: {} }, readTestInstances(flaky), 0, strict), /Inconsistent/);
});

test('rejects invalid gate configuration on load', async () => {
  const fixture = syntheticProject({ qualityGates: { quick: [], release: ['smoke', 'smoke', 'bad'], failOnFlaky: 1, failOnSkipped: 'true' } });
  await assert.rejects(fixture.load('configuration/project.cjs'), error => {
    for (const name of ['quick', 'release', 'failOnFlaky', 'failOnSkipped']) assert.match(error.message, new RegExp('qualityGates\\.' + name + ':'));
    return true;
  });
});

test('reconciles repeats, browsers, skip intent and retry attempts using native evidence', () => {
  const instance = (projectName, status, expectedStatus, attempts) => ({ projectName, status, expectedStatus,
    results: attempts.map((status, retry) => ({ status, retry, workerIndex: 0 })) });
  const native = {
    errors: [], config: { projects: [{ name: 'chromium', repeatEach: 2 }, { name: 'firefox', repeatEach: 1 }] },
    stats: { expected: 1, unexpected: 0, flaky: 1, skipped: 4 },
    suites: [{ specs: [
      { id: 'a', file: 'native.spec.ts', title: 'case', line: 1, column: 1, tests: [
        instance('chromium', 'flaky', 'passed', ['failed', 'passed']),
        instance('chromium', 'expected', 'passed', ['passed']),
        instance('firefox', 'skipped', 'skipped', ['skipped']),
      ] },
      { id: 'b', file: 'native.spec.ts', title: 'declared', line: 2, column: 1, tests: [
        instance('chromium', 'skipped', 'skipped', ['skipped']),
        instance('chromium', 'skipped', 'skipped', ['skipped']),
        instance('firefox', 'skipped', 'skipped', ['skipped']),
      ] },
    ] }],
  };
  const plan = readTestInstances(native);
  [...plan.values()][2].expectedStatus = 'passed';
  assert.equal(plan.size, 6);
  const run = mode => evaluateStage(native, plan, 0, { skipPolicy: mode, failOnFlaky: false });
  assert.equal(run('none').reason, null);
  assert.equal(run('unexpected-only').reason, 'unexpected-skips');
  assert.equal(run('all').reason, 'skipped-tests');
  const stage = { status: 'passed', planned: 6, ...run('none') };
  assert.deepEqual(stageAccounting(stage), {
    planned: 6, started: 3, executed: 2, passed: 1, failed: 0, flaky: 1, skipped: 4,
    expectedSkipped: 3, unexpectedSkipped: 1, neverStarted: 0, interruptedInstances: 0, retries: 1,
  });
  const stopped = { status: 'not-executed', planned: 12 };
  assert.equal(gateAccounting([stage, stopped]).neverStarted, 12);
  assert.equal(gateAccounting([{ ...stage, status: 'interrupted' }, stopped]).neverStarted, null);
  assert.equal(stageAccounting({ ...stage, accounting: undefined }).started, null);
  native.suites[0].specs[0].tests[2].results[0].workerIndex = -1;
  assert.equal(run('none').accounting.neverStarted, null);
});

test('skip modes reject all-skipped stages and reject explicit conflicts on load', async () => {
  const report = { errors: [], stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 1 },
    suites: [{ specs: [{ id: 'x', file: 'x.spec.ts', title: 'declared', line: 1, column: 1,
      tests: [{ projectName: 'chromium', status: 'skipped', expectedStatus: 'skipped', results: [] }] }] }] };
  const plan = readTestInstances(report);
  for (const [skipPolicy, reason] of [['none', 'no-tests-executed'], ['unexpected-only', 'no-tests-executed'], ['all', 'skipped-tests']]) {
    assert.equal(evaluateStage(report, plan, 0, { skipPolicy, failOnFlaky: false }).reason, reason);
  }
  for (const [skipPolicy, failOnSkipped] of [['all', true], ['unknown', undefined]]) {
    const fixture = syntheticProject({ qualityGates: { quick: ['smoke'], release: ['smoke'],
      failOnFlaky: false, skipPolicy, failOnSkipped } });
    await assert.rejects(fixture.load('configuration/project.cjs'), /qualityGates\.skipPolicy:/);
  }
});

function execute(root, strategy, overrides = {}, ...extra) {
  const result = spawnSync(process.execPath, [launch, strategy, ...extra], {
    cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 120_000,
  });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  const run = output.match(/Gate \w+: artifacts\/quality-gates\/(gate-[a-f0-9]{32})\/terminal\.json/)?.[1];
  return { code: result.status, output, run, root: run ? join(root, 'artifacts', 'quality-gates', run) : null };
}

function readRun(run, mode = 'local') {
  assert.ok(run.root, run.output);
  const summary = JSON.parse(readFileSync(join(run.root, 'terminal.json'), 'utf8'));
  const dashboard = JSON.parse(readFileSync(join(run.root, 'dashboard', mode, 'data', 'execution-summary.json'), 'utf8')).qualityGate;
  assert.equal(summary.runId, run.run);
  assert.equal(dashboard.status, summary.status);
  assert.match(summary.endedAt, /^\d{4}-/);
  assert.ok(!JSON.stringify(summary).includes('fixture-private-password'));
  return { summary, dashboard };
}

function nativeFixture() {
  const fixture = syntheticProject();
  const checkout = new URL('../../', import.meta.url);
  copyFileSync(new URL('playwright.config.ts', checkout), join(fixture.root, 'playwright.config.ts'));
  const specs = join(fixture.root, 'automation', 'tests');
  mkdirSync(specs);
  writeFileSync(join(specs, 'gate.spec.ts'), `
import { test } from '@playwright/test';
import { stageRuntimeData } from '../../framework/utilities/data-export.mts';
test('smoke case', { tag: ['@smoke', '@regression'] }, async ({}, info) => {
  await stageRuntimeData(info, { ref: 'synthetic' }, 'CASE-1');
});

test('sanity case', { tag: ['@sanity', '@regression'] }, async ({}, info) => {
  await stageRuntimeData(info, { differentSchema: [1, 2] }, 'CASE-2');
});
`);
  return fixture;
}

test('T08 native Internal preserves raw results and completed Allure generations', () => {
  const { root } = nativeFixture();
  const output = join(root, 'github-output');
  writeFileSync(output, '');
  const run = execute(root, 'quick', { GITHUB_OUTPUT: output, PRIVATE_DIAGNOSTICS: 'true',
    GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234', GITHUB_SHA: 'a'.repeat(40),
    EXECUTION_STRATEGY: 'quick', GITHUB_RUN_ATTEMPT: '1' });
  assert.equal(run.code, 0, run.output);
  assert.equal(readFileSync(output, 'utf8'), 'gate_handoff=internal-1234-1-passed\n');
  const destination = join(root, 'artifacts/hosted-gates/1234-1/internal');
  for (const stage of readRun(run, 'internal').summary.stages) {
    for (const key of ['playwright', 'json', 'junit', 'allure']) {
      const file = stage.artifacts[key];
      assert.ok(file, key);
      assert.deepEqual(readFileSync(join(destination, file)), readFileSync(join(run.root, file)));
    }
    assert.ok(existsSync(join(destination, stage.artifacts.allure.slice(0, -11) + '.done')));
    assert.ok(readdirSync(join(destination, stage.artifacts.allureResults)).some(name => name.endsWith('-result.json')));
  }
});

test('real native synthetic Release Gate isolates reports and runtime exports', () => {
  const fixture = nativeFixture();
  const run = execute(fixture.root, 'release');
  assert.equal(run.code, 0, run.output);
  const { summary, dashboard } = readRun(run);
  const version = loadFrameworkVersion();
  assert.equal(summary.frameworkVersion, version.version);
  assert.equal(summary.configurationSchemaVersion, version.configurationSchemaVersion);
  const gateDashboard = JSON.parse(readFileSync(join(run.root, 'dashboard/local/data/execution-summary.json'), 'utf8'));
  assert.equal(gateDashboard.frameworkVersion, version.version);
  assert.equal(summary.uniqueCases, 2);
  assert.equal(summary.planned, 8);
  assert.equal(summary.executed, 8);
  assert.equal(summary.attempts, 8);
  assert.deepEqual(summary.stages.map(stage => stage.planned), [1, 1, 6]);
  assert.deepEqual(summary.stages.map(stage => stage.status), ['passed', 'passed', 'passed']);
  assert.equal(dashboard.runId, summary.runId);
  assert.equal(new Set(summary.stages.map(stage => stage.runId)).size, 3);
  assert.deepEqual(dashboard.stages[2].browsers, ['chromium', 'firefox', 'webkit']);
  assert.deepEqual(dashboard.stages[2].reportedBrowsers, ['chromium', 'firefox', 'webkit']);
  for (const stage of summary.stages) {
    for (const kind of ['playwright', 'json', 'junit', 'allureResults']) assert.ok(existsSync(join(run.root, stage.artifacts[kind])), kind);
    const report = JSON.parse(readFileSync(join(run.root, stage.artifacts.json), 'utf8'));
    const { config: { metadata } } = report;
    assert.equal(metadata.frameworkVersion, version.version);
    assert.equal(metadata.configurationSchemaVersion, version.configurationSchemaVersion);
    assert.equal(stage.plannedPopulationFingerprint, fingerprintTestPopulation(readTestInstances(report)));
    assert.match(stage.runId, /^run-/);
    const stageView = JSON.parse(readFileSync(join(run.root, 'dashboard/local', stage.suite, 'data/execution-summary.json')));
    assert.equal(stageView.executionIdentity.runId, stage.runId);
    assert.equal(stageView.gateParent, '../');
    assert.ok(stageView.runtime.length > 0 && stageView.runtime.every(file => file.runId === stage.runId));
    assert.equal(stageView.runtimeExecution.gateId, summary.runId);
    assert.equal(stageView.runtimeExecution.gateOutcome, 'passed');
  }
  assert.ok(existsSync(join(run.root, summary.stages[0].artifacts.runtime)));
  assert.ok(existsSync(join(run.root, summary.stages[2].artifacts.runtime)));
  assert.equal(dashboard.stages[0].reports.playwright, './smoke/playwright/');
  assert.equal(dashboard.stages[0].downloads, './smoke/#runtime');
  assert.equal(dashboard.stages[0].evidence, './smoke/#artifacts');
  assert.ok(!existsSync(join(fixture.root, 'artifacts', 'reports')));
  // Gate stages are owned by the gate itself, so only the gate's shared, empty parent folder remains.
  assert.deepEqual(readdirSync(join(fixture.root, 'artifacts', '.owners'), { recursive: true }), ['quality-gates']);
});

test('native flaky success advances tolerant gates and blocks strict gates without changing logical outcomes', async () => {
  const { execution, qualityGates } = syntheticSettings;
  const fixture = syntheticProject({
    execution: { ...execution, localRetries: 2 },
    qualityGates: { gates: { ...qualityGates.gates, custom: ['smoke', 'sanity'] } },
  });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
  const specs = join(fixture.root, 'automation', 'tests');
  mkdirSync(specs);
  writeFileSync(join(specs, 'retry.spec.ts'), `
import { expect, test } from '@playwright/test';
import { stageRuntimeData } from '../../framework/utilities/data-export.mts';
test('recovers on second retry', { tag: '@smoke' }, async ({}, info) => {
  expect(info.retry).toBe(2);
  await stageRuntimeData(info, { fixture: true }, 'CASE-1');
});
test('later stage', { tag: ['@sanity', '@regression'] }, async () => {});
`);
  const independent = spawnSync(process.execPath, ['framework/configuration/test-suite.cjs', 'smoke', '--forbid-only'], {
    cwd: fixture.root, env, encoding: 'utf8', timeout: 120_000,
  });
  assert.equal(independent.status, 0, independent.stdout + independent.stderr);
  const tolerant = execute(fixture.root, 'quick');
  assert.equal(tolerant.code, 0, tolerant.output);
  const { summary, dashboard } = readRun(tolerant);
  assert.equal(summary.policy.failOnFlaky, false);
  assert.deepEqual(summary.stages.map(stage => stage.status), ['passed', 'passed']);
  assert.deepEqual(summary.stages[0].counts, { passed: 0, failed: 0, flaky: 1, skipped: 0 });
  assert.equal(summary.stages[0].retries, 2);
  assert.equal(dashboard.stages[0].reports.playwright, './smoke/playwright/');
  const stageDashboard = JSON.parse(readFileSync(join(tolerant.root, 'dashboard/local/smoke/data/execution-summary.json')));
  assert.equal(stageDashboard.status, 'passed');
  assert.equal(stageDashboard.runtime[0].retry, 2);
  const config = join(fixture.root, 'config/project.config.ts');
  const current = JSON.parse(readFileSync(config, 'utf8').replace(/^module.exports = /, ''));
  current.qualityGates.failOnFlaky = true;
  writeFileSync(config, 'module.exports = ' + JSON.stringify(current));
  const strictRun = execute(fixture.root, 'custom');
  assert.equal(strictRun.code, 1, strictRun.output);
  const { summary: blocked } = readRun(strictRun);
  assert.equal(blocked.policy.failOnFlaky, true);
  assert.equal(blocked.reason, 'flaky-tests');
  assert.deepEqual(blocked.stages.map(stage => stage.status), ['blocked', 'not-executed']);
  assert.deepEqual(blocked.stages[0].counts, summary.stages[0].counts);
  assert.equal(blocked.stages[0].exitCode, 0);
  assert.deepEqual(readRun(tolerant).summary, summary);
});

test('gate overview preserves the primary reason and shows only configured additional violations', async () => {
  const fixture = syntheticProject({ publication: undefined }, { linkDependencies: false });
  const { buildGateDashboard } = await fixture.load('dashboard/build-dashboard.mjs');
  const reason = 'failed-tests';
  const stage = { suite: 'regression', status: 'blocked', reason, exitCode: null,
    counts: { passed: 1, failed: 1, flaky: 1, skipped: 3 }, unexpectedSkipped: 1 };
  for (const [index, policy, expected] of [
    [1, { failOnFlaky: true, failOnSkipped: true }, ['flaky-tests', 'unexpected-skips']],
    [2, { failOnFlaky: false, failOnSkipped: true }, ['unexpected-skips']],
    [3, { failOnFlaky: true, failOnSkipped: false }, ['flaky-tests']],
    [4, { failOnFlaky: true, failOnSkipped: true }, ['flaky-tests']],
  ]) {
    const output = await buildGateDashboard(saveLegacyGate(fixture.root, {
      runId: 'gate-' + String(index).repeat(32), strategy: 'release', environment: 'qa',
      status: 'blocked', reason, blockingStage: stage.suite, policy,
      stages: [{ ...stage, unexpectedSkipped: index === 4 ? 0 : stage.unexpectedSkipped }],
    }), 'internal', new Map());
    const { qualityGate } = JSON.parse(readFileSync(join(output, 'data/execution-summary.json')));
    assert.equal(qualityGate.reason, reason);
    assert.deepEqual(qualityGate.stages[0].additionalViolations, expected);
  }
});

function gateFixture() {
  const applications = { notes: { name: 'Notes', testDir: 'automation/tests/notes' } };
  const fixture = syntheticProject({ suitePreflight: 'automation/preflight.cjs', applications }, { linkDependencies: false });
  mkdirSync(join(fixture.root, applications.notes.testDir), { recursive: true });
  const credentialModule = join(fixture.root, 'automation', 'preflight.cjs');
  writeFileSync(credentialModule, `
exports.validate = (suite, env) => {
  if (suite !== 'smoke' && !env[env.ENV.toUpperCase() + '_ACCOUNT_TOKEN']) throw new Error('Missing token');
};
exports.unusedCredentialKeys = (suite, env) => suite === 'smoke' ? [env.ENV.toUpperCase() + '_SERVICE_TOKEN'] : [];
`);
  writeFileSync(join(fixture.root, 'framework', 'configuration', 'test-suite.cjs'), `
const { mkdirSync, writeFileSync } = require('node:fs');
const project = require('./project.cjs');
const [suite, flag] = process.argv.slice(2);
const listing = flag === '--list';
if (!listing && process.env.PROBE_TERMINAL_FAILURE) {
  writeFileSync(project.gatePath(process.env.QA_CORTEX_GATE_RUN, 'complete.json'), '{', { flag: 'wx' });
}
if (listing && suite === process.env.PROBE_DISCOVERY_INTERRUPT) process.exit(130);
if (suite === 'smoke' && process.env[process.env.ENV.toUpperCase() + '_SERVICE_TOKEN'] !== '') {
  throw new Error('Unused credential was passed through');
}
if (process.env.EXPECT_PUBLIC_INPUT === 'true' &&
    Boolean(process.env.QA_PUBLIC_TOKEN) !== !listing) throw new Error('Unexpected publication inputs');
const empty = suite === process.env.PROBE_EMPTY;
const failure = suite === process.env.PROBE_FAIL && !listing;
const status = listing ? 'skipped' : failure ? 'unexpected' : 'expected';
const startTime = new Date().toISOString();
const browsers = project.settings.execution.suites[suite].browsers;
const tests = browsers.map(projectName => ({ projectName, status, expectedStatus: 'passed',
  results: listing ? [] : [{ retry: 0, status: failure ? 'failed' : 'passed', startTime, duration: 100 }] }));
const stats = { expected: 0, unexpected: 0, flaky: 0, skipped: 0, startTime, duration: 100 };
stats[status] = empty ? 0 : tests.length;
const report = { errors: [], stats, config: { metadata: { environment: process.env.ENV } },
  suites: [{ specs: empty ? [] : [{ id: suite, file: suite + '.spec.ts', title: suite, line: 1, column: 1, tests }] }] };
if (listing) console.log(JSON.stringify(report));
else if (suite !== process.env.PROBE_MISSING) {
  mkdirSync(project.executionArtifactPath('reports', 'json'), { recursive: true });
  mkdirSync(project.executionArtifactPath('reports', 'playwright'), { recursive: true });
  mkdirSync(project.artifactPath('auth', suite), { recursive: true });
  writeFileSync(project.artifactPath('auth', suite, 'state.json'), 'PRIVATE_AUTH_SENTINEL');
  writeFileSync(project.executionArtifactPath('reports', 'credentials.json'), 'PRIVATE_AUTH_SENTINEL');
  if (process.env.PROBE_SECRET) {
    mkdirSync(project.executionArtifactPath('reports', 'junit'), { recursive: true });
    writeFileSync(project.executionArtifactPath('reports', 'junit', 'results.xml'),
      '<testsuite><system-out>' + process.env.QA_ACCOUNT_TOKEN + '</system-out></testsuite>');
  }
  writeFileSync(project.executionArtifactPath('reports', 'json', 'results.json'), JSON.stringify(report));
  writeFileSync(project.executionArtifactPath('reports', 'playwright', 'index.html'), '<html>UNAPPROVED_RAW_REPORT</html>');
  if (suite === process.env.PROBE_REPORT_INTERRUPT) {
    mkdirSync(project.executionArtifactPath('allure-results'), { recursive: true });
    writeFileSync(project.executionArtifactPath('allure-results', 'fixture-result.json'), '{}');
  }
}
if (failure) process.exitCode = 17;
else if (!listing && suite === process.env.PROBE_INTERRUPT) process.exitCode = 130;
`);
  return { fixture, credentialModule, applications };
}

test('blocked stages retain diagnostics and never execute later stages or reuse older results', () => {
  const { fixture, credentialModule, applications } = gateFixture();
  const quick = execute(fixture.root, 'quick');
  assert.equal(quick.code, 0, quick.output);
  const quickSummary = readRun(quick).summary;
  assert.equal(quickSummary.planned, 2);
  assert.deepEqual(quickSummary.applicationSnapshot, applications);
  for (const stage of quickSummary.stages) {
    const report = JSON.parse(readFileSync(join(quick.root, stage.artifacts.json), 'utf8'));
    assert.equal(stage.plannedPopulationFingerprint, fingerprintTestPopulation(readTestInstances(report)));
  }
  for (const [index, suite] of ['smoke', 'sanity', 'regression'].entries()) {
    const run = execute(fixture.root, 'release', { PROBE_FAIL: suite });
    assert.equal(run.code, 1, run.output);
    const { summary, dashboard } = readRun(run);
    assert.equal(summary.blockingStage, suite);
    assert.equal(summary.stages[index].exitCode, 17);
    assert.equal(summary.stages[index].reason, 'failed-tests');
    assert.ok(summary.stages.slice(index + 1).every(stage => stage.status === 'not-executed' && !stage.runId && !existsSync(join(run.root, stage.suite))));
    assert.ok(dashboard.stages.slice(index + 1).every(stage => !stage.runId && !stage.dashboard && !stage.evidence));
    assert.equal(dashboard.stages[index].reports.playwright, `./${suite}/playwright/`);
  }
  for (const [overrides, reason] of [
    [{ PROBE_EMPTY: 'smoke' }, 'no-tests-discovered'],
    [{ PROBE_MISSING: 'smoke' }, 'missing-or-invalid-result'],
    [{ QA_ACCOUNT_TOKEN: '' }, 'credential-error'],
  ]) {
    const run = execute(fixture.root, 'quick', overrides);
    assert.equal(run.code, 1, run.output);
    const { summary } = readRun(run);
    assert.notEqual(run.run, quick.run);
    assert.equal(summary.reason, reason);
  }
  const forbidden = execute(fixture.root, 'quick', {}, '--grep=TC-01');
  assert.equal(forbidden.code, 1);
  assert.match(forbidden.output, /without execution overrides/);
  const interrupted = execute(fixture.root, 'quick', { PROBE_INTERRUPT: 'smoke' });
  assert.equal(interrupted.code, 130, interrupted.output);
  assert.equal(readRun(interrupted).summary.reason, 'interrupted');
  const withheld = join(fixture.root, 'withheld-output');
  writeFileSync(withheld, '');
  const unsaved = execute(fixture.root, 'quick', { PROBE_INTERRUPT: 'smoke', PROBE_TERMINAL_FAILURE: '1',
    GITHUB_ACTIONS: 'true', PRIVATE_DIAGNOSTICS: 'true', GITHUB_OUTPUT: withheld, GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234',
    GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ATTEMPT: '1' });
  assert.equal(unsaved.code, 1, unsaved.output);
  assert.match(unsaved.output, /Gate interrupted terminal save failed/);
  assert.equal(unsaved.run, undefined);
  assert.equal(readFileSync(withheld, 'utf8'), '');
  const discovery = execute(fixture.root, 'release', { PROBE_DISCOVERY_INTERRUPT: 'sanity' });
  assert.equal(discovery.code, 130, discovery.output);
  const discovered = readRun(discovery).summary;
  assert.equal(discovered.blockingStage, 'sanity');
  assert.deepEqual(discovered.stages.map(stage => stage.status), ['not-executed', 'interrupted', 'not-executed']);
  assert.equal(discovered.stages[1].interruptionPhase, 'discovery');
  assert.ok(discovered.stages.every(stage => !stage.runId && !stage.startedAt));
  assert.equal(stageAccounting(discovered.stages[0]).neverStarted, 1);

  const allure = join(fixture.root, 'node_modules/allure-commandline');
  mkdirSync(join(allure, 'bin'), { recursive: true });
  writeFileSync(join(allure, 'package.json'), '{}');
  writeFileSync(join(allure, 'bin/allure'), 'process.exitCode = 130;');
  const reporting = execute(fixture.root, 'release', { PROBE_REPORT_INTERRUPT: 'sanity' });
  assert.equal(reporting.code, 130, reporting.output);
  const reportSummary = readRun(reporting).summary;
  assert.deepEqual(reportSummary.stages.map(stage => stage.status), ['passed', 'interrupted', 'not-executed']);
  assert.equal(reportSummary.stages[1].interruptionPhase, 'reporting');
  assert.equal(stageAccounting(reportSummary.stages[1]).interruptedInstances, 0);
  assert.equal(stageAccounting(reportSummary.stages[1]).executed, 1);
  assert.equal(stageAccounting(reportSummary.stages[1]).neverStarted, 0);
  assert.ok(existsSync(join(reporting.root, reportSummary.stages[0].artifacts.playwright)));
  const uat = execute(fixture.root, 'quick', { ENV: 'uat', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ID: '1234', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', UAT_ACCOUNT_TOKEN: '' });
  assert.equal(uat.code, 1);
  assert.equal(readRun(uat).summary.reason, 'credential-error');
  assert.ok(!existsSync(join(uat.root, 'dashboard', 'public')));
  const policy = join(fixture.root, 'automation', 'synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8').replace('demoCredentialsApproved: () => false', 'demoCredentialsApproved: () => true'));
  const outputFile = join(fixture.root, 'github-output');
  writeFileSync(outputFile, '');
  const publicQa = execute(fixture.root, 'quick', { GITHUB_OUTPUT: outputFile, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234', GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ATTEMPT: '1',
    EXPECT_PUBLIC_INPUT: 'true', QA_PUBLIC_TOKEN: '' });
  assert.equal(readFileSync(outputFile, 'utf8'), '');
  assert.equal(publicQa.code, 0, publicQa.output);
  const { dashboard } = readRun(publicQa, 'public');
  assert.equal(dashboard.runId, undefined);
  assert.equal(dashboard.accounting, undefined);
  assert.equal(dashboard.policy, undefined);
  assert.ok(dashboard.stages.every(stage => stage.accounting === undefined));
  assert.ok(dashboard.stages.every(stage => !stage.runId && !stage.evidence && !stage.reports.playwright && !stage.reports.allure));
  for (const suite of ['smoke', 'sanity']) {
    const site = join(publicQa.root, 'dashboard', 'public', suite);
    assert.doesNotMatch(readFileSync(join(site, 'playwright', 'index.html'), 'utf8'), /UNAPPROVED_RAW_REPORT/);
    const stage = JSON.parse(readFileSync(join(site, 'data', 'execution-summary.json'), 'utf8'));
    assert.equal(stage.reportStatus.playwright.state, 'failed-validation');
    assert.equal(stage.executionIdentity, undefined);
    assert.doesNotMatch(JSON.stringify(stage), /applicationSnapshot|testDir/);
    assert.equal(existsSync(join(site, 'history.html')), false);
  }

  writeFileSync(credentialModule, readFileSync(credentialModule, 'utf8') + `
const validate = module.exports.validate;
module.exports.validate = (suite, env) => {
  validate(suite, env);
  if (suite === 'regression') {
    throw new Error([env.QA_ACCOUNT_TOKEN, env.QA_SERVICE_TOKEN].join(' '));
  }
};
`);
  const credentialFailure = execute(fixture.root, 'release');
  assert.equal(credentialFailure.code, 1);
  assert.match(credentialFailure.output, /Credential validation failed for regression\./);
  const { summary } = readRun(credentialFailure);
  assert.equal(summary.blockingStage, 'regression');
  assert.equal(summary.reason, 'credential-error');
  for (const value of [env.QA_ACCOUNT_TOKEN, env.QA_SERVICE_TOKEN]) {
    assert.equal(credentialFailure.output.includes(value), false, 'Console exposed a synthetic credential');
    assert.equal(JSON.stringify(summary).includes(value), false, 'Summary exposed a synthetic credential');
  }
});

test('T08 hosted launch binds packages to current stages and separates failed outcomes', () => {
  const { fixture } = gateFixture();
  const policy = join(fixture.root, 'automation', 'synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8').replace('demoCredentialsApproved: () => false', 'demoCredentialsApproved: () => true'));
  const output = join(fixture.root, 'github-output');
  const hosted = { GITHUB_OUTPUT: output, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234',
    GITHUB_SHA: 'a'.repeat(40), EXECUTION_STRATEGY: 'quick', GITHUB_RUN_ATTEMPT: '1' };
  function run(attempt, overrides = {}, initial = '') {
    writeFileSync(output, initial);
    const result = execute(fixture.root, 'quick', { ...hosted, GITHUB_RUN_ATTEMPT: String(attempt), ...overrides });
    return { ...result, line: readFileSync(output, 'utf8'), packageRoot: join(fixture.root, 'artifacts/hosted-gates/1234-' + attempt) };
  }
  const launcher = join(fixture.root, launch);
  writeFileSync(launcher, readFileSync(launcher, 'utf8').replace('    await buildGateDashboard(',
    "    if (process.env.PROBE_DASHBOARD_FAILURE) throw new Error('Build failed');\n    await buildGateDashboard("));
  // An orphaned execution's owner marker must never reach dashboards, history or hosted packages.
  const orphanMarker = join(fixture.root, 'artifacts/.owners/runs/run-20260101T000000000Z-' + 'f'.repeat(32), 'owner-' + 'a'.repeat(64) + '-1-' + 'b'.repeat(32));
  mkdirSync(orphanMarker, { recursive: true });
  const current = run(1);
  assert.equal(current.line, 'gate_handoff=public-1234-1-passed\n', current.output);
  assert.ok(existsSync(orphanMarker));
  for (const tree of [join(current.packageRoot), join(fixture.root, 'artifacts/quality-gates')]) {
    for (const entry of readdirSync(tree, { recursive: true })) {
      assert.doesNotMatch(String(entry), /\.owners|owner-[a-f0-9]{64}/, entry);
      const path = join(tree, String(entry));
      if (/\.(json|js|html)$/.test(path)) assert.ok(!readFileSync(path, 'utf8').includes('.owners'), path);
    }
  }
  const site = join(current.packageRoot, 'public');
  assert.ok(existsSync(join(site, 'smoke/data/execution-summary.json')));
  assert.ok(!existsSync(join(site, 'terminal.json')));
  assert.doesNotMatch(readFileSync(join(site, 'smoke/playwright/index.html'), 'utf8'), /UNAPPROVED_RAW_REPORT/);
  const blocked = run(2, { PROBE_FAIL: 'smoke' });
  assert.equal(blocked.code, 1);
  assert.equal(blocked.line, 'gate_handoff=public-1234-2-blocked\n', blocked.output);
  const restricted = run(3, { PRIVATE_DIAGNOSTICS: 'true', PROBE_FAIL: 'smoke' });
  assert.equal(restricted.line, 'gate_handoff=internal-1234-3-blocked\n', restricted.output);
  for (const path of ['allocation.json', 'summary.json', 'terminal.json', 'complete.json',
    'smoke/reports/json/results.json', 'smoke/reports/playwright/index.html', 'dashboard/internal/index.html']) {
    assert.ok(existsSync(join(restricted.packageRoot, 'internal', path)), path);
  }
  for (const root of [site, restricted.packageRoot]) {
    for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (file.isFile()) assert.doesNotMatch(readFileSync(join(file.parentPath, file.name), 'utf8'),
        /PRIVATE_AUTH_SENTINEL|fixture-private-password|fixture-private-service-token/);
    }
  }
  const stopped = run(4, { PRIVATE_DIAGNOSTICS: 'true', PROBE_INTERRUPT: 'smoke' });
  assert.equal(stopped.code, 130);
  assert.equal(stopped.line, 'gate_handoff=internal-1234-4-interrupted\n', stopped.output);
  assert.equal(run(5, { PROBE_INTERRUPT: 'smoke' }).line, '');
  assert.equal(run(6, { PROBE_MISSING: 'smoke' }).line, '');
  const unavailable = run(7, { PROBE_DASHBOARD_FAILURE: '1' });
  assert.equal(unavailable.line, '');
  assert.equal(unavailable.code, 1);
  assert.equal(JSON.parse(readFileSync(join(unavailable.root, 'terminal.json'))).status, 'passed');
  // The failure names the exact local recovery commands for this gate.
  assert.ok(unavailable.output.includes('Dashboard unavailable. The gate decision was saved. Rebuild the dashboard, then open it:\n' +
    `  node framework/dashboard/build-dashboard.mjs --gate=${unavailable.run}\n  npm run dashboard -- --gate=${unavailable.run}`), unavailable.output);
  const diagnostics = run(8, { PROBE_DASHBOARD_FAILURE: '1', PRIVATE_DIAGNOSTICS: 'true' });
  assert.equal(diagnostics.code, 1);
  assert.equal(diagnostics.line, 'gate_handoff=internal-1234-8-diagnostics\n');
  assert.ok(existsSync(join(diagnostics.packageRoot, 'internal/complete.json')));
  assert.ok(!existsSync(join(diagnostics.packageRoot, 'internal/dashboard')));
  assert.equal(run(1).line, '');
  for (const [i, overrides] of [{ GITHUB_REPOSITORY: 'other/fork' }, { GITHUB_REF: 'refs/heads/other' },
    { GITHUB_EVENT_NAME: 'push' }, { ENV: 'uat' }, { EXECUTION_STRATEGY: 'release' },
    { GITHUB_RUN_ID: '' }, { GITHUB_RUN_ATTEMPT: '' }, { GITHUB_ACTIONS: 'false' },
    { GITHUB_OUTPUT: '' }, { GITHUB_OUTPUT: fixture.root }].entries()) {
    assert.equal(run(10 + i, overrides).line, '', JSON.stringify(overrides));
  }
  for (const initial of ['invalid', current.line]) {
    const stale = run(30, {}, initial);
    assert.equal(stale.code, 1);
    assert.equal(stale.line, initial);
    assert.ok(!existsSync(stale.packageRoot));
  }
});

test('public stage dashboard replacement retries sharing failures and never changes the gate decision', () => {
  const { fixture } = gateFixture();
  const policy = join(fixture.root, 'automation', 'synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8').replace('demoCredentialsApproved: () => false', 'demoCredentialsApproved: () => true'));
  const inject = join(fixture.root, 'inject.mjs');
  writeFileSync(inject, renameFaultInjector);
  const hosted = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234', GITHUB_SHA: 'a'.repeat(40), EXECUTION_STRATEGY: 'quick' };
  function run(attempt, faults) {
    const output = join(fixture.root, 'github-output-' + attempt);
    const log = join(fixture.root, 'faults-' + attempt + '.log');
    writeFileSync(output, '');
    const result = execute(fixture.root, 'quick', { ...hosted, GITHUB_OUTPUT: output, GITHUB_RUN_ATTEMPT: String(attempt),
      NODE_OPTIONS: '--import=' + pathToFileURL(inject).href, FAULTS: JSON.stringify(faults), FAULT_LOG: log });
    return { ...result, line: readFileSync(output, 'utf8'), site: join(fixture.root, 'artifacts/hosted-gates/1234-' + attempt, 'public'),
      renames: existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [],
      terminal: result.root && JSON.parse(readFileSync(join(result.root, 'terminal.json'), 'utf8')) };
  }
  if (process.platform === 'win32') {
    const retried = run(1, [{ kind: 'stage', code: 'EPERM', times: 2 }]);
    assert.equal(retried.line, 'gate_handoff=public-1234-1-passed\n', retried.output);
    assert.deepEqual(retried.renames, ['stage:EPERM', 'stage:EPERM', 'stage', 'stage']);
    assert.equal(retried.terminal.status, 'passed');
    for (const suite of ['smoke', 'sanity']) assert.ok(existsSync(join(retried.site, suite, 'data/execution-summary.json')), suite);
  }
  const persistent = run(2, [{ kind: 'stage', code: 'EPERM', times: -1 }]);
  // Exhausted retries make the stage dashboards unavailable and withhold the upload. The recorded decision stands and
  // the existing dashboard-failure exit code applies.
  assert.equal(persistent.code, 1);
  assert.equal(persistent.line, '');
  assert.deepEqual(persistent.renames, Array(2 * (process.platform === 'win32' ? 8 : 1)).fill('stage:EPERM'));
  assert.equal(persistent.terminal.status, 'passed');
  assert.match(persistent.output, /Stage dashboard unavailable for smoke\.[\s\S]*Stage dashboard unavailable for sanity\.[\s\S]*Gate upload withheld/);
});

test('T08 rejects post-build substitutions, stale attempts, missing approval and output I/O faults', () => {
  const { fixture } = gateFixture();
  const launcher = join(fixture.root, launch);
  const probe = `
      const { writeFileSync, renameSync, unlinkSync } = await import('node:fs');
      const assert = (await import('node:assert/strict')).default;
      const input = { saved, mode, decisions, manifest };
      function reject(change = {}, variables = {}) {
        assert.throws(() => handoffGate({ ...input, ...change }, { ...process.env, ...variables }));
        assert.equal(readFileSync(process.env.GITHUB_OUTPUT, 'utf8'), '');
      }
      reject({}, { GITHUB_RUN_ATTEMPT: '2' });
      reject({}, { GITHUB_RUN_ID: '1235' });
      reject({}, { GITHUB_SHA: 'b'.repeat(40) });
      reject({ saved: { ...saved, runId: 'gate-' + '0'.repeat(32) } });
      reject({ saved: { ...saved, status: 'blocked' } });
      reject({ decisions: new Map() });
      const current = decisions.get('smoke');
      for (const patch of [{ approved: undefined }, { runId: decisions.get('sanity').runId }, { digest: '0'.repeat(64) }]) {
        reject({ decisions: new Map(decisions).set('smoke', { ...current, ...patch }) });
      }
      const extra = resolve(root, 'dashboard/public/unrelated.json');
      writeFileSync(extra, '{}');
      reject();
      unlinkSync(extra);
      for (const name of ['terminal.json', 'complete.json', 'allocation.json', 'dashboard/public/index.html',
        'dashboard/public/smoke/data/execution-summary.json', 'smoke/reports/json/results.json']) {
        const path = resolve(root, name);
        renameSync(path, path + '.tmp');
        reject();
        writeFileSync(path, '{');
        reject();
        unlinkSync(path);
        renameSync(path + '.tmp', path);
      }
      console.log('All substitutions denied');
      const fs = (await import('node:fs')).default;
      fs.appendFileSync = () => { throw new Error('PRIVATE_AUTH_SENTINEL'); };
      (await import('node:module')).syncBuiltinESMExports();
  `;
  writeFileSync(launcher, readFileSync(launcher, 'utf8').replace('      handoffGate({ saved,', probe + '      handoffGate({ saved,'));
  const output = join(fixture.root, 'github-output');
  writeFileSync(output, '');
  const result = execute(fixture.root, 'quick', { GITHUB_OUTPUT: output, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234',
    GITHUB_SHA: 'a'.repeat(40), EXECUTION_STRATEGY: 'quick', GITHUB_RUN_ATTEMPT: '1' });
  assert.match(result.output, /All substitutions denied/);
  assert.match(result.output, /Gate upload withheld/);
  assert.doesNotMatch(result.output, /PRIVATE_AUTH_SENTINEL/);
  assert.equal(result.code, 1);
  assert.equal(readFileSync(output, 'utf8'), '');
  assert.equal(readRun(result, 'public').summary.status, 'passed');
  assert.ok(existsSync(join(fixture.root, 'artifacts/hosted-gates/1234-1/public/index.html')));
});

test('T08 Internal withholds a diagnostic containing a literal workflow credential', () => {
  const { fixture } = gateFixture();
  const output = join(fixture.root, 'github-output');
  writeFileSync(output, '');
  const result = execute(fixture.root, 'quick', { GITHUB_OUTPUT: output, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: '1234',
    GITHUB_SHA: 'a'.repeat(40), EXECUTION_STRATEGY: 'quick', GITHUB_RUN_ATTEMPT: '1',
    PRIVATE_DIAGNOSTICS: 'true', PROBE_SECRET: '1' });
  assert.equal(readFileSync(output, 'utf8'), '');
  assert.equal(result.code, 1);
  assert.ok(!result.output.includes(env.QA_ACCOUNT_TOKEN));
  assert.equal(readRun(result, 'internal').summary.status, 'passed');
});
