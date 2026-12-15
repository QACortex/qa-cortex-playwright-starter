const { createHash, randomUUID } = require('node:crypto');
const { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmdirSync } = require('node:fs');
const { hostname } = require('node:os');
const { dirname, join } = require('node:path');
const { isRunId } = require('../utilities/data-export.mts');
const { isFrameworkVersion, isSchemaVersion } = require('../utilities/version-metadata.cjs');
const project = require('./project.cjs');
const executionOwner = require('./execution-owner.cjs');

function runArguments(args, { allowPositionals = false } = {}) {
  const remaining = [];
  let id;
  let terminated = false;
  for (const argument of args) {
    if (argument === '--') terminated = true;
    if (!terminated && argument.startsWith('--run=')) {
      if (id !== undefined) throw new Error('Specify --run only once.');
      id = argument.slice('--run='.length);
    } else {
      if (!terminated && argument === '--run') throw new Error('Use --run=<run-id>.');
      remaining.push(argument);
    }
  }
  if (!allowPositionals && remaining.length) throw new Error('Expected only an optional --run=<run-id>.');
  return { id, remaining };
}

function readArtifactJson(path, { maxBytes, digest, canonical } = {}) {
  const stat = assertArtifactFile(path);
  if (maxBytes === undefined) return JSON.parse(readFileSync(path, 'utf8'));
  if (stat.size > maxBytes) throw new Error('Artifact exceeds the read limit.');
  const file = openSync(path, 'r');
  try {
    const opened = fstatSync(file);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1 || !opened.isFile() ||
        opened.size !== stat.size || opened.mtimeMs !== stat.mtimeMs) throw new Error('Artifact changed during inspection.');
    const buffer = Buffer.allocUnsafe(Math.min(stat.size + 1, maxBytes));
    let size = 0;
    while (size < buffer.length) {
      const next = readSync(file, buffer, size, buffer.length - size, null);
      if (!next) break;
      size += next;
    }
    const final = fstatSync(file);
    if (size !== stat.size || final.size !== opened.size || final.mtimeMs !== opened.mtimeMs) {
      throw new Error('Artifact changed during inspection.');
    }
    const bytes = buffer.subarray(0, size);
    if (digest !== undefined && reportDigest(bytes) !== digest) throw new Error('Report does not match this hosted execution.');
    const value = JSON.parse(bytes);
    if (canonical && !bytes.equals(Buffer.from(JSON.stringify(value)))) throw new Error('Noncanonical artifact JSON.');
    return value;
  } finally {
    closeSync(file);
  }
}

function assertArtifactFile(path) {
  project.assertArtifactPath(path, false);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Expected a regular artifact file.');
  return stat;
}

const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const isRecordedApplication = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value) && value !== 'all';
const isSelectionFingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function fingerprintSelection(suiteSettings, applicationId) {
  const applications = Object.entries(project.settings.applications ?? {})
    .filter(([id]) => !applicationId || id === applicationId)
    .map(([id, { testDir, target }]) => [id, testDir, target ?? null])
    .sort(([left], [right]) => left.localeCompare(right, 'en'));
  return createHash('sha256').update(JSON.stringify([suiteSettings.grep?.source ?? null, applications])).digest('hex');
}

function validApplicationSnapshot(snapshot) {
  return snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) &&
    Object.entries(snapshot).every(([id, entry]) => isRecordedApplication(id) &&
      typeof entry?.name === 'string' && /^[^\r\n\t]{1,80}$/.test(entry.name) &&
      typeof entry.testDir === 'string' && /^automation\/tests(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]*)+$/.test(entry.testDir));
}

function captureApplicationSnapshot() {
  const snapshot = Object.fromEntries(Object.entries(project.settings.applications ?? {})
    .map(([id, { name, testDir }]) => [id, { name, testDir }]));
  if (!validApplicationSnapshot(snapshot)) throw new Error('Invalid execution application mapping.');
  return snapshot;
}

