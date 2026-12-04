import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { resolve } from 'node:path';
import { repository, syntheticProject } from './validation-fixture.mjs';

const fixture = syntheticProject();
const { isPlaywrightRunMetadataApproved, isReportOutputFile, preparePublicReports, scanJson } = await fixture.load('security/public-reports.mjs');
const { check, ReportBlocked, scanJson: sharedScanJson } = await fixture.load('security/public-content-validation.mjs');
const { createSummary, resolveDashboardReportInputs } = await fixture.load('dashboard/build-dashboard.mjs');

const env = {
  GITHUB_ACTIONS: 'true',
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_REPOSITORY: repository,
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_RUN_ID: '123456789',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  ENV: 'qa',
};
const repositoryUrl = env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY;
const ci = {
  commitHash: env.GITHUB_SHA,
  commitHref: repositoryUrl + '/commit/' + env.GITHUB_SHA,
  buildHref: repositoryUrl + '/actions/runs/' + env.GITHUB_RUN_ID,
};
const metadata = { framework: 'Synthetic Project', environment: 'qa', actualWorkers: 1 };

function replaceFixtureAllureIds(root, replacements) {
  for (const [from] of replacements) assert.match(from, /^(?:0|[1-9a-f][0-9a-f]{0,15})$/);
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = resolve(entry.parentPath, entry.name);
    if (/\.(?:json|csv)$/.test(entry.name)) {
      const content = readFileSync(path, 'utf8');
      const replaced = replacements.reduce((text, [from, to]) =>
        text.replace(new RegExp(`(?<![a-f0-9])${from}(?![a-f0-9])`, 'g'), to), content);
      if (replaced !== content) writeFileSync(path, replaced);
    }
    const replacement = replacements.find(([from]) => entry.name === from + '.json' || entry.name === from + '.pdf');
    if (replacement) renameSync(path, resolve(entry.parentPath, replacement[1] + entry.name.slice(replacement[0].length)));
  }
}

test('the shared scanner preserves the compatibility export, fixed errors and callback order', () => {
  assert.equal(scanJson, sharedScanJson);
  assert.throws(() => check(false, 'Fixed rejection.'), { constructor: ReportBlocked, message: 'Fixed rejection.' });
  for (const scan of [scanJson, sharedScanJson]) {
    const value = { nested: [{ detail: 'Bearer synthetic-credential-123456' }] };
    const visited = [];
    scan(value, object => {
      visited.push(object);
      if ('detail' in object) object.detail = 'Approved synthetic text';
    });
    assert.deepEqual(visited, [value, value.nested[0]]);
    assert.equal(value.nested[0].detail, 'Approved synthetic text');
    for (const [rejected, message] of [
      [{ session_id: 'synthetic-value' }, 'An authentication or session data field was detected.'],
      ['Bearer synthetic-credential-123456', 'Credential-shaped data or a machine-specific path was detected.'],
      ['07123456789', 'A phone number outside the approved demo fixture was detected.'],
    ]) assert.throws(() => scan(rejected), { constructor: ReportBlocked, message });
  }
});

test('accepts local metadata and the approved GitHub Actions metadata', () => {
  assert.equal(isPlaywrightRunMetadataApproved(metadata, {}), true);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, env), true);
});

test('rejects unexpected metadata fields, untrusted CI context and sensitive report values', () => {
  for (const key of ['password', 'token', 'cookie', 'authorization', 'session_id']) {
    assert.throws(() => scanJson({ [key]: 'fixture' }), /authentication or session data/);
  }
  assert.throws(() => scanJson({ detail: 'Bearer synthetic-credential-123456' }), /Credential-shaped data/);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, gitDiff: 'example' }, env), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, {}), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci }, { ...env, GITHUB_REPOSITORY: 'fork/example' }), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: { ...ci, prTitle: 'example' } }, env), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: null }, env), false);
});

test('rejects incorrect commits, runs and report-supplied URL variations', () => {
  for (const invalid of [
    { ...ci, commitHash: 'b'.repeat(40) },
    { ...ci, commitHref: repositoryUrl + '/commit/' + 'b'.repeat(40) },
    { ...ci, commitHref: ci.commitHref.replace('github.com', 'github.com.example.invalid') },
    { ...ci, buildHref: repositoryUrl + '/actions/runs/999' },
    { ...ci, buildHref: ci.buildHref + '?token=example' },
  ]) {
    assert.equal(isPlaywrightRunMetadataApproved({ ...metadata, ci: invalid }, env), false);
  }
});

