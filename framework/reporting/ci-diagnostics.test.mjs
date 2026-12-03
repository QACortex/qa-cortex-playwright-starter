import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { syntheticProject } from '../security/validation-fixture.mjs';
const fixture = syntheticProject();
const { renderAttemptDiagnostics } = await fixture.load('reporting/ci-diagnostics.mjs');

function spec(projectName, results, overrides = {}) {
  return {
    id: 'opaque-internal-id',
    title: 'Record lifecycle',
    file: 'records/lifecycle.spec.ts',
    tests: [{ projectName, results }],
    ...overrides,
  };
}

test('renders retry status and browser failure category without any raw diagnostic data', () => {
  const secret = 'private@synthetic.invalid';
  const report = {
    suites: [{ suites: [{ specs: [
      spec('firefox', [
        { status: 'failed', retry: 0, duration: 1900, errors: [{
          message: '\u001b[31mlocator.allInnerTexts: Page crashed\u001b[0m\nExpected ' + secret,
          stack: 'internal-stack-marker',
        }], attachments: [{ path: 'private-invoice.pdf' }], stdout: [secret] },
        { status: 'passed', retry: 1, duration: 2150 },
      ]),
      spec('unknown-browser|' + secret, [{ status: 'passed', retry: 0 }]),
      spec('chromium', [{ status: 'passed', retry: 0 }], { title: 'CASE-1 – ' + secret }),
      spec('webkit', [{ status: 'passed', retry: 0 }], { file: 'unapproved.spec.ts' }),
    ] }] }],
  };
  const markdown = renderAttemptDiagnostics(report, {
    status: 'completed', attempts: { 'opaque-internal-id:1': 'persisted' },
  });
  assert.match(markdown, /firefox \| CASE-1 \| 0 \| failed \| 1.90 s \| browser crash \| not eligible/);
  assert.match(markdown, /firefox \| CASE-1 \| 1 \| passed \| 2.15 s \| — \| persisted/);
  assert.doesNotMatch(markdown, /private@|private-invoice|internal-stack|locator\.|opaque-internal-id|unknown-browser|webkit|chromium/);
});

test('distinguishes staging and persistence failure from browser/test failure', () => {
  const report = { suites: [{ specs: [spec('webkit', [
    { status: 'failed', retry: 0, errors: [{ message: 'Error: Could not stage runtime data: EACCES\nprivate-path' }] },
    { status: 'passed', retry: 1, duration: 12 },
  ])] }] };
  const markdown = renderAttemptDiagnostics(report, {
    status: 'failed', attempts: { 'opaque-internal-id:1': 'failed' },
  });
  assert.match(markdown, /Runtime finalization: failed/);
  assert.match(markdown, /Unavailable \| runtime staging \| staging failed/);
  assert.match(markdown, /passed \| 0.01 s \| runtime persistence \| failed/);
  assert.doesNotMatch(markdown, /EACCES|private-path/);
});

test('reports timeouts and fails closed on invalid data', () => {
  const report = { suites: [{ specs: [spec('chromium', [
    { status: 'timedOut', retry: 0, duration: 30000, errors: [{ message: 'private detail' }] },
    { status: 'failed|invalid', retry: 1 },
    { status: 'passed', retry: 2 },
  ])] }] };
  const markdown = renderAttemptDiagnostics(report, {
    status: 'unsafe|text', attempts: { 'opaque-internal-id:2': 'unsafe|text' },
  });
  assert.match(markdown, /Runtime finalization: unavailable/);
  assert.match(markdown, /timedOut \| 30.00 s \| timeout \| not eligible/);
  assert.match(markdown, /passed \| Unavailable \| — \| unavailable/);
  assert.doesNotMatch(markdown, /unsafe\||private detail|failed\|invalid/);
  assert.match(renderAttemptDiagnostics(null, null), /No approved test attempts were recorded/);
});

test('allows diagnostics only for the expected spec and title pairs', () => {
  const cases = [
    ['Create record', 'records/create.spec.ts', 'CASE-2'],
    ['Update record', 'records/update.spec.ts', 'CASE-3'],
    ['Read record', 'records/read.spec.ts', 'CASE-4'],
    ['Delete record', 'records/delete.spec.ts', 'CASE-5'],
  ];
  const attempt = [{ status: 'passed', retry: 0, duration: 25 }];
  const markdown = renderAttemptDiagnostics({ suites: [{ specs: cases.map(([title, file]) =>
    spec('chromium', attempt, { title, file })) }] });
  for (const [, , id] of cases) {
    assert(markdown.includes('| chromium | ' + id + ' |'));
  }
  const mismatched = renderAttemptDiagnostics({ suites: [{ specs: [
    spec('chromium', attempt, { title: cases[3][0], file: cases[1][1] }),
  ] }] });
  assert.doesNotMatch(mismatched, /CASE-5/);
});

test('an omitted diagnostic map produces no attempt rows', async () => {
  const fixture = syntheticProject();
  appendFileSync(join(fixture.root, 'automation/synthetic-policy.mjs'), '\ndelete policy.diagnostics;\n');
  const { publicationPolicy } = await fixture.load('security/publication-policy.mjs');
  assert.ok(publicationPolicy);
  const { renderAttemptDiagnostics: render } = await fixture.load('reporting/ci-diagnostics.mjs');
  const report = { suites: [{ specs: [spec('chromium', [{ status: 'passed', retry: 0, duration: 25 }])] }] };
  const markdown = render(report, null);
  assert.match(markdown, /No approved test attempts were recorded/);
  assert.doesNotMatch(markdown, /CASE-1|Record lifecycle|chromium/);
});