function readRun(id, options) {
  const path = project.runPath(id, 'summary.json');
  let run;
  try {
    run = readArtifactJson(path, options);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Selected run was not found. Check the run ID.', { cause: error });
    if (error instanceof SyntaxError) throw new Error('Selected run has unreadable summary metadata.', { cause: error });
    throw error;
  }
  const outcomes = { running: [null, 'passed', 'failed', 'timedout', 'interrupted'],
    completed: ['passed', 'failed', 'timedout'], aborted: ['failed'], interrupted: ['interrupted'] };
  if (run?.runId !== id || run.schemaVersion !== 1 || !Object.hasOwn(outcomes, run.status) ||
      !outcomes[run.status].includes(run.outcome) || !project.isSuiteId(run.suite) ||
      !project.allowedEnvironmentName(run.environment) || (run.application !== null && !isRecordedApplication(run.application)) ||
      (run.applicationSnapshot !== undefined && !validApplicationSnapshot(run.applicationSnapshot)) ||
      (run.browsers !== null && (!Array.isArray(run.browsers) ||
        run.browsers.some(browser => !['chromium', 'firefox', 'webkit'].includes(browser)))) ||
      !isFrameworkVersion(run.frameworkVersion) || !isSchemaVersion(run.configurationSchemaVersion) || !timestamp(run.startedAt) ||
      (run.status === 'running' ? run.completedAt !== null : !timestamp(run.completedAt) || run.completedAt < run.startedAt) ||
      !['independent', 'failed-test-rerun'].includes(run.executionType) ||
      (run.selectionScope !== undefined && !['suite', 'filtered', 'unknown'].includes(run.selectionScope)) ||
      (run.selectionFingerprint !== undefined && !isSelectionFingerprint(run.selectionFingerprint)) ||
      (run.postTestFailure !== undefined && !['runtime-export', 'runner-exit'].includes(run.postTestFailure)) ||
      (run.repeatEach !== undefined && (!Number.isSafeInteger(run.repeatEach) || run.repeatEach < 1)) ||
      (run.sourceRunId !== undefined && (!isRunId(run.sourceRunId) || run.executionType !== 'failed-test-rerun'))) {
    throw new Error('Selected run has invalid or unsupported summary metadata.');
  }
  return run;
}

function readLatestPointer() {
  let pointer;
  try {
    pointer = readArtifactJson(project.artifactPath('runs', 'latest.json'), { maxBytes: 4096 });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('Unreadable latest run pointer. Choose an explicit --run=<run-id>. See docs/reporting.md.', { cause: error });
  }
  if (pointer?.schemaVersion !== 1 || !isRunId(pointer.runId) || !timestamp(pointer.completedAt) ||
      typeof pointer.completionTick !== 'string' || !/^\d{1,30}$/.test(pointer.completionTick)) {
    throw new Error('Invalid latest run pointer. Choose an explicit --run=<run-id>. See docs/reporting.md.');
  }
  let run;
  try {
    run = readRun(pointer.runId, { maxBytes: 128 * 1024 });
  } catch (error) {
    throw new Error('Latest run is unavailable. Choose an explicit --run=<run-id>. See docs/reporting.md.', { cause: error });
  }
  if (run.status !== 'completed' || run.completedAt !== pointer.completedAt) {
    throw new Error('Latest run metadata does not match its pointer. Choose an explicit --run=<run-id>. See docs/reporting.md.');
  }
  return { pointer, run };
}

function selectRun(id) {
  if (id !== undefined) return readRun(id);
  const latest = readLatestPointer();
  if (latest) return latest.run;
  const runs = project.artifactPath('runs');
  project.assertArtifactPath(runs);
  if (exists(runs) && readdirSync(runs).some(isRunId)) {
    throw new Error('No latest completed run is recorded. Choose an explicit --run=<run-id>.');
  }
  return null;
}

function hostedIdentity(env) {
  const identity = {
    workflowRun: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, repository: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_REF, event: env.GITHUB_EVENT_NAME, commit: env.GITHUB_SHA,
  };
  if (env.GITHUB_ACTIONS !== 'true' || !/^[1-9]\d{0,19}$/.test(identity.workflowRun ?? '') ||
      !/^[1-9]\d{0,9}$/.test(identity.attempt ?? '') ||
      !/^[\w.-]+\/[\w.-]+$/.test(identity.repository ?? '') ||
      !/^refs\/[\w./-]+$/.test(identity.ref ?? '') || !/^[a-z_]+$/.test(identity.event ?? '') ||
      !/^[a-f0-9]{40}$/.test(identity.commit ?? '')) throw new Error('Invalid hosted workflow identity.');
  return identity;
}

