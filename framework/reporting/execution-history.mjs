import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import project from '../configuration/project.cjs';
import selection from '../configuration/run-selection.cjs';
import { isRunId } from '../utilities/data-export.mts';
import version from '../utilities/version-metadata.cjs';
import { additionalGateViolations, fingerprintTestPopulation, readTestInstances } from '../configuration/gate-results.mjs';
import gatePolicy from '../configuration/gate-policy.cjs';

const { readArtifactJson, assertArtifactFile, readRun } = selection;
const { paths } = project.defaults.reporting;
const summaryLimit = 128 * 1024;
const resultLimit = 32 * 1024 * 1024;
const browsers = ['chromium', 'firefox', 'webkit'];
const outcomeKeys = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' };
const attemptStatuses = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
const countKeys = Object.values(outcomeKeys);
const emptyCounts = () => ({ passed: 0, failed: 0, flaky: 0, skipped: 0 });
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const validCounts = counts => counts && countKeys.every(key => integer(counts[key]));
const pickCounts = counts => Object.fromEntries(countKeys.map(key => [key, counts[key]]));
const total = counts => countKeys.reduce((sum, key) => sum + counts[key], 0);
const sortedSet = values => [...new Set(values)].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fingerprint = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const kinds = { independent: 'runs', gate: 'quality-gates' };

function validId(kind, id) {
  return kind === 'independent' ? isRunId(id) :
    kind === 'gate' && typeof id === 'string' && /^gate-[a-f0-9]{32}$/.test(id);
}

function runPath(kind, id, ...parts) {
  return kind === 'independent' ? project.runPath(id, ...parts) : project.gatePath(id, ...parts);
}

export function readGate(id) {
  const gate = readArtifactJson(project.gatePath(id, 'summary.json'), { maxBytes: summaryLimit });
  if (gate?.runId !== id || gate.schemaVersion !== 1 ||
      !project.isSuiteId(gate.strategy) || !['passed', 'blocked', 'interrupted'].includes(gate.status) ||
      !project.allowedEnvironmentName(gate.environment) || !timestamp(gate.startedAt) || !timestamp(gate.endedAt) ||
      (gate.applicationSnapshot !== undefined && !selection.validApplicationSnapshot(gate.applicationSnapshot)) ||
      gate.endedAt < gate.startedAt ||
      (gate.policy != null && !gatePolicy.recordedGatePolicy(gate.policy)) ||
      !Array.isArray(gate.sequence) || !gate.sequence.length || !gate.sequence.every(project.isSuiteId) ||
      new Set(gate.sequence).size !== gate.sequence.length || !Array.isArray(gate.stages) ||
      !same(gate.sequence, gate.stages.map(stage => stage?.suite)) ||
      gate.stages.some(stage => !['passed', 'blocked', 'interrupted', 'not-executed'].includes(stage.status) ||
        (stage.selectionFingerprint !== undefined && !selection.isSelectionFingerprint(stage.selectionFingerprint)) ||
        (stage.plannedPopulationFingerprint !== undefined && !selection.isSelectionFingerprint(stage.plannedPopulationFingerprint))) ||
      (gate.blockingStage != null && !gate.sequence.includes(gate.blockingStage))) {
    throw new Error('Invalid historical gate summary.');
  }
  return gate;
}

function candidates(mode, authorizedExecutions, strict = false) {
  if (mode === 'internal') {
    if (!Array.isArray(authorizedExecutions) ||
        authorizedExecutions.some(entry => !validId(entry?.kind, entry?.id))) {
      throw new Error('Internal history requires an explicit authorized execution context.');
    }
    if (process.env.GITHUB_ACTIONS === 'true' &&
        new Set(authorizedExecutions.map(({ kind, id }) => kind + '/' + id)).size > 1) {
      throw new Error('Hosted Internal history is restricted to the current execution.');
    }
    // These IDs come from the trusted artifact context, never from a history request.
    return authorizedExecutions;
  }
  return Object.entries(kinds).flatMap(([kind, folder]) => {
    const root = project.artifactPath(folder);
    try {
      project.assertArtifactPath(root);
      return (readdirSync(root, { withFileTypes: true, throwIfNoEntry: false }) ?? [])
        .filter(entry => entry.isDirectory() && validId(kind, entry.name))
        .map(entry => ({ kind, id: entry.name }));
    } catch (error) {
      if (strict && error.code !== 'ENOENT') throw error;
      return [];
    }
  });
}

