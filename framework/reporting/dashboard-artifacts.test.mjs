import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';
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

test('error contexts keep separate attempts and use portable Windows dashboard paths', t => {
  const root = rootFor(t);
  const reports = join(root, 'reports');
  const output = join(root, 'dashboard', 'local');
  const longFolder = 'test-case-' + 'a'.repeat(190);
  const names = [longFolder, longFolder + '-retry1'].map(folder => folder + '/error-context.md');
  const content = '# Failure context\n<em>Private</em>';
  mkdirSync(join(reports, 'playwright'), { recursive: true });
  for (const name of names) {
    const file = join(root, 'test-results', name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content);
  }
  writeFileSync(join(root, 'test-results', 'unrelated.md'), 'private notes');
  const report = reportFor('failed');
  const [spec] = report.suites[0].specs;
  spec.id = 'synthetic-case';
  spec.tests[0].results = names.map((name, retry) => ({
    retry, startTime: attemptAt,
    attachments: [{ name: 'error-context', path: 'test-results\\' + name.replaceAll('/', '\\') }],
  }));
  const summary = { artifacts: [], reports: {}, reportStatus: {} };
  const files = new Map();
  const options = { report, output, runId: raw.runId };
  collectPrivateReports(reports, files, summary, options);
  assert.equal(files.size, 2);
  assert.equal(new Set(summary.artifacts.map(item => item.path)).size, 2);
  const ordered = summary.artifacts.toSorted((left, right) => left.retry - right.retry);
  assert.deepEqual(ordered.map(item => [item.name, item.type, item.sourcePath, item.retry, item.title, item.testId, item.browser,
    item.runId, item.executedAt, item.size]), names.map((name, retry) => [
    'error-context.md', 'Error context', 'test-results/' + name, retry, spec.title, spec.id, 'chromium',
    raw.runId, attemptAt, Buffer.byteLength(content),
  ]));
  for (const item of ordered) {
    assert.equal(files.get(item.path).toString(), content);
    if (process.platform === 'win32') {
      assert.ok(resolve(output, 'artifacts', item.sourcePath).length >= 260);
      assert.match(item.path, /^artifacts\/evidence\/[a-f0-9]{24}\.md$/);
      assert.ok(resolve(output, item.path).length < 260);
    }
  }
  const archived = { artifacts: [], reports: {}, reportStatus: {} };
  collectPrivateReports(reports, new Map(), archived, { output });
  assert.deepEqual(archived.artifacts.map(item => item.path), summary.artifacts.map(item => item.path));
  assert.ok(archived.artifacts.every(item => item.retry === undefined));
});

test('a saved document takes its attempt only from an identical recorded attachment copy in its own attempt folder', t => {
  const root = rootFor(t);
  const reports = join(root, 'reports');
  mkdirSync(join(reports, 'playwright'), { recursive: true });
  const save = (name, content) => {
    mkdirSync(join(root, 'test-results', name, '..'), { recursive: true });
    writeFileSync(join(root, 'test-results', name), content);
  };
  save('case/invoice.pdf', '%PDF-first');
  save('case/attachments/order-invoice-1.pdf', '%PDF-first');
  save('case/changed.pdf', '%PDF-changed');
  save('case-retry1/invoice.pdf', '%PDF-retry');
  save('case-retry1/attachments/order-invoice-2.pdf', '%PDF-retry');
  save('loose.pdf', '%PDF-first');
  save('shared/document.pdf', '%PDF-shared');
  save('shared/attachments/first.pdf', '%PDF-shared');
  save('shared/attachments/second.pdf', '%PDF-shared');
  const attach = path => ({ name: 'Order Invoice', contentType: 'application/pdf', path: 'test-results/' + path });
  const report = reportFor('passed');
  const [spec] = report.suites[0].specs;
  spec.id = 'invoice-case';
  spec.tests[0].status = 'flaky';
  spec.tests[0].results = [
    { retry: 0, status: 'failed', startTime: attemptAt,
      attachments: [attach('case/attachments/order-invoice-1.pdf'), attach('shared/attachments/first.pdf')] },
    { retry: 1, status: 'passed', startTime: attemptAt,
      attachments: [attach('case-retry1/attachments/order-invoice-2.pdf'), attach('shared/attachments/second.pdf')] },
  ];
  const summary = { reportIntegrity: true, artifacts: [], reports: {}, reportStatus: {} };
  collectPrivateReports(reports, new Map(), summary, { report, runId: raw.runId });
  const owner = name => {
    const item = summary.artifacts.find(artifact => artifact.sourcePath === 'test-results/' + name);
    return item.testId === undefined ? 'unavailable' : [item.testId, item.browser, item.retry, item.attemptOutcome, item.finalOutcome];
  };
  assert.deepEqual(owner('case/invoice.pdf'), ['invoice-case', 'chromium', 0, 'failed', 'flaky']);
  assert.deepEqual(owner('case-retry1/invoice.pdf'), ['invoice-case', 'chromium', 1, 'passed', 'flaky']);
  assert.equal(owner('case/changed.pdf'), 'unavailable');
  assert.equal(owner('loose.pdf'), 'unavailable');
  assert.equal(owner('shared/document.pdf'), 'unavailable');
  assert.deepEqual(owner('shared/attachments/first.pdf'), ['invoice-case', 'chromium', 0, 'failed', 'flaky']);
});