function selectHostedRun(id, env = process.env) {
  if (!isRunId(id)) throw new Error('An explicit hosted run ID is required.');
  const identity = hostedIdentity(env);
  const run = readRun(id);
  project.resolveSuite(run.suite);
  if (Object.entries(identity).some(([key, value]) => run.hosted?.[key] !== value) ||
      typeof run.hosted?.demoApproved !== 'boolean' || run.executionType !== 'independent' ||
      run.suite !== env.SELECTED_SUITE || run.environment !== project.resolveEnvironment(env).name ||
      run.application !== (project.resolveApplication(env.SELECTED_APPLICATION)?.id ?? null) ||
      run.status === 'running') throw new Error('Run does not match this hosted execution and attempt.');
  return run;
}

function reportBytes(run, kind = 'json') {
  const path = artifact(run, project.defaults.reporting.paths[kind]);
  try {
    assertArtifactFile(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  return readFileSync(path);
}

function reportDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readHostedReport(run, kind = 'json') {
  const bytes = reportBytes(run, kind);
  if (!bytes) return undefined;
  if (reportDigest(bytes) !== run.hosted?.digests?.[kind]) throw new Error('Report does not match this hosted execution.');
  return JSON.parse(bytes);
}

function exists(path) {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function artifact(run, ...parts) {
  return run ? project.runPath(run.runId, ...parts) : project.artifactPath(...parts);
}

const lockHost = createHash('sha256').update(hostname()).digest('hex');
const lockOwnerPattern = /^owner-([a-f0-9]{64})-([1-9]\d{0,9})-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function recoverReportLock(lock) {
  const unsafe = 'Report artifacts are locked and ownership cannot be verified. See docs/reporting.md for safe manual recovery.';
  let entries;
  try {
    entries = readdirSync(lock, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const owner = entries.length === 1 && entries[0].isDirectory() && lockOwnerPattern.exec(entries[0].name);
  const pid = owner && Number(owner[2]);
  if (!owner || owner[1] !== lockHost || pid > 0x7fffffff) throw new Error(unsafe);
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') {
      // Only the process that removes this unique marker may remove its parent.
      // Other contenders may have observed the same stale owner.
      try {
        rmdirSync(join(lock, entries[0].name));
      } catch (removeError) {
        if (removeError.code === 'ENOENT') return;
        if (removeError.code === 'ENOTEMPTY' || removeError.code === 'EEXIST') throw new Error(unsafe, { cause: removeError });
        throw removeError;
      }
      rmdirSync(lock);
      return;
    }
    throw new Error(unsafe, { cause: error });
  }
  throw Object.assign(new Error(`Report artifacts are locked by active process ${pid}. Stop the owning report command or wait for it to finish.`),
    { code: 'REPORT_LOCK_BUSY' });
}

function lockArtifacts(run) {
  if (run?.status === 'running') {
    const state = executionOwner.executionState(project.artifactPath(), 'run', run.runId);
    throw new Error(executionOwner.unfinalisedMessage('run', run.runId, state.state === 'finalised' ? { state: 'owner-unknown' } : state));
  }
  return acquireReportLock(artifact(run, '.report-lock'));
}

function lockGateArtifacts(id) {
  return acquireReportLock(project.gatePath(id, '.report-lock'));
}

function acquireReportLock(lock) {
  project.assertArtifactPath(lock);
  mkdirSync(dirname(lock), { recursive: true });
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    recoverReportLock(lock);
    try {
      mkdirSync(lock);
    } catch (retryError) {
      if (retryError.code !== 'EEXIST') throw retryError;
      throw Object.assign(new Error('Report artifacts are locked by another command. Wait for it to finish and retry.', { cause: retryError }),
        { code: 'REPORT_LOCK_BUSY' });
    }
  }
  const owner = join(lock, `owner-${lockHost}-${process.pid}-${randomUUID()}`);
  try {
    mkdirSync(owner);
  } catch (error) {
    rmdirSync(lock);
    throw error;
  }
  return () => {
    rmdirSync(owner);
    rmdirSync(lock);
  };
}

function assertArtifactTree(root) {
  project.assertArtifactPath(root);
  if (!exists(root)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) assertArtifactTree(path);
    else assertArtifactFile(path);
  }
}

module.exports = {
  artifact, assertArtifactFile, assertArtifactTree, hostedIdentity, lockArtifacts, lockGateArtifacts, readArtifactJson,
  readHostedReport, readLatestPointer, readRun, reportBytes, reportDigest, runArguments, selectHostedRun, selectRun,
  isRecordedApplication, isSelectionFingerprint, fingerprintSelection,
  captureApplicationSnapshot, validApplicationSnapshot,
};
