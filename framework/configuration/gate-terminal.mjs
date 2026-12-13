import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import project from './project.cjs';
import selection from './run-selection.cjs';
import gatePolicy from './gate-policy.cjs';
import { additionalGateViolations, emptyCounts, gateAccounting } from './gate-results.mjs';
import { isRunId } from '../utilities/data-export.mts';
import version from '../utilities/version-metadata.cjs';

const limit = 128 * 1024;
const slots = ['allocation.json', 'terminal.json', 'complete.json'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const timestamp = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const counts = Object.keys(emptyCounts());
const metrics = ['executed', 'attempts', 'retries', 'unexpectedSkipped'];
const digest = value => selection.reportDigest(Buffer.from(JSON.stringify(value)));
const exists = path => Boolean(lstatSync(path, { throwIfNoEntry: false }));

function check(ok) {
  if (!ok) throw new Error('Invalid or conflicting gate decision.');
}

function identity(gate) {
  const { schemaVersion, runId, startedAt, strategy, environment, policy, sequence, hosted, git,
    applicationSnapshot, configuredBrowsers, configurationSchemaVersion, frameworkVersion, environmentLabel } = gate;
  const stages = gate.stages.map(({ suite, browsers, selectionFingerprint }) => ({ suite, browsers, selectionFingerprint }));
  return { schemaVersion, runId, fingerprint: digest({ startedAt, strategy, environment, policy, sequence,
    hosted, git, applicationSnapshot, configuredBrowsers, configurationSchemaVersion, frameworkVersion, environmentLabel, stages }) };
}

function write(id, name, value) {
  const path = project.gatePath(id, name);
  project.assertArtifactPath(path, false);
  const bytes = Buffer.from(JSON.stringify(value));
  check(bytes.length <= limit);
  writeFileSync(path, bytes, { flag: 'wx', flush: true });
}

export function allocateGate(gate) {
  const root = project.gatePath(gate.runId);
  project.assertArtifactPath(root);
  mkdirSync(dirname(root), { recursive: true });
  mkdirSync(root);
  check(gate.schemaVersion === 2);
  write(gate.runId, 'allocation.json', identity(gate));
}

function validateStage(stage, gate, previous) {
  const { status, reason, planned, executed, attempts, retries, unexpectedSkipped, exitCode, accounting } = stage;
  const idle = status === 'not-executed' || stage.interruptionPhase === 'discovery';
  check(selection.isSelectionFingerprint(stage.selectionFingerprint) &&
    Array.isArray(stage.browsers) && stage.browsers.length && new Set(stage.browsers).size === stage.browsers.length &&
    stage.browsers.every(browser => gate.configuredBrowsers.includes(browser)));
  check(planned === null ? stage.uniqueCases === null && stage.plannedPopulationFingerprint === undefined :
    count(planned) && count(stage.uniqueCases) && stage.uniqueCases <= planned && Boolean(stage.uniqueCases) === Boolean(planned) &&
    selection.isSelectionFingerprint(stage.plannedPopulationFingerprint));
  check(metrics.every(key => count(stage[key])) && counts.every(key => count(stage.counts[key])) &&
    unexpectedSkipped <= stage.counts.skipped && retries <= attempts);
  check(exitCode === null || Number.isSafeInteger(exitCode) && isRunId(stage.runId));
  if (stage.runId !== undefined) check(planned > 0);
  check(status === 'interrupted' ? ['discovery', 'execution', 'reporting'].includes(stage.interruptionPhase) :
    stage.interruptionPhase === undefined);
  if (idle) {
    check(stage.startedAt === null && stage.endedAt === null && stage.durationMs === null &&
      stage.runId === undefined && exitCode === null && !Object.keys(stage.artifacts).length);
  } else {
    check(timestamp(stage.startedAt) && timestamp(stage.endedAt) && previous <= stage.startedAt &&
      stage.startedAt <= stage.endedAt && stage.endedAt <= gate.endedAt && count(stage.durationMs));
  }
  check(stage.artifacts && !Array.isArray(stage.artifacts) && typeof stage.artifacts === 'object' &&
    Object.values(stage.artifacts).every(path => path === null || typeof path === 'string' &&
      path.startsWith(stage.suite + '/') && path.split('/').every(part => /^[\w.-]+$/.test(part) && !part.endsWith('.'))));
  if (accounting === undefined) {
    check(!metrics.some(key => stage[key]) && !counts.some(key => stage.counts[key]) &&
      (idle || ['discovery-error', 'no-tests-discovered', 'credential-error', 'execution-error',
        'missing-or-invalid-result', 'interrupted'].includes(reason)));
    if (idle || ['discovery-error', 'no-tests-discovered', 'credential-error'].includes(reason)) {
      check(stage.runId === undefined && exitCode === null);
    }
    if (reason === 'discovery-error') check(planned === null);
    if (reason === 'no-tests-discovered') check(planned === 0);
    if (reason === 'credential-error') check(planned > 0);
    if (reason === 'missing-or-invalid-result') check(exitCode !== null);
    return;
  }
  check(!idle && exitCode !== null && planned > 0 && counts.reduce((n, key) => n + stage.counts[key], 0) === planned &&
    executed >= planned - stage.counts.skipped && executed <= planned && attempts - retries >= executed &&
    attempts - retries <= planned && accounting.unexpectedSkipped === unexpectedSkipped);
  for (const key of ['started', 'neverStarted', 'interruptedInstances', 'skipped', 'expectedSkipped']) {
    check(accounting[key] === null || count(accounting[key]) && accounting[key] <= planned);
  }
  if (status !== 'interrupted') {
    check(accounting.skipped === stage.counts.skipped && count(accounting.expectedSkipped) &&
      accounting.expectedSkipped + unexpectedSkipped === accounting.skipped &&
      (accounting.started === null || accounting.started >= executed));
    if (status === 'passed') check(accounting.interruptedInstances === 0 && executed > 0 &&
      executed <= planned - stage.counts.skipped + retries && !accounting.neverStarted);
    const expected = stage.counts.failed ? 'failed-tests' : exitCode !== 0 || reason === 'execution-error' ? 'execution-error' :
      gate.policy.failOnFlaky && stage.counts.flaky ? 'flaky-tests' :
        gatePolicy.skipViolation(gate.policy, stage.counts.skipped, unexpectedSkipped) ?? (executed ? null : 'no-tests-executed');
    check(reason === expected && !accounting.interruptedInstances && ![130, 143].includes(exitCode));
  }
}

function validate(gate, id, modern) {
  const { stages, sequence, policy, status, startedAt, endedAt } = gate;
  check(gate.runId === id && gate.schemaVersion === (modern ? 2 : 1) && project.isSuiteId(gate.strategy) &&
    project.allowedEnvironmentName(gate.environment) && timestamp(startedAt) && timestamp(endedAt) && startedAt <= endedAt &&
    ['passed', 'blocked', 'interrupted'].includes(status) && Array.isArray(sequence) && sequence.length &&
    sequence.every(project.isSuiteId) && new Set(sequence).size === sequence.length &&
    Array.isArray(stages) && same(sequence, stages.map(stage => stage.suite)) &&
    (!modern && policy == null || gatePolicy.recordedGatePolicy(policy)) &&
    (!modern && gate.applicationSnapshot === undefined || selection.validApplicationSnapshot(gate.applicationSnapshot)));
  const blocker = stages.find(stage => ['blocked', 'interrupted'].includes(stage.status));
  const discovery = blocker?.interruptionPhase === 'discovery';
  if (status === 'passed') check(!blocker && gate.blockingStage == null && gate.reason == null);
  else {
    check(blocker?.status === status && (!modern && gate.blockingStage == null || gate.blockingStage === blocker.suite));
    if (modern || gate.reason != null || blocker.reason != null) {
      check(gatePolicy.recordedGateReason(gate.reason) && (gate.reason === 'interrupted') === (status === 'interrupted') &&
        (!modern && blocker.reason === undefined || blocker.reason === gate.reason));
    }
  }
  let previous = startedAt;
  const ids = new Set();
  const stop = blocker ? stages.indexOf(blocker) : stages.length;
  for (const [index, stage] of stages.entries()) {
    if (stage !== blocker) {
      const idle = discovery || index > stop;
      check(stage.status === (idle ? 'not-executed' : 'passed') && stage.reason == null);
    }
    if (stage.runId !== undefined) {
      check(isRunId(stage.runId) && !ids.has(stage.runId));
      ids.add(stage.runId);
    }
    for (const key of ['selectionFingerprint', 'plannedPopulationFingerprint']) {
      if (stage[key] !== undefined) check(selection.isSelectionFingerprint(stage[key]));
    }
    if (stage.status === 'passed') {
      check((stage.exitCode === undefined || stage.exitCode === 0) && (stage.executed === undefined || stage.executed > 0) &&
        !additionalGateViolations(stage, policy).length);
      if (status === 'passed') check(count(stage.executed) && stage.executed > 0);
    }
    if (modern) validateStage(stage, gate, previous);
    else {
      if (stage.startedAt != null || stage.endedAt != null) {
        check(timestamp(stage.startedAt) && timestamp(stage.endedAt) && stage.startedAt >= startedAt &&
          stage.startedAt <= stage.endedAt && stage.endedAt <= endedAt);
      }
      if (stage.counts !== undefined) {
        check(counts.every(key => count(stage.counts[key])));
        if (stage.status === 'passed' && stage.planned !== undefined) {
          check(count(stage.planned) && stage.planned > 0 && stage.planned === counts.reduce((n, key) => n + stage.counts[key], 0));
        }
      }
      if (stage.executed !== undefined) check(count(stage.executed));
      if (stage.status === 'not-executed') check(!stage.executed && stage.runId == null && stage.exitCode == null);
    }
    previous = stage.endedAt ?? previous;
  }
  if (!modern && gate.counts !== undefined) {
    for (const key of counts) {
      check(count(gate.counts[key]) && gate.counts[key] === stages.reduce((n, stage) => n + stage.counts[key], 0));
    }
  }
  if (modern) {
    check(version.isFrameworkVersion(gate.frameworkVersion) && version.isSchemaVersion(gate.configurationSchemaVersion));
    check(gate.git === null || same(gate.git, { workspace: 'non-git' }) ||
      typeof gate.git?.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gate.git.commit) &&
      (gate.git.dirty === null || typeof gate.git.dirty === 'boolean'));
    if (gate.hosted !== null) {
      const { workflowRun, attempt, repository, ref, event, commit } = gate.hosted;
      check(gate.git?.commit === commit && Object.values(gate.hosted).every(value => typeof value === 'string'));
      check(same(gate.hosted, selection.hostedIdentity({ GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: workflowRun,
        GITHUB_RUN_ATTEMPT: attempt, GITHUB_REPOSITORY: repository, GITHUB_REF: ref, GITHUB_EVENT_NAME: event,
        GITHUB_SHA: commit })));
    }
    if (status === 'passed') check(gate.reason === null && gate.blockingStage === null);
    check(gate.durationMs === Date.parse(endedAt) - Date.parse(startedAt) && same(gate.accounting, gateAccounting(stages)) &&
      same(gate.policy, gatePolicy.recordedGatePolicy(policy)) && Array.isArray(gate.configuredBrowsers) &&
      new Set(gate.configuredBrowsers).size === gate.configuredBrowsers.length &&
      gate.configuredBrowsers.every(browser => ['chromium', 'firefox', 'webkit'].includes(browser)));
    for (const key of [...metrics, ...counts]) {
      const value = row => counts.includes(key) ? row.counts[key] : row[key];
      check(count(value(gate)) && value(gate) === stages.reduce((n, stage) => n + value(stage), 0));
    }
    check(gate.planned === gate.accounting.planned && (gate.planned === null ? gate.uniqueCases === null :
      count(gate.uniqueCases) && stages.every(stage => stage.uniqueCases <= gate.uniqueCases) &&
      gate.uniqueCases <= stages.reduce((n, stage) => n + stage.uniqueCases, 0)));
    check(same(identity(gate), selection.readArtifactJson(project.gatePath(id, 'allocation.json'),
      { maxBytes: 512, canonical: true })));
  }
  return gate;
}

