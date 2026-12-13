import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';
import { fingerprintTestPopulation, readTestInstances } from '../configuration/gate-results.mjs';

const start = '2026-01-01T00:00:00.000Z';
const stamp = offset => new Date(Date.parse(start) + offset * 1_000).toISOString();
const idFor = n => 'run-20260101T000000000Z-' + n.toString(16).padStart(32, '0');
const gateId = n => 'gate-' + n.toString(16).padStart(32, '0');
const counts = (passed = 0, failed = 0, flaky = 0, skipped = 0) => ({ passed, failed, flaky, skipped });
const secret = 'fixture-private-history-value';

function json(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

function report({ id, environment = 'qa', application = null, startTime = stamp(1), workers = 2, retries = 1, forbidOnly = true, timeout,
  repeatEach = 1, cases = [['A', 'expected', 'chromium'], ['B', 'unexpected', 'chromium']],
  selectedProjects = [...new Set(cases.map(item => item[2]))], errors = [] } = {}) {
  const stats = { expected: 0, unexpected: 0, flaky: 0, skipped: 0, startTime, duration: 2_000 };
  const specs = cases.map(([title, status, projectName, attempts]) => {
    stats[status]++;
    const final = { expected: ['passed'], unexpected: ['failed'], flaky: ['failed', 'passed'], skipped: [] };
    return { id: title, title, file: 'synthetic.spec.ts', line: 1, column: 1, tests: [{
      status, expectedStatus: status === 'skipped' ? 'skipped' : 'passed', projectName,
      results: (attempts ?? final[status]).map((status, retry) => ({ status, retry })),
    }] };
  });
  return { stats, suites: [{ title: 'synthetic.spec.ts', specs }], errors, config: {
    workers, forbidOnly, argv: [secret], rootDir: secret, metadata: { environment, ...(application && { application }),
      ...(id && { independentRunId: id }), actualWorkers: workers },
    filteredProjects: selectedProjects.map(name => ({ name })),
    projects: ['chromium', 'firefox', 'webkit'].map(name => ({ name, retries, repeatEach, timeout })),
  } };
}

async function fixture(linkDependencies = false, applications) {
  const { root, load } = syntheticProject({ publication: undefined, applications }, { linkDependencies });
  for (const { testDir } of Object.values(applications ?? {})) mkdirSync(join(root, testDir), { recursive: true });
  const { collectExecutionHistory } = await load('reporting/execution-history.mjs');
  const { collectFlakyAnalytics } = await load('reporting/flaky-analytics.mjs');
  const collect = options => collectExecutionHistory({ mode: 'local', ...options });
  function run(n, overrides = {}, makeResult = true) {
    const id = idFor(n);
    const directory = join(root, 'artifacts', 'runs', id);
    const summary = {
      schemaVersion: 1, runId: id, suite: 'regression', environment: 'qa', application: null,
      browsers: ['chromium'], startedAt: start, completedAt: stamp(n + 10), status: 'completed', outcome: 'failed',
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, repeatEach: 1, selectionScope: 'suite',
      executionType: 'independent', ...overrides,
    };
    const summaryPath = join(directory, 'summary.json');
    const resultPath = join(directory, 'reports/json/results.json');
    json(summaryPath, summary);
    if (makeResult) json(resultPath, report({ id, environment: summary.environment, application: summary.application }));
    return { id, directory, summary, summaryPath, resultPath };
  }
  function gate(n, { strategy = 'release', blocked = false, legacy = false } = {}) {
    const id = gateId(n);
    const directory = join(root, 'artifacts/quality-gates', id);
    const sequence = strategy === 'release' ? ['smoke', 'sanity', 'regression'] : ['smoke', 'sanity'];
    const stages = sequence.map((suite, index) => {
      const status = blocked && index > 0 ? (index === 1 ? 'blocked' : 'not-executed') : 'passed';
      const discovered = report({ cases: [[suite, 'expected', 'chromium']] });
      discovered.suites[0].specs[0].file = 'nested/synthetic.spec.ts';
      const plannedPopulationFingerprint = fingerprintTestPopulation(readTestInstances(discovered));
      if (status === 'passed') {
        discovered.suites[0].specs[0].file = 'nested\\synthetic.spec.ts';
        json(join(directory, suite, 'reports/json/results.json'), discovered);
      }
      return { suite, status, startedAt: status === 'not-executed' ? null : start,
        endedAt: status === 'not-executed' ? null : stamp(3), durationMs: status === 'not-executed' ? null : 3000,
        planned: 1, executed: status === 'passed' ? 1 : 0, counts: counts(status === 'passed' ? 1 : 0),
        ...(legacy ? {} : { plannedPopulationFingerprint }),
        artifacts: { json: secret } };
    });
    json(join(directory, 'summary.json'), { schemaVersion: 1, runId: id, environment: 'qa', strategy,
      startedAt: start, endedAt: stamp(20 + n), durationMs: 9_000, status: blocked ? 'blocked' : 'passed',
      policy: { failOnFlaky: true, failOnSkipped: true }, sequence, stages,
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1 });
    return id;
  }
  return { root, load, collect, collectFlakyAnalytics, run, gate };
}

function hashTree(root) {
  const files = new Map();
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      if (entry.isFile()) files.set(path, createHash('sha256').update(readFileSync(path)).digest('hex'));
    }
  }
  visit(root);
  return files;
}

