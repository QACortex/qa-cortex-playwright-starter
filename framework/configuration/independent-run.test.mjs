import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { syntheticProject, validationEnvironment, writeAllureFixture } from '../security/validation-fixture.mjs';
import { isRunId } from '../utilities/data-export.mts';

const execute = promisify(execFile);
const readJson = (...parts) => JSON.parse(readFileSync(join(...parts), 'utf8'));

function fixture({ application = false } = {}) {
  const testDir = application ? 'automation/tests/notes' : 'automation/tests';
  const { root, load } = syntheticProject({
    publication: undefined,
    ...(application && { applications: { notes: { name: 'Notes', testDir } } }),
  });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(root, 'playwright.config.ts'));
  mkdirSync(join(root, testDir), { recursive: true });
  writeFileSync(join(root, testDir, 'synthetic.spec.ts'), `
    import { test, expect } from '@playwright/test';
    import { writeFile } from 'node:fs/promises';
    import { stageRuntimeData } from '${application ? '../' : ''}../../framework/utilities/data-export.mjs';
    test('synthetic export', { tag: ['@smoke', '@sanity', '@regression'] }, async ({}, info) => {
      const artifact = info.outputPath('synthetic.txt');
      await writeFile(artifact, 'isolated evidence');
      await info.attach('synthetic evidence', { path: artifact });
      await writeFile(info.outputPath('synthetic.pdf'), '%PDF-1.4 synthetic evidence');
      await stageRuntimeData(info, { record: 'synthetic' });
      expect(process.env.SYNTHETIC_FAIL).not.toBe('1');
    });
    test('unrelated selection', () => {});
  `);
  const invoke = async (args, overrides = {}) => {
    try {
      const { stdout } = await execute(process.execPath, args, {
        cwd: root,
        env: validationEnvironment({ ENV: 'qa', QA_CI_RUNTIME_DIAGNOSTICS: '',
          SYNTHETIC_FAIL: '0', ...overrides }),
        timeout: 30_000,
      });
      return { code: 0, stdout };
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const suite = (args = [], overrides = {}) => invoke(['framework/configuration/test-suite.cjs', 'smoke', ...args], overrides);
  return { root, runs: join(root, 'artifacts/runs'), load, suite, invoke };
}

function inspectRun(runs, result, browser = 'chromium') {
  const id = result.stdout.match(/Independent run: (\S+)/)?.[1];
  assert.ok(isRunId(id), result.stdout + result.stderr);
  const root = join(runs, id);
  const summary = readJson(root, 'summary.json');
  assert.equal(summary.runId, id);
  assert.equal(summary.suite, 'smoke');
  assert.equal(summary.environment, 'qa');
  assert.equal(summary.application, null);
  assert.deepEqual(summary.browsers, [browser]);
  assert.equal(summary.status, 'completed');
  assert.ok(summary.completedAt >= summary.startedAt);
  for (const artifact of ['reports/playwright/index.html', 'reports/junit/results.xml',
    'reports/json/results.json', 'reports/runtime-diagnostics.json', 'test-results/.last-run.json']) {
    assert.ok(existsSync(join(root, artifact)), artifact);
  }
  assert.ok(readdirSync(join(root, 'test-results'), { recursive: true }).some(file => file.endsWith('synthetic.txt')));
  assert.ok(readdirSync(join(root, 'allure-results')).some(file => file.endsWith('-result.json')));
  if (summary.outcome === 'passed') {
    const runtime = join(root, 'runtime-exports', id);
    const [record] = readdirSync(runtime);
    assert.equal(readJson(runtime, record).runId, id);
  }
  return summary;
}

test('discovery and legacy reporting retain their existing paths and create no managed history', async () => {
  const { root, runs, suite, invoke } = fixture();
  const listing = await suite(['--list']);
  assert.equal(listing.code, 0, listing.stderr);
  assert.match(listing.stdout, /Total: 1 test/);
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const direct = await invoke([cli, 'test', '--list', '--project=chromium']);
  assert.equal(direct.code, 0, direct.stdout + direct.stderr);
  assert.match(direct.stdout, /Total: 2 tests/);
  assert.equal(existsSync(join(root, 'artifacts')), false);
  const native = await invoke([cli, 'test', '--grep=unrelated selection', '--project=chromium', '--output=custom-output', '--reporter=list']);
  assert.equal(native.code, 0, native.stdout + native.stderr);
  const legacy = await invoke([cli, 'test', '--grep=synthetic export', '--project=chromium']);
  assert.equal(legacy.code, 0, legacy.stdout + legacy.stderr);
  assert.equal(existsSync(join(root, 'artifacts/reports/playwright/index.html')), true);
  assert.equal(existsSync(join(root, 'artifacts/runtime-exports')), true);
  assert.equal(existsSync(runs), false);

  const failure = await invoke([cli, 'test', '--grep=synthetic export', '--project=chromium'], { SYNTHETIC_FAIL: '1' });
  assert.equal(failure.code, 1, failure.stdout + failure.stderr);
  const legacyState = join(root, 'artifacts/test-results/.last-run.json');
  const original = readFileSync(legacyState);
  const rerun = await invoke(['framework/configuration/test-suite.cjs', '--failed', '--project=chromium']);
  assert.equal(rerun.code, 0, rerun.stdout + rerun.stderr);
  const rerunId = rerun.stdout.match(/Independent run: (\S+)/)[1];
  assert.equal(readJson(runs, rerunId, 'summary.json').executionType, 'failed-test-rerun');
  assert.deepEqual(readFileSync(legacyState), original);
});

test('sequential and concurrent Playwright runs isolate reports, evidence and runtime exports', async () => {
  const { root, runs, suite } = fixture();
  const firstResult = await suite();
  assert.equal(firstResult.code, 0, firstResult.stdout + firstResult.stderr);
  const first = inspectRun(runs, firstResult);
  const failedResult = await suite([], { SYNTHETIC_FAIL: '1' });
  assert.equal(failedResult.code, 1, failedResult.stdout + failedResult.stderr);
  const failed = inspectRun(runs, failedResult);
  assert.equal(failed.outcome, 'failed');
  assert.equal(readJson(runs, 'latest.json').runId, failed.runId);

  const concurrent = await Promise.all([suite(), suite(['--project=firefox'])]);
  const completed = concurrent.map((result, index) => {
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return inspectRun(runs, result, index === 0 ? 'chromium' : 'firefox');
  });
  assert.equal(new Set([first, failed, ...completed].map(summary => summary.runId)).size, 4);
  assert.deepEqual(readJson(runs, first.runId, 'summary.json'), first);
  const pointer = readJson(runs, 'latest.json');
  const newest = completed.find(summary => summary.runId === pointer.runId);
  assert.ok(newest);
  assert.equal(pointer.completedAt, completed.map(summary => summary.completedAt).sort().at(-1));
  assert.match(pointer.completionTick, /^\d+$/);
  const discovery = await suite(['--list', '--reporter=list']);
  assert.equal(discovery.code, 0, discovery.stderr);
  assert.equal(readJson(runs, 'latest.json').runId, newest.runId);
  assert.equal(readdirSync(runs).length, 5);
  assert.equal(existsSync(join(root, 'artifacts/reports')), false);
  // Every managed run was finalised, so no execution owner markers remain.
  assert.deepEqual(readdirSync(join(root, 'artifacts/.owners'), { recursive: true }), ['runs']);
});

test('complete summaries are atomically replaced and stale or interrupted runs cannot advance latest', async () => {
  const { runs, load } = fixture();
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  const start = () => lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
  const newer = start();
  const older = start();
  const interrupted = start();
  const aborted = start();
  const tied = start();
  const summaryPath = join(runs, newer.runId, 'summary.json');
  const allocation = readJson(runs, newer.runId, 'summary.json');
  assert.equal(allocation.status, 'running');
  assert.equal(existsSync(join(runs, 'latest.json')), false);
  lifecycle.recordRunOutcome(newer.runId, 'passed', ['chromium']);
  lifecycle.recordRunOutcome(older.runId, 'passed', ['chromium']);
  lifecycle.recordRunOutcome(tied.runId, 'passed', ['chromium']);
  const originalFile = statSync(summaryPath, { bigint: true }).ino;
  await lifecycle.finishRun(newer.runId, { code: 0, completedAt: '2030-01-01T00:00:02.000Z', completionTick: 20n });
  assert.notEqual(statSync(summaryPath, { bigint: true }).ino, originalFile);
  await lifecycle.finishRun(older.runId, { code: 0, completedAt: '2030-01-01T00:00:01.000Z' });
  await lifecycle.finishRun(tied.runId, { code: 0, completedAt: '2030-01-01T00:00:02.000Z', completionTick: 19n });
  lifecycle.recordRunOutcome(interrupted.runId, 'passed', ['chromium']);
  await lifecycle.finishRun(interrupted.runId, { code: 1, signal: 'SIGINT' });
  await lifecycle.finishRun(aborted.runId, { code: 1 });
  assert.equal(readJson(runs, interrupted.runId, 'summary.json').status, 'interrupted');
  assert.equal(readJson(runs, aborted.runId, 'summary.json').status, 'aborted');
  assert.equal(readJson(runs, 'latest.json').runId, newer.runId);
  assert.deepEqual(readdirSync(join(runs, newer.runId)), ['summary.json']);
  assert.equal(readJson(runs, newer.runId, 'summary.json').status, 'completed');
});

test('run paths reject invalid IDs, traversal and junctions while gate paths retain their layout', async () => {
  const { root, runs, load } = fixture();
  const { default: project } = await load('configuration/project.cjs');
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  assert.throws(() => project.runPath('../outside'), /Invalid independent run ID/);
  const { runId } = lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
  assert.throws(() => project.runPath(runId, '../outside'), /escapes its run/);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(runs, runId, 'reports'), 'junction');
  assert.throws(() => project.assertArtifactPath(project.runPath(runId, 'reports/json')), /real directories/);
  const gate = 'gate-' + 'a'.repeat(32);
  assert.equal(
    project.gateStage({ QA_CORTEX_GATE_RUN: gate, QA_CORTEX_GATE_STAGE: 'smoke', QA_CORTEX_RUN_ID: runId }).path,
    join(root, 'artifacts/quality-gates', gate, 'smoke'),
  );
});