export function hasRecordedExecutions() {
  return candidates('local', undefined, true).length > 0;
}

export function latestRecordedGate(mode, authorizedExecutions) {
  let latest;
  for (const { kind, id } of candidates(mode, authorizedExecutions, true)) {
    if (kind !== 'gate') continue;
    try {
      const gate = readGate(id);
      if (!latest || gate.endedAt > latest.endedAt ||
          (gate.endedAt === latest.endedAt && gate.runId < latest.runId)) latest = gate;
    } catch { /* An unreadable or invalid archive cannot establish the latest execution. */ }
  }
  return latest;
}

function dashboardAvailable(kind, id, mode) {
  try {
    assertArtifactFile(runPath(kind, id, 'dashboard', mode, 'index.html'));
    return true;
  } catch {
    return false;
  }
}

function readSummary(kind, id, mode) {
  const gate = kind === 'gate';
  const raw = gate ? readGate(id) : readRun(id, { maxBytes: summaryLimit });
  const completedAt = gate ? raw.endedAt : raw.completedAt;
  if (!completedAt || completedAt < raw.startedAt) return null;
  if (!gate && mode === 'internal' && process.env.GITHUB_ACTIONS === 'true') {
    const identity = selection.hostedIdentity(process.env);
    if (Object.entries(identity).some(([key, value]) => raw.hosted?.[key] !== value)) return null;
  }
  const applicationName = raw.application && raw.applicationSnapshot?.[raw.application]?.name;
  const record = {
    ...(project.validDisplayLabel(raw.environmentLabel) && { environmentLabel: raw.environmentLabel.trim() }),
    ...(typeof applicationName === 'string' && { applicationName }),
    kind, id, executionType: gate ? 'quality-gate' : raw.executionType, sourceRunId: gate ? null : raw.sourceRunId ?? null,
    status: raw.status, outcome: gate ? raw.status : raw.outcome,
    startedAt: raw.startedAt, completedAt,
    durationMs: gate ? (integer(raw.durationMs) ? raw.durationMs : null) : Date.parse(completedAt) - Date.parse(raw.startedAt),
    frameworkVersion: version.isFrameworkVersion(raw.frameworkVersion) ? raw.frameworkVersion : null,
    configurationSchemaVersion: version.isSchemaVersion(raw.configurationSchemaVersion) ? raw.configurationSchemaVersion : null,
    selection: {
      suite: gate ? null : raw.suite, environment: raw.environment, application: gate ? null : raw.application,
      browsers: !gate && raw.browsers?.length ? sortedSet(raw.browsers) : null,
      scope: gate ? null : raw.selectionScope ?? 'unknown', repeatEach: gate ? null : raw.repeatEach ?? null,
    },
    ...(gate && { strategy: raw.strategy, sequence: raw.sequence,
      policy: gatePolicy.recordedGatePolicy(raw.policy), blockingStage: raw.blockingStage ?? null,
      reason: gatePolicy.recordedGateReason(raw.reason) }),
  };
  return { record, raw };
}

const recordedPolicy = record => record.policy ? (record.policy.failOnFlaky ? 'strict' : 'tolerant') : 'unavailable';

function matches(record, filters) {
  return Object.entries(filters).every(([key, value]) =>
    key === 'browsers' ? Array.isArray(value) && same(record.selection.browsers, sortedSet(value)) :
      key === 'policy' ? record.kind === 'gate' && recordedPolicy(record) === value :
      (Object.hasOwn(record.selection, key) ? record.selection[key] : record[key]) === value);
}

function passRate(counts) {
  const denominator = counts ? counts.passed + counts.failed + counts.flaky : 0;
  return denominator ? counts.passed / denominator : null;
}

function testIdentity(file, titles) {
  if (typeof file !== 'string' || file.length > 512 || /[:\p{Cc}]/u.test(file) ||
      file.split('/').some(part => !part || part === '.' || part === '..') ||
      titles.some(title => typeof title !== 'string' || !title.trim() || title.length > 1024 || /\p{Cc}/u.test(title))) return null;
  return JSON.stringify([file, titles]);
}

