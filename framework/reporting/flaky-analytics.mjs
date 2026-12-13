import { collectHistoryTestDetails } from './execution-history.mjs';

const outcomes = ['passed', 'failed', 'flaky', 'skipped'];
const emptyCounts = () => ({ passed: 0, failed: 0, flaky: 0, skipped: 0 });
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function addCounts(target, counts) {
  for (const key of outcomes) target[key] += counts[key];
}

function rates(counts) {
  const eligibleInstances = counts ? counts.passed + counts.failed + counts.flaky : null;
  return { eligibleInstances, flakyRate: eligibleInstances ? counts.flaky / eligibleInstances * 100 : null };
}

function addEligible(target, eligible) {
  for (const [identity, browsers] of eligible) {
    if (!target.has(identity)) target.set(identity, new Map());
    const counts = target.get(identity);
    for (const [browser, count] of browsers) counts.set(browser, (counts.get(browser) ?? 0) + count);
  }
}

function measure(units) {
  const counts = emptyCounts();
  const browsers = new Map();
  const flaky = [];
  const eligibleByTest = new Map();
  let available = 0, missing = 0, unknownApplicationInstances = 0;
  for (const { data, suite, completedAt } of units) {
    if (!data) {
      missing++;
      continue;
    }
    unknownApplicationInstances += data.unassigned;
    // When ownership is missing for every candidate, there is no verified
    // result for an application filter even if the unfiltered report exists.
    if (data.unassigned && !outcomes.some(outcome => data.counts[outcome])) {
      missing++;
      continue;
    }
    available++;
    addCounts(counts, data.counts);
    addEligible(eligibleByTest, data.eligibleByTest);
    for (const [browser, result] of data.browsers) {
      if (!browsers.has(browser)) browsers.set(browser, emptyCounts());
      addCounts(browsers.get(browser), result);
    }
    for (const occurrence of data.flaky) flaky.push({ ...occurrence, suite, completedAt });
  }
  return { counts: available ? counts : null, browsers, flaky, eligibleByTest, unknownApplicationInstances,
    coverage: !available ? 'unavailable' : missing || unknownApplicationInstances ? 'partial' : 'complete' };
}

function summarize(entries) {
  const counts = emptyCounts();
  const ranked = new Map();
  const eligibleByTest = new Map();
  const browserCounts = new Map();
  const coverage = { complete: 0, partial: 0, unavailable: 0, unknownApplicationInstances: 0 };
  let lastFlakyAt = null;
  for (const { record, measurement } of entries) {
    coverage[measurement.coverage]++;
    coverage.unknownApplicationInstances += measurement.unknownApplicationInstances;
    if (measurement.counts) addCounts(counts, measurement.counts);
    addEligible(eligibleByTest, measurement.eligibleByTest);
    for (const [browser, result] of measurement.browsers) {
      if (!browserCounts.has(browser)) browserCounts.set(browser, emptyCounts());
      addCounts(browserCounts.get(browser), result);
    }
    for (const { identity, file, titlePath, application, applicationName, nativeTestId, browser, completedAt, suite } of measurement.flaky) {
      if (!ranked.has(identity)) ranked.set(identity, { file, titlePath, applications: new Set(), occurrences: 0,
        browsers: new Map(), lastFlakyAt: null, executions: new Map(), identity, applicationName: null, nativeTestId });
      const item = ranked.get(identity);
      if (item.nativeTestId !== nativeTestId) item.nativeTestId = null;
      item.applications.add(application);
      item.occurrences++;
      item.browsers.set(browser, (item.browsers.get(browser) ?? 0) + 1);
      if (item.lastFlakyAt === null || completedAt > item.lastFlakyAt) {
        item.lastFlakyAt = completedAt;
        item.applicationName = applicationName ?? null;
      }
      if (lastFlakyAt === null || completedAt > lastFlakyAt) lastFlakyAt = completedAt;
      if (!item.executions.has(record.id)) item.executions.set(record.id, {
        id: record.id, dashboardAvailable: record.dashboardAvailable, stages: new Set(),
      });
      if (suite) item.executions.get(record.id).stages.add(suite);
    }
  }
  const confirmed = coverage.complete + coverage.partial ? counts : null;
  return {
    counts: confirmed, ...rates(confirmed), uniqueFlakyTests: confirmed ? ranked.size : null,
    flakyOccurrences: confirmed?.flaky ?? null, lastFlakyAt, coverage,
    browserBreakdown: [...browserCounts].sort(([a], [b]) => compare(a, b))
      .map(([browser, counts]) => ({ browser, counts, ...rates(counts) })),
    ranking: [...ranked.values()].sort((a, b) => b.occurrences - a.occurrences ||
      compare(b.lastFlakyAt, a.lastFlakyAt) || compare(a.identity, b.identity))
      .map(({ identity, file, titlePath, applications, applicationName, nativeTestId, occurrences, browsers, lastFlakyAt, executions }) => {
        const eligible = eligibleByTest.get(identity) ?? new Map();
        const eligibleInstances = [...eligible.values()].reduce((count, instances) => count + instances, 0);
        const browserRates = [...new Set([...eligible.keys(), ...browsers.keys()])].sort(compare).map(browser => {
          const denominator = eligible.get(browser) ?? null;
          const occurrences = browsers.get(browser) ?? 0;
          return { browser, occurrences, eligibleInstances: denominator, flakyRate: denominator ? occurrences / denominator * 100 : null };
        });
        return {
          file, titlePath, application: applications.size === 1 ? [...applications][0] : null, occurrences, lastFlakyAt,
          ...(applications.size === 1 && applicationName && { applicationName }),
          ...(nativeTestId && { nativeTestId }),
          eligibleInstances, flakyRate: eligibleInstances ? occurrences / eligibleInstances * 100 : null, browserRates,
          browsers: [...browsers].sort(([a], [b]) => compare(a, b)).map(([browser, occurrences]) => ({ browser, occurrences })),
          executions: [...executions.values()].map(({ id, dashboardAvailable, stages }) => ({ id, dashboardAvailable, stages: [...stages] })),
        };
      }),
  };
}

