import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject } from '../security/validation-fixture.mjs';
import { fingerprintTestPopulation, readTestInstances } from '../configuration/gate-results.mjs';

const start = '2026-01-01T00:00:00.000Z';
const stamp = offset => new Date(Date.parse(start) + offset * 1000).toISOString();
const runId = number => 'run-20260101T000000000Z-' + number.toString(16).padStart(32, '0');
const gateId = number => 'gate-' + number.toString(16).padStart(32, '0');
const secret = 'synthetic-secret-do-not-export';
const counts = (passed = 0, failed = 0, flaky = 0, skipped = 0) => ({ passed, failed, flaky, skipped });
const snapshot = {
  banking: { name: 'Banking', testDir: 'automation/tests/banking' },
  payments: { name: 'Payments', testDir: 'automation/tests/payments' },
};

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

const defaultAttempts = { expected: ['passed'], unexpected: ['failed'], flaky: ['failed', 'passed'], skipped: [] };

function instance(status, projectName = 'chromium', { attempts = defaultAttempts[status], expectedStatus } = {}) {
  return { status, projectName, expectedStatus: expectedStatus ?? (status === 'skipped' ? 'skipped' : 'passed'),
    results: attempts.map((status, retry) => ({ status, retry, error: { message: secret, stack: secret } })) };
}

function spec(file, title, ...tests) {
  return { file, title, tests };
}

function report(specs, { id, environment = 'sit', application, repeatEach = 1, startTime = stamp(1) } = {}) {
  const stats = { expected: 0, unexpected: 0, flaky: 0, skipped: 0, startTime, duration: 300 };
  const enabled = new Set();
  for (const { tests } of specs) for (const native of tests) {
    stats[native.status]++;
    enabled.add(native.projectName);
  }
  return { stats, errors: [], config: {
    forbidOnly: true, workers: 1, metadata: { environment, ...(application && { application }),
      ...(id && { independentRunId: id }) },
    projects: ['chromium', 'firefox', 'webkit'].map(name => ({ name, retries: 2, repeatEach })),
    filteredProjects: [...enabled].map(name => ({ name })), rootDir: 'C:/private/' + secret,
  }, suites: [{ title: 'File suite', suites: [{ title: 'Orders', specs }] }] };
}

async function fixture() {
  const { root, load } = syntheticProject({ publication: undefined, qualityGates: undefined, applications: snapshot },
    { linkDependencies: false });
  for (const { testDir } of Object.values(snapshot)) mkdirSync(join(root, testDir), { recursive: true });
  const { collectFlakyAnalytics } = await load('reporting/flaky-analytics.mjs');
  const collect = options => collectFlakyAnalytics({ mode: 'local', ...options });
  function run(number, specs, overrides = {}) {
    const id = runId(number);
    const directory = join(root, 'artifacts/runs', id);
    const summary = {
      schemaVersion: 1, runId: id, suite: 'critical', environment: 'sit', application: null,
      browsers: ['chromium'], startedAt: start, completedAt: stamp(number + 10),
      status: 'completed', outcome: specs?.some(item => item.tests.some(t => t.status === 'unexpected')) ? 'failed' : 'passed',
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, repeatEach: 1, selectionScope: 'suite',
      executionType: 'independent', ...overrides,
    };
    const resultPath = join(directory, 'reports/json/results.json');
    write(join(directory, 'summary.json'), summary);
    if (specs) write(resultPath, report(specs, { ...summary, id }));
    return { id, directory, resultPath };
  }
  function gate(number, stages, overrides = {}) {
    const id = gateId(number);
    const directory = join(root, 'artifacts/quality-gates', id);
    write(join(directory, 'summary.json'), {
      schemaVersion: 1, runId: id, strategy: 'deployment', environment: 'sit', startedAt: start,
      endedAt: stamp(number + 10), durationMs: 8000, status: 'blocked',
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, policy: { failOnFlaky: false, failOnSkipped: true },
      sequence: stages.map(stage => stage.suite),
      stages: stages.map(({ suite, specs, plannedSpecs, resultCounts, status = 'passed' }) => {
        const plannedPopulationFingerprint = plannedSpecs && fingerprintTestPopulation(readTestInstances(report(plannedSpecs)));
        if (specs) write(join(directory, suite, 'reports/json/results.json'), report(specs));
        return { suite, status, startedAt: start, endedAt: stamp(3), durationMs: 3000, counts: resultCounts,
          planned: plannedSpecs ? plannedSpecs.length : 1, executed: status === 'not-executed' ? 0 : plannedSpecs?.length ?? 1,
          plannedPopulationFingerprint };
      }), ...overrides,
    });
    return id;
  }
  return { root, run, gate, collect };
}

