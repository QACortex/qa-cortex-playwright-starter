const { createHash, randomUUID } = require('node:crypto');
const { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmdirSync } = require('node:fs');
const { hostname } = require('node:os');
const { join } = require('node:path');

// Owner markers are empty directories named owner-<host>-<pid>-<uuid>. Creating a directory is atomic, and a
// marker created by this process is the only proof that it still holds the lock or execution.
const ownerPattern = /^owner-([a-f0-9]{64})-([1-9]\d{0,9})-([a-f0-9]{32})$/;
const runIdPattern = /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const gateIdPattern = /^gate-[a-f0-9]{32}$/;
const ownedMarkers = new Set();
// On Windows a directory that another process is removing stays "delete pending" briefly. Creating, listing or
// removing it in that window fails with EPERM or EBUSY, which is contention rather than a permanent fault.
const pendingCodes = process.platform === 'win32' ? ['EPERM', 'EBUSY'] : [];

function removeDirectory(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      rmdirSync(path);
      return;
    } catch (error) {
      if (!pendingCodes.includes(error.code) || attempt === 40) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

function scopeIdentity() {
  if (process.platform !== 'linux') return '';
  // Containers can share a host name and a mounted workspace while using separate PID namespaces.
  try { return readlinkSync('/proc/self/ns/pid'); } catch { return ''; }
}

const hostIdentity = createHash('sha256').update(hostname() + '\0' + scopeIdentity()).digest('hex');

function createOwnerName() {
  const name = `owner-${hostIdentity}-${process.pid}-${randomUUID().replaceAll('-', '')}`;
  ownedMarkers.add(name);
  return name;
}

function processState(pid) {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (error) {
    if (error.code === 'ESRCH') return 'dead';
    // EPERM means the process exists but belongs to another user.
    return error.code === 'EPERM' ? 'alive' : 'unknown';
  }
}

// Classifies the owner of a lock or execution marker directory without changing it.
// active: the recorded process exists. A reused PID also reads as active, which only prevents recovery.
// dead: the recorded process on this host no longer exists, or it had this process's PID but this process
//   never created the marker, so its creator must have exited.
// foreign, ownerless, ambiguous: ownership cannot be established safely.
function inspectOwner(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'missing' };
    if (error.code === 'ENOTDIR') return { state: 'ambiguous' };
    if (pendingCodes.includes(error.code)) return { state: 'pending' };
    throw error;
  }
  if (!entries.length) return { state: 'ownerless' };
  const match = entries.length === 1 && entries[0].isDirectory() && ownerPattern.exec(entries[0].name);
  if (!match || Number(match[2]) > 0x7fffffff) return { state: 'ambiguous' };
  const owner = entries[0].name;
  const pid = Number(match[2]);
  if (match[1] !== hostIdentity) return { state: 'foreign', owner, pid };
  if (pid === process.pid) return { state: ownedMarkers.has(owner) ? 'active' : 'dead', owner, pid };
  const state = processState(pid);
  return { state: { alive: 'active', dead: 'dead' }[state] ?? 'ambiguous', owner, pid };
}

// Removes a lock whose single owner was confirmed dead. Only the process that removes the unique owner marker
// may remove the parent, so competing recoverers cannot remove a lock acquired after the stale owner.
function recoverDeadOwner(directory, owner) {
  try {
    removeDirectory(join(directory, owner));
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'EPERM', 'EBUSY'].includes(error.code)) return false;
    throw error;
  }
  try {
    removeDirectory(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return true;
}

function lockError(code, message, inspection, cause) {
  return Object.assign(new Error(message, { cause }), { code, inspection });
}

// Acquires a directory lock with a recorded owner. Waiting is bounded. A dead owner on this host is recovered;
// active, foreign, ownerless and ambiguous locks are never removed.
async function acquireOwnedLock(lock, { attempts = 200, delay = 25, wait } = {}) {
  let inspection = { state: 'missing' };
  let pendingError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      mkdirSync(lock);
    } catch (error) {
      const pending = pendingCodes.includes(error.code);
      if (error.code !== 'EEXIST' && !pending) throw error;
      pendingError = pending ? error : undefined;
      inspection = pending ? { state: 'pending' } : inspectOwner(lock);
      if (inspection.state === 'missing') continue;
      if (inspection.state === 'dead' && recoverDeadOwner(lock, inspection.owner)) continue;
      if (attempt < attempts - 1) await wait(delay);
      continue;
    }
    const owner = createOwnerName();
    try {
      mkdirSync(join(lock, owner));
    } catch (error) {
      ownedMarkers.delete(owner);
      removeDirectory(lock);
      throw error;
    }
    const identity = lstatSync(lock, { bigint: true });
    return () => {
      const found = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
      const marker = lstatSync(join(lock, owner), { throwIfNoEntry: false });
      if (!found?.isDirectory() || found.dev !== identity.dev || found.ino !== identity.ino || !marker?.isDirectory()) {
        throw lockError('LOCK_OWNERSHIP_CHANGED', 'Lock ownership changed.', inspectOwner(lock));
      }
      removeDirectory(join(lock, owner));
      ownedMarkers.delete(owner);
      removeDirectory(lock);
    };
  }
  // A path that stayed unavailable for the whole wait is a real permission fault, not a held lock.
  if (pendingError) throw pendingError;
  throw lockError('LOCK_BUSY', 'Lock is held.', inspection);
}