test('gate history uses recorded policy compatibility and retains the exact recorded blocker', async () => {
  const { root, gate, collect } = await fixture();
  const first = gate(1);
  const revise = (n, changes) => {
    const id = gate(n);
    const path = join(root, 'artifacts/quality-gates', id, 'summary.json');
    const summary = JSON.parse(readFileSync(path, 'utf8'));
    if (changes.blockingStage) Object.assign(summary.stages.find(stage => stage.suite === changes.blockingStage),
      { status: changes.status, reason: changes.reason });
    json(path, { ...summary, ...changes });
    return id;
  };
  const second = revise(2, { status: 'blocked', blockingStage: 'regression', reason: 'unexpected-skips',
    policy: { failOnFlaky: true, skipPolicy: 'unexpected-only' } });
  const strict = revise(3, { policy: { failOnFlaky: true, skipPolicy: 'all' } });
  const legacy = revise(4, { durationMs: undefined, policy: undefined });
  const noDuration = revise(5, { durationMs: -1 });
  const tolerant = revise(6, { policy: { failOnFlaky: false, skipPolicy: 'unexpected-only' } });
  const { records } = collect({ filters: { kind: 'gate' } });
  const byId = new Map(records.map(record => [record.id, record]));
  const record = byId.get(second);
  assert.equal(record.blockingStage, 'regression');
  assert.equal(record.reason, 'unexpected-skips');
  assert.equal(record.passRate, 1);
  assert.ok(record.comparison.seriesId);
  assert.equal(record.comparison.seriesId, byId.get(first).comparison.seriesId);
  assert.notEqual(record.comparison.groupId, byId.get(strict).comparison.groupId);
  assert.equal(byId.get(legacy).policy, null);
  assert.equal(byId.get(legacy).comparison.seriesId, null);
  assert.equal(byId.get(noDuration).durationMs, null);
  assert.equal(byId.get(noDuration).comparison.seriesId, null);
  assert.notEqual(record.comparison.groupId, byId.get(tolerant).comparison.groupId);
  const filtered = policy => collect({ filters: { kind: 'gate', policy }, limit: 5 }).records.map(row => row.id);
  assert.deepEqual(filtered('tolerant'), [tolerant]);
  assert.deepEqual(filtered('unavailable'), [legacy]);
  assert.deepEqual(new Set(filtered('strict')), new Set([first, second, strict, noDuration]));
  assert.throws(() => collect({ filters: { kind: 'independent', policy: 'strict' } }), /Invalid recorded gate policy/);
});