export function readGate(id, { mode, hosted = mode === 'internal' && process.env.GITHUB_ACTIONS === 'true' ? process.env : null } = {}) {
  const path = name => project.gatePath(id, name);
  project.assertArtifactPath(project.gatePath(id));
  if (!slots.some(name => exists(path(name)))) {
    check(!hosted);
    return validate(selection.readArtifactJson(path('summary.json'), { maxBytes: limit }), id, false);
  }
  const marker = selection.readArtifactJson(path('complete.json'), { maxBytes: 512, canonical: true });
  check(selection.isSelectionFingerprint(marker.digest) &&
    same(marker, { schemaVersion: 2, runId: id, digest: marker.digest }));
  const gate = validate(selection.readArtifactJson(path('terminal.json'),
    { maxBytes: limit, canonical: true, digest: marker.digest }), id, true);
  if (hosted) check(same(gate.hosted, selection.hostedIdentity(hosted)));
  return gate;
}

export function commitGate(summary) {
  const gate = JSON.parse(JSON.stringify(summary));
  const id = gate.runId;
  validate(gate, id, true);
  const hash = digest(gate);
  if (!exists(project.gatePath(id, 'complete.json'))) {
    try {
      write(id, 'terminal.json', gate);
      selection.readArtifactJson(project.gatePath(id, 'terminal.json'), { maxBytes: limit, digest: hash });
      write(id, 'complete.json', { schemaVersion: 2, runId: id, digest: hash });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const saved = readGate(id);
  check(digest(saved) === hash);
  return saved;
}
