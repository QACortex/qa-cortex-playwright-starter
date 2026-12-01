import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectPrivateReports, collectRuntimeData, isPublicRuntimeExport, publicRuntimeRecord } from '../framework/reporting/dashboard-artifacts.mjs';
import { createSummary, dashboardDestination } from '../framework/dashboard/build-dashboard.mjs';
import { demoCredentialsApproved, isPublicFillApproved, preparePublicReports } from '../framework/security/public-reports.mjs';

const timestamp = '2026-11-30T12:00:00.000Z';
const attemptAt = '2026-11-30T12:00:01.000Z';
const raw = {
  schemaVersion: 1, runId: 'run-20261130T120000000Z-' + 'a'.repeat(32),
  testId: 'TC-02', testTitle: 'TC-02 – Existing User Shopping End-to-End',
  project: 'chromium', environment: 'qa', retry: 0, repeatIndex: 0,
  executedAt: attemptAt, status: 'passed',
  data: {
    orderNumber: 'QA-ABCDEF12-1234-1234-1234-123456789ABC',
    orderDate: '30 Nov 2026, 12:00 (UK time)', currency: 'GBP', couponCode: 'QA10',
    products: [
      { name: 'Apple iPhone 15', quantity: 2, unitPricePence: 200, subtotalPence: 400 },
      { name: 'Dell Inspiron 15', quantity: 1, unitPricePence: 100, subtotalPence: 100 },
    ],
    subtotalPence: 500, discountPence: 50, deliveryChargePence: 100, totalAmountPence: 550,
  },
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

test('public runtime schema rejects extra fields, credentials, freeform customer values and inconsistent money', () => {
  assert.equal(isPublicRuntimeExport(raw), true);
  for (const change of [
    { data: { ...raw.data, accountToken: 'synthetic-unapproved-token' } },
    { data: { ...raw.data, orderNumber: 'synthetic-unapproved-token' } },
    { data: { ...raw.data, totalAmountPence: 551 } },
    { testId: 'TC-05', data: { customer: 'unreviewed' } },
  ]) assert.equal(isPublicRuntimeExport({ ...raw, ...change }), false);
});

test('matches finalized exports to a passed attempt and excludes historical and staging files', async t => {
  const root = rootFor(t);
  const name = 'TC-02-chromium-repeat0-retry0-' + 'b'.repeat(24) + '.json';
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


test('credential-free Smoke may enter content validation without granting other blank inputs approval', () => {
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'smoke' }), true);
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'smoke', QA_USERNAME: 'unreviewed' }), false);
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'all' }), false);
});

test('only the reviewed synthetic Lab form values qualify', () => {
  for (const value of ['Synthetic Lab User', 'lab-user@example.invalid', 'Demo Address',
    'Synthetic Lab Customer', 'lab-feedback@example.invalid', 'Synthetic feedback for automation.']) {
    assert.equal(isPublicFillApproved(value), true);
  }
  for (const value of ['another-user@example.invalid', 'Synthetic Lab Customer extra', 'Bearer synthetic-test-token', undefined]) {
    assert.equal(isPublicFillApproved(value), false);
  }
});

test('public Lab invoice substitutes a synthetic customer and rejects unreviewed invoice fields', () => {
  const invoice = {
    ...raw, testId: 'TC-05', testTitle: 'TC-05 – Handling Multiple Windows',
    data: {
      invoiceNumber: 'INV-10042', customer: 'Daniel Foster',
      amount: { minorUnits: 125000, currency: 'GBP' }, status: 'Paid',
    },
  };
  assert.equal(isPublicRuntimeExport(invoice), false);
  const exported = publicRuntimeRecord(invoice);
  assert.equal(exported?.data.customer, 'Synthetic Invoice Customer');
  assert.equal(isPublicRuntimeExport(exported), true);
  assert.equal(invoice.data.customer, 'Daniel Foster');
  for (const data of [
    { ...invoice.data, customer: 'Unreviewed Customer' },
    { ...invoice.data, invoiceNumber: 'INV-10043' },
    { ...invoice.data, amount: { ...invoice.data.amount, minorUnits: 125001 } },
    { ...invoice.data, authorization: 'synthetic token' },
    { ...invoice.data, amount: { ...invoice.data.amount, cookie: 'synthetic session' } },
  ]) assert.equal(publicRuntimeRecord({ ...invoice, data }), null);
});