test('reconciles native outcomes, averages comparable executions and isolates changed populations and settings', async () => {
  const { root, collect, run } = await fixture();
  const initial = run(1, { outcome: 'passed' });
  const comparable = run(2);
  const first = [['A', 'expected', 'chromium'], ['B', 'expected', 'chromium'],
    ['C', 'expected', 'chromium'], ['D', 'skipped', 'chromium']];
  const second = [['A', 'expected', 'chromium'], ['B', 'unexpected', 'chromium'],
    ['C', 'flaky', 'chromium'], ['D', 'skipped', 'chromium']];
  json(initial.resultPath, report({ id: initial.id, cases: first }));
  json(comparable.resultPath, report({ id: comparable.id, cases: second }));
  const changed = run(3);
  const replacement = [...second.slice(0, -1), ['Same-size replacement', 'skipped', 'chromium']];
  json(changed.resultPath, report({ id: changed.id, cases: replacement }));
  const workers = run(4);
  json(workers.resultPath, report({ id: workers.id, cases: replacement, workers: 1, retries: 2 }));
  const upgraded = run(5, { frameworkVersion: '2.0.0' });
  json(upgraded.resultPath, report({ id: upgraded.id, cases: replacement, workers: 1, retries: 2 }));
  const repeated = run(6, { frameworkVersion: '2.0.0', repeatEach: 2 });
  json(repeated.resultPath, report({ id: repeated.id, cases: [...replacement, ...replacement], workers: 1, retries: 2, repeatEach: 2 }));
  const unavailable = run(7, {}, false);
  const before = hashTree(join(root, 'artifacts'));
  const result = collect();
  assert.deepEqual(hashTree(join(root, 'artifacts')), before);
  const byId = new Map(result.records.map(row => [row.id, row]));
  assert.equal(result.records[0].id, unavailable.id);
  assert.equal(result.records[0].metricsStatus, 'unavailable');
  assert.equal(result.records[0].counts, null);
  assert.equal(result.records[0].passRate, null);
  assert.equal(result.records[0].durationMs, 17_000);
  assert.deepEqual(byId.get(comparable.id).counts, counts(1, 1, 1, 1));
  assert.equal(byId.get(comparable.id).passRate, 1 / 3);
  assert.deepEqual(byId.get(comparable.id).browserResults, [{ browser: 'chromium', counts: counts(1, 1, 1, 1) }]);
  assert.equal(byId.get(comparable.id).applicationResults, null);
  const [group] = result.groups;
  assert.equal(group.latestRunId, unavailable.id);
  assert.equal(group.latestPassRate, null);
  assert.deepEqual(group.series[0].runIds, [initial.id, comparable.id]);
  assert.equal(group.series[0].averagePassRate, (1 + 1 / 3) / 2);
  assert.equal(group.series[0].contributingExecutions, 2);
  assert.deepEqual(group.series[0].counts, counts(4, 1, 1, 2));
  assert.deepEqual(group.series.slice(1).map(series => series.breakBefore),
    ['test-population-changed', 'execution-settings-changed', 'execution-settings-changed', 'execution-settings-changed']);
  assert.doesNotMatch(JSON.stringify(result), /fixture-private-history-value|synthetic\.spec\.ts|Same-size replacement/);
});

test('filters before limits, keeps exact execution selections and excludes out-of-scope trend rows', async () => {
  const { collect, run } = await fixture();
  for (let n = 1; n <= 6; n++) run(n);
  const older = run(7, { selectionScope: undefined });
  const filtered = run(8, { selectionScope: 'filtered' });
  const rerun = run(9, { executionType: 'failed-test-rerun', sourceRunId: idFor(1), selectionScope: 'filtered' });
  const interrupted = run(10, { status: 'interrupted', outcome: 'interrupted' });
  const aborted = run(11, { status: 'aborted' }, false);
  run(12, { status: 'running', outcome: null, completedAt: null }, false);
  run(13, { suite: 'smoke' });
  run(14, { environment: 'uat' });
  const app = run(15, { application: 'notes' });
  const multi = run(16, { browsers: ['firefox', 'chromium'] });
  const data = collect({ filters: { kind: 'independent', suite: 'regression', environment: 'qa', application: null,
    browsers: ['chromium'], executionType: 'independent', scope: 'suite' }, limit: 5 });
  assert.deepEqual(data.records.map(row => row.id), [11, 10, 6, 5, 4].map(idFor));
  assert.deepEqual(data.totals.independent, { matchingExecutions: 8, returnedExecutions: 5, contributingExecutions: 3 });
  const all = new Map(collect().records.map(row => [row.id, row]));
  assert.equal(all.get(older.id).selection.scope, 'unknown');
  for (const id of [older.id, filtered.id, rerun.id, interrupted.id, aborted.id]) {
    assert.equal(all.get(id).comparison.eligibility, 'excluded');
  }
  assert.equal(all.get(rerun.id).sourceRunId, idFor(1));
  assert.equal(all.get(interrupted.id).metricsStatus, 'partial');
  assert.deepEqual(all.get(app.id).applicationResults, [{ application: 'notes', counts: counts(1, 1) }]);
  assert.equal(collect({ filters: { browsers: ['firefox', 'chromium'] } }).records[0].id, multi.id);
  assert.equal(all.has(idFor(12)), false);
});

