import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { linkSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject, saveLegacyGate } from '../security/validation-fixture.mjs';
import { createRuntimeRunId } from '../utilities/data-export.mts';
import { gateAccounting } from './gate-results.mjs';

const startedAt = '2026-01-01T00:00:00.000Z';
const endedAt = '2026-01-01T00:00:01.000Z';
const id = n => 'gate-' + String(n).padStart(32, '0');
const json = (path, value) => writeFileSync(path, JSON.stringify(value));
const hosted = { GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '101', GITHUB_RUN_ATTEMPT: '2',
  GITHUB_REPOSITORY: 'demo/test', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_SHA: 'a'.repeat(40) };

async function fixture(n) {
  const { root, load } = syntheticProject({}, { linkDependencies: false });
  const api = await load('configuration/gate-terminal.mjs');
  const { default: selection } = await load('configuration/run-selection.cjs');
  const gate = { schemaVersion: 2, runId: id(n), hosted: selection.hostedIdentity(hosted),
    git: { commit: hosted.GITHUB_SHA, dirty: null },
    frameworkVersion: '1.2.0', configurationSchemaVersion: 1, applicationSnapshot: {}, configuredBrowsers: ['chromium'],
    startedAt, endedAt, durationMs: 1000, status: 'passed', strategy: 'quick', environment: 'qa', sequence: ['smoke'],
    blockingStage: null, reason: null, policy: { failOnFlaky: true, skipPolicy: 'all' }, planned: 1, uniqueCases: 1,
    executed: 1, attempts: 1, retries: 0, unexpectedSkipped: 0, counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 } };
  gate.stages = [{ suite: 'smoke', runId: createRuntimeRunId(), browsers: ['chromium'], status: 'passed',
    startedAt, endedAt, durationMs: 1000, reason: null, planned: 1, uniqueCases: 1, executed: 1, attempts: 1,
    retries: 0, unexpectedSkipped: 0, counts: { ...gate.counts }, exitCode: 0, artifacts: {},
    selectionFingerprint: 'a'.repeat(64), plannedPopulationFingerprint: 'b'.repeat(64),
    accounting: { started: 1, expectedSkipped: 0, unexpectedSkipped: 0, skipped: 0, interruptedInstances: 0, neverStarted: 0 } }];
  gate.accounting = gateAccounting(gate.stages);
  api.allocateGate(gate);
  const path = name => join(root, 'artifacts/quality-gates', gate.runId, name);
  json(path('summary.json'), { ...gate, status: 'running', endedAt: null });
  return { ...api, root, load, gate, path };
}

test('T01 Windows BUG-006 destination denies rename while terminal commit succeeds', async t => {
  if (process.platform !== 'win32') return;
  const { gate, path, readGate, commitGate } = await fixture(1);
  const source = path('summary.json.tmp');
  const destination = path('summary.json');
  json(source, gate);
  for (const [file, code, errno] of [[source, 'EBUSY', -4082], [destination, 'EPERM', -4048]]) {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$f=[IO.File]::Open($env:LOCK_FILE,'Open','Read','ReadWrite'); try { [Console]::WriteLine('ready'); [Console]::ReadLine() } finally { $f.Dispose() }"],
    { env: { ...process.env, LOCK_FILE: file }, windowsHide: true });
    const done = once(child, 'close');
    try {
      const ready = await Promise.race([once(child.stdout, 'data'), done]);
      assert.match(String(ready[0]), /ready/);
      const locked = () => assert.throws(() => renameSync(source, destination), { code, errno, syscall: 'rename' });
      locked();
      assert.throws(() => readGate(gate.runId));
      if (file === destination) {
        assert.deepEqual(commitGate(gate), gate);
        locked();
        assert.deepEqual(readGate(gate.runId), gate);
        assert.equal(JSON.parse(readFileSync(destination)).status, 'running');
      }
      t.diagnostic(code + ' ' + errno + ' confirmed on ' + (file === source ? 'source' : 'destination through commit'));
    } finally {
      child.stdin.end('\n');
      assert.equal((await done)[0], 0);
    }
  }
  renameSync(source, destination);
  assert.deepEqual(readGate(gate.runId), gate);
});

