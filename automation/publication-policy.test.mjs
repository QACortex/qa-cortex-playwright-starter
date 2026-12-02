import assert from 'node:assert/strict';
import test from 'node:test';
import { demoCredentialsApproved, isPublicFillApproved, publicRegistrationInputs, publicSuiteInputs } from '../framework/security/public-reports.mjs';
import { isPublicRuntimeExport, publicRuntimeRecord } from '../framework/reporting/dashboard-artifacts.mjs';
import { renderAttemptDiagnostics } from '../framework/reporting/ci-diagnostics.mjs';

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

function spec(projectName, results, overrides = {}) {
  return {
    id: 'opaque-internal-id',
    title: 'TC-02 – Existing User Shopping End-to-End',
    file: 'shop/shopping-e2e.spec.ts',
    tests: [{ projectName, results }],
    ...overrides,
  };
}

function verifyLabDiagnostics() {
  const cases = [
    ['TC-06 – Handling Iframes', 'lab/frames-iframes.spec.ts'],
    ['TC-07 – Handling Dynamic Web Tables', 'lab/dynamic-web-tables.spec.ts'],
    ['TC-08 – Handling Dynamic Element States', 'lab/dynamic-element-states.spec.ts'],
    ['TC-09 – Handling Dynamic Text', 'lab/dynamic-text-attributes.spec.ts'],
  ];
  const attempt = [{ status: 'passed', retry: 0, duration: 25 }];
  const markdown = renderAttemptDiagnostics({ suites: [{ specs: cases.map(([title, file]) =>
    spec('chromium', attempt, { title, file })) }] });
  for (const [title] of cases) {
    assert(markdown.includes('| chromium | ' + title.slice(0, 5) + ' |'));
  }
  const mismatched = renderAttemptDiagnostics({ suites: [{ specs: [
    spec('chromium', attempt, { title: cases[3][0], file: cases[1][1] }),
  ] }] });
  assert.doesNotMatch(mismatched, /TC-09/);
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

test('credential-free Smoke may enter content validation without granting other blank inputs approval', () => {
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'smoke' }), true);
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'smoke', QA_USERNAME: 'unreviewed' }), false);
  assert.equal(demoCredentialsApproved({ SELECTED_SUITE: 'all' }), false);
  assert.equal(demoCredentialsApproved({ ENV: 'uat', SELECTED_SUITE: 'smoke' }), false);
});

test('only the reviewed Lab diagnostics and synthetic form values qualify', () => {
  verifyLabDiagnostics();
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

test('eligible hosted demo runs replace arbitrary registration secrets with approved disposable inputs', () => {
  const env = {
    GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'QACortex/qa-cortex-playwright-starter',
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
    ENV: 'qa', SELECTED_SUITE: 'all', QA_USERNAME: 'demo@qacortex.com',
    QA_PASSWORD: ['Test', '123'].join('@'),
    QA_REGISTRATION_EMAIL: 'unreviewed@example.invalid', QA_REGISTRATION_PASSWORD: 'unreviewed',
  };
  assert.equal(demoCredentialsApproved(env), false);
  assert.equal(demoCredentialsApproved({ ...env, QA_REGISTRATION_EMAIL: '', QA_REGISTRATION_PASSWORD: '' }), false);
  const inputs = publicRegistrationInputs(env);
  assert.ok(inputs);
  assert.notEqual(inputs.password, publicRegistrationInputs(env).password);
  assert.equal(demoCredentialsApproved({
    ...env, QA_REGISTRATION_EMAIL: inputs.email, QA_REGISTRATION_PASSWORD: inputs.password,
  }), true);
  const stageInputs = publicSuiteInputs('regression', env);
  assert.deepEqual(Object.keys(stageInputs), ['QA_REGISTRATION_EMAIL', 'QA_REGISTRATION_PASSWORD']);
  assert.equal(demoCredentialsApproved({ ...env, ...stageInputs }), true);
  assert.equal(publicSuiteInputs('sanity', env), null);
  const uat = {
    ...env, ENV: 'uat', QA_REGISTRATION_EMAIL: inputs.email, QA_REGISTRATION_PASSWORD: inputs.password,
    UAT_USERNAME: env.QA_USERNAME, UAT_PASSWORD: env.QA_PASSWORD,
    UAT_REGISTRATION_EMAIL: inputs.email, UAT_REGISTRATION_PASSWORD: inputs.password,
  };
  assert.equal(demoCredentialsApproved(uat), false);
  assert.equal(publicRegistrationInputs(uat), null);
  assert.equal(demoCredentialsApproved({
    ...env, QA_REGISTRATION_EMAIL: inputs.email, QA_REGISTRATION_PASSWORD: inputs.password, QA_PASSWORD: 'unreviewed',
  }), false);
  for (const overrides of [
    { GITHUB_ACTIONS: '' }, { GITHUB_REF: 'refs/heads/fix/public-report-publishing' },
    { GITHUB_REPOSITORY: 'example/fork' }, { GITHUB_EVENT_NAME: 'push' },
    { PRIVATE_DIAGNOSTICS: 'true' }, { SELECTED_SUITE: 'sanity' },
    { QA_PASSWORD: 'unreviewed' }, { ENV: 'uat' },
  ]) {
    const altered = { ...env, ...overrides };
    assert.equal(publicRegistrationInputs(altered), null);
    assert.equal(publicSuiteInputs(altered.SELECTED_SUITE, altered), null);
  }
});