test('report commands resolve exactly one run and legacy reports remain available before managed execution', async () => {
  const { root, runs, load, suite, invoke } = fixture();
  const { default: selection } = await load('configuration/run-selection.cjs');
  const { default: reports } = await load('reporting/local-reports.cjs');
  const report = (operation, id) => invoke(['framework/reporting/local-reports.cjs', operation, ...(id === undefined ? [] : ['--run=' + id])]);
  assert.equal(selection.selectRun(), null);
  assert.match((await report('html')).stderr, /Playwright HTML report unavailable/);
  const legacyHtml = join(root, 'artifacts/reports/playwright');
  mkdirSync(legacyHtml, { recursive: true });
  writeFileSync(join(legacyHtml, 'index.html'), 'legacy report');
  reports.execute('html', selection.selectRun(), (_cli, args) => assert.deepEqual(args, ['show-report', legacyHtml]));
  assert.equal((await report('clean')).code, 0);
  assert.equal(existsSync(legacyHtml), false);
  const firstResult = await suite();
  assert.equal(firstResult.code, 0, firstResult.stderr);
  const first = inspectRun(runs, firstResult);
  const firstPointer = readFileSync(join(runs, 'latest.json'));
  const secondResult = await suite();
  assert.equal(secondResult.code, 0, secondResult.stderr);
  const second = inspectRun(runs, secondResult);
  assert.equal(selection.selectRun().runId, second.runId);
  assert.equal(selection.selectRun(first.runId).runId, first.runId);
  assert.match((await report('html', '../outside')).stderr, /Invalid independent run ID/);
  assert.match((await report('html', first.runId.slice(0, -32) + 'f'.repeat(32))).stderr, /Selected run was not found/);
  const html = (...args) => reports.execute('html', selection.selectRun(first.runId), ...args);
  html((_cli, args) => assert.deepEqual(args, ['show-report', join(runs, first.runId, 'reports/playwright')]));
  const chosen = selection.selectRun();
  const calls = [];
  const release = selection.lockArtifacts(chosen);
  try {
    assert.equal(reports.execute('allure', chosen, (_cli, args) => {
      calls.push(args);
      return 17;
    }), 17);
    assert.equal(calls.length, 1);
    calls.length = 0;
    assert.equal(reports.execute('allure', chosen, (_cli, args) => {
      calls.push(args);
      if (args[0] === 'generate') {
        writeFileSync(join(runs, 'latest.json'), firstPointer);
        writeAllureFixture(args.at(-1), 'isolated synthetic HTML');
      }
      return 0;
    }), 0);
    assert.deepEqual(calls[0].slice(0, -1),
      ['generate', join(runs, second.runId, 'allure-results'), '--clean', '--output']);
    assert.equal(dirname(calls[0].at(-1)), join(runs, second.runId, 'reports/allure-generations'));
    assert.match(basename(calls[0].at(-1)), /^g-/);
    assert.deepEqual(calls[1], ['open', calls[0].at(-1)]);
    assert.equal(existsSync(join(runs, first.runId, 'reports/allure')), false);
    const original = calls[0].at(-1);
    assert.throws(() => reports.execute('allure-generate', chosen, (_cli, args) => {
      writeFileSync(join(args.at(-1), 'index.html'), 'partial report');
      return 0;
    }), /missing an index dependency.*retained/);
    reports.execute('allure-open', chosen, (_cli, args) => assert.deepEqual(args, ['open', original]));
    assert.equal(reports.execute('allure-generate', chosen, (_cli, args) => {
      writeAllureFixture(args.at(-1), 'new report');
      return 0;
    }), 0);
    reports.execute('allure-open', chosen, (_cli, args) => {
      assert.notEqual(args[1], original);
      assert.match(readFileSync(join(args[1], 'index.html'), 'utf8'), /new report/);
    });
    assert.match(readFileSync(join(original, 'index.html'), 'utf8'), /isolated synthetic HTML/);
    assert.match((await report('clean', second.runId)).stderr, /artifacts are locked/);
  } finally {
    release();
  }
  assert.equal((await report('clean', second.runId)).code, 0);
  assert.equal(existsSync(join(runs, second.runId, 'runtime-exports', second.runId)), true);
  assert.equal(existsSync(join(runs, second.runId, 'summary.json')), true);
  assert.equal(existsSync(join(runs, first.runId, 'reports/playwright/index.html')), true);
  assert.equal(existsSync(join(runs, second.runId, 'reports')), false);
  assert.match((await report('html', second.runId)).stderr, /report unavailable for the selected execution/);
  assert.equal(existsSync(join(root, 'artifacts/reports')), false);
});