test('preserves cleaned and zero-test records while rejecting malformed, unsafe and oversized artifacts', async () => {
  const { root, collect, run } = await fixture();
  const clean = run(1, {}, false);
  const zero = run(2);
  json(zero.resultPath, report({ id: zero.id, cases: [] }));
  const malformed = run(3);
  writeFileSync(malformed.resultPath, '{"secret":"fixture-private-history-value"');
  const oversized = run(4);
  truncateSync(oversized.resultPath, 32 * 1024 * 1024 + 1);
  const wrong = run(5);
  json(wrong.resultPath, report({ id: clean.id }));
  const stats = run(6);
  const invalid = report({ id: stats.id });
  invalid.stats.expected++;
  json(stats.resultPath, invalid);
  const unknown = run(7);
  const noIdentity = report({ id: unknown.id });
  delete noIdentity.suites[0].specs[0].file;
  json(unknown.resultPath, noIdentity);
  const unverified = run(15);
  json(unverified.resultPath, report({ id: unverified.id, forbidOnly: false }));
  const incomplete = run(16);
  json(incomplete.resultPath, report({ id: incomplete.id, forbidOnly: false, selectedProjects: ['chromium', 'firefox'] }));
  const brokenSummary = run(8);
  writeFileSync(brokenSummary.summaryPath, '{"runId":');
  const largeSummary = run(9);
  truncateSync(largeSummary.summaryPath, 128 * 1024 + 1);
  run(10, { schemaVersion: 2 });
  run(11, { runId: idFor(1) });
  const linked = run(12, {}, false);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(linked.directory, 'reports'), 'junction');
  symlinkSync(clean.directory, join(root, 'artifacts/runs', idFor(13)), 'junction');
  json(join(root, 'artifacts/runs/not-a-run/summary.json'), clean.summary);
  json(join(root, 'artifacts/reports/json/results.json'), report());
  json(join(root, 'artifacts/runs/latest.json'), { runId: idFor(99) });
  // Atomic-writer temporary entries can exist without a published summary.
  json(join(root, 'artifacts/runs', idFor(14), 'summary.json.temporary'), clean.summary);
  const { records } = collect();
  assert.deepEqual(records.map(row => row.id), [16, 15, 12, 7, 6, 5, 4, 3, 2, 1].map(idFor));
  const byId = new Map(records.map(row => [row.id, row]));
  assert.equal(byId.get(clean.id).metricsStatus, 'unavailable');
  assert.deepEqual(byId.get(zero.id).counts, counts());
  assert.equal(byId.get(zero.id).passRate, null);
  assert.equal(byId.get(zero.id).comparison.seriesId, null);
  for (const id of [malformed.id, oversized.id, wrong.id, stats.id, linked.id]) {
    assert.equal(byId.get(id).metricsStatus, 'invalid');
    assert.equal(byId.get(id).counts, null);
  }
  assert.equal(byId.get(unknown.id).comparison.population, 'unknown');
  assert.equal(byId.get(unknown.id).comparison.seriesId, null);
  assert.equal(byId.get(unverified.id).comparison.coverageVerified, false);
  assert.equal(byId.get(unverified.id).comparison.seriesId, null);
  assert.equal(byId.get(unverified.id).comparison.reason, 'forbid-only-unverified');
  assert.equal(byId.get(incomplete.id).comparison.reason, undefined);
  assert.equal(byId.get(incomplete.id).metricsStatus, 'partial');
  assert.equal(byId.get(incomplete.id).comparison.seriesId, null);
  assert.doesNotMatch(JSON.stringify(records), /fixture-private-history-value/);
});

