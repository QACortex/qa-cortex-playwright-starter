import { appendFileSync, readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

const projects = new Set(['chromium', 'firefox', 'webkit']);
const tests = new Map([
  ['TC-01 – User Information Form', 'lab/user-information.spec.ts'],
  ['TC-04 – Handling Alert Popups', 'lab/javascript-alerts.spec.ts'],
  ['TC-05 – Handling Multiple Windows', 'lab/browser-windows.spec.ts'],
  ['TC-06 – Handling Iframes', 'lab/frames-iframes.spec.ts'],
  ['TC-07 – Handling Dynamic Web Tables', 'lab/dynamic-web-tables.spec.ts'],
  ['TC-08 – Handling Dynamic Element States', 'lab/dynamic-element-states.spec.ts'],
  ['TC-09 – Handling Dynamic Text', 'lab/dynamic-text-attributes.spec.ts'],
  ['TC-02 – Existing User Shopping End-to-End', 'shop/shopping-e2e.spec.ts'],
  ['TC-03 – Newly Registered User Shopping End-to-End', 'shop/shopping-e2e.spec.ts'],
]);
const attemptStatuses = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);
const persistenceStatuses = new Set(['persisted', 'not-staged', 'failed', 'not-finalized']);
const runStatuses = new Set(['completed', 'failed', 'not-finalized']);
const failurePatterns = [
  [/^(?:Error: )?(?:Could not stage runtime data|Runtime data setup did not initialize|Runtime data export requires the configured runtime reporter)/, 'runtime staging'],
  [/^(?:Error: )?Credential or payment entry blocked:/, 'target safety'],
  [/^(?:Error: )?(?:(?:locator|page|frame)\.\w+: )?Page crashed\b/i, 'browser crash'],
  [/^(?:Error: )?(?:browserType\.launch(?:PersistentContext)?:|Executable doesn't exist|Host system is missing dependencies)/i, 'browser startup'],
  [/^(?:Error: )?(?:locator|page|frame|browserContext)\.\w+: Target page, context or browser has been closed/i, 'browser closed'],
  [/^(?:Error: )?(?:page|frame)\.goto:/i, 'navigation'],
  [/^(?:Error: )?expect(?:\.soft)?\(/i, 'assertion'],
];

function failureCategory(attempt) {
  if (attempt.status === 'timedOut') return 'timeout';
  if (attempt.status === 'interrupted') return 'interrupted';
  if (attempt.status !== 'failed') return '—';
  const errors = Array.isArray(attempt.errors) ? attempt.errors : [];
  for (const [pattern, category] of failurePatterns) {
    if (errors.some(error => typeof error?.message === 'string' &&
      pattern.test(stripVTControlCharacters(error.message.split('\n', 1)[0])))) return category;
  }
  return 'other test failure';
}

function* specs(suites) {
  if (!Array.isArray(suites)) return;
  for (const suite of suites) {
    if (Array.isArray(suite?.specs)) yield* suite.specs;
    yield* specs(suite?.suites);
  }
}

export function renderAttemptDiagnostics(report, runtime) {
  const lines = [
    '', '### Allowlisted test diagnostics', '',
    'Runtime finalization: ' + (runStatuses.has(runtime?.status) ? runtime.status : 'unavailable'),
    '',
  ];
  const rows = [];
  for (const spec of specs(report?.suites)) {
    const file = tests.get(spec?.title);
    if (!file || spec.file !== file || !Array.isArray(spec.tests)) continue;

    for (const test of spec.tests) {
      if (!projects.has(test?.projectName) || !Array.isArray(test.results)) continue;
      for (const attempt of test.results) {
        if (!attemptStatuses.has(attempt?.status) || !Number.isSafeInteger(attempt.retry) || attempt.retry < 0) continue;
        if (rows.length === 60) break;
        const duration = Number.isSafeInteger(attempt.duration) && attempt.duration >= 0
          ? (attempt.duration / 1000).toFixed(2) + ' s' : 'Unavailable';
        const category = failureCategory(attempt);
        const recorded = typeof spec.id === 'string' ? runtime?.attempts?.[spec.id + ':' + attempt.retry] : undefined;
        const persistence = persistenceStatuses.has(recorded) ? recorded
          : attempt.status === 'passed' ? 'unavailable' : category === 'runtime staging' ? 'staging failed' : 'not eligible';
        const diagnosis = persistence === 'failed' ? 'runtime persistence' : category;
        rows.push('| ' + [test.projectName, spec.title.slice(0, 5), attempt.retry, attempt.status, duration, diagnosis, persistence].join(' | ') + ' |');
      }
    }
  }

  if (rows.length === 0) {
    lines.push('No approved test attempts were recorded.');
  } else {
    lines.push('| Browser | Test | Retry | Status | Duration | Failure category | Runtime data |',
      '| --- | --- | --- | --- | --- | --- | --- |', ...rows);
    if (rows.length === 60) lines.push('', 'Diagnostic display is capped at 60 attempts.');
  }
  return lines.join('\n') + '\n';
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

if (import.meta.main) {
  const report = readJson('reports/json/results.json');
  const runtime = readJson('reports/runtime-diagnostics.json');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderAttemptDiagnostics(report, runtime));
}