test('dashboard uses the selected run and native failure rerun preserves source evidence and selection', async () => {
  const { root, runs, suite, invoke } = fixture({ application: true });
  const failure = await suite(['--project=firefox', '--app=notes', '--grep=synthetic export', '--repeat-each=2'],
    { SYNTHETIC_FAIL: '1', ENV: 'uat' });
  assert.equal(failure.code, 1, failure.stderr);
  const id = failure.stdout.match(/Independent run: (\S+)/)[1];
  const original = readJson(runs, id, 'summary.json');
  const nativeFile = join(runs, id, 'test-results/.last-run.json');
  const state = readFileSync(nativeFile);
  assert.equal(JSON.parse(state).failedTests.length, 2);
  const rerun = await invoke(['framework/configuration/test-suite.cjs', '--failed', '--run=' + id]);
  assert.equal(rerun.code, 0, rerun.stdout + rerun.stderr);
  const rerunId = rerun.stdout.match(/Independent run: (\S+)/)[1];
  assert.notEqual(rerunId, id);
  assert.match(rerun.stdout, /2 passed/);
  assert.deepEqual(readFileSync(nativeFile), state);
  assert.deepEqual(readJson(runs, id, 'summary.json'), original);
  const rerunSummary = readJson(runs, rerunId, 'summary.json');
  assert.equal(rerunSummary.sourceRunId, id);
  assert.equal(rerunSummary.executionType, 'failed-test-rerun');
  assert.equal(rerunSummary.environment, 'uat');
  assert.equal(rerunSummary.suite, 'smoke');
  assert.equal(rerunSummary.application, 'notes');
  assert.deepEqual(rerunSummary.browsers, ['firefox']);
  const build = ['framework/dashboard/build-dashboard.mjs', '--run=' + rerunId];
  const dashboard = await invoke(build, { REPORT_MODE: 'internal', SELECTED_SUITE: 'all' });
  assert.equal(dashboard.code, 0, dashboard.stdout + dashboard.stderr);
  const directory = join(runs, rerunId, 'dashboard/internal');
  const summary = readJson(directory, 'data/execution-summary.json');
  assert.equal(summary.suite, 'smoke');
  assert.equal(summary.environment, 'uat');
  assert.equal(summary.browser, 'firefox');
  assert.equal(summary.executionApplication, 'notes');
  assert.equal(summary.frameworkVersion, rerunSummary.frameworkVersion);
  assert.equal(summary.runtime.length, 2);
  assert.ok(summary.artifacts.some(artifact => artifact.name.endsWith('.pdf')));
  assert.ok(existsSync(join(directory, 'runtime/exports.zip')));
  assert.ok(existsSync(join(directory, 'artifacts/runtime-diagnostics.json')));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const preview = execFile(process.execPath, ['framework/dashboard/preview-dashboard.mjs', '--run=' + rerunId], {
    cwd: root, env: validationEnvironment({ REPORT_MODE: 'internal', DASHBOARD_PORT: String(port) }),
  });
  try {
    const [output] = await once(preview.stdout, 'data', { signal: AbortSignal.timeout(10_000) });
    const url = String(output).match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]*/)[0];
    const response = await fetch(new URL('data/execution-summary.json', url), { signal: AbortSignal.timeout(5_000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), summary);
  } finally {
    preview.kill();
    await once(preview, 'close');
  }
  const blocked = await invoke(build, { REPORT_MODE: 'public', PUBLIC_DEMO_APPROVED: 'true' });
  assert.equal(blocked.code, 1);
  assert.match(blocked.stderr, /requires a matching authorized hosted execution|An explicit hosted run ID is required|Invalid hosted workflow identity/);
  assert.equal(existsSync(join(runs, rerunId, 'dashboard/public')), false);
  const noFailures = await invoke(['framework/configuration/test-suite.cjs', '--failed']);
  assert.match(noFailures.stderr, /contains no failed tests/);

  mkdirSync(join(root, 'artifacts/reports'), { recursive: true });
  writeFileSync(join(root, 'artifacts/reports/legacy.txt'), 'previous execution');
  const fresh = await invoke(['framework/configuration/test-suite.cjs', '--fresh', '--project=chromium', '--grep=synthetic export']);
  assert.equal(fresh.code, 0, fresh.stdout + fresh.stderr);
  const freshId = fresh.stdout.match(/Independent run: (\S+)/)[1];
  assert.equal(readJson(runs, freshId, 'summary.json').suite, 'all');
  assert.deepEqual(readFileSync(nativeFile), state);
  assert.ok(existsSync(join(root, 'artifacts/reports/legacy.txt')));
});

