import assert from 'node:assert/strict';
import test from 'node:test';
import { renderAttemptDiagnostics } from '../framework/reporting/ci-diagnostics.mjs';

function spec(projectName, results, overrides = {}) {
  return {
    id: 'opaque-internal-id',
    title: 'TC-02 – Existing User Shopping End-to-End',
    file: 'shop/shopping-e2e.spec.ts',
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
      spec('chromium', [{ status: 'passed', retry: 0 }], { title: 'TC-02 – ' + secret }),
      spec('webkit', [{ status: 'passed', retry: 0 }], { file: 'unapproved.spec.ts' }),
    ] }] }],
  };
  const markdown = renderAttemptDiagnostics(report, {
    status: 'completed', attempts: { 'opaque-internal-id:1': 'persisted' },
  });
  assert.match(markdown, /firefox \| TC-02 \| 0 \| failed \| 1.90 s \| browser crash \| not eligible/);
  assert.match(markdown, /firefox \| TC-02 \| 1 \| passed \| 2.15 s \| — \| persisted/);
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

test('allows new Lab diagnostics only for the expected spec and title pairs', () => {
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
});
