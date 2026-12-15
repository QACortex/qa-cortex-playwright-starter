import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import executionOwner from './execution-owner.cjs';
import { syntheticProject } from '../security/validation-fixture.mjs';

const { acquireOwnedLock, findUnfinalisedExecutions, hostIdentity, inspectOwner, recoverDeadOwner } = executionOwner;
const ownerModule = fileURLToPath(new URL('./execution-owner.cjs', import.meta.url));
const marker = (pid, host = hostIdentity) => `owner-${host}-${pid}-${randomUUID().replaceAll('-', '')}`;
const quick = { attempts: 3, delay: 1, wait };

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'owner-validation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function exitedPid() {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
}

function liveProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => child.kill());
  return child.pid;
}

// Finalised executions leave at most the shared, empty owner parent folders.
function assertNoOwners(artifacts) {
  const entries = existsSync(join(artifacts, '.owners')) ? readdirSync(join(artifacts, '.owners'), { recursive: true }) : [];
  assert.ok(entries.every(entry => ['runs', 'quality-gates'].includes(String(entry))), entries.join(', '));
}

function snapshot(path) {
  return readdirSync(path, { recursive: true }).map(String).sort();
}

// Starts a script in its own process, waits until it prints "ready" and returns the child.
async function ready(t, cwd, source) {
  const child = spawn(process.execPath, ['-e', source], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  const [data] = await Promise.race([once(child.stdout, 'data'), once(child, 'close').then(() => [output])]);
  assert.equal(String(data).trim(), 'ready', output);
  return child;
}

test('a dead same-host owner is recovered and the lock is acquired again', async t => {
  const lock = join(scratch(t), 'lock');
  mkdirSync(join(lock, marker(await exitedPid())), { recursive: true });
  assert.equal(inspectOwner(lock).state, 'dead');
  const release = await acquireOwnedLock(lock, quick);
  const [owner] = readdirSync(lock);
  assert.match(owner, new RegExp(`^owner-${hostIdentity}-${process.pid}-[a-f0-9]{32}$`));
  assert.equal(inspectOwner(lock).state, 'active');
  release();
  assert.equal(existsSync(lock), false);
});

test('active, ownerless, foreign-host and ambiguous locks are never removed', async t => {
  const root = scratch(t);
  const live = liveProcess(t);
  const dead = await exitedPid();
  const cases = {
    active: [marker(live)],
    ownerless: [],
    foreign: [marker(dead, 'c'.repeat(64))],
    ambiguous: [marker(dead), marker(await exitedPid())],
  };
  for (const [state, owners] of Object.entries(cases)) {
    const lock = join(root, state);
    mkdirSync(lock);
    for (const owner of owners) mkdirSync(join(lock, owner));
    const before = snapshot(lock);
    await assert.rejects(acquireOwnedLock(lock, quick), error => error.code === 'LOCK_BUSY' && error.inspection.state === state);
    assert.deepEqual(snapshot(lock), before, state);
  }
  for (const [name, setup] of Object.entries({
    file: lock => writeFileSync(join(lock, marker(dead)), ''),
    invalid: lock => mkdirSync(join(lock, 'owner-unknown')),
    range: lock => mkdirSync(join(lock, marker(2 ** 31))),
    extra: lock => { mkdirSync(join(lock, marker(dead))); writeFileSync(join(lock, 'note.txt'), 'x'); },
  })) {
    const lock = join(root, name);
    mkdirSync(lock);
    setup(lock);
    const before = snapshot(lock);
    assert.equal(inspectOwner(lock).state, 'ambiguous', name);
    await assert.rejects(acquireOwnedLock(lock, quick), /Lock is held/);
    assert.deepEqual(snapshot(lock), before, name);
  }
});

test('PID reuse never releases a lock held under a live process identifier', async t => {
  const root = scratch(t);
  // A recorded PID now used by an unrelated live process reads as active and is preserved.
  const reused = join(root, 'reused');
  mkdirSync(join(reused, marker(liveProcess(t))), { recursive: true });
  await assert.rejects(acquireOwnedLock(reused, quick), error => error.inspection.state === 'active');
  assert.equal(readdirSync(reused).length, 1);
  // This process's own PID with a marker it never created belongs to an earlier, exited process.
  const earlier = join(root, 'earlier');
  mkdirSync(join(earlier, marker(process.pid)), { recursive: true });
  assert.equal(inspectOwner(earlier).state, 'dead');
  (await acquireOwnedLock(earlier, quick))();
  assert.equal(existsSync(earlier), false);
});

test('a slower recoverer cannot remove a lock acquired after the stale owner was recovered', async t => {
  const lock = join(scratch(t), 'lock');
  const stale = marker(await exitedPid());
  mkdirSync(join(lock, stale), { recursive: true });
  // Both recoverers inspected the same stale owner. The first recovers and a new owner acquires the lock.
  assert.equal(recoverDeadOwner(lock, stale), true);
  const release = await acquireOwnedLock(lock, quick);
  const current = readdirSync(lock);
  // The second recoverer's removal no longer matches anything and must leave the new lock alone.
  assert.equal(recoverDeadOwner(lock, stale), true);
  assert.deepEqual(readdirSync(lock), current);
  release();
  assert.equal(existsSync(lock), false);
});

test('concurrent processes recovering the same stale lock keep mutual exclusion', async t => {
  const root = scratch(t);
  const lock = join(root, 'lock');
  mkdirSync(join(lock, marker(await exitedPid())), { recursive: true });
  const source = `
    const { openSync, closeSync, unlinkSync } = require('node:fs');
    const { setTimeout: wait } = require('node:timers/promises');
    const { acquireOwnedLock } = require(${JSON.stringify(ownerModule)});
    (async () => {
      for (let round = 0; round < 5; round++) {
        const release = await acquireOwnedLock('lock', { attempts: 2000, delay: 2, wait });
        closeSync(openSync('inside', 'wx'));
        await wait(3);
        unlinkSync('inside');
        release();
      }
    })().catch(error => { console.error(error); process.exit(1); });
  `;
  const children = Array.from({ length: 8 }, () => spawn(process.execPath, ['-e', source], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] }));
  const results = await Promise.all(children.map(async child => {
    let errors = '';
    child.stderr.on('data', data => { errors += data; });
    const [code] = await once(child, 'close');
    return { code, errors };
  }));
  for (const result of results) assert.equal(result.code, 0, result.errors);
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(join(root, 'inside')), false);
});