test('keeps Quick and Release gates separate and preserves completed stages in a blocked gate', async () => {
  const { root, collect, run, gate } = await fixture();
  run(1);
  const quick = gate(1, { strategy: 'quick' });
  const release = gate(2);
  const blocked = gate(3, { blocked: true });
  const index = join(root, 'artifacts/quality-gates', release, 'dashboard/local/index.html');
  mkdirSync(dirname(index), { recursive: true });
  writeFileSync(index, 'Synthetic dashboard');
  const data = collect();
  assert.equal(data.totals.independent.matchingExecutions, 1);
  assert.equal(data.totals.gate.matchingExecutions, 3);
  const gates = data.records.filter(row => row.kind === 'gate');
  assert.deepEqual(gates.map(row => row.id), [blocked, release, quick]);
  assert.deepEqual(gates[0].stages.map(stage => stage.status), ['passed', 'blocked', 'not-executed']);
  assert.deepEqual(gates[0].stages.map(stage => stage.counts), [counts(1), null, null]);
  assert.equal(gates[0].metricsStatus, 'partial');
  assert.equal(gates[0].comparison.seriesId, null);
  assert.equal(gates[1].dashboardAvailable, true);
  assert.equal(gates[1].durationMs, 9_000);
  assert.deepEqual(gates[1].counts, counts(3));
  assert.equal(gates[2].strategy, 'quick');
  assert.notEqual(gates[2].comparison.groupId, gates[1].comparison.groupId);
  assert.doesNotMatch(JSON.stringify(data), /fixture-private-history-value/);
});

test('gate comparison verifies discovered identities and preserves legacy and rejected stage counts', async () => {
  const { root, collect, collectFlakyAnalytics, gate } = await fixture();
  const verified = gate(1);
  const substituted = gate(2);
  const legacy = gate(3, { legacy: true });
  const missing = gate(4);
  const stagePath = id => join(root, 'artifacts/quality-gates', id, 'smoke/reports/json/results.json');
  const observed = JSON.parse(readFileSync(stagePath(substituted), 'utf8'));
  observed.suites[0].specs[0].title = 'Substituted test';
  json(stagePath(substituted), observed);
  rmSync(stagePath(missing));

  const byId = new Map(collect().records.map(row => [row.id, row]));
  assert.equal(byId.get(verified).comparison.coverageVerified, true);
  assert.equal(byId.get(verified).comparison.eligibility, 'comparable');
  for (const [id, verification] of [[substituted, 'mismatch'], [legacy, 'legacy'], [missing, 'unavailable']]) {
    const row = byId.get(id);
    assert.equal(row.stages[0].populationVerification, verification);
    assert.equal(row.comparison.coverageVerified, false);
    assert.equal(row.comparison.eligibility, 'unavailable');
    assert.deepEqual(row.counts, counts(3));
  }
  assert.equal(byId.get(substituted).metricsStatus, 'partial');
  const flaky = collectFlakyAnalytics({ mode: 'local' }).records.find(row => row.id === substituted);
  assert.equal(flaky.stages[0].counts, null);
  assert.deepEqual(flaky.counts, counts(2));
});

test('both analytics views reject contradictory evidence and accept recorded post-test failures', async () => {
  const { collect, collectFlakyAnalytics, run } = await fixture();
  const failedTests = run(1, { outcome: 'passed' });
  const unexplained = run(2);
  const runtimeExport = run(3, { postTestFailure: 'runtime-export' });
  const runnerExit = run(4, { postTestFailure: 'runner-exit' });
  const historical = run(5);
  const zero = run(6);
  for (const entry of [unexplained, runtimeExport, runnerExit, historical]) {
    json(entry.resultPath, report({ id: entry.id, cases: [['A', 'expected', 'chromium']] }));
  }
  json(join(historical.directory, 'reports/runtime-diagnostics.json'), { status: 'failed', attempts: {} });
  json(zero.resultPath, report({ id: zero.id, cases: [['A', 'unexpected', 'chromium']] }));
  const trends = new Map(collect().records.map(row => [row.id, row]));
  const flaky = new Map(collectFlakyAnalytics({ mode: 'local' }).records.map(row => [row.id, row]));
  for (const entry of [failedTests, unexplained]) {
    assert.equal(trends.get(entry.id).metricsStatus, 'invalid');
    assert.equal(trends.get(entry.id).passRate, null);
    assert.equal(flaky.get(entry.id).counts, null);
    assert.equal(flaky.get(entry.id).coverage, 'unavailable');
  }
  for (const entry of [runtimeExport, runnerExit, historical]) {
    assert.equal(trends.get(entry.id).outcome, 'failed');
    assert.equal(trends.get(entry.id).passRate, 1);
    assert.equal(trends.get(entry.id).comparison.eligibility, 'comparable');
    assert.equal(flaky.get(entry.id).flakyRate, 0);
    assert.equal(flaky.get(entry.id).comparison.eligibility, 'comparable');
  }
  assert.equal(trends.get(zero.id).passRate, 0);
  truncateSync(join(historical.directory, 'reports/runtime-diagnostics.json'), 10);
  const truncated = collect().records.find(row => row.id === historical.id);
  assert.equal(truncated.metricsStatus, 'invalid');
  assert.equal(truncated.passRate, null);
});

