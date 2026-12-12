import { createHash } from 'node:crypto';
import gatePolicy from './gate-policy.cjs';

const outcomes = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' };
const attemptStatuses = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
export const emptyCounts = () => ({ passed: 0, failed: 0, flaky: 0, skipped: 0 });

export function readTestInstances(report) {
  const instances = new Map();
  const projects = new Map((Array.isArray(report?.config?.projects) ? report.config.projects : [])
    .map(project => [project?.name, project?.repeatEach]));
  const repeats = new Map();
  function visit(suites) {
    if (!Array.isArray(suites)) throw new Error('Invalid Playwright suites.');
    for (const suite of suites) {
      if (!suite || !Array.isArray(suite.specs) && suite.specs !== undefined) throw new Error('Invalid Playwright specs.');
      for (const spec of suite.specs ?? []) {
        if (!spec?.id || typeof spec.id !== 'string' || typeof spec.file !== 'string' ||
          typeof spec.title !== 'string' || !Number.isInteger(spec.line) || !Number.isInteger(spec.column) ||
          !Array.isArray(spec.tests)) throw new Error('Invalid Playwright test identity.');
        const caseId = JSON.stringify([spec.file.replaceAll('\\', '/'), spec.line, spec.column, spec.title]);
        for (const test of spec.tests) {
          if (!test || typeof test.projectName !== 'string' || !test.projectName || !Array.isArray(test.results) ||
            !Object.hasOwn(outcomes, test.status) || !attemptStatuses.includes(test.expectedStatus) ||
            !test.results.every((result, index) => result && attemptStatuses.includes(result.status) && result.retry === index)) {
            throw new Error('Invalid Playwright attempt.');
          }
          const base = JSON.stringify([test.projectName, caseId]);
          const repeat = repeats.get(base) ?? 0;
          const configured = projects.get(test.projectName);
          if (repeat && (!Number.isSafeInteger(configured) || repeat >= configured)) {
            throw new Error('Duplicate Playwright test identity.');
          }
          repeats.set(base, repeat + 1);
          const key = repeat ? JSON.stringify([test.projectName, caseId, repeat]) : base;
          instances.set(key, { ...test, caseId, nativeId: spec.id, file: spec.file, title: spec.title, repeat,
            reportLink: spec.tests.length === 1 });
        }
      }
      if (suite.suites !== undefined) visit(suite.suites);
    }
  }
  if (!report || !Array.isArray(report.errors)) throw new Error('Invalid Playwright result.');
  visit(report.suites);
  return instances;
}

export function fingerprintTestPopulation(instances) {
  return createHash('sha256').update(JSON.stringify([...instances.keys()].sort())).digest('hex');
}