test('release verifies ownership and never removes a replaced lock', async t => {
  const lock = join(scratch(t), 'lock');
  const release = await acquireOwnedLock(lock, quick);
  const [owner] = readdirSync(lock);
  rmSync(join(lock, owner), { recursive: true });
  mkdirSync(join(lock, marker(liveProcess(t))));
  assert.throws(release, error => error.code === 'LOCK_OWNERSHIP_CHANGED');
  assert.equal(readdirSync(lock).length, 1);
});

async function lifecycle() {
  const { root, load } = syntheticProject({}, { linkDependencies: false });
  const { default: runs } = await load('configuration/independent-run.cjs');
  const { default: selection } = await load('configuration/run-selection.cjs');
  const module = join(root, 'framework/configuration/independent-run.cjs');
  const artifacts = join(root, 'artifacts');
  const start = () => runs.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } }).runId;
  const finish = (id, outcome = 'passed') => {
    runs.recordRunOutcome(id, outcome, ['chromium']);
    return runs.finishRun(id, { code: 0 });
  };
  return { root, runs, selection, module, artifacts, start, finish, lock: join(artifacts, 'runs/.latest-lock') };
}

test('the latest-run pointer recovers a dead owner and protects an active owner with guidance', async t => {
  const { selection, artifacts, start, finish, lock } = await lifecycle();
  const first = start();
  await finish(first);
  mkdirSync(join(lock, marker(await exitedPid())), { recursive: true });
  const recovered = start();
  await finish(recovered);
  assert.equal(selection.selectRun().runId, recovered);
  assert.equal(existsSync(lock), false);
  const live = liveProcess(t);
  mkdirSync(join(lock, marker(live)), { recursive: true });
  const blocked = start();
  await assert.rejects(finish(blocked), error => error.code === 'LATEST_UPDATE_FAILED' &&
    error.cause?.message.startsWith(`Latest-run pointer is locked. Another QA Cortex process (PID ${live}) is updating it.`));
  assert.equal(readdirSync(lock).length, 1);
  assert.equal(selection.selectRun().runId, recovered);
  // The run itself was finalised, so it is not reported as unfinalised.
  assert.equal(selection.selectRun(blocked).status, 'completed');
  assert.deepEqual(findUnfinalisedExecutions(artifacts), []);
  assertNoOwners(artifacts);
});