function resultMetrics(report, { testScope, application: recordedApplication, applicationSnapshot, includeApplicationResults }) {
  const projects = new Map();
  const cases = new Set();
  const instances = new Map();
  const counts = emptyCounts();
  const applications = includeApplicationResults && applicationSnapshot
    ? new Map(Object.entries(applicationSnapshot).map(([application, { name }]) => [
      application, { application, name, counts: emptyCounts() },
    ])) : null;
  const unassignedApplicationCounts = applications && emptyCounts();
  const testLevel = testScope && { counts: emptyCounts(), browsers: new Map(), eligibleByTest: new Map(), flaky: [],
    unassigned: 0, matchedBrowser: false };
  const logicalTests = testScope && new Set();
  let identifiable = true;
  let complete = !report.errors.length;
  const pending = report.suites.map(suite => ({ suite, parents: [] }));
  while (pending.length) {
    const { suite, parents } = pending.pop();
    if (parents.length > 64 || !suite || (suite.specs !== undefined && !Array.isArray(suite.specs)) ||
        (suite.suites !== undefined && !Array.isArray(suite.suites))) throw new Error('Invalid result suite.');
    const titles = [...parents, typeof suite.title === 'string' ? suite.title : null];
    for (const nested of suite.suites ?? []) pending.push({ suite: nested, parents: titles });
    for (const spec of suite.specs ?? []) {
      if (!Array.isArray(spec?.tests) || !spec.tests.length) throw new Error('Invalid result spec.');
      const stable = typeof spec.file === 'string' && spec.file.length > 0 &&
        typeof spec.title === 'string' && spec.title.length > 0 && !titles.includes(null);
      const file = stable ? spec.file.replaceAll('\\', '/') : null;
      const titlePath = [...titles, spec.title];
      const identity = testLevel && testIdentity(file, titlePath);
      if (testLevel && (!identity || logicalTests.has(identity))) throw new Error('Ambiguous test identity.');
      logicalTests?.add(identity);
      const application = testLevel || applications
        ? recordedApplication ?? project.applicationForTestFile(file, applicationSnapshot ?? null) : null;
      for (const test of spec.tests) {
        if (!browsers.includes(test?.projectName) || typeof test.status !== 'string' || !Object.hasOwn(outcomeKeys, test.status) ||
            !attemptStatuses.includes(test.expectedStatus) || !Array.isArray(test.results) ||
            !test.results.every((result, retry) => attemptStatuses.includes(result?.status) && result.retry === retry)) {
          throw new Error('Invalid result instance.');
        }
        const outcome = outcomeKeys[test.status];
        if (applications) {
          const applicationCounts = applications.get(application)?.counts ?? unassignedApplicationCounts;
          applicationCounts[outcome]++;
        }
        if (testLevel && (!testScope.browsers || testScope.browsers.includes(test.projectName))) {
          testLevel.matchedBrowser = true;
          if (testScope.application && !application) testLevel.unassigned++;
          else if (!testScope.application || testScope.application === application) {
            if (!testLevel.browsers.has(test.projectName)) testLevel.browsers.set(test.projectName, emptyCounts());
            testLevel.browsers.get(test.projectName)[outcome]++;
            testLevel.counts[outcome]++;
            if (outcome !== 'skipped') {
              if (!testLevel.eligibleByTest.has(identity)) testLevel.eligibleByTest.set(identity, new Map());
              const eligible = testLevel.eligibleByTest.get(identity);
              eligible.set(test.projectName, (eligible.get(test.projectName) ?? 0) + 1);
            }
            if (outcome === 'flaky') testLevel.flaky.push({ identity, file, titlePath, application: application ?? null,
              applicationName: applicationSnapshot?.[application]?.name, browser: test.projectName,
              nativeTestId: typeof spec.id === 'string' && /^[a-z0-9_-]{1,100}$/i.test(spec.id) ? spec.id : null });
          }
        }
        if (!projects.has(test.projectName)) projects.set(test.projectName, emptyCounts());
        projects.get(test.projectName)[outcome]++;
        counts[outcome]++;
        if (test.results.some(result => result.status === 'interrupted') ||
            (!test.results.length && (outcome !== 'skipped' || test.expectedStatus !== 'skipped')) ||
            (outcome !== 'skipped' && !test.results.some(result => result.status !== 'skipped'))) complete = false;
        if (stable) {
          const key = JSON.stringify([test.projectName, file, titles, spec.title]);
          cases.add(key);
          instances.set(key, { browser: test.projectName, count: (instances.get(key)?.count ?? 0) + 1 });
        } else identifiable = false;
      }
    }
  }
  if (Object.entries(outcomeKeys).some(([native, name]) => !integer(report.stats[native]) || report.stats[native] !== counts[name])) {
    throw new Error('Unreconciled result counts.');
  }
  const breakdown = [...projects].sort(([a], [b]) => a.localeCompare(b))
    .map(([browser, counts]) => ({ browser, counts }));
  const workers = report.config.metadata?.actualWorkers ?? report.config.workers;
  const configuredWorkers = report.config.workers;
  const settings = breakdown.map(({ browser }) => {
    const matches = Array.isArray(report.config.projects) ? report.config.projects.filter(item => item?.name === browser) : [];
    const settings = matches.length === 1 ? matches[0] : null;
    return settings && integer(settings.retries) && integer(settings.repeatEach) && settings.repeatEach > 0
      ? { browser, retries: settings.retries, repeatEach: settings.repeatEach,
        timeout: integer(settings.timeout) ? settings.timeout : null } : null;
  });
  const runner = {
    workers: integer(workers) && workers > 0 ? workers : null,
    configuredWorkers: integer(configuredWorkers) && configuredWorkers > 0 ? configuredWorkers : null,
    projects: settings.every(Boolean) ? settings : null,
  };
  if (runner.projects) {
    const repetitions = new Map(runner.projects.map(item => [item.browser, item.repeatEach]));
    if ([...instances.values()].some(instance => instance.count !== repetitions.get(instance.browser))) complete = false;
  }
  const selectedProjects = Array.isArray(report.config.filteredProjects) &&
    report.config.filteredProjects.every(item => browsers.includes(item?.name))
    ? sortedSet(report.config.filteredProjects.map(item => item.name)) : null;
  return {
    status: complete ? 'complete' : 'partial', counts, breakdown, runner,
    population: identifiable && cases.size ? fingerprint([...cases].sort()) : null,
    selectedProjects, coverageVerified: report.config.forbidOnly === true, testLevel,
    ...(applications && { applicationResults: [...applications.values()], unassignedApplicationCounts }),
  };
}