test('T07 partial native failure state and truncated report metadata stop rerun before allocation', async () => {
  const { runs, load, invoke } = fixture();
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  const { default: selection } = await load('configuration/run-selection.cjs');
  const { default: project } = await load('configuration/project.cjs');
  const { runId } = lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' },
    selectionFingerprint: selection.fingerprintSelection(project.resolveSuite('smoke')) });
  lifecycle.recordRunOutcome(runId, 'failed', ['chromium']);
  await lifecycle.finishRun(runId, { code: 1 });
  const state = join(runs, runId, 'test-results/.last-run.json');
  const report = join(runs, runId, 'reports/json/results.json');
  mkdirSync(dirname(state), { recursive: true });
  mkdirSync(dirname(report), { recursive: true });
  writeFileSync(report, '{"config":');
  const before = readdirSync(runs);
  for (const input of ['{"status":"failed",', JSON.stringify({ status: 'failed', failedTests: ['a'.repeat(20) + '-' + 'b'.repeat(20)] })]) {
    writeFileSync(state, input);
    const result = await invoke(['framework/configuration/test-suite.cjs', '--failed', '--run=' + runId]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /failure state or required report metadata is invalid/);
    assert.deepEqual(readdirSync(runs), before);
    assert.equal(readFileSync(state, 'utf8'), input);
    assert.equal(existsSync(join(runs, runId, '.report-lock')), false);
  }
  const build = await invoke(['framework/dashboard/build-dashboard.mjs', '--run=' + runId], { REPORT_MODE: 'local' });
  assert.equal(build.code, 0, build.stderr);
  const view = readJson(runs, runId, 'dashboard/local/data/execution-summary.json');
  assert.equal(view.dataStatus, 'unavailable');
  assert.equal(view.reportIntegrity, false);
  assert.notEqual(view.status, 'passed');
});