export function collectFlakyAnalytics(options) {
  const { details, totals, groups } = collectHistoryTestDetails(options);
  const categories = { independent: [], qualityGate: [], failedTestRerun: [] };
  const browserScoped = Boolean(options?.filters?.browsers);
  const records = details.map(({ record, testLevel, testStages }) => {
    const measurement = measure(testStages
      ? testStages.filter(stage => stage.status !== 'not-executed' &&
        (!browserScoped || !stage.data || stage.data.matchedBrowser))
      : [{ data: testLevel, completedAt: record.completedAt }]);
    const category = record.kind === 'gate' ? 'qualityGate' :
      record.executionType === 'failed-test-rerun' ? 'failedTestRerun' : 'independent';
    categories[category].push({ record, measurement });
    return {
      id: record.id, kind: record.kind, executionType: record.executionType, sourceRunId: record.sourceRunId,
      completedAt: record.completedAt, durationMs: record.durationMs, selection: record.selection, dashboardAvailable: record.dashboardAvailable,
      environmentLabel: record.environmentLabel, applicationName: record.applicationName,
      status: record.status, outcome: record.outcome, metricsStatus: record.metricsStatus, passRate: record.passRate,
      frameworkVersion: record.frameworkVersion, configurationSchemaVersion: record.configurationSchemaVersion,
      comparison: record.comparison, coverage: measurement.coverage,
      counts: measurement.counts, ...rates(measurement.counts),
      ...(testStages && { strategy: record.strategy, policy: record.policy, stages: testStages.map(({ suite, status, data }, index) => {
        const observed = measure([{ data }]);
        return { suite, status, browsers: record.stages[index].browsers, populationVerification: record.stages[index].populationVerification,
          coverage: observed.coverage, counts: observed.counts, ...rates(observed.counts) };
      }) }),
    };
  });
  const byId = new Map(records.map(record => [record.id, record]));
  const trend = groups.map(group => ({
    groupId: group.id, kind: group.kind,
    series: group.series.map(({ id, breakBefore, runIds }) => ({
      id, breakBefore, points: runIds.map(runId => {
        const record = byId.get(runId);
        return { id: runId, completedAt: record.completedAt, flakyRate: record.coverage === 'complete' ? record.flakyRate : null };
      }),
    })),
    gaps: records.filter(record => record.comparison.groupId === group.id && !record.comparison.seriesId)
      .reverse().map(record => ({ id: record.id, completedAt: record.completedAt })),
  }));
  return { schemaVersion: 1, records, totals, trend,
    metrics: Object.fromEntries(Object.entries(categories).map(([key, items]) => [key, summarize(items)])) };
}
