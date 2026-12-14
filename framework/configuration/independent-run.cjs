const { mkdirSync } = require('node:fs');
const { replaceJson } = require('./replace-json.cjs');
const { dirname } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const project = require('./project.cjs');
const { captureApplicationSnapshot, readLatestPointer, readRun, reportBytes, reportDigest } = require('./run-selection.cjs');
const { captureExecutionGit } = require('./execution-git.cjs');
const { acquireOwnedLock, claimExecution } = require('./execution-owner.cjs');
const { createRuntimeRunId } = require('../utilities/data-export.mts');

// Owner markers of runs allocated by this process, released once each run's terminal summary is saved.
const runOwners = new Map();

function runningSummary(runId) {
  const summary = readRun(runId, { maxBytes: 128 * 1024 });
  if (summary.status !== 'running') throw new Error('Independent run already finalized.');
  return summary;
}

function allocateRun({ suite, application = null, browsers, sourceRunId, repeatEach, selectionScope, selectionFingerprint, hosted, rerun, env = process.env }) {
  if (sourceRunId !== undefined) project.runPath(sourceRunId);
  const { name: environment, label: environmentLabel } = project.resolveEnvironment(env);
  const runId = createRuntimeRunId();
  const root = project.runPath(runId);
  mkdirSync(dirname(root), { recursive: true });
  const releaseOwner = claimExecution('runs', runId);
  try {
    mkdirSync(root);
  } catch (error) {
    releaseOwner();
    throw error;
  }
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
  try {
    replaceJson(project.runPath(runId, 'summary.json'), summary);
  } catch (error) {
    releaseOwner();
    throw error;
  }
  runOwners.set(runId, releaseOwner);
  return summary;
}

function recordRunOutcome(runId, outcome, browsers, postTestFailure) {
  const path = project.runPath(runId, 'summary.json');
  const summary = runningSummary(runId);
  replaceJson(path, { ...summary, browsers, outcome, postTestFailure });
}

const lockGuidance = {
  active: inspection => 'Another QA Cortex process (PID ' + inspection.pid + ') is updating it. Wait for that process to finish.',
  foreign: () => 'It is held by a process on another host or container. Confirm that process has stopped before manual recovery.',
  ownerless: () => 'It has no recorded owner, for example after an earlier version was force-terminated. Manual recovery is required.',
  ambiguous: () => 'Its ownership cannot be verified. Manual recovery is required.',
};

async function updateLatest(summary, completionTick) {
  const lock = project.artifactPath('runs', '.latest-lock');
  const latestPath = project.artifactPath('runs', 'latest.json');
  project.assertArtifactPath(lock);
  // Serialize the compare-and-replace across processes. Waiting is bounded. A lock whose recorded owner on this
  // host has exited is recovered; active, foreign, ownerless and ambiguous locks are left in place.
  let release;
  try {
    release = await acquireOwnedLock(lock, { attempts: 200, delay: 25, wait });
  } catch (error) {
    if (error.code !== 'LOCK_BUSY') throw error;
    const guidance = lockGuidance[error.inspection.state]?.(error.inspection) ?? lockGuidance.ambiguous();
    throw Object.assign(new Error('Latest-run pointer is locked. ' + guidance, { cause: error }), { code: 'LATEST_LOCK_BUSY' });
  }
  let failure;
  try {
    const current = readLatestPointer()?.pointer;
    // Use the host's monotonic clock to order completions within the same wall-clock millisecond.
    if (!current || summary.completedAt > current.completedAt ||
        (summary.completedAt === current.completedAt && completionTick > BigInt(current.completionTick))) {
      replaceJson(latestPath, {
        schemaVersion: 1, runId: summary.runId, completedAt: summary.completedAt, completionTick: completionTick.toString(),
      });
    }
  } catch (error) {
    failure = error;
  }
  try {
    project.assertArtifactPath(lock);
    release();
  } catch (error) {
    if (!failure) {
      throw Object.assign(new Error('Latest-run lock release failed. Verify the pointer before recovery.', { cause: error }),
        { code: 'LATEST_LOCK_RELEASE' });
    }
  }
  if (failure) throw failure;
}

async function finishRun(runId, { code, signal, completedAt = new Date().toISOString(), completionTick = process.hrtime.bigint() }) {
  const path = project.runPath(runId, 'summary.json');
  const summary = runningSummary(runId);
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
  replaceJson(path, summary);
  // The terminal summary is saved, so the run is no longer unfinalised even if the latest pointer cannot advance.
  try {
    runOwners.get(runId)?.();
  } catch {
    // A leftover marker for a finalised run is ignored by unfinalised-execution checks.
    console.warn('Could not remove the owner marker for ' + runId + '. It can be deleted from artifacts/.owners/runs.');
  }
  runOwners.delete(runId);
  if (summary.status === 'completed') {
    try {
      await updateLatest(summary, completionTick);
    } catch (cause) {
      const reason = ['LATEST_LOCK_BUSY', 'LATEST_LOCK_RELEASE'].includes(cause.code) ? cause.message :
        'Latest-run pointer update failed (' + (cause.code ?? 'check pointer metadata') + ').';
      const error = new Error(reason + ' Terminal summary saved. Use --run=' + runId + ' and see docs/reporting.md.', { cause });
      error.code = 'LATEST_UPDATE_FAILED';
      throw error;
    }
  }
  return summary;
}

module.exports = { allocateRun, finishRun, recordRunOutcome };
