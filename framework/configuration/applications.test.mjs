import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';

const applications = {
  notes: { name: 'Notes', testDir: 'automation/tests/notes' },
  records: { name: 'Records', testDir: 'automation/tests/records', target: 'records' },
};
const environments = {
  qa: { baseURL: 'https://notes.example.invalid/', targets: { records: 'https://records.example.invalid/' } },
  uat: { baseURL: 'https://uat-notes.example.invalid/', targets: { records: 'https://uat-records.example.invalid/' } },
};

function consumer(overrides = {}) {
  const fixture = syntheticProject({ applications, environments, ...overrides });
  for (const folder of ['notes', 'notes/nested', 'records']) {
    mkdirSync(join(fixture.root, 'automation/tests', folder), { recursive: true });
  }
  return fixture;
}

test('applications are optional and map to the primary URL or a named environment target', async () => {
  const single = consumer({ applications: undefined });
  const { default: standalone } = await single.load('configuration/project.cjs');
  assert.equal(standalone.resolveApplication(), undefined);
  assert.equal(standalone.resolveEnvironment({}).baseURL, environments.qa.baseURL);

  const multi = consumer();
  const { default: config } = await multi.load('configuration/project.cjs');
  assert.equal(config.applicationBaseURL('notes', { ENV: 'qa' }), environments.qa.baseURL);
  assert.equal(config.applicationBaseURL('records', { ENV: 'uat' }), environments.uat.targets.records);
  assert.equal(config.applicationForTestFile('records/example.spec.ts'), 'records');
  assert.equal(config.applicationForTestFile('../records/example.spec.ts'), undefined);
  assert.throws(() => config.resolveApplication('unknown'), /Unknown application selection/);
});

test('application definitions reject invalid identifiers, names, target mappings, and unsafe or overlapping paths', async () => {
  for (const [definitions, expected] of [
    [{ all: applications.notes }, /application ID/],
    [{ notes: { ...applications.notes, name: '' } }, /display name/],
    [{ notes: { ...applications.notes, target: 'unknown' } }, /named target configured in every environment/],
    [{ notes: { ...applications.notes, testDir: '../notes' } }, /directory below automation\/tests/],
    [{ notes: { ...applications.notes, testDir: 'automation/tests/missing' } }, /existing directory/],
    [{ ...applications, child: { name: 'Child', testDir: 'automation/tests/notes/nested' } }, /must not overlap/],
  ]) {
    await assert.rejects(consumer({ applications: definitions }).load('configuration/project.cjs'), expected);
  }
  const linked = consumer({ applications: { notes: { ...applications.notes, testDir: 'automation/tests/linked' } } });
  symlinkSync(join(linked.root, 'automation/tests/notes'), join(linked.root, 'automation/tests/linked'), 'junction');
  await assert.rejects(linked.load('configuration/project.cjs'), /without symbolic links/);
});

function run(fixture, runner, args, variables = {}) {
  const result = spawnSync(process.execPath, [runner, ...args], {
    cwd: fixture.root, env: { ...process.env, ENV: 'qa', GITHUB_ACTIONS: '', QA_TEST_APPLICATION: '',
      SELECTED_APPLICATION: '', NOTES_TOKEN: '', ...variables }, encoding: 'utf8', timeout: 45_000,
  });
  if (result.error) throw result.error;
  return { output: result.stdout + result.stderr, code: result.status };
}