test('Allure invoice output recognizes canonical unpadded hexadecimal IDs', () => {
  for (const file of ['0.pdf', 'a.pdf', '4da4962ee3df34.pdf', '4da4962ee3df343.pdf', '8b69ca8c3b57578e.pdf']) {
    assert.equal(isReportOutputFile('allure/data/attachments/' + file), true);
  }
});

test('Allure invoice output rejects other lengths, traversal, uppercase and unsupported types', () => {
  for (const file of [
    '0a.pdf', 'a'.repeat(17) + '.pdf',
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
  assert.equal(resolveDashboardReportInputs().reportRoot, resolve(fixture.root, 'artifacts/reports'));
});

test('Allure case IDs accept observed short lowercase hex while rejecting unrelated paths', () => {
  for (const id of ['0', 'a', 'a'.repeat(14), 'a'.repeat(15), 'b'.repeat(16)]) {
    assert.equal(isReportOutputFile('allure/data/test-cases/' + id + '.json'), true);
  }
  for (const id of ['0a', 'b'.repeat(17), 'C'.repeat(15), '../' + 'a'.repeat(15)]) {
    assert.equal(isReportOutputFile('allure/data/test-cases/' + id + '.json'), false);
  }
});

test('public reports withhold PDFs without a profile and publish only reviewed PDFs with a profile', async () => {
  const root = fixture.root;
  const policyPath = 'automation/synthetic-policy.mjs';
  const stream = '(Synthetic document) Tj';
  const pdf = `%PDF-1.3\n/Length ${stream.length}\nstream\n${stream}\nendstream\n%%EOF\n`;
  const fingerprint = createHash('sha256').update('%PDF-1.3\n/Length {n}\nstream\n{stream}\nendstream\n%%EOF\n').digest('hex');
  writeFileSync(resolve(root, 'sample.pdf'), pdf);
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), resolve(root, 'playwright.config.ts'));
  mkdirSync(resolve(root, 'automation/tests'));
  writeFileSync(resolve(root, 'automation/tests/document.spec.ts'), `
import { test } from '@playwright/test';
test('Synthetic document', async ({}, info) => {
  await info.attach('Reviewed document', { path: 'sample.pdf', contentType: 'application/pdf' });
});`);

  const require = createRequire(import.meta.url);
  function run(args) {
    const result = spawnSync(process.execPath, args, {
      cwd: root, env: { ...process.env, CI: '', GITHUB_ACTIONS: '', ENV: 'qa', QA_TEST_SUITE: '' },
      encoding: 'utf8', timeout: 60_000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr + result.error);
  }
  run([require.resolve('@playwright/test/cli'), 'test', '--project=chromium']);
  run([resolve(require.resolve('allure-commandline/package.json'), '../bin/allure'), 'generate',
    'artifacts/allure-results', '--output', 'artifacts/reports/allure']);
  const reports = resolve(root, 'artifacts/reports');
  const report = JSON.parse(readFileSync(resolve(reports, 'json/results.json'), 'utf8'));
  const summary = createSummary(report, { TEST_OUTCOME: 'success', SELECTED_BROWSER: 'chromium' });
  const approved = { ...env, PUBLIC_DEMO_APPROVED: 'true' };
  const allure = resolve(reports, 'allure');
  const caseFiles = readdirSync(resolve(allure, 'data/test-cases'));
  const attachmentFiles = readdirSync(resolve(allure, 'data/attachments')).filter(name => name.endsWith('.pdf'));
  assert.equal(caseFiles.length, 1);
  assert.equal(attachmentFiles.length, 1);
  const caseId = 'abcdefabcdefabcd';
  const attachmentId = 'bcdefabcdefabcde';
  // Allure uses random hexadecimal IDs. Pin only the fixture's generated
  // case and PDF IDs, preserving their references in the native report.
  replaceFixtureAllureIds(allure, [
    [caseFiles[0].slice(0, -'.json'.length), caseId],
    [attachmentFiles[0].slice(0, -'.pdf'.length), attachmentId],
  ]);

  async function expectAllurePhoneRejection() {
    const status = {};
    const result = await preparePublicReports(reports, summary, approved, report,
      (kind, state, reason) => { status[kind] = { state, reason }; });
    assert.deepEqual([...result.keys()], ['playwright']);
    assert.deepEqual(status.allure, {
      state: 'failed-validation', reason: 'A phone number outside the approved demo fixture was detected.',
    });
  }

  // A valid generated ID can match the phone pattern even in a clean native report.
  const collidingId = 'abc07123456789ef';
  replaceFixtureAllureIds(allure, [[caseId, collidingId]]);
  await expectAllurePhoneRejection();
  replaceFixtureAllureIds(allure, [[collidingId, caseId]]);

  async function verify(prepare, expected) {
    const status = {};
    const result = await prepare(reports, summary, approved, report, (kind, state, reason) => { status[kind] = { state, reason }; });
    assert.deepEqual([...result.keys()], ['playwright', 'allure'], JSON.stringify(status));
    for (const [kind, entries] of result) {
      const pdfs = [...entries].filter(([path]) => path.endsWith('.pdf'));
      assert.equal(pdfs.length, expected, kind);
      if (expected) assert.equal(pdfs[0][1].toString(), pdf);
    }
    return result;
  }
  const safeWithoutProfile = await verify(preparePublicReports, 0);
  const allureCase = [...safeWithoutProfile.get('allure')].find(([path]) => path.startsWith('data/test-cases/'));
  assert.doesNotMatch(allureCase[1].toString(), /application\/pdf|[a-f0-9]+\.pdf/);
  const caseFile = resolve(allure, 'data/test-cases', caseId + '.json');
  const nativeCase = readFileSync(caseFile, 'utf8');
  writeFileSync(caseFile, JSON.stringify({ ...JSON.parse(nativeCase), description: 'Synthetic contact: 07123456789' }));
  await expectAllurePhoneRejection();
  writeFileSync(caseFile, nativeCase);

  const reviewed = syntheticProject();
  const reviewedPolicy = resolve(reviewed.root, policyPath);
  const original = readFileSync(reviewedPolicy, 'utf8');
  writeFileSync(reviewedPolicy, original.replace('const policy = {', `const policy = {
    pdfProfile: { attachmentName: 'Reviewed document', fingerprint: '${fingerprint}', text: ['Synthetic document'] },`));
  const { preparePublicReports: prepareReviewed } = await reviewed.load('security/public-reports.mjs');
  const reviewedReports = await verify(prepareReviewed, 1);

  for (const invalid of [{ ...approved, PUBLIC_DEMO_APPROVED: 'false' }, { ...approved, GITHUB_REPOSITORY: 'fork/example' },
    { ...approved, PRIVATE_DIAGNOSTICS: 'true' }, { ...approved, ENV: 'uat' }]) {
    assert.equal((await prepareReviewed(reports, summary, invalid, report)).size, 0);
  }
  for (const [kind, entries] of reviewedReports) {
    const [path] = [...entries.keys()].filter(path => path.endsWith('.pdf'));
    writeFileSync(resolve(reports, kind, path), pdf.replace('%%EOF', '/JavaScript\n%%EOF'));
    const status = {};
    const retained = await prepareReviewed(reports, summary, approved, report, (reportKind, state, reason) => {
      status[reportKind] = { state, reason };
    });
    assert.deepEqual([...retained.keys()], [kind === 'allure' ? 'playwright' : 'allure']);
    assert.deepEqual(status[kind], {
      state: 'failed-validation', reason: 'Active content is not permitted in public PDF attachments.',
    });
    writeFileSync(resolve(reports, kind, path), pdf);
  }
});

test('policy can omit synthetic preparation and diagnostics, but an invalid PDF profile fails closed', async () => {
  const optional = syntheticProject();
  const path = resolve(optional.root, 'automation/synthetic-policy.mjs');
  const source = readFileSync(path, 'utf8');
  writeFileSync(path, source + '\ndelete policy.publicSuiteInputs; delete policy.diagnostics;\n');
  const { publicationPolicy } = await optional.load('security/publication-policy.mjs');
  assert.ok(publicationPolicy);
  const { publicSuiteInputs } = await optional.load('security/public-reports.mjs');
  assert.equal(publicSuiteInputs('all', env), null);

  const invalid = syntheticProject();
  writeFileSync(resolve(invalid.root, 'automation/synthetic-policy.mjs'), source + '\npolicy.pdfProfile = {};\n');
  const { preparePublicReports: prepare } = await invalid.load('security/public-reports.mjs');
  const results = await prepare('unused', { dataStatus: 'complete' }, { ...env, PUBLIC_DEMO_APPROVED: 'true' });
  assert.equal(results.size, 0);
});