test('T02 synchronized stop before record, after record, during marker and after commit', async () => {
  for (const forced of [false, true]) {
    for (const phase of ['before', 'record', 'partial', 'complete']) {
      const { root, gate, readGate, path } = await fixture(2);
      json(join(root, 'input.json'), gate);
      const child = spawn(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const gate = JSON.parse(fs.readFileSync('input.json'));
        const phase = process.argv[1];
        const write = fs.writeFileSync;
        function stop() {
          fs.writeSync(1, 'ready');
          fs.readSync(0, Buffer.alloc(1), 0, 1, null);
          process.exit(0);
        }
        fs.writeFileSync = (path, bytes, options) => {
          if (path.endsWith('terminal.json') && phase === 'before') stop();
          if (path.endsWith('complete.json') && phase === 'partial') {
            write(path, bytes.subarray(0, -1), options);
            stop();
          }
          write(path, bytes, options);
          if (path.endsWith('terminal.json') && phase === 'record') stop();
        };
        syncBuiltinESMExports();
        const { commitGate } = await import('./framework/configuration/gate-terminal.mjs');
        commitGate(gate);
        stop();
      `, phase], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
      const done = once(child, 'close');
      try {
        assert.equal(String((await Promise.race([once(child.stdout, 'data'), done]))[0]), 'ready');
        const inspect = () => phase === 'complete' ? assert.deepEqual(readGate(gate.runId), gate) :
          assert.throws(() => readGate(gate.runId));
        inspect();
        if (forced) child.kill('SIGKILL');
        else child.stdin.end('x');
        const [code, signal] = await done;
        if (forced) assert.ok(signal || code !== 0);
        else assert.equal(code, 0);
        inspect();
        assert.equal(JSON.parse(readFileSync(path('summary.json'))).status, 'running');
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }
    }
  }
});

test('T03 immutable duplicate, conflict, provenance, unsafe paths and malformed inputs', async () => {
  const { gate, path, readGate, commitGate } = await fixture(3);
  const read = () => readGate(gate.runId);
  for (const change of [
    g => { g.stages[0].exitCode = 1; }, g => { g.status = 'blocked'; }, g => { g.stages[0].counts.failed = 1; },
    g => { g.sequence.push('extra'); }, g => { g.stages[0].startedAt = 'invalid'; },
    g => { g.git.commit = 'b'.repeat(40); },
    g => { g.stages[0].artifacts.json = 'smoke/../outside'; }, g => { g.hosted.attempt = '3'; },
    g => { g.stages[0].status = 'not-executed'; }, g => { g.policy.failOnFlaky = false; },
    g => { g.accounting.planned = 0; }, g => { g.stages[0].runId = 'bad'; },
  ]) {
    const invalid = structuredClone(gate);
    change(invalid);
    assert.throws(() => commitGate(invalid));
    assert.throws(read);
  }
  commitGate(gate);
  assert.deepEqual(commitGate(gate), gate);
  assert.throws(() => commitGate({ ...gate, durationMs: 2000, endedAt: '2026-01-01T00:00:02.000Z' }));
  assert.deepEqual(readGate(gate.runId, { hosted }), gate);
  assert.throws(() => readGate(gate.runId, { hosted: { ...hosted, GITHUB_RUN_ATTEMPT: '3' } }));
  const marker = path('complete.json');
  const record = path('terminal.json');
  const saved = JSON.parse(readFileSync(marker));
  for (const value of [{ ...saved, runId: id(4) }, { ...saved, digest: '0'.repeat(64) }, { ...saved, schemaVersion: 1 }]) {
    json(marker, value);
    assert.throws(read);
    assert.throws(() => commitGate(gate));
  }
  json(marker, saved);
  for (const file of [marker, record]) {
    const original = readFileSync(file);
    for (const bytes of ['{', ' '.repeat(131073), original + ' ']) {
      writeFileSync(file, bytes);
      assert.throws(read);
    }
    writeFileSync(file, original);
    linkSync(file, path('alias'));
    assert.throws(read);
    unlinkSync(path('alias'));
    unlinkSync(file);
    assert.throws(read);
    mkdirSync(path('folder'), { recursive: true });
    symlinkSync(path('folder'), file, 'junction');
    assert.throws(read);
    unlinkSync(file);
    writeFileSync(file, original);
  }
  assert.deepEqual(read(), gate);
});

test('T03 competing processes expose only one validated decision to readers', async () => {
  const { root, gate, readGate, commitGate } = await fixture(8);
  const other = { ...gate, durationMs: 2000, endedAt: '2026-01-01T00:00:02.000Z' };
  const writers = [gate, gate, other].map(candidate => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { commitGate } from './framework/configuration/gate-terminal.mjs';
      process.once('message', gate => {
        try { process.send(commitGate(gate)); }
        catch { process.send(null); }
      });
      process.send('ready');
    `], { cwd: root, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    return { child, candidate, ready: once(child, 'message'), done: once(child, 'close') };
  });
  try {
    await Promise.all(writers.map(writer => writer.ready));
    assert.throws(() => readGate(gate.runId));
    const results = writers.map(({ child, candidate }) => {
      const result = once(child, 'message');
      child.send(candidate);
      return result;
    });
    const observed = [];
    let finished = false;
    const complete = Promise.all(results).then(values => { finished = true; return values; });
    while (!finished) {
      try { observed.push(readGate(gate.runId)); } catch { /* A partial slot is unavailable. */ }
      await new Promise(resolve => setImmediate(resolve));
    }
    const saved = readGate(gate.runId);
    const successes = (await complete).flat().filter(Boolean);
    assert.ok(successes.length);
    for (const value of [...observed, ...successes]) assert.deepEqual(value, saved);
    assert.deepEqual(commitGate(saved), saved);
    assert.throws(() => commitGate(saved.durationMs === 1000 ? other : gate));
    await Promise.all(writers.map(writer => writer.done));
  } finally {
    for (const { child } of writers) if (child.connected) child.kill();
  }
});

test('T04 exact legacy Quick and Release history excludes running temp and newer incomplete modern gates', async () => {
  const { root, load, gate, path, readGate, commitGate } = await fixture(4);
  const { latestRecordedGate } = await load('reporting/execution-history.mjs');
  saveLegacyGate(root, { runId: id(9), stages: [{ suite: 'smoke', status: 'passed' }] });
  assert.throws(() => readGate(id(9)));
  for (const [n, strategy] of [[5, 'quick'], [6, 'release']]) {
    const stages = (n === 5 ? ['smoke', 'sanity'] : ['smoke', 'sanity', 'regression'])
      .map(suite => ({ suite, status: 'passed', executed: 1, exitCode: 0 }));
    const legacy = saveLegacyGate(root, { runId: id(n), strategy, stages });
    assert.deepEqual(readGate(id(n)), legacy);
    assert.throws(() => readGate(id(n), { hosted }));
  }
  const running = saveLegacyGate(root, { runId: id(7), status: 'running', endedAt: null });
  json(join(root, 'artifacts/quality-gates', id(7), 'summary.json.tmp'), { ...running, status: 'passed', endedAt });
  assert.throws(() => readGate(id(7)));
  json(path('summary.json'), { ...gate, schemaVersion: 1 });
  assert.throws(() => readGate(gate.runId));
  assert.equal(latestRecordedGate('local').runId, id(5));
  commitGate(gate);
  assert.equal(latestRecordedGate('local').runId, gate.runId);
  unlinkSync(path('complete.json'));
  assert.throws(() => readGate(gate.runId));
  assert.equal(latestRecordedGate('local').runId, id(5));
  assert.equal(latestRecordedGate('internal', [{ kind: 'gate', id: gate.runId }]), undefined);
});