test('native outcomes count final instances and rank logical tests across browsers and files', async () => {
  const { run, collect } = await fixture();
  const current = run(1, [
    spec('banking/balance.spec.ts', 'Same title', instance('flaky'), instance('flaky', 'firefox',
      { attempts: ['failed', 'timedOut', 'passed'] })),
    spec('payments/receipt.spec.ts', 'Same title', instance('flaky')),
    spec('banking/balance.spec.ts', 'First-attempt success', instance('expected')),
    spec('banking/balance.spec.ts', 'Expected failure', instance('expected', 'chromium', { attempts: ['failed'], expectedStatus: 'failed' })),
    spec('banking/balance.spec.ts', 'Unexpected pass', instance('unexpected', 'chromium', { attempts: ['passed'], expectedStatus: 'failed' })),
    spec('payments/receipt.spec.ts', 'Exhausted retries', instance('unexpected', 'firefox', { attempts: ['failed', 'failed', 'failed'] })),
    spec('payments/receipt.spec.ts', 'Skipped', instance('skipped')),
  ], { browsers: ['chromium', 'firefox'], applicationSnapshot: snapshot });
  const before = readFileSync(current.resultPath);
  write(join(current.directory, 'dashboard/local/index.html'), 'existing dashboard');
  const result = collect();
  const metrics = result.metrics.independent;
  assert.deepEqual(metrics.counts, counts(2, 2, 3, 1));
  assert.equal(metrics.flakyRate, 3 / 7 * 100);
  assert.equal(metrics.eligibleInstances, 7);
  assert.equal(metrics.uniqueFlakyTests, 2);
  assert.equal(metrics.flakyOccurrences, 3);
  assert.equal(metrics.lastFlakyAt, stamp(11));
  assert.deepEqual(metrics.ranking.map(item => [item.file, item.application, item.occurrences]),
    [['banking/balance.spec.ts', 'banking', 2], ['payments/receipt.spec.ts', 'payments', 1]]);
  assert.deepEqual(metrics.ranking[0].titlePath, ['File suite', 'Orders', 'Same title']);
  assert.deepEqual(metrics.ranking[0].executions, [{ id: current.id, dashboardAvailable: true, stages: [] }]);
  assert.deepEqual(metrics.browserBreakdown.map(row => [row.browser, row.counts]),
    [['chromium', counts(2, 1, 2, 1)], ['firefox', counts(0, 1, 1)]]);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret + '|selectionFingerprint'));
  assert.deepEqual(readFileSync(current.resultPath), before);
});

test('repeatEach instances remain distinct, combined filters constrain instances, and unknown ownership stays unknown', async () => {
  const { run, collect } = await fixture();
  const repeated = run(1, [
    spec('banking/balance.spec.ts', 'Repeated', instance('flaky'), instance('expected'),
      instance('flaky', 'firefox'), instance('flaky', 'firefox')),
    spec('payments/receipt.spec.ts', 'Repeated', instance('expected', 'firefox'), instance('flaky', 'firefox')),
  ], { repeatEach: 2, browsers: ['chromium', 'firefox'], applicationSnapshot: snapshot });
  const historical = run(2, [spec('banking/balance.spec.ts', 'Repeated', instance('flaky', 'firefox'))], { browsers: ['firefox'] });
  const explicit = run(3, [spec('banking/balance.spec.ts', 'Something else', instance('expected', 'firefox'))],
    { application: 'banking', browsers: ['firefox'] });
  const result = collect({ filters: { suite: 'critical', environment: 'sit', application: 'banking', browsers: ['firefox'] } });
  assert.deepEqual(result.records.map(row => [row.id, row.counts]), [
    [explicit.id, counts(1)], [historical.id, null], [repeated.id, counts(0, 0, 2)],
  ]);
  const metrics = result.metrics.independent;
  assert.equal(metrics.flakyRate, 2 / 3 * 100);
  assert.equal(metrics.uniqueFlakyTests, 1);
  assert.equal(metrics.flakyOccurrences, 2);
  assert.deepEqual(metrics.coverage, { complete: 2, partial: 0, unavailable: 1, unknownApplicationInstances: 1 });
  assert.deepEqual(metrics.ranking[0].browsers, [{ browser: 'firefox', occurrences: 2 }]);
  assert.equal(metrics.ranking[0].eligibleInstances, 2);
  assert.equal(metrics.ranking[0].flakyRate, 100);
  assert.equal(collect().metrics.independent.ranking.find(item => item.file.startsWith('banking') &&
    item.titlePath.at(-1) === 'Repeated').application, null);
});