export function evaluateStage(report, plan, exitCode, policy) {
  const instances = readTestInstances(report);
  const counts = emptyCounts();
  let attempts = 0;
  let retries = 0;
  let executed = 0;
  let unexpectedSkipped = 0;
  let observedRuntimeSkips = 0;
  let expectedSkipped = 0;
  let started = 0;
  let unresolved = 0;
  let interruptedInstances = 0;
  if (!plan || plan.size !== instances.size || [...instances.keys()].some(key => !plan.has(key))) {
    throw new Error('Execution did not match discovery.');
  }
  for (const [key, test] of instances) {
    counts[outcomes[test.status]]++;
    if (test.results.some(result => result.status !== 'skipped')) executed++;
    attempts += test.results.length;
    retries += test.results.filter(result => result.retry > 0).length;
    const interruptedAttempt = test.results.some(result => result.status === 'interrupted');
    // Playwright can bucket interrupted attempts under its native skipped total.
    // Discovery, plus worker evidence for runtime skips, distinguishes the cases.
    const skipped = test.status === 'skipped' && !interruptedAttempt;
    const declaredSkip = skipped && plan.get(key).expectedStatus === 'skipped';
    const workerSkip = skipped && test.results.some(result => Number.isSafeInteger(result.workerIndex) && result.workerIndex >= 0);
    if (skipped && !declaredSkip) {
      unexpectedSkipped++;
      if (workerSkip) observedRuntimeSkips++;
    }
    if (declaredSkip) expectedSkipped++;
    if (test.results.some(result => result.status !== 'skipped') ||
        (!declaredSkip && workerSkip)) started++;
    else if (!declaredSkip) unresolved++;
    if (interruptedAttempt) interruptedInstances++;
    if (test.status !== 'skipped' && !test.results.some(result => result.status !== 'skipped')) {
      throw new Error('Playwright outcome has no corresponding attempt.');
    }
  }
  for (const [key, name] of Object.entries(outcomes)) {
    if (report.stats?.[key] !== counts[name]) throw new Error('Inconsistent Playwright results.');
  }
  let reason;
  if (interruptedInstances || exitCode === 130 || exitCode === 143) reason = 'interrupted';
  else if (counts.failed) reason = 'failed-tests';
  else if (exitCode !== 0 || report.errors.length) reason = 'execution-error';
  else if (policy.failOnFlaky && counts.flaky) reason = 'flaky-tests';
  else reason = gatePolicy.skipViolation(policy, counts.skipped, unexpectedSkipped) ?? (!executed ? 'no-tests-executed' : null);
  const incomplete = reason === 'interrupted' || reason === 'execution-error' || report.errors.length > 0;
  if (reason === 'interrupted') unexpectedSkipped = observedRuntimeSkips;
  const accounting = { started: !incomplete && !unresolved ? started : null, expectedSkipped, unexpectedSkipped,
    skipped: reason === 'interrupted' ? (unresolved ? null : expectedSkipped + unexpectedSkipped) : counts.skipped,
    interruptedInstances: interruptedInstances || (incomplete ? null : 0),
    neverStarted: !incomplete && !unresolved ? 0 : null };
  return { counts, executed, attempts, retries, unexpectedSkipped, reason, accounting };
}

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const accountingKeys = ['planned', 'started', 'executed', 'passed', 'failed', 'flaky', 'skipped',
  'expectedSkipped', 'unexpectedSkipped', 'neverStarted', 'interruptedInstances', 'retries'];

export function stageAccounting(stage) {
  const planned = count(stage.planned);
  if (stage.status === 'not-executed' || stage.interruptionPhase === 'discovery' ||
      (!stage.runId && ['credential-error', 'no-tests-discovered'].includes(stage.reason))) {
    return Object.fromEntries(accountingKeys.map(key => [key, key === 'planned' || key === 'neverStarted' ? planned : 0]));
  }
  const final = Object.keys(emptyCounts());
  const saved = stage.accounting;
  const evidence = Boolean(saved) || (final.every(key => count(stage.counts?.[key]) !== null) &&
    final.some(key => stage.counts[key] > 0));
  const skipped = evidence ? count(Object.hasOwn(saved ?? {}, 'skipped') ? saved.skipped : stage.counts?.skipped) : null;
  const unexpected = count(saved?.unexpectedSkipped ?? stage.unexpectedSkipped);
  const split = skipped !== null && unexpected !== null && unexpected <= skipped;
  const executionInterrupted = stage.status === 'interrupted' && stage.interruptionPhase !== 'reporting';
  return {
    planned, started: executionInterrupted ? null : count(saved?.started),
    executed: evidence ? count(stage.executed) : null,
    ...Object.fromEntries(final.map(key => [key, evidence ? count(stage.counts?.[key]) : null])),
    skipped,
    expectedSkipped: split ? skipped - unexpected : null, unexpectedSkipped: split ? unexpected : null,
    neverStarted: executionInterrupted ? null : count(saved?.neverStarted),
    interruptedInstances: executionInterrupted && saved?.interruptedInstances === 0
      ? null : count(saved?.interruptedInstances),
    retries: evidence ? count(stage.retries) : null,
  };
}

export function additionalGateViolations(stage, policy) {
  const violations = [];
  if (stage.counts?.failed > 0) violations.push('failed-tests');
  if (policy?.failOnFlaky === true && stage.counts?.flaky > 0) violations.push('flaky-tests');
  const skip = gatePolicy.skipViolation(policy, stage.counts?.skipped, stage.unexpectedSkipped);
  if (skip) violations.push(skip);
  if (stage.accounting && stage.executed === 0 && stage.counts?.skipped > 0) violations.push('no-tests-executed');
  return violations.filter(reason => reason !== stage.reason);
}

export function gateAccounting(stages) {
  const rows = stages.map(stageAccounting);
  return Object.fromEntries(accountingKeys.map(key => [key,
    rows.every(row => row[key] !== null) ? count(rows.reduce((total, row) => total + row[key], 0)) : null]));
}
