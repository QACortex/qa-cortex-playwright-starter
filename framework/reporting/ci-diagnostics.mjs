import { publicationPolicy } from '../security/publication-policy.mjs';
import project from '../configuration/project.cjs';
import { appendFileSync, readFileSync } from 'node:fs';
import selection from '../configuration/run-selection.cjs';
import { stripVTControlCharacters } from 'node:util';

const projects = new Set(project.settings.execution.browsers);
const tests = publicationPolicy?.diagnostics ?? new Map();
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

function validDiagnostics(report, runtime) {
  const attempts = runtime?.attempts;
  if (!runStatuses.has(runtime?.status) || !attempts || typeof attempts !== 'object' || Array.isArray(attempts)) return false;
  for (const [key, state] of Object.entries(attempts)) {
    if (!/^.+:\d+$/.test(key) || !persistenceStatuses.has(state) ||
        (runtime.status === 'completed' && !['persisted', 'not-staged'].includes(state)) ||
        (runtime.status === 'not-finalized' && state !== 'not-finalized')) return false;
  }
  // The runtime reporter accounts for every passed attempt with expected status passed.
  for (const spec of specs(report?.suites)) {
    if (!Array.isArray(spec?.tests)) return false;
    for (const test of spec.tests) {
      if (test?.expectedStatus !== 'passed') continue;
      if (!Array.isArray(test.results)) return false;
      for (const result of test.results) {
        if (result?.status === 'passed' && !Object.hasOwn(attempts, spec.id + ':' + result.retry)) return false;
      }
    }
  }
  return true;
}

export function renderAttemptDiagnostics(report, runtime) {
  if (!validDiagnostics(report, runtime)) runtime = undefined;
  const lines = [
    '', '### Allowlisted test diagnostics', '',
    'Runtime finalization: ' + (runStatuses.has(runtime?.status) ? runtime.status : 'unavailable'),
    '',
  ];
  const rows = [];
  for (const spec of specs(report?.suites)) {
    const identity = tests.get(spec?.title);
    if (!identity || !/^[A-Za-z0-9_-]{1,30}$/.test(identity.id) || spec.file !== identity.file || !Array.isArray(spec.tests)) continue;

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
        rows.push('| ' + [test.projectName, identity.id, attempt.retry, attempt.status, duration, diagnosis, persistence].join(' | ') + ' |');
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

export function readHostedDiagnostics(run) {
  try {
    return selection.readHostedReport(run, 'runtimeDiagnostics');
  } catch {
    return undefined;
  }
}

if (import.meta.main) {
  const { paths } = project.defaults.reporting;
  let report, runtime;
  if (process.env.GITHUB_ACTIONS === 'true') {
    try {
      const run = selection.selectHostedRun(process.env.HOSTED_RUN_ID);
      report = selection.readHostedReport(run);
      runtime = readHostedDiagnostics(run);
    } catch { /* Hosted diagnostics never fall back to another execution. */ }
  } else {
    report = readJson(project.artifactPath(paths.json));
    runtime = readJson(project.artifactPath(paths.runtimeDiagnostics));
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderAttemptDiagnostics(report, runtime));
}