test('recorded per-project timeout changes split comparison series, including unknown to known', async () => {
  const { collect, run } = await fixture();
  for (const [number, timeout] of [undefined, undefined, 30000, 30000, 45000].entries()) {
    const entry = run(number + 1);
    json(entry.resultPath, report({ id: entry.id, timeout }));
  }
  const result = collect();
  const [group] = result.groups;
  assert.deepEqual(group.series.map(series => [series.breakBefore, series.runIds]), [
    [null, [idFor(1), idFor(2)]],
    ['execution-settings-changed', [idFor(3), idFor(4)]],
    ['execution-settings-changed', [idFor(5)]],
  ]);
  assert.equal(result.records.at(-1).runner.projects[0].timeout, null);
});

test('combined history reconciles saved application counts and keeps exact execution filters', async () => {
  const applicationSnapshot = {
    accounts: { name: 'Original Accounts', testDir: 'automation/tests/accounts' },
    ledger: { name: 'Ledger', testDir: 'automation/tests/ledger' },
  };
  const renamed = { renamed: { name: 'Current Accounts', testDir: 'automation/tests/accounts' } };
  const { collect, collectFlakyAnalytics, run } = await fixture(false, renamed);
  const combined = run(1, { applicationSnapshot });
  const single = run(2, { application: 'accounts' });
  const legacy = run(3);
  const invalid = run(4, { applicationSnapshot, outcome: 'passed' });
  const missing = run(5, { applicationSnapshot }, false);
  for (const { id, resultPath } of [combined, legacy, invalid]) {
    const native = report({ id, cases: [['Account', 'flaky', 'chromium'], ['Entry', 'unexpected', 'chromium'],
      ['Shared pass', 'expected', 'chromium'], ['Shared skip', 'skipped', 'chromium']] });
    const files = ['accounts/account.spec.ts', 'ledger/entry.spec.ts', 'shared/check.spec.ts', 'shared/skip.spec.ts'];
    native.suites[0].specs.forEach((spec, index) => { spec.file = files[index]; });
    json(resultPath, native);
  }
  const history = collect();
  const rows = new Map(history.records.map(row => [row.id, row]));
  const row = rows.get(combined.id);
  assert.deepEqual(row.applicationResults, [
    { application: 'accounts', name: 'Original Accounts', counts: counts(0, 0, 1) },
    { application: 'ledger', name: 'Ledger', counts: counts(0, 1) },
  ]);
  assert.deepEqual(row.unassignedApplicationCounts, counts(1, 0, 0, 1));
  for (const [outcome, total] of Object.entries(row.counts)) {
    assert.equal(row.applicationResults.reduce((sum, app) => sum + app.counts[outcome], row.unassignedApplicationCounts[outcome]), total);
  }
  assert.deepEqual(rows.get(single.id).applicationResults, [{ application: 'accounts', counts: counts(1, 1) }]);
  for (const entry of [legacy, missing, invalid]) {
    assert.equal(rows.get(entry.id).applicationResults, null);
    assert.equal(rows.get(entry.id).unassignedApplicationCounts, undefined);
  }
  assert.equal(rows.get(invalid.id).metricsStatus, 'invalid');
  const filter = { kind: 'independent', application: 'accounts' };
  assert.deepEqual(collect({ filters: filter }).records.map(record => record.id), [single.id]);
  const flaky = collectFlakyAnalytics({ mode: 'local', filters: filter });
  assert.equal(flaky.records.find(record => record.id === combined.id).coverage, 'partial');
  assert.equal(flaky.records.find(record => record.id === legacy.id).counts, null);
  assert.equal(flaky.metrics.independent.ranking[0].application, 'accounts');
  assert.doesNotMatch(JSON.stringify(history), /Current Accounts|testDir|applicationSnapshot/);

  const element = tag => ({ tag, children: [], addEventListener() {}, append(...children) { this.children.push(...children); } });
  const [combinedCell, singleCell, legacyCell] = runInNewContext(
    readFileSync(new URL('../dashboard/assets/history.js', import.meta.url), 'utf8') + '\napplicationRows.map(applicationCell);', {
      applicationRows: [row, rows.get(single.id), rows.get(legacy.id)],
      document: { documentElement: { dataset: {} }, getElementById: element, createElement: element },
      fetch: () => new Promise(() => {}), AbortController, URLSearchParams,
    });
  const [details] = combinedCell.children;
  assert.equal(details.tag, 'details');
  assert.equal(details.children[0].textContent, 'Application breakdown');
  assert.deepEqual(details.children[1].children.map(item => item.textContent), [
    'Original Accounts · Passed 1 · Clean passed 0 · Failed 0 · Flaky 1 · Skipped 0',
    'Ledger · Passed 0 · Clean passed 0 · Failed 1 · Flaky 0 · Skipped 0',
    'Unassigned · Passed 1 · Clean passed 1 · Failed 0 · Flaky 0 · Skipped 1',
  ]);
  assert.equal(singleCell.children.length, 0);
  assert.equal(legacyCell.children[0].textContent, 'Application breakdown unavailable');
});