test('application selection intersects suite membership and native filters and scopes preflight', () => {
  const fixture = consumer({ suitePreflight: 'automation/preflight.cjs' });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(fixture.root, 'playwright.config.ts'));
  writeFileSync(join(fixture.root, 'automation/preflight.cjs'), `
exports.validate = (suite, env, app) => {
  if (suite !== 'smoke' && app !== 'records' && env.NOTES_TOKEN !== 'synthetic') throw new Error('Missing token');
};`);
  for (const [id, tag] of [['notes', '@sanity'], ['records', '@smoke']]) {
    writeFileSync(join(fixture.root, 'automation/tests', id, id + '.spec.ts'), `
import { expect, test } from '@playwright/test';
test('${id} case', { tag: ['${tag}', '@regression'] }, ({ baseURL }) => {
  expect(baseURL).toBe('https://${id}.example.invalid/');
});`);
  }
  const suite = (args, env) => run(fixture, 'framework/configuration/test-suite.cjs', args, env);
  const discovered = suite(['regression', '--app', 'records', '--project=webkit', '--grep=records', 'records.spec.ts', '--list']);
  assert.equal(discovered.code, 0, discovered.output);
  assert.match(discovered.output, /\[webkit\].*records case/);
  assert.match(discovered.output, /Total: 1 test/);
  for (const args of [
    ['smoke', '--app=notes', '--list'],
    ['regression', '--app=records', '--list', '--grep=notes'],
  ]) {
    const empty = suite(args);
    assert.equal(empty.code, 1, empty.output);
    assert.match(empty.output, /No tests found|Total: 0 tests/);
  }
  assert.match(suite(['all', '--app=unknown', '--list']).output, /Unknown application selection/);
  assert.match(suite(['all', '--app=records', '--pass-with-no-tests']).output, /requires matching tests/);
  const unrestricted = suite(['regression', '--app=records', '--project=chromium', '--workers=1', '--reporter=list']);
  assert.equal(unrestricted.code, 0, unrestricted.output);
  const blocked = suite(['sanity', '--app=notes', '--reporter=list']);
  assert.equal(blocked.code, 1, blocked.output);
  assert.match(blocked.output, /Credential validation failed for sanity/);
  const notes = suite(['sanity', '--app=notes', '--reporter=list'], { NOTES_TOKEN: 'synthetic' });
  assert.equal(notes.code, 0, notes.output);
  const gate = run(fixture, 'framework/configuration/quality-gate.mjs', ['release'], { SELECTED_APPLICATION: 'records' });
  assert.equal(gate.code, 1, gate.output);
  assert.match(gate.output, /Quality gates require all applications/);
});

test('dashboard application counts use file ownership and filtered runs cannot publish', async () => {
  const fixture = consumer();
  const { createSummary } = await fixture.load('dashboard/build-dashboard.mjs');
  const spec = (file, status) => ({ file, title: 'same title', tests: [
    { projectName: 'chromium', status, results: [{ duration: 10 }] },
  ] });
  const report = {
    suites: [{ specs: [spec('notes/a.spec.ts', 'expected'), spec('notes/b.spec.ts', 'flaky'),
      spec('records/a.spec.ts', 'unexpected'), spec('records/b.spec.ts', 'skipped')] }],
    stats: { expected: 1, unexpected: 1, flaky: 1, skipped: 1, startTime: '2026-01-01T12:00:00.000Z', duration: 100 },
  };
  const summary = createSummary(report, { SELECTED_BROWSER: 'chromium' });
  assert.equal(summary.statistics.total, 4);
  assert.deepEqual(summary.applications.map(app => app.statistics), [
    { passed: 1, failed: 0, flaky: 1, skipped: 0, total: 2, passPercentage: 50 },
    { passed: 0, failed: 1, flaky: 0, skipped: 1, total: 2, passPercentage: 0 },
  ]);
  assert.deepEqual(summary.applications.map(app => app.browsers[0].status), ['flaky', 'failed']);
  assert.equal(createSummary({ ...report, config: { metadata: { application: 'records' } } },
    { SELECTED_BROWSER: 'chromium' }).executionApplication, 'records');
  const { default: config } = await fixture.load('configuration/project.cjs');
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', ENV: 'qa', PUBLIC_DEMO_APPROVED: 'true' };
  assert.equal(config.isHostedPublication({ ...env, SELECTED_APPLICATION: 'all' }), true);
  assert.equal(config.isHostedPublication({ ...env, SELECTED_APPLICATION: 'records' }), false);
  const { preparePublicReports } = await fixture.load('security/public-reports.mjs');
  const states = [];
  const files = await preparePublicReports('unused', summary, env,
    { ...report, config: { metadata: { application: 'records' } } }, (_, state) => states.push(state));
  assert.equal(files.size, 0);
  assert.deepEqual(states, ['blocked-policy', 'blocked-policy']);

  const reportPath = join(fixture.root, 'artifacts/reports/json/results.json');
  mkdirSync(join(reportPath, '..'), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report));
  const dashboard = run(fixture, 'framework/dashboard/build-dashboard.mjs', [], { SELECTED_BROWSER: 'chromium' });
  assert.equal(dashboard.code, 0, dashboard.output);
  const data = JSON.parse(readFileSync(join(fixture.root, 'artifacts/dashboard/local/data/execution-summary.json'), 'utf8'));
  assert.deepEqual(data.applications, summary.applications);
});