test('per-test rates include prior passes and failures but exclude skips and unrelated tests', async () => {
  const { run, collect } = await fixture();
  const example = outcome => spec('banking/balance.spec.ts', 'Balance', instance(outcome));
  run(1, [example('flaky')]);
  run(2, [example('expected')]);
  run(3, [example('unexpected')]);
  run(4, [example('skipped')]);
  run(5, [spec('banking/other.spec.ts', 'Other', instance('expected'))]);
  const metrics = collect({ filters: { kind: 'independent', browsers: ['chromium'] } }).metrics.independent;
  assert.equal(metrics.eligibleInstances, 4);
  assert.equal(metrics.flakyRate, 25);
  assert.equal(metrics.ranking[0].eligibleInstances, 3);
  assert.equal(metrics.ranking[0].flakyRate, 1 / 3 * 100);
  const latest = collect({ filters: { kind: 'independent' }, limit: 5 }).metrics.independent;
  assert.equal(latest.browserBreakdown[0].flakyRate, 25);
});

test('ranked test browser rates use verified eligible instances, including browsers with zero occurrences', async () => {
  const { run, collect } = await fixture();
  const instances = [];
  for (const [browser, eligible, flaky] of [['chromium', 8, 2], ['firefox', 8, 6], ['webkit', 4, 0]]) {
    instances.push(...Array.from({ length: eligible }, (_, index) => instance(index < flaky ? 'flaky' : 'expected', browser)));
  }
  // Each report has four genuine repetitions per browser, including a
  // separate report with declared skips that supplies no eligible instances.
  const scenarios = tests => [spec('banking/example.spec.ts', 'Browser coverage', ...tests)];
  const options = { repeatEach: 4, applicationSnapshot: snapshot, browsers: ['chromium', 'firefox', 'webkit'] };
  run(1, scenarios([...instances.slice(0, 4), ...instances.slice(8, 12), ...instances.slice(16)]), options);
  run(2, scenarios([...instances.slice(4, 8), ...instances.slice(12, 16)]), { ...options, browsers: options.browsers.slice(0, 2) });
  run(3, scenarios([instance('skipped')]), { ...options, repeatEach: 1, browsers: ['chromium'] });
  const metrics = collect().metrics.independent;
  const row = metrics.ranking[0];
  assert.equal(row.flakyRate, 40);
  assert.equal(row.eligibleInstances, 20);
  assert.deepEqual(row.browserRates, [
    { browser: 'chromium', occurrences: 2, eligibleInstances: 8, flakyRate: 25 },
    { browser: 'firefox', occurrences: 6, eligibleInstances: 8, flakyRate: 75 },
    { browser: 'webkit', occurrences: 0, eligibleInstances: 4, flakyRate: 0 },
  ]);
  const narrowed = collect({ filters: { suite: 'critical', environment: 'sit', application: 'banking', browsers: ['firefox'] }, limit: 5 });
  assert.deepEqual(narrowed.metrics.independent.ranking[0].browserRates, [row.browserRates[1]]);
});

test('trends keep compatible series, settings breaks, missing gaps and failed-test reruns separate', async () => {
  const { run, collect } = await fixture();
  const pass = [spec('one.spec.ts', 'Same test', instance('expected'))];
  const flaky = [spec('one.spec.ts', 'Same test', instance('flaky'))];
  const a = run(1, pass);
  const b = run(2, flaky);
  const missing = run(3, null);
  const c = run(4, pass);
  const d = run(5, flaky, { selectionFingerprint: 'b'.repeat(64) });
  const rerun = run(6, pass, { executionType: 'failed-test-rerun', sourceRunId: d.id });
  run(7, [spec('other.spec.ts', 'Other', instance('unexpected'))], { suite: 'functional' });
  const result = collect();
  const series = result.trend.find(group => group.series[0]?.points[0]?.id === a.id);
  assert.deepEqual(series.series.map(item => [item.breakBefore, item.points.map(point => [point.id, point.flakyRate])]), [
    [null, [[a.id, 0], [b.id, 100]]], ['unavailable-results', [[c.id, 0]]], ['execution-settings-changed', [[d.id, 100]]],
  ]);
  assert.deepEqual(series.gaps.map(gap => gap.id), [missing.id]);
  assert.equal(result.records.find(item => item.id === rerun.id).comparison.seriesId, null);
  assert.deepEqual(result.metrics.failedTestRerun.counts, counts(1));
  assert.equal(result.metrics.independent.flakyRate, 2 / 5 * 100);
});