test('private gate stage dashboard uses saved ownership after configuration changes', async () => {
  const { root, gate, load } = await fixture(false, {
    renamed: { name: 'Current Accounts', testDir: 'automation/tests/nested' },
  });
  const { buildGateDashboard } = await load('dashboard/build-dashboard.mjs');
  const savedId = gate(1, { strategy: 'quick' });
  const legacyId = gate(2, { strategy: 'quick', legacy: true });
  const saved = JSON.parse(readFileSync(join(root, 'artifacts/quality-gates', savedId, 'summary.json'), 'utf8'));
  const legacy = JSON.parse(readFileSync(join(root, 'artifacts/quality-gates', legacyId, 'summary.json'), 'utf8'));
  saved.applicationSnapshot = { accounts: { name: 'Original Accounts', testDir: 'automation/tests/nested' } };
  for (const execution of [saved, legacy]) {
    for (const stage of execution.stages) stage.exitCode = 0;
    json(join(root, 'artifacts/quality-gates', execution.runId, 'summary.json'), execution);
  }
  // The Playwright JSON normally uses report-relative forward slashes.
  const reportPath = join(root, 'artifacts/quality-gates', savedId, 'smoke/reports/json/results.json');
  const native = JSON.parse(readFileSync(reportPath, 'utf8'));
  native.suites[0].specs[0].file = 'nested/synthetic.spec.ts';
  json(reportPath, native);
  for (const mode of ['local', 'internal']) {
    const folder = await buildGateDashboard(saved, mode, new Map());
    const view = JSON.parse(readFileSync(join(folder, 'smoke/data/execution-summary.json'), 'utf8'));
    assert.deepEqual(view.applications.map(app => [app.id, app.name, app.statistics.total]),
      [['accounts', 'Original Accounts', 1]]);
    assert.doesNotMatch(JSON.stringify(view), /Current Accounts|testDir|applicationSnapshot/);
  }
  const legacyFolder = await buildGateDashboard(legacy, 'local', new Map());
  const legacyView = JSON.parse(readFileSync(join(legacyFolder, 'smoke/data/execution-summary.json'), 'utf8'));
  assert.equal(legacyView.applicationOwnership, 'unavailable');
  assert.equal(legacyView.applications, undefined);
});