function readResults(path, { id, hosted, requireRunId, startedAt, completedAt, environment, application, testScope,
  plannedPopulationFingerprint, applicationSnapshot, includeApplicationResults }) {
  try {
    if (hosted && !/^[a-f0-9]{64}$/.test(hosted.digests?.json ?? '')) {
      assertArtifactFile(path);
      throw new Error('Missing hosted report digest.');
    }
    const report = readArtifactJson(path, { maxBytes: resultLimit, digest: hosted?.digests.json });
    const start = Date.parse(report?.stats?.startTime);
    const metadata = report?.config?.metadata;
    if (!Array.isArray(report?.errors) || !Array.isArray(report.suites) || !Number.isFinite(start) ||
        start < Date.parse(startedAt) || start > Date.parse(completedAt) ||
        !Number.isFinite(report.stats.duration) || report.stats.duration < 0 ||
        metadata?.environment !== environment || (metadata?.application ?? null) !== application ||
        ((requireRunId || metadata?.independentRunId !== undefined) && metadata?.independentRunId !== id)) {
      throw new Error('Result does not match the execution.');
    }
    if (plannedPopulationFingerprint && fingerprintTestPopulation(readTestInstances(report)) !== plannedPopulationFingerprint) {
      return { status: 'invalid', counts: null, populationVerification: 'mismatch' };
    }
    const metrics = resultMetrics(report, { testScope, application, applicationSnapshot, includeApplicationResults });
    return { ...metrics, ...(plannedPopulationFingerprint && { populationVerification: 'verified' }) };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'invalid', counts: null };
  }
}