test('zero denominators, malformed results, impossible summaries, unsafe test paths and missing reports fail safely', async () => {
  const { run, collect } = await fixture();
  const skipped = run(1, [spec('sample.spec.ts', 'Skipped', instance('skipped'))]);
  const invalid = run(2, []);
  writeFileSync(invalid.resultPath, '{');
  const cleaned = run(3, null);
  const mismatch = run(4, [spec('sample.spec.ts', 'Failure', instance('unexpected'))], { outcome: 'passed' });
  const unsafe = run(5, [spec('C:/private/bad.spec.ts', secret, instance('flaky'))]);
  const ambiguous = run(6, [
    spec('sample.spec.ts', 'Duplicate in file', instance('flaky')),
    spec('sample.spec.ts', 'Duplicate in file', instance('expected')),
  ]);
  const empty = run(7, []);
  const result = collect();
  const byId = new Map(result.records.map(item => [item.id, item]));
  for (const id of [invalid.id, cleaned.id, mismatch.id, unsafe.id, ambiguous.id]) {
    assert.equal(byId.get(id).counts, null);
    assert.equal(byId.get(id).coverage, 'unavailable');
  }
  assert.equal(byId.get(skipped.id).flakyRate, null);
  assert.equal(byId.get(empty.id).eligibleInstances, 0);
  assert.deepEqual(result.metrics.independent.counts, counts(0, 0, 0, 1));
  assert.equal(result.metrics.independent.flakyRate, null);
  assert.equal(result.metrics.independent.flakyOccurrences, 0);
  const emptyResult = collect({ mode: 'internal', authorizedExecutions: [{ kind: 'independent', id: cleaned.id }] });
  assert.equal(emptyResult.metrics.independent.flakyOccurrences, null);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret + '|C:/private'));
});

test('gates count intentional repeated stages once each and keep partial stage coverage visible', async () => {
  const { gate, collect } = await fixture();
  const sample = [spec('banking/balance.spec.ts', 'Test', instance('flaky'))];
  const id = gate(1, [
    { suite: 'critical', specs: sample, resultCounts: counts(0, 0, 1) },
    { suite: 'functional', specs: sample, resultCounts: counts(0, 0, 1) },
    { suite: 'black-box', status: 'blocked', specs: sample, resultCounts: counts(1) },
    { suite: 'blocked', status: 'not-executed', resultCounts: counts() },
  ]);
  const result = collect();
  const row = result.records.find(record => record.id === id);
  assert.equal(row.coverage, 'partial');
  assert.equal(row.stages[2].counts, null);
  assert.equal(row.stages[3].status, 'not-executed');
  const metrics = result.metrics.qualityGate;
  assert.equal(metrics.uniqueFlakyTests, 1);
  assert.equal(metrics.flakyOccurrences, 2);
  assert.equal(metrics.flakyRate, 100);
  assert.equal(metrics.lastFlakyAt, stamp(3));
  assert.deepEqual(metrics.ranking[0].executions[0].stages, ['critical', 'functional']);
  assert.equal(metrics.ranking[0].application, null);
  assert.equal(metrics.ranking[0].eligibleInstances, 2);
  assert.equal(collect({ filters: { kind: 'gate', browsers: ['chromium'] } }).metrics.qualityGate.eligibleInstances, 2);
  const otherBrowser = collect({ filters: { kind: 'gate', browsers: ['firefox'] } }).metrics.qualityGate;
  assert.equal(otherBrowser.eligibleInstances, null);
  assert.equal(otherBrowser.coverage.unavailable, 1);
  assert.equal(collect({ filters: { kind: 'gate', application: 'banking' } }).metrics.qualityGate.flakyRate, null);
});