test('cleanup declines active, interrupted or unsafe runs and pointer lock recovery is bounded', async () => {
  const { runs, load, invoke } = fixture();
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  const { default: selection } = await load('configuration/run-selection.cjs');
  const start = () => lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } }).runId;
  const active = start();
  const clean = id => invoke(['framework/reporting/local-reports.cjs', 'clean', '--run=' + id]);
  assert.match((await clean(active)).stderr, /still running/);
  await lifecycle.finishRun(active, { code: 1, signal: 'SIGINT' });
  assert.match((await clean(active)).stderr, /Only a completed independent run/);
  const locked = start();
  const pointerLock = join(runs, '.latest-lock');
  mkdirSync(pointerLock);
  lifecycle.recordRunOutcome(locked, 'passed', ['chromium']);
  await assert.rejects(lifecycle.finishRun(locked, { code: 0 }), /Latest-run pointer is locked/);
  assert.ok(existsSync(pointerLock));
  assert.equal(selection.selectRun(locked).status, 'completed');
  assert.throws(() => selection.selectRun(), /No latest completed run/);
  rmdirSync(pointerLock);
  const next = start();
  lifecycle.recordRunOutcome(next, 'passed', ['chromium']);
  await lifecycle.finishRun(next, { code: 0 });
  assert.equal(selection.selectRun().runId, next);
  symlinkSync(join(runs, active), join(runs, next, 'reports'), 'junction');
  assert.match((await clean(next)).stderr, /real directories/);
  assert.equal(selection.selectRun(active).status, 'interrupted');
});