test('concurrent finalisation in separate processes keeps the newest completion in the pointer', async t => {
  const { root, module, artifacts, lock } = await lifecycle();
  const source = `
    const runs = require(${JSON.stringify(module)});
    const id = runs.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } }).runId;
    runs.recordRunOutcome(id, 'passed', ['chromium']);
    process.stdout.write('ready');
    process.stdin.once('data', () => runs.finishRun(id, { code: 0 }).then(
      summary => process.stdout.write(JSON.stringify(summary)), error => { console.error(error); process.exit(1); }));
  `;
  const children = await Promise.all(Array.from({ length: 6 }, () => ready(t, root, source)));
  const summaries = await Promise.all(children.map(async child => {
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stdin.end('go');
    const [code] = await once(child, 'close');
    assert.equal(code, 0);
    return JSON.parse(output);
  }));
  const pointer = JSON.parse(readFileSync(join(artifacts, 'runs/latest.json'), 'utf8'));
  const newest = summaries.map(summary => summary.completedAt).sort().at(-1);
  assert.equal(pointer.completedAt, newest);
  assert.ok(summaries.some(summary => summary.runId === pointer.runId && summary.completedAt === newest));
  assert.equal(existsSync(lock), false);
  assertNoOwners(artifacts);
  assert.deepEqual(findUnfinalisedExecutions(artifacts), []);
});

test('forced termination leaves an orphaned run that is detected, refused with guidance and never completed', async t => {
  const { root, module, selection, artifacts, runs, start } = await lifecycle();
  const child = await ready(t, root, `
    const runs = require(${JSON.stringify(module)});
    runs.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
    process.stdout.write('ready');
    setInterval(() => {}, 1000);
  `);
  const [{ id, state }] = findUnfinalisedExecutions(artifacts);
  assert.equal(state, 'active');
  child.kill('SIGKILL');
  await once(child, 'close');
  const summary = join(artifacts, 'runs', id, 'summary.json');
  const evidence = readFileSync(summary);
  assert.deepEqual(findUnfinalisedExecutions(artifacts), [{ kind: 'run', id, state: 'orphaned', owner: 'dead', pid: child.pid }]);
  assert.throws(() => selection.lockArtifacts(selection.selectRun(id)),
    new RegExp(`^Error: Run ${id} did not finalize: its process \\(PID ${child.pid}\\) stopped before saving a final record\\. .*npm run doctor.*docs/troubleshooting\\.md#unfinalised-executions\\.$`));
  // Later runs finalise normally and are unaffected by the orphan.
  const later = start();
  runs.recordRunOutcome(later, 'passed', ['chromium']);
  await runs.finishRun(later, { code: 0 });
  assert.equal(selection.selectRun().runId, later);
  assert.deepEqual(findUnfinalisedExecutions(artifacts).map(item => [item.id, item.state]), [[id, 'orphaned']]);
  assert.deepEqual(readFileSync(summary), evidence);
  assert.equal(JSON.parse(evidence).status, 'running');
  assert.deepEqual(readdirSync(join(artifacts, 'runs', id)), ['summary.json']);
});

test('graceful interruption finalises the run and releases its owner', async t => {
  const { root, module, selection, artifacts } = await lifecycle();
  const child = await ready(t, root, `
    const runs = require(${JSON.stringify(module)});
    const id = runs.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } }).runId;
    process.stdout.write('ready');
    process.stdin.once('data', () => runs.finishRun(id, { code: 130, signal: 'SIGINT' }).then(() => process.exit(130)));
  `);
  const [{ id }] = findUnfinalisedExecutions(artifacts);
  child.stdin.end('stop');
  const [code] = await once(child, 'close');
  assert.equal(code, 130);
  assert.equal(selection.selectRun(id).status, 'interrupted');
  assert.deepEqual(findUnfinalisedExecutions(artifacts), []);
  assertNoOwners(artifacts);
});

test('forced gate termination is orphaned, while a committed gate releases its owner', async t => {
  const { root, artifacts } = await lifecycle();
  const source = phase => `
    const { mkdirSync, writeFileSync } = require('node:fs');
    const { claimExecution } = require(${JSON.stringify(join(root, 'framework/configuration/execution-owner.cjs'))});
    const id = 'gate-' + require('node:crypto').randomUUID().replaceAll('-', '');
    const release = claimExecution('quality-gates', id);
    mkdirSync('artifacts/quality-gates/' + id, { recursive: true });
    writeFileSync('artifacts/quality-gates/' + id + '/allocation.json', '{}');
    if (${JSON.stringify(phase)} === 'complete') {
      writeFileSync('artifacts/quality-gates/' + id + '/complete.json', '{}');
      release();
    }
    process.stdout.write('ready');
    setInterval(() => {}, 1000);
  `;
  const killed = await ready(t, root, source('running'));
  killed.kill('SIGKILL');
  await once(killed, 'close');
  const committed = await ready(t, root, source('complete'));
  committed.kill('SIGKILL');
  await once(committed, 'close');
  const found = findUnfinalisedExecutions(artifacts);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'gate');
  assert.equal(found[0].state, 'orphaned');
  const gate = join(artifacts, 'quality-gates', found[0].id);
  assert.deepEqual(readdirSync(gate), ['allocation.json']);
  assert.deepEqual(readdirSync(join(artifacts, '.owners/quality-gates')), [found[0].id]);
});
