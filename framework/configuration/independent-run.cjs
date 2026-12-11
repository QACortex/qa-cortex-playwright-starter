const { randomUUID } = require('node:crypto');
const { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const project = require('./project.cjs');
const { captureApplicationSnapshot, reportBytes, reportDigest } = require('./run-selection.cjs');
const { captureExecutionGit } = require('./execution-git.cjs');
const { createRuntimeRunId, isRunId } = require('../utilities/data-export.mts');

function readJson(path) {
  project.assertArtifactPath(path, false);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  project.assertArtifactPath(path, false);
  const temporary = path + '.' + randomUUID() + '.tmp';
  const file = openSync(temporary, 'wx');
  try {
    try {
      writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
    } finally {
      closeSync(file);
    }
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function allocateRun({ suite, application = null, browsers, sourceRunId, repeatEach, selectionScope, selectionFingerprint, hosted, rerun, env = process.env }) {
  if (sourceRunId !== undefined) project.runPath(sourceRunId);
  const { name: environment, label: environmentLabel } = project.resolveEnvironment(env);
  const runId = createRuntimeRunId();
  const root = project.runPath(runId);
  mkdirSync(dirname(root), { recursive: true });
  mkdirSync(root);
  const summary = {
    schemaVersion: 1, runId, suite, environment, environmentLabel, application, browsers,
    configuredBrowsers: project.settings.execution.browsers,
    frameworkVersion: project.frameworkVersion.version,
    configurationSchemaVersion: project.configurationSchemaVersion,
    startedAt: new Date().toISOString(), completedAt: null,
    git: captureExecutionGit(project.root, env, { describeWorkspace: true }),
    status: 'running', outcome: null, executionType: rerun || sourceRunId ? 'failed-test-rerun' : 'independent',
    ...(repeatEach !== undefined && { repeatEach }),
    ...(selectionScope !== undefined && { selectionScope }),
    ...(selectionFingerprint !== undefined && { selectionFingerprint }),
    applicationSnapshot: captureApplicationSnapshot(),
    ...(sourceRunId !== undefined && { sourceRunId }),
    ...(hosted && { hosted }),
  };
  writeJson(project.runPath(runId, 'summary.json'), summary);
  return summary;
}

function recordRunOutcome(runId, outcome, browsers, postTestFailure) {
  const path = project.runPath(runId, 'summary.json');
  const summary = readJson(path);
  writeJson(path, { ...summary, browsers, outcome, postTestFailure });
}

async function updateLatest(summary, completionTick) {
  const lock = project.artifactPath('runs', '.latest-lock');
  const latestPath = project.artifactPath('runs', 'latest.json');
  project.assertArtifactPath(lock);
  // Serialize the compare-and-replace across processes. Bound the wait if the
  // lock owner was force-killed and cannot release its directory.
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (attempt === 199) {
        throw new Error('Latest-run pointer is locked. Stop isolated executions before using the recovery steps in docs/reporting.md.', { cause: error });
      }
      project.assertArtifactPath(lock);
      await wait(25);
    }
  }
  try {
    let current;
    try {
      current = readJson(latestPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (current) {
      const completion = Date.parse(current.completedAt);
      if (current.schemaVersion !== 1 || !isRunId(current.runId) || !Number.isFinite(completion) ||
          typeof current.completionTick !== 'string' || !/^\d{1,30}$/.test(current.completionTick) ||
          new Date(completion).toISOString() !== current.completedAt) throw new Error('Invalid latest run pointer.');
    }
    // Use the host's monotonic clock to order completions within the same wall-clock millisecond.
    if (!current || summary.completedAt > current.completedAt ||
        (summary.completedAt === current.completedAt && completionTick > BigInt(current.completionTick))) {
      writeJson(latestPath, {
        schemaVersion: 1, runId: summary.runId, completedAt: summary.completedAt, completionTick: completionTick.toString(),
      });
    }
  } finally {
    rmdirSync(lock);
  }
}

async function finishRun(runId, { code, signal, completedAt = new Date().toISOString(), completionTick = process.hrtime.bigint() }) {
  const path = project.runPath(runId, 'summary.json');
  const summary = readJson(path);
  const interrupted = Boolean(signal) || code === 130 || code === 143 || summary.outcome === 'interrupted';
  if (interrupted) {
    Object.assign(summary, { status: 'interrupted', outcome: 'interrupted' });
  } else if (summary.outcome === null) {
    Object.assign(summary, { status: 'aborted', outcome: 'failed' });
  } else {
    summary.status = 'completed';
    if (code !== 0 && summary.outcome === 'passed') {
      summary.outcome = 'failed';
      summary.postTestFailure = 'runner-exit';
    }
  }
  summary.completedAt = completedAt;
  if (summary.hosted) {
    summary.hosted.digests = {};
    for (const kind of ['json', 'runtimeDiagnostics']) {
      const bytes = reportBytes(summary, kind);
      if (bytes) summary.hosted.digests[kind] = reportDigest(bytes);
    }
  }
  writeJson(path, summary);
  if (summary.status === 'completed') await updateLatest(summary, completionTick);
  return summary;
}

module.exports = { allocateRun, finishRun, recordRunOutcome };
