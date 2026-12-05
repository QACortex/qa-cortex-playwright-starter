import { createHash } from 'node:crypto';

const outcomes = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' };
const attemptStatuses = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
export const emptyCounts = () => ({ passed: 0, failed: 0, flaky: 0, skipped: 0 });

export function readTestInstances(report) {
  const instances = new Map();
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
          const key = JSON.stringify([test.projectName, caseId]);
          if (instances.has(key)) throw new Error('Duplicate Playwright test identity.');
          instances.set(key, { ...test, caseId });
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
  let interrupted = false;
  if (!plan || plan.size !== instances.size || [...instances.keys()].some(key => !plan.has(key))) {
    throw new Error('Execution did not match discovery.');
  }
  for (const [key, test] of instances) {
    counts[outcomes[test.status]]++;
    if (test.results.some(result => result.status !== 'skipped')) executed++;
    attempts += test.results.length;
    retries += test.results.filter(result => result.retry > 0).length;
    // A runtime test.skip() can change expectedStatus in the execution report.
    if (test.status === 'skipped' && plan.get(key).expectedStatus !== 'skipped') unexpectedSkipped++;
    if (test.results.some(result => result.status === 'interrupted')) interrupted = true;
    if (test.status !== 'skipped' && !test.results.some(result => result.status !== 'skipped')) {
      throw new Error('Playwright outcome has no corresponding attempt.');
    }
  }
  for (const [key, name] of Object.entries(outcomes)) {
    if (report.stats?.[key] !== counts[name]) throw new Error('Inconsistent Playwright results.');
  }
  let reason = null;
  if (interrupted || exitCode === 130 || exitCode === 143) reason = 'interrupted';
  else if (counts.failed) reason = 'failed-tests';
  else if (exitCode !== 0 || report.errors.length) reason = 'execution-error';
  else if (policy.failOnFlaky && counts.flaky) reason = 'flaky-tests';
  else if (policy.failOnSkipped && unexpectedSkipped) reason = 'unexpected-skips';
  else if (!executed) reason = 'no-tests-executed';
  return { counts, executed, attempts, retries, unexpectedSkipped, reason };
}