const ownerRoot = (artifactRoot, kind) => join(artifactRoot, '.owners', kind);

// Records which process owns a running execution under artifacts/.owners/<kind>/<id>. The marker is outside the
// execution's evidence and outside the runs and quality-gates listings, so dashboards, history, reports and
// hosted packages never include it. The execution's marker folder is removed again when it is finalised.
function claimExecution(kind, id) {
  const project = require('./project.cjs');
  if (!['runs', 'quality-gates'].includes(kind) || !(kind === 'runs' ? runIdPattern : gateIdPattern).test(id)) {
    throw new Error('Invalid execution owner selection.');
  }
  const owners = ownerRoot(project.artifactPath(), kind);
  const directory = join(owners, id);
  project.assertArtifactPath(directory);
  // The shared parent folders are kept, so concurrent executions never race to create and remove them.
  mkdirSync(owners, { recursive: true });
  mkdirSync(directory);
  project.assertArtifactPath(directory);
  const owner = createOwnerName();
  mkdirSync(join(directory, owner));
  let released = false;
  return () => {
    if (released) return;
    project.assertArtifactPath(directory);
    removeDirectory(join(directory, owner));
    ownedMarkers.delete(owner);
    released = true;
    try { removeDirectory(directory); } catch { /* An empty leftover folder is ignored by unfinalised checks. */ }
  };
}

function realDirectories(path) {
  try {
    return readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory());
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

function readSmallJson(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 512 * 1024) return undefined;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

const classification = { active: 'active', dead: 'orphaned' };

const folderName = kind => kind === 'run' ? 'runs' : 'quality-gates';

// A run is unfinalised while its summary is running. A gate is unfinalised without complete.json, or, for gates saved
// before terminal records existed, while its summary is running.
function unfinalised(artifactRoot, kind, id) {
  const folder = join(artifactRoot, folderName(kind), id);
  if (kind === 'run') return readSmallJson(join(folder, 'summary.json'))?.status === 'running';
  if (lstatSync(join(folder, 'allocation.json'), { throwIfNoEntry: false })?.isFile()) {
    return !lstatSync(join(folder, 'complete.json'), { throwIfNoEntry: false });
  }
  return readSmallJson(join(folder, 'summary.json'))?.status === 'running';
}

function ownerState(artifactRoot, kind, id) {
  const owner = inspectOwner(join(ownerRoot(artifactRoot, folderName(kind)), id));
  return { state: classification[owner.state] ?? 'owner-unknown', owner: owner.state, pid: owner.pid };
}

// Classifies one saved execution as missing, finalised, active, orphaned or owner-unknown. Read-only.
function executionState(artifactRoot, kind, id) {
  if (!(kind === 'run' ? runIdPattern : gateIdPattern).test(id)) throw new Error('Invalid execution selection.');
  if (!lstatSync(join(artifactRoot, folderName(kind), id), { throwIfNoEntry: false })) return { state: 'missing' };
  return unfinalised(artifactRoot, kind, id) ? ownerState(artifactRoot, kind, id) : { state: 'finalised' };
}

// Explains why an unfinalised execution cannot be used, with the matching recovery guidance.
function unfinalisedMessage(kind, id, { state, pid }) {
  const label = (kind === 'run' ? 'Run ' : 'Gate ') + id;
  const guide = 'See docs/troubleshooting.md#unfinalised-executions.';
  if (state === 'active') return label + ' is still running (PID ' + pid + '). Wait for it to finish, then retry.';
  if (state === 'orphaned') {
    return label + ' did not finalize: its process (PID ' + pid + ') stopped before saving a final record. ' +
      'It cannot be rebuilt or reported. Run npm run doctor for details. ' + guide;
  }
  return label + ' did not finalize and its owner cannot be verified, for example because it was started by an ' +
    'earlier version or on another host. It cannot be rebuilt or reported. Confirm no QA Cortex process still uses it. ' + guide;
}

// Lists executions that never wrote their final record. Read-only: it never repairs, completes or deletes anything.
// Unreadable summaries are left to the commands that read them.
function findUnfinalisedExecutions(artifactRoot) {
  const found = [];
  for (const kind of ['run', 'gate']) {
    for (const entry of realDirectories(join(artifactRoot, folderName(kind)))) {
      if (!(kind === 'run' ? runIdPattern : gateIdPattern).test(entry.name)) continue;
      if (unfinalised(artifactRoot, kind, entry.name)) found.push({ kind, id: entry.name, ...ownerState(artifactRoot, kind, entry.name) });
    }
  }
  return found;
}

// Marks a directory, such as dashboard staging, as owned by this process. The returned function keeps the marker but
// stops treating it as this process's own, so a later build in this or another process may recover the directory.
function claimDirectory(path) {
  mkdirSync(path);
  const owner = createOwnerName();
  mkdirSync(join(path, owner));
  return () => ownedMarkers.delete(owner);
}

module.exports = {
  acquireOwnedLock, claimDirectory, claimExecution, executionState, findUnfinalisedExecutions, inspectOwner, hostIdentity,
  recoverDeadOwner, unfinalisedMessage,
};