test('managed evidence survives missing HTML and pairs relocated saved attachment paths without guessing', t => {
  const root = rootFor(t);
  const scope = 'artifacts/runs/' + raw.runId;
  const run = join(root, scope);
  const reports = join(run, 'reports');
  const results = join(run, 'test-results');
  mkdirSync(join(results, 'case-retry1'), { recursive: true });
  mkdirSync(join(reports, 'allure'), { recursive: true });
  writeFileSync(join(results, 'case-retry1/test-failed.png'), 'owned screenshot');
  writeFileSync(join(results, 'test-failed.png'), 'unpaired screenshot');
  writeFileSync(join(results, 'consumer.DOCX'), 'document bytes');
  const recordedRoot = 'C:/original-consumer/' + scope + '/test-results';
  const report = reportFor();
  report.config = { projects: [{ name: 'chromium', outputDir: recordedRoot, repeatEach: 2 }] };
  const spec = report.suites[0].specs[0];
  spec.id = 'native-case';
  spec.file = 'records/case.spec.ts';
  spec.tests[0].status = 'flaky';
  spec.tests[0].results = [{ retry: 0, status: 'failed', startTime: attemptAt,
    attachments: [{ path: recordedRoot + '/case-retry1/test-failed.png' }] }, { retry: 1, status: 'passed' }];
  const summary = { reportIntegrity: true, artifacts: [], reports: {},
    reportStatus: { playwright: { state: 'not-generated' }, allure: { state: 'not-generated' } } };
  const files = new Map();
  collectPrivateReports(reports, files, summary, { managed: true, report, runId: raw.runId,
    applicationMappings: { records: { name: 'Records Console', testDir: 'automation/tests/records' } },
  });
  const owned = summary.artifacts.find(item => item.path.includes('case-retry1'));
  assert.equal(owned.application, 'Records Console');
  assert.equal(owned.testId, 'native-case');
  assert.equal(owned.retry, 0);
  assert.equal(owned.repeatIndex, undefined);
  assert.equal(owned.attemptOutcome, 'failed');
  assert.equal(owned.finalOutcome, 'flaky');
  assert.equal(summary.artifacts.find(item => item.name === 'consumer.DOCX').type, 'Word document');
  assert.equal(summary.artifacts.find(item => item.path === 'artifacts/test-results/test-failed.png').testId, undefined);
  assert.equal(files.get(owned.path).toString(), 'owned screenshot');
  assert.equal(summary.reportStatus.playwright.state, 'not-generated');
  assert.equal(summary.reportStatus.allure.state, 'unavailable');
});

test('public dashboard cannot apply QA approval to a UAT report', t => {
  const reports = rootFor(t);
  const json = join(reports, 'json');
  mkdirSync(json);
  mkdirSync(join(reports, 'test-results'));
  writeFileSync(join(reports, 'test-results/error-context.md'), 'private DOM snapshot');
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
  assert.deepEqual(summary.artifacts, []);
  assert.equal(existsSync(join(dashboardDestination('public'), 'artifacts')), false);
});

test('matches finalized exports to a passed attempt and excludes historical and staging files', async t => {
  const root = rootFor(t);
  const name = 'CASE-1-chromium-repeat0-retry0-' + 'b'.repeat(24) + '.json';
  const current = join(root, raw.runId);
  const oldRun = 'run-20261129T120000000Z-' + 'c'.repeat(32);
  mkdirSync(join(current, '.staging'), { recursive: true });
  mkdirSync(join(root, oldRun));
  const extended = { ...raw, internalNote: 'not part of the reviewed envelope' };
  writeFileSync(join(current, name), JSON.stringify(extended));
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
      assert.deepEqual(JSON.parse(files.get('runtime/' + name)), mode === 'public' ? raw : extended);
      assert.equal(files.get('runtime/exports.zip').subarray(0, 2).toString(), 'PK');
      assert.deepEqual(summary.artifacts, []);
    } else assert.equal(files.size, 0);
  }
});

