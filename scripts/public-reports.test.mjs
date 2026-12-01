import assert from 'node:assert/strict';
import test from 'node:test';
import { demoCredentialsApproved, isPlaywrightRunMetadataApproved, isReportOutputFile, preparePublicReports } from './public-reports.mjs';
import { createSummary, resolveDashboardReportInputs } from './build-dashboard.mjs';
import { resolve } from 'node:path';

const env = {
  GITHUB_ACTIONS: 'true',
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_REPOSITORY: 'QACortex/qa-cortex-playwright-starter',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_RUN_ID: '46386662556',
};
const repository = env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY;
const ci = {
  commitHash: env.GITHUB_SHA,
  commitHref: repository + '/commit/' + env.GITHUB_SHA,
  buildHref: repository + '/actions/runs/' + env.GITHUB_RUN_ID,
};
const metadata = { framework: 'QA Cortex Playwright Starter', environment: 'qa', actualWorkers: 1 };

test('accepts local metadata and the approved GitHub Actions metadata', () => {
  assert.equal(isPlaywrightRunMetadataApproved(metadata, {}), true);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, env), true);
});

test('rejects unexpected metadata fields and untrusted CI context', () => {
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, gitDiff: 'example' }, env), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, {}), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, { ...env, GITHUB_REPOSITORY: 'fork/example' }), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: { ...ci, prTitle: 'example' } }, env), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: null }, env), false);
});

test('rejects incorrect commits, runs and report-supplied URL variations', () => {
  for (const invalid of [
    { ...ci, commitHash: 'b'.repeat(40) },
    { ...ci, commitHref: repository + '/commit/' + 'b'.repeat(40) },
    { ...ci, commitHref: ci.commitHref.replace('github.com', 'github.com.example.invalid') },
    { ...ci, buildHref: repository + '/actions/runs/999' },
    { ...ci, buildHref: ci.buildHref + '?token=example' },
  ]) {
    assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: invalid }, env), false);
  }
});

test('Allure invoice output recognizes the observed 15 and 16 hexadecimal ID lengths', () => {
  for (const file of ['4da4962ee3df343.pdf', '8b69ca8c3b57578e.pdf']) {
    assert.equal(isReportOutputFile('allure/data/attachments/' + file), true);
  }
});

test('Allure invoice output rejects other lengths, traversal, uppercase and unsupported types', () => {
  for (const file of [
    'a'.repeat(14) + '.pdf', 'a'.repeat(17) + '.pdf',
    'ABCD12345678901.pdf', 'zzzzzzzzzzzzzzz.pdf', '4da4962ee3df343.png',
    'nested/4da4962ee3df343.pdf', '../4da4962ee3df343.pdf',
  ]) {
    assert.equal(isReportOutputFile('allure/data/attachments/' + file), false);
  }
});

test('no suite can bypass the requirement for usable execution provenance', async () => {
  const originalWarn = console.warn;
  try {
    const messages = [];
    console.warn = message => messages.push(message);
    const summary = { suite: 'regression', status: 'passed', dataStatus: 'complete' };
    const files = await preparePublicReports('unused', summary, { ...env, PUBLIC_DEMO_APPROVED: 'true' });
    assert.equal(files.size, 0);
    assert.deepEqual(messages, ['Full public reports require usable Playwright execution identities.']);
  } finally {
    console.warn = originalWarn;
  }
});

test('multi-scenario dashboard summary includes counts but omits credentials, customer fields and attachments', () => {
  const simulatedReport = {
    stats: { expected: 6, unexpected: 0, flaky: 0, skipped: 0, startTime: '2026-11-30T12:00:00Z', duration: 1000 },
    suites: [{ specs: ['existing', 'registration'].map(title => ({
      title: title + '-unapproved-user',
      tests: ['chromium', 'firefox', 'webkit'].map(projectName => ({
        status: 'expected', projectName,
        results: [{ duration: 300, attachments: [{ path: 'private-invoice.pdf' }] }],
      })),
    })) }],
  };
  const summary = createSummary(simulatedReport, {
    ...env, ENV: 'qa', SELECTED_BROWSER: 'all', SELECTED_SUITE: 'future-smoke-suite', TEST_OUTCOME: 'success',
  });
  assert.equal(summary.suite, 'future-smoke-suite');
  assert.equal(summary.dataStatus, 'complete');
  assert.equal(summary.statistics.passed, 6);
  assert.deepEqual(summary.browsers.map(item => item.status), ['passed', 'passed', 'passed']);
  assert.doesNotMatch(JSON.stringify(summary), /unapproved-user|private-invoice/);
});

test('dashboard uses companion reports from the selected JSON report root only', () => {
  const archived = resolve('archived-run');
  const input = resolve(archived, 'json', 'results.json');
  assert.deepEqual(resolveDashboardReportInputs(input), { reportPath: input, reportRoot: archived });
  const standalone = resolve(archived, 'results.json');
  assert.deepEqual(resolveDashboardReportInputs(standalone), { reportPath: standalone, reportRoot: null });
  const renamed = resolve(archived, 'json', 'other.json');
  assert.deepEqual(resolveDashboardReportInputs(renamed), { reportPath: renamed, reportRoot: null });
  assert.equal(resolveDashboardReportInputs().reportRoot, resolve('reports'));
});

test('Allure case IDs accept observed short lowercase hex while rejecting unrelated paths', () => {
  for (const id of ['a'.repeat(15), 'b'.repeat(16)]) {
    assert.equal(isReportOutputFile('allure/data/test-cases/' + id + '.json'), true);
  }
  for (const id of ['a'.repeat(14), 'b'.repeat(17), 'C'.repeat(15), '../' + 'a'.repeat(15)]) {
    assert.equal(isReportOutputFile('allure/data/test-cases/' + id + '.json'), false);
  }
});

test('public credential approval rejects partial and unreviewed registration inputs', () => {
  const approvedDefault = { QA_USERNAME: 'demo@qacortex.com', QA_PASSWORD: ['Test', '123'].join('@') };
  const approvedRegistration = {
    QA_REGISTRATION_EMAIL: 'registration-automation@example.invalid',
    QA_REGISTRATION_PASSWORD: 'QaSynthetic-' + 'a'.repeat(32) + '!',
  };
  assert.equal(demoCredentialsApproved(approvedDefault), true);
  assert.equal(demoCredentialsApproved({ ...approvedDefault, ...approvedRegistration }), true);
  assert.equal(demoCredentialsApproved({ ...approvedDefault, QA_REGISTRATION_EMAIL: approvedRegistration.QA_REGISTRATION_EMAIL }), false);
  assert.equal(demoCredentialsApproved({ ...approvedDefault, ...approvedRegistration, QA_REGISTRATION_PASSWORD: 'unreviewed' }), false);
  assert.equal(demoCredentialsApproved({ ...approvedDefault, ...approvedRegistration, QA_REGISTRATION_EMAIL: 'unreviewed@example.invalid' }), false);
});