function hasPostTestFailure(raw) {
  if (raw.postTestFailure !== undefined) return true;
  // Historical runs can have an isolated runtime diagnostic without the summary field.
  const digest = raw.hosted?.digests?.runtimeDiagnostics;
  if (raw.hosted && !selection.isSelectionFingerprint(digest)) return false;
  try {
    const diagnostic = readArtifactJson(project.runPath(raw.runId, paths.runtimeDiagnostics), { maxBytes: resultLimit, digest });
    return diagnostic?.status === 'failed' && diagnostic.attempts && typeof diagnostic.attempts === 'object' &&
      !Array.isArray(diagnostic.attempts);
  } catch {
    return false;
  }
}

function independentMetrics(record, raw, scope) {
  const report = readResults(project.runPath(record.id, paths.json), {
    ...record, ...record.selection, hosted: raw.hosted, requireRunId: !raw.hosted && raw.selectionScope !== undefined,
    testScope: scope, applicationSnapshot: raw.applicationSnapshot, includeApplicationResults: !scope && !raw.application,
  });
  if (!report.counts) return report;
  const observedBrowsers = report.breakdown.map(item => item.browser);
  const mismatchedBrowsers = total(report.counts) > 0 && (!same(record.selection.browsers, observedBrowsers) ||
    (report.selectedProjects && !same(record.selection.browsers, report.selectedProjects)));
  const mismatchedRepeats = raw.repeatEach !== undefined &&
    report.runner.projects?.some(item => item.repeatEach !== raw.repeatEach);
  if (record.status !== 'completed' || !['passed', 'failed'].includes(record.outcome) ||
      mismatchedBrowsers || mismatchedRepeats) report.status = 'partial';
  if (record.status === 'completed' && (
    (record.outcome === 'passed' && report.counts.failed > 0) ||
    (report.status === 'complete' && record.outcome === 'failed' && report.counts.passed > 0 &&
      !report.counts.failed && !report.counts.flaky &&
      !hasPostTestFailure(raw))
  )) return { status: 'invalid', counts: null };
  const selectionVerified = record.selection.scope === 'suite' && report.status === 'complete' &&
    report.selectedProjects?.length > 0;
  report.missingFocusGuard = selectionVerified && !report.coverageVerified;
  report.coverageVerified = selectionVerified && report.coverageVerified;
  return report;
}