test('Internal uses only authorized IDs, deduplicates them and rejects Public and cross-attempt hosted contexts', async t => {
  const { collect, run, gate } = await fixture();
  const allowed = run(1);
  run(2);
  gate(1);
  const ref = { kind: 'independent', id: allowed.id };
  assert.throws(() => collect({ mode: 'public' }), /only for Local and Internal/);
  assert.throws(() => collect({ mode: 'internal' }), /explicit authorized execution context/);
  assert.throws(() => collect({ mode: 'internal', authorizedExecutions: [{ ...ref, id: '../outside' }] }), /explicit authorized/);
  const original = process.env.GITHUB_ACTIONS;
  t.after(() => {
    if (original === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = original;
  });
  process.env.GITHUB_ACTIONS = '';
  assert.deepEqual(collect({ mode: 'internal', authorizedExecutions: [ref, ref] }).records.map(row => row.id), [allowed.id]);
  process.env.GITHUB_ACTIONS = 'true';
  assert.throws(() => collect({ mode: 'internal', authorizedExecutions: [ref, { ...ref, id: idFor(2) }] }), /current execution/);
  assert.deepEqual(collect({ mode: 'internal', authorizedExecutions: [ref] }).records, []);
  for (const [key, value] of Object.entries({
    GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: 'a'.repeat(40),
  })) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
    process.env[key] = value;
  }
  const hosted = run(3, { hosted: {
    workflowRun: '123', attempt: '2', repository, ref: 'refs/heads/main', event: 'workflow_dispatch', commit: 'a'.repeat(40),
  } });
  hosted.summary.hosted.digests = { json: createHash('sha256').update(readFileSync(hosted.resultPath)).digest('hex') };
  json(hosted.summaryPath, hosted.summary);
  const authorization = { mode: 'internal', authorizedExecutions: [{ kind: 'independent', id: hosted.id }] };
  const trusted = collect(authorization);
  assert.equal(trusted.records[0].metricsStatus, 'complete');
  assert.doesNotMatch(JSON.stringify(trusted), /workflowRun|digest|example\/synthetic-project/);
  json(hosted.resultPath, report({ id: hosted.id, workers: 4 }));
  assert.equal(collect(authorization).records[0].metricsStatus, 'invalid');
  process.env.GITHUB_RUN_ATTEMPT = '3';
  assert.deepEqual(collect(authorization).records, []);
});

test('suite launcher records only conservative selection scope and discovery writes no history', async () => {
  const { root, collect } = await fixture(true);
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(root, 'playwright.config.ts'));
  mkdirSync(join(root, 'automation/tests'));
  writeFileSync(join(root, 'automation/tests/example.spec.ts'),
    "import { test } from '@playwright/test'; test('Example @smoke', () => {});");
  const invoke = (...args) => spawnSync(process.execPath, ['framework/configuration/test-suite.cjs', 'smoke', ...args], {
    cwd: root, env: { ...process.env, ENV: 'qa', QA_CORTEX_HOSTED_SUITE: '', CI: '', GITHUB_ACTIONS: '' },
    encoding: 'utf8', timeout: 45_000,
  });
  assert.equal(invoke('--list').status, 0);
  assert.equal(existsSync(join(root, 'artifacts/runs')), false);
  let fullRunId;
  let unguardedRunId;
  for (const [scope, args] of [
    ['suite', ['--project=chromium', '--workers=1', '--forbid-only']],
    ['suite', ['--project=chromium', '--workers=1']],
    ['filtered', ['example.spec.ts', '--project=chromium']],
    ['filtered', ['--grep', 'Example']],
    ['filtered', ['--grep-invert', secret]],
    ['filtered', ['--shard=1/2']],
    ['filtered', ['--test-list', secret]],
    ['filtered', ['--test-list-invert', secret]],
    ['filtered', ['--only-changed']],
    ['unknown', ['--project', 'chromium', 'firefox']],
    ['unknown', ['--future-selection-option']],
  ]) {
    const result = invoke(...args);
    const id = result.stdout.match(/Independent run: (\S+)/)?.[1];
    assert.ok(id);
    if (scope === 'suite') {
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      if (args.includes('--forbid-only')) fullRunId = id;
      else unguardedRunId = id;
    }
    const summary = JSON.parse(readFileSync(join(root, 'artifacts/runs', id, 'summary.json')));
    assert.equal(summary.selectionScope, scope);
    assert.doesNotMatch(JSON.stringify(summary), new RegExp(secret));
  }
  const { records } = collect();
  const fullRun = records.find(row => row.id === fullRunId);
  assert.equal(fullRun?.comparison.eligibility, 'comparable', JSON.stringify(fullRun));
  assert.equal(fullRun.comparison.reason, undefined);
  const unguarded = records.find(row => row.id === unguardedRunId);
  assert.deepEqual(unguarded.counts, fullRun.counts);
  assert.equal(unguarded.metricsStatus, 'complete');
  assert.equal(unguarded.comparison.eligibility, 'unavailable');
  assert.equal(unguarded.comparison.seriesId, null);
  assert.equal(unguarded.comparison.reason, 'forbid-only-unverified');
});