test('keeps distinct repeat exports with identical payloads and bytes and rejects a duplicate attempt', async t => {
  const root = rootFor(t);
  const current = join(root, raw.runId);
  mkdirSync(current);
  const report = reportFor();
  const [spec] = report.suites[0].specs;
  spec.id = 'native-case';
  const [attempt] = spec.tests[0].results;
  spec.tests[0].status = 'flaky';
  spec.tests[0].results = [ { ...attempt, status: 'failed', retry: 0 }, { ...attempt, retry: 1 } ];
  const repeatedAt = '2026-11-30T12:00:02.000Z';
  const repeated = structuredClone(spec.tests[0]);
  repeated.results[1].startTime = repeatedAt;
  spec.tests.push(repeated);
  const payloads = [0, 1].map(repeatIndex => '  ' + JSON.stringify({
    ...raw, retry: 1, repeatIndex, executedAt: repeatIndex ? repeatedAt : attemptAt, data: { rows: [{ arbitrary: true }, { arbitrary: true }] },
  }) + '\n\n');
  for (const [index, payload] of payloads.entries()) writeFileSync(join(current, 'valid-' + index + '.json'), payload);
  const build = async () => {
    const summary = { reportIntegrity: true, environment: 'qa', runtime: [], artifacts: [] };
    const files = new Map();
    await collectRuntimeData(root, report, 'local', false, files, summary, raw.runId);
    return { files, summary };
  };
  const { files, summary } = await build();
  assert.equal(summary.runtime.length, 2);
  for (const [index, payload] of payloads.entries()) {
    assert.equal(files.get('runtime/valid-' + index + '.json').toString(), payload);
  }
  assert.deepEqual(summary.runtime.map(file => [file.retry, file.attemptOutcome, file.finalOutcome]), [
    [1, 'passed', 'flaky'], [1, 'passed', 'flaky'],
  ]);
  assert.equal(new Set(summary.runtime.map(file => file.caseKey)).size, 1);
  writeFileSync(join(current, 'duplicate.json'), payloads[0]);
  const duplicate = await build();
  assert.equal(duplicate.summary.runtimeStatus.state, 'failed-validation');
  assert.equal(duplicate.files.size, 0);
});

test('runtime download entries identify the owning spec even when two applications use the same title', async t => {
  const project = syntheticProject({ applications: {
    primary: { name: 'Primary', testDir: 'automation/tests/primary' },
    secondary: { name: 'Secondary', testDir: 'automation/tests/secondary' },
  } });
  for (const application of ['primary', 'secondary']) {
    mkdirSync(join(project.root, 'automation/tests', application), { recursive: true });
  }
  const { collectRuntimeData: collect } = await project.load('reporting/dashboard-artifacts.mjs');
  const root = rootFor(t);
  const current = join(root, raw.runId);
  mkdirSync(current);
  const instances = [['primary', attemptAt], ['secondary', '2026-11-30T12:00:02.000Z']];
  const report = reportFor();
  const template = report.suites[0].specs[0];
  report.suites[0].specs = instances.map(([id, executedAt]) => {
    writeFileSync(join(current, id + '.json'), JSON.stringify({ ...raw, executedAt }));
    const spec = structuredClone(template);
    spec.file = id + '/sample.spec.ts';
    spec.tests[0].results[0].startTime = executedAt;
    return spec;
  });
  const summary = { environment: 'qa', runtime: [], artifacts: [] };
  await collect(root, report, 'internal', false, new Map(), summary);
  assert.deepEqual(summary.runtime.map(({ name, application }) => [name, application]).sort(), [
    ['primary.json', 'primary'], ['secondary.json', 'secondary'],
  ]);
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
  const result = await preparePublicReports(root, summary, {
    PUBLIC_DEMO_APPROVED: 'true', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', ENV: 'qa',
  }, report,
    (name, state) => { status[name] = state; });
  assert.equal(result.size, 0);
  assert.deepEqual(status, { playwright: 'failed-validation', allure: 'not-generated' });
  assert.equal(new Set(['local', 'internal', 'public'].map(dashboardDestination)).size, 3);
  assert.throws(() => dashboardDestination('../site'), /REPORT_MODE/);
});

test('local and internal dashboards package generic PDFs and runtime data without a publication policy', () => {
  const { root } = syntheticProject({ publication: undefined });
  const reports = join(root, 'artifacts/reports');
  const runtime = join(root, 'artifacts/runtime-exports', raw.runId);
  for (const folder of ['json', 'playwright', 'allure']) mkdirSync(join(reports, folder), { recursive: true });
  mkdirSync(runtime, { recursive: true });
  const results = join(root, 'artifacts/test-results');
  mkdirSync(results);
  writeFileSync(join(results, 'inspection.pdf'), 'synthetic private PDF');
  writeFileSync(join(reports, 'playwright/index.html'), 'Playwright fixture');
  writeFileSync(join(reports, 'allure/index.html'), 'Allure fixture');
  writeFileSync(join(reports, 'json/results.json'), JSON.stringify(reportFor()));
  writeFileSync(join(runtime, 'record.json'), JSON.stringify(raw));
  for (const mode of ['local', 'internal']) {
    const result = spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs'], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, ENV: 'qa', REPORT_MODE: mode, SELECTED_SUITE: 'all', TEST_OUTCOME: 'success' },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const output = join(root, 'artifacts/dashboard', mode);
    const summary = JSON.parse(readFileSync(join(output, 'data/execution-summary.json'), 'utf8'));
    assert.equal(summary.artifacts.find(item => item.name === 'inspection.pdf')?.type, 'PDF attachment');
    assert.equal(summary.runtime[0]?.type, 'Runtime JSON');
    assert.deepEqual(JSON.parse(readFileSync(join(output, summary.runtime[0].path), 'utf8')), raw);
    assert.equal(readFileSync(join(output, summary.runtimeZip)).subarray(0, 2).toString(), 'PK');
    assert.deepEqual(summary.reports, { playwright: true, allure: true });
  }
});