function gateMetrics(record, raw, scope) {
  const stageMetrics = raw.stages.map(stage => {
    const executed = stage.status !== 'not-executed';
    const startedAt = executed && timestamp(stage.startedAt) ? stage.startedAt : null;
    const completedAt = executed && timestamp(stage.endedAt) && stage.endedAt >= startedAt ? stage.endedAt : null;
    const planned = integer(stage.planned) ? stage.planned : null;
    const report = startedAt && completedAt ? readResults(project.gatePath(record.id, stage.suite, paths.json), {
      startedAt, completedAt, environment: record.selection.environment, application: null,
      testScope: scope, applicationSnapshot: raw.applicationSnapshot,
      plannedPopulationFingerprint: stage.plannedPopulationFingerprint,
    }) : { status: 'unavailable', counts: null };
    const recorded = executed && validCounts(stage.counts) && Number.isSafeInteger(total(stage.counts)) && total(stage.counts) > 0 &&
      integer(stage.executed) && stage.executed <= total(stage.counts) &&
      stage.executed >= total(stage.counts) - stage.counts.skipped ? pickCounts(stage.counts) : null;
    if (recorded && report.counts && !same(recorded, report.counts)) {
      report.status = 'invalid';
      report.counts = null;
      report.breakdown = null;
    }
    const counts = recorded ?? report.counts;
    const complete = counts && planned > 0 && total(counts) === planned && stage.status !== 'interrupted' &&
      (report.status === 'complete' || (report.status === 'unavailable' && recorded));
    const metricsStatus = complete ? 'complete' : counts ? 'partial' : report.status;
    const populationVerification = stage.plannedPopulationFingerprint
      ? report.populationVerification ?? 'unavailable' : 'legacy';
    return {
      row: {
        suite: stage.suite, status: stage.status, startedAt, completedAt, reason: gatePolicy.recordedGateReason(stage.reason),
        ...(Array.isArray(stage.browsers) && { browsers: stage.browsers.filter(browser => browsers.includes(browser)) }),
        additionalViolations: additionalGateViolations(stage, record.policy),
        durationMs: executed && integer(stage.durationMs) ? stage.durationMs : null, planned,
        executed: executed && integer(stage.executed) ? stage.executed : null,
        metricsStatus, populationVerification, counts, passRate: passRate(counts), browserResults: report.breakdown ?? null,
        runner: report.runner ?? null,
      },
      population: complete ? report.population ?? null : null,
      ...(scope && { testStage: { suite: stage.suite, completedAt, status: stage.status,
        data: complete && recorded && startedAt >= record.startedAt && completedAt <= record.completedAt
          ? report.testLevel ?? null : null } }),
    };
  });
  record.stages = stageMetrics.map(stage => stage.row);
  const contributing = record.stages.filter(stage => stage.counts);
  const counts = contributing.length ? emptyCounts() : null;
  for (const stage of contributing) for (const key of countKeys) counts[key] += stage.counts[key];
  const complete = record.stages.every(stage => stage.metricsStatus === 'complete');
  return {
    status: complete ? 'complete' : counts ? 'partial' : record.stages.some(stage => stage.metricsStatus === 'invalid') ? 'invalid' : 'unavailable',
    counts, population: complete && stageMetrics.every(stage => stage.population)
      ? fingerprint(stageMetrics.map(stage => stage.population)) : null,
    runner: record.stages.map(stage => stage.runner),
    coverageVerified: complete && record.stages.every(stage => stage.populationVerification === 'verified'),
    ...(scope && { testStages: stageMetrics.map(stage => stage.testStage) }),
  };
}

function groupKey(record) {
  if (record.kind === 'gate') return record.policy
    ? JSON.stringify(['gate', record.strategy, record.selection.environment, record.sequence, record.policy]) : null;
  if (record.executionType !== 'independent' || record.status !== 'completed' || record.selection.scope !== 'suite' ||
      !record.selection.browsers || !['passed', 'failed'].includes(record.outcome)) return null;
  const { suite, environment, application, browsers, scope } = record.selection;
  return JSON.stringify([record.kind, suite, environment, application, browsers, record.executionType, scope]);
}

function comparisons(details) {
  const groups = new Map();
  for (const { record, population, runner, coverageVerified, missingFocusGuard, selectionFingerprint } of [...details].reverse()) {
    const key = groupKey(record);
    record.comparison = { population: population ? 'known' : 'unknown', coverageVerified: Boolean(coverageVerified),
      groupId: null, seriesId: null,
      eligibility: key ? 'unavailable' : 'excluded' };
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { id: String(groups.size + 1), kind: record.kind, latestRunId: null,
      latestPassRate: null, series: [], previous: null });
    const group = groups.get(key);
    record.comparison.groupId = group.id;
    group.latestRunId = record.id;
    const complete = record.metricsStatus === 'complete' && record.passRate !== null && record.status !== 'interrupted';
    group.latestPassRate = null;
    const knownRunner = policy => policy?.workers && policy.configuredWorkers && policy.projects?.length;
    // Playwright JSON does not record whether .only narrowed the run when
    // focused tests were allowed. Gate stages reconcile against discovery.
    const ready = complete && population && record.frameworkVersion && record.configurationSchemaVersion &&
      (record.kind !== 'gate' || integer(record.durationMs)) &&
      (Array.isArray(runner) ? runner.every(knownRunner) : knownRunner(runner));
    if (!ready || !coverageVerified) {
      if (ready && missingFocusGuard) record.comparison.reason = 'forbid-only-unverified';
      group.previous = { gap: true };
      continue;
    }
    const policy = JSON.stringify([runner, record.selection.repeatEach, record.frameworkVersion, record.configurationSchemaVersion,
      selectionFingerprint]);
    const previous = group.previous;
    const breakBefore = previous?.gap ? 'unavailable-results' :
      previous && previous.population !== population ? 'test-population-changed' :
        previous && previous.policy !== policy ? 'execution-settings-changed' : null;
    if (!previous || breakBefore) {
      group.series.push({ id: group.id + '/' + (group.series.length + 1), breakBefore, runIds: [],
        counts: emptyCounts(), contributingExecutions: 0, rateSum: 0 });
    }
    const series = group.series.at(-1);
    series.runIds.push(record.id);
    for (const name of countKeys) series.counts[name] += record.counts[name];
    series.contributingExecutions++;
    series.rateSum += record.passRate;
    series.latestPassRate = record.passRate;
    group.latestPassRate = record.passRate;
    Object.assign(record.comparison, { seriesId: series.id, eligibility: 'comparable' });
    group.previous = { population, policy };
  }
  return [...groups.values()].map(({ id, kind, latestRunId, latestPassRate, series }) => ({
    id, kind, latestRunId, latestPassRate,
    series: series.map(({ rateSum, ...item }) => ({ ...item, averagePassRate: rateSum / item.contributingExecutions })),
  }));
}