test('verified gate stages attribute flaky tests from the saved mapping and reject substituted evidence', async t => {
  const { gate, collect } = await fixture();
  const planned = [
    { ...spec('banking/balance.spec.ts', 'Balance', instance('flaky')), id: 'a', line: 1, column: 1 },
    { ...spec('payments/transfer.spec.ts', 'Transfer', instance('flaky')), id: 'b', line: 2, column: 1 },
    { ...spec('shared/status.spec.ts', 'Status', instance('flaky')), id: 'c', line: 3, column: 1 },
  ];
  const applicationSnapshot = {
    original: { name: 'Original banking', testDir: 'automation/tests/banking' },
    payments: snapshot.payments,
  };
  const stage = { suite: 'critical', status: 'blocked', specs: planned, plannedSpecs: planned, resultCounts: counts(0, 0, 3) };
  const verified = gate(1, [stage], { applicationSnapshot });
  const mismatch = gate(2, [{ ...stage, specs: [{ ...planned[0], title: 'Substitute' }, ...planned.slice(1)] }], { applicationSnapshot });
  const legacy = gate(3, [{ ...stage, plannedSpecs: undefined, specs: planned.slice(0, 1), resultCounts: counts(0, 0, 1) }]);
  const forGate = id => collect({ mode: 'internal', authorizedExecutions: [{ kind: 'gate', id }] });
  // These synthetic archives have no hosted provenance. Only local Internal readers can select them.
  const actions = process.env.GITHUB_ACTIONS;
  t.after(() => {
    if (actions === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = actions;
  });
  process.env.GITHUB_ACTIONS = 'true';
  assert.deepEqual(forGate(verified).records, []);
  delete process.env.GITHUB_ACTIONS;
  const verifiedAnalytics = forGate(verified);
  assert.equal(verifiedAnalytics.records[0].comparison.coverageVerified, true);
  assert.deepEqual(verifiedAnalytics.metrics.qualityGate.ranking.map(row => [row.titlePath.at(-1), row.application]),
    [['Balance', 'original'], ['Transfer', 'payments'], ['Status', null]]);
  assert.deepEqual(verifiedAnalytics.metrics.qualityGate.ranking.map(row => [row.applicationName, row.nativeTestId]),
    [['Original banking', 'a'], [snapshot.payments.name, 'b'], [undefined, 'c']]);
  const rejected = forGate(mismatch);
  assert.equal(rejected.records[0].comparison.eligibility, 'unavailable');
  assert.equal(rejected.metrics.qualityGate.counts, null);
  assert.deepEqual(rejected.metrics.qualityGate.ranking, []);
  const older = forGate(legacy);
  assert.equal(older.metrics.qualityGate.flakyOccurrences, 1);
  assert.equal(older.metrics.qualityGate.ranking[0].application, null);
});

test('filters apply before limits with more than 30 matches, and ranking ties are deterministic', async () => {
  const { run, collect } = await fixture();
  const match = [
    spec('banking/b.spec.ts', 'Test', instance('flaky')),
    spec('banking/a.spec.ts', 'Test', instance('flaky')),
  ];
  for (let number = 1; number <= 35; number++) run(number, match, { applicationSnapshot: snapshot });
  for (let number = 36; number <= 42; number++) run(number, [
    spec('payments/b.spec.ts', 'Different application', instance('expected')),
  ], { applicationSnapshot: snapshot });
  run(43, match, { environment: 'preprod', applicationSnapshot: snapshot });
  const filters = { kind: 'independent', suite: 'critical', environment: 'sit', application: 'banking', browsers: ['chromium'] };
  for (const limit of [5, 10, 30, 'all']) {
    const result = collect({ filters, limit });
    assert.equal(result.totals.independent.matchingExecutions, 35);
    assert.equal(result.records.length, limit === 'all' ? 35 : limit);
    assert.equal(result.records[0].id, runId(35));
    assert.deepEqual(result.metrics.independent.ranking.map(row => row.file), ['banking/a.spec.ts', 'banking/b.spec.ts']);
  }
});

test('mode authorization, invalid IDs and junction escapes preserve the history boundary', async () => {
  const { root, run, collect } = await fixture();
  const sample = [spec('test.spec.ts', 'Test', instance('flaky'))];
  const own = run(1, sample);
  const other = run(2, sample);
  const linked = run(3, sample);
  rmSync(dirname(linked.resultPath), { recursive: true });
  symlinkSync(dirname(other.resultPath), dirname(linked.resultPath), 'junction');
  mkdirSync(join(root, 'artifacts/runs/not-an-id'));
  const result = collect();
  assert.deepEqual(result.records.map(row => [row.id, row.coverage]),
    [[linked.id, 'unavailable'], [other.id, 'complete'], [own.id, 'complete']]);
  assert.throws(() => collect({ mode: 'public' }), /only for Local and Internal/);
  assert.throws(() => collect({ mode: 'internal' }), /explicit authorized/);
  assert.throws(() => collect({ mode: 'internal', authorizedExecutions: [{ kind: 'independent', id: '../escape' }] }), /explicit authorized/);
  assert.throws(() => collect({ filters: { browsers: ['made-up'] } }), /Invalid test analytics filters/);
  const actions = process.env.GITHUB_ACTIONS;
  try {
    delete process.env.GITHUB_ACTIONS;
    const authorized = collect({ mode: 'internal', authorizedExecutions: [{ kind: 'independent', id: own.id }] });
    assert.deepEqual(authorized.records.map(row => row.id), [own.id]);
    assert.equal(authorized.metrics.independent.flakyOccurrences, 1);
  } finally {
    if (actions === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = actions;
  }
});
