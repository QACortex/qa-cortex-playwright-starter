import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject } from '../security/validation-fixture.mjs';
const fixture = syntheticProject();
const { collectPrivateReports, collectRuntimeData } = await fixture.load('reporting/dashboard-artifacts.mjs');
const { createSummary, dashboardDestination } = await fixture.load('dashboard/build-dashboard.mjs');
const { preparePublicReports } = await fixture.load('security/public-reports.mjs');

const timestamp = '2026-11-30T12:00:00.000Z';
const attemptAt = '2026-11-30T12:00:01.000Z';
const raw = {
  schemaVersion: 1, runId: 'run-20261130T120000000Z-' + 'a'.repeat(32),
  testId: 'CASE-1', testTitle: 'Record lifecycle',
  project: 'chromium', environment: 'qa', retry: 0, repeatIndex: 0,
  executedAt: attemptAt, status: 'passed',
  data: { resourceId: 'record-100' },
};

function rootFor(t) {
  const root = mkdtempSync(join(tmpdir(), 'qa-dashboard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function reportFor(status = 'passed') {
  const passed = status === 'passed';
  return {
    stats: { startTime: timestamp, duration: 5000, expected: Number(passed), unexpected: Number(!passed), flaky: 0, skipped: 0 },
    suites: [{ specs: [{ title: raw.testTitle, tests: [{
      projectName: 'chromium', status: passed ? 'expected' : 'unexpected',
      expectedStatus: 'passed', results: [{ startTime: attemptAt, duration: 100, status, retry: 0 }],
    }] }] }],
  };
}

test('public dashboard cannot apply QA approval to a UAT report', t => {
  const reports = rootFor(t);
  const json = join(reports, 'json');
  mkdirSync(json);
  const path = join(json, 'results.json');
  writeFileSync(path, JSON.stringify({ ...reportFor(), config: { metadata: { environment: 'uat' } } }));
  const result = spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs', path], {
    cwd: fixture.root, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, ENV: 'qa', GITHUB_ACTIONS: 'false', REPORT_MODE: 'public', PUBLIC_DEMO_APPROVED: 'true' },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const summary = JSON.parse(readFileSync(join(dashboardDestination('public'), 'data', 'execution-summary.json'), 'utf8'));
  assert.equal(summary.reportStatus.playwright.state, 'blocked-policy');
  assert.equal(summary.reportStatus.allure.state, 'blocked-policy');
});

test('matches finalized exports to a passed attempt and excludes historical and staging files', async t => {
  const root = rootFor(t);
  const name = 'CASE-1-chromium-repeat0-retry0-' + 'b'.repeat(24) + '.json';
  const current = join(root, raw.runId);
  const oldRun = 'run-20261129T120000000Z-' + 'c'.repeat(32);
  mkdirSync(join(current, '.staging'), { recursive: true });
  mkdirSync(join(root, oldRun));
  writeFileSync(join(current, name), JSON.stringify(raw));
  writeFileSync(join(current, '.staging', 'temporary.json'), '{}');
  writeFileSync(join(root, oldRun, name), JSON.stringify({ ...raw, runId: oldRun, executedAt: '2026-11-29T12:00:00.000Z' }));
  for (const [mode, approved, report, expected] of [
    ['internal', false, reportFor(), 'available'],
    ['public', true, reportFor(), 'available'],
    ['public', false, reportFor(), 'blocked-policy'],
    ['local', false, reportFor('failed'), 'not-generated'],
  ]) {
    const summary = { environment: 'qa', runtime: [], artifacts: [], runtimeStatus: { state: 'not-generated' } };
    const files = new Map();
    await collectRuntimeData(root, report, mode, approved, files, summary);
    assert.equal(summary.runtimeStatus.state, expected);
    if (expected === 'available') {
      assert.deepEqual([...files.keys()], ['runtime/' + name, 'runtime/exports.zip']);
      assert.deepEqual(JSON.parse(files.get('runtime/' + name)), raw);
      assert.equal(files.get('runtime/exports.zip').subarray(0, 2).toString(), 'PK');
    } else assert.equal(files.size, 0);
  }
});

test('failed and partial executions retain available private reports and omit missing or stale reports', t => {
  const fixture = rootFor(t);
  const root = join(fixture, 'reports');
  mkdirSync(join(root, 'playwright'), { recursive: true });
  mkdirSync(join(fixture, 'test-results'));
  writeFileSync(join(root, 'playwright/index.html'), 'native');
  writeFileSync(join(root, '../test-results/trace.zip'), 'trace');
  writeFileSync(join(root, '../test-results/auth.json'), 'synthetic state');
  const summary = createSummary(reportFor('failed'), { SELECTED_BROWSER: 'all', TEST_OUTCOME: 'failure' });
  summary.artifacts = [];
  summary.reportStatus = { allure: { state: 'not-generated' } };
  assert.equal(summary.status, 'failed');
  assert.equal(summary.dataStatus, 'partial');
  const files = new Map();
  collectPrivateReports(root, files, summary);
  assert.deepEqual([...files.keys()], ['playwright/index.html', 'artifacts/test-results/trace.zip']);
  assert.equal(summary.reportStatus.allure.state, 'not-generated');
  utimesSync(join(root, 'playwright/index.html'), new Date(0), new Date(0));
  collectPrivateReports(root, new Map(), summary);
  assert.equal(summary.reportStatus.playwright.state, 'failed-validation');
});

test('partial execution reaches independent public checks and output paths are separated', async t => {
  const root = rootFor(t);
  mkdirSync(join(root, 'playwright'));
  writeFileSync(join(root, 'playwright/index.html'), 'untrusted');
  const report = reportFor('failed');
  const summary = createSummary(report, { SELECTED_BROWSER: 'all' });
  const status = {};
  const result = await preparePublicReports(root, summary, { PUBLIC_DEMO_APPROVED: 'true' }, report,
    (name, state) => { status[name] = state; });
  assert.equal(result.size, 0);
  assert.deepEqual(status, { playwright: 'failed-validation', allure: 'not-generated' });
  assert.equal(new Set(['local', 'internal', 'public'].map(dashboardDestination)).size, 3);
  assert.throws(() => dashboardDestination('../site'), /REPORT_MODE/);
});