function collectSummaries(mode, authorizedExecutions) {
  if (!['local', 'internal'].includes(mode)) throw new Error('Execution history is available only for Local and Internal reporting.');
  const entries = [];
  const seen = new Set();
  for (const { kind, id } of candidates(mode, authorizedExecutions)) {
    const key = kind + '/' + id;
    if (seen.has(key)) continue;
    seen.add(key);
    let entry;
    try { entry = readSummary(kind, id, mode); } catch { continue; }
    if (entry) entries.push(entry);
  }
  return entries;
}

export function collectHistoryOptions({ mode, authorizedExecutions, kind, testLevel = false }) {
  const entries = collectSummaries(mode, authorizedExecutions).filter(({ record }) => record.kind === kind);
  const items = entries.map(({ record }) => record);
  return {
    suites: sortedSet(items.map(record => record.selection.suite).filter(Boolean)),
    environments: sortedSet(items.map(record => record.selection.environment)),
    applications: kind === 'independent'
      ? [...new Set([...items.map(record => record.selection.application),
        ...(testLevel ? entries.flatMap(({ raw }) => Object.keys(raw.applicationSnapshot ?? {})) : [])])]
        .sort((a, b) => (a ?? '').localeCompare(b ?? '')) : [],
    browsers: kind === 'gate' && testLevel
      ? sortedSet(entries.flatMap(({ raw }) => raw.stages.flatMap(stage =>
        Array.isArray(stage.browsers) ? stage.browsers.filter(browser => browsers.includes(browser)) : [])))
      : sortedSet(items.flatMap(({ selection }) => {
        const selected = selection.browsers;
        return selected ? [selected.join(','), ...(testLevel ? selected : [])] : [];
      })),
    strategies: sortedSet(items.map(record => record.strategy).filter(Boolean)),
    ...(kind === 'gate' && { policies: sortedSet(items.map(recordedPolicy)) }),
  };
}

function collectHistoryDetails({ mode, authorizedExecutions, filters = {}, limit = 'all' } = {}, testLevel = false) {
  if (![5, 10, 30, 'all'].includes(limit)) throw new Error('Invalid execution history range.');
  const permittedFilters = ['kind', 'suite', 'environment', 'application', 'browsers', 'strategy', 'executionType', 'scope', 'policy'];
  if (!filters || typeof filters !== 'object' || Array.isArray(filters) || Object.keys(filters).some(key => !permittedFilters.includes(key))) {
    throw new Error('Invalid execution history filters.');
  }
  if (filters.policy !== undefined && (filters.kind !== 'gate' || !['tolerant', 'strict', 'unavailable'].includes(filters.policy))) {
    throw new Error('Invalid recorded gate policy filter.');
  }
  const { application, browsers: selectedBrowsers, ...executionFilters } = filters;
  if (testLevel && ((application != null && !selection.isRecordedApplication(application)) ||
      (filters.suite !== undefined && !project.isSuiteId(filters.suite)) ||
      (filters.strategy !== undefined && !project.isSuiteId(filters.strategy)) ||
      (filters.environment !== undefined && !project.allowedEnvironmentName(filters.environment)) ||
      (filters.kind !== undefined && !Object.hasOwn(kinds, filters.kind)) ||
      (selectedBrowsers !== undefined && (!Array.isArray(selectedBrowsers) || !selectedBrowsers.length ||
        selectedBrowsers.some(browser => !browsers.includes(browser)) || sortedSet(selectedBrowsers).length !== selectedBrowsers.length)))) {
    throw new Error('Invalid test analytics filters.');
  }
  const scope = testLevel ? { application, browsers: selectedBrowsers } : null;
  const entries = collectSummaries(mode, authorizedExecutions).filter(({ record }) => {
    if (!scope) return matches(record, filters);
    if (!matches(record, executionFilters)) return false;
    if (application === null && record.selection.application !== null) return false;
    if (application && record.selection.application && record.selection.application !== application) return false;
    return !selectedBrowsers || !record.selection.browsers ||
      selectedBrowsers.some(browser => record.selection.browsers.includes(browser));
  });
  entries.sort((a, b) => b.record.completedAt.localeCompare(a.record.completedAt) || a.record.id.localeCompare(b.record.id));
  const totals = Object.fromEntries(Object.keys(kinds).map(kind => [kind, {
    matchingExecutions: 0, returnedExecutions: 0, contributingExecutions: 0,
  }]));
  const details = [];
  for (const { record, raw } of entries) {
    const tally = totals[record.kind];
    let metrics;
    const measure = () => {
      try { return record.kind === 'gate' ? gateMetrics(record, raw, scope) : independentMetrics(record, raw, scope); }
      catch { return { status: 'invalid', counts: null }; }
    };
    // Combined application selections and gate browser selections may need
    // native results to filter before the range. Keep unknown coverage visible.
    if ((scope?.application && !record.selection.application) ||
        (scope?.browsers && !record.selection.browsers)) {
      metrics = measure();
      const hasCandidate = data => !data || (scope.application
        ? data.unassigned > 0 || total(data.counts) > 0 : data.matchedBrowser);
      if (metrics.testStages) {
        if (!metrics.testStages.some(stage => stage.status !== 'not-executed' && hasCandidate(stage.data))) continue;
      } else if (metrics.status === 'complete' && !hasCandidate(metrics.testLevel)) continue;
    }
    tally.matchingExecutions++;
    if (limit !== 'all' && tally.returnedExecutions >= limit) continue;
    tally.returnedExecutions++;
    metrics ??= measure();
    Object.assign(record, {
      dashboardAvailable: dashboardAvailable(record.kind, record.id, mode),
      metricsStatus: metrics.status, counts: metrics.counts, passRate: passRate(metrics.counts),
      browserResults: metrics.breakdown ?? null,
      applicationResults: record.selection.application && metrics.counts
        ? [{ application: record.selection.application, counts: metrics.counts }]
        : metrics.status === 'complete' ? metrics.applicationResults ?? null : null,
      ...(metrics.status === 'complete' && metrics.unassignedApplicationCounts &&
        { unassignedApplicationCounts: metrics.unassignedApplicationCounts }),
      runner: record.kind === 'independent' ? metrics.runner ?? null : null,
    });
    details.push({ record, population: metrics.population, runner: metrics.runner, coverageVerified: metrics.coverageVerified,
      missingFocusGuard: metrics.missingFocusGuard,
      ...(scope && { testLevel: metrics.status === 'complete' ? metrics.testLevel ?? null : null,
        testStages: metrics.testStages ?? null }),
      selectionFingerprint: record.kind === 'gate' ? raw.stages.map(stage => stage.selectionFingerprint ?? null) : raw.selectionFingerprint ?? null });
  }
  const groups = comparisons(details);
  for (const { record } of details) if (record.comparison.seriesId) totals[record.kind].contributingExecutions++;
  return { details, totals, groups };
}

export function collectExecutionHistory(options) {
  const { details, totals, groups } = collectHistoryDetails(options);
  return { schemaVersion: 1, records: details.map(item => item.record), totals, groups };
}

export function collectHistoryTestDetails(options) {
  const { details, totals, groups } = collectHistoryDetails(options, true);
  return { totals, groups, details: details.map(({ record, testLevel, testStages }) => ({ record, testLevel, testStages })) };
}
