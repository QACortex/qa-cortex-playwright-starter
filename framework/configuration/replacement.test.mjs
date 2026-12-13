import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { syntheticProject, validationEnvironment } from '../security/validation-fixture.mjs';

const windows = process.platform === 'win32';
const bytes = file => fs.readFileSync(file);
const json = file => JSON.parse(bytes(file));
const pause = new Int32Array(new SharedArrayBuffer(4));

function until(path) {
  const deadline = Date.now() + 10000;
  while (!fs.existsSync(path)) {
    if (Date.now() >= deadline) throw new Error('Windows handle synchronization failed.');
    Atomics.wait(pause, 0, 0, 10);
  }
}

// Open the actual source or destination at the first rename, including for sync callers.
// The holder acknowledges both acquisition and release before the writer can continue.
function hold(file, root) {
  const signal = join(root, randomUUID());
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $s = $env:TEST_SIGNAL
    $h = [IO.File]::Open($env:TEST_FILE, 'Open', 'Read', 'ReadWrite')
    try {
      [IO.File]::WriteAllText($s + '.ready','')
      $deadline = [datetime]::UtcNow.AddSeconds(15)
      while (![IO.File]::Exists($s + '.release') -and [datetime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 10 }
    } finally { $h.Dispose(); [IO.File]::WriteAllText($s + '.closed','') }
  `], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, TEST_FILE: file, TEST_SIGNAL: signal } });
  const done = once(child, 'close');
  until(signal + '.ready');
  return { done, release() {
    fs.writeFileSync(signal + '.release', '');
    until(signal + '.closed');
  } };
}

async function locked(t, root, target, source, persistent, invoke, asyncRename = false) {
  const api = asyncRename ? fs.promises : fs;
  const method = asyncRename ? 'rename' : 'renameSync';
  const original = api[method];
  const before = bytes(target);
  const failures = [];
  const temps = new Set();
  let holder;
  function failed(error) {
    failures.push(error.code);
    if (!persistent) holder.release();
    throw error;
  }
  api[method] = (from, to) => {
    if (to !== target) return original(from, to);
    temps.add(from);
    holder ??= hold(source ? from : target, root);
    assert.deepEqual(bytes(target), before);
    if (asyncRename) return original(from, to).catch(failed);
    try { return original(from, to); } catch (error) { failed(error); }
  };
  let error;
  try {
    await invoke();
  } catch (cause) {
    error = cause;
  } finally {
    api[method] = original;
    if (holder) {
      holder.release();
      assert.equal((await holder.done)[0], 0);
    }
  }
  t.diagnostic((source ? 'source ' : 'destination ') + (persistent ? 'held ' : 'released after first failure ') +
    failures.join(',') + (error ? ' rejected' : ' succeeded'));
  assert.equal(temps.size, 1);
  assert.deepEqual(failures, Array(persistent ? 5 : 1).fill(source ? 'EBUSY' : 'EPERM'));
  if (persistent) {
    assert.ok(error);
    assert.deepEqual(bytes(target), before);
  } else {
    assert.ifError(error);
    assert.notDeepEqual(bytes(target), before);
  }
  return error;
}

async function independent() {
  const { root, load } = syntheticProject({}, { linkDependencies: false });
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  const { default: selection } = await load('configuration/run-selection.cjs');
  const runs = join(root, 'artifacts/runs');
  const start = () => lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } }).runId;
  const outcome = id => lifecycle.recordRunOutcome(id, 'passed', ['chromium']);
  const finish = (id, options) => lifecycle.finishRun(id, { code: 0, ...options });
  const prior = start();
  outcome(prior);
  await finish(prior);
  return { root, load, runs, start, outcome, finish, prior, selection, pointer: join(runs, 'latest.json') };
}

if (windows) {
  for (const kind of ['reporter', 'launcher', 'pointer']) {
    for (const source of [false, true]) for (const persistent of [false, true]) {
      test('T01 Windows ' + kind + (source ? ' source' : ' destination') + (persistent ? ' exhaustion' : ' recovery'), async t => {
        const { root, runs, start, outcome, finish, prior, selection, pointer } = await independent();
        const id = start();
        if (kind !== 'reporter') outcome(id);
        const summary = join(runs, id, 'summary.json');
        const error = await locked(t, root, kind === 'pointer' ? pointer : summary, source, persistent,
          () => kind === 'reporter' ? outcome(id) : finish(id));
        if (kind === 'reporter') await finish(id);
        assert.equal(selection.selectRun().runId, persistent ? prior : id);
        const run = selection.selectRun(id);
        assert.equal(run.status, !persistent || kind === 'pointer' ? 'completed' : kind === 'reporter' ? 'aborted' : 'running');
        if (persistent && kind === 'pointer') assert.match(error.message, new RegExp('--run=' + id));
        assert.equal(run.runId, id);
      });
    }
  }

  for (const persistent of [false, true]) {
    test('T07 Windows private cache ' + (persistent ? 'exhaustion' : 'recovery'), async t => {
      const { root } = syntheticProject({ authentication: { enabled: true, reuse: 'worker', maxAgeMinutes: 60 } },
        { linkDependencies: false });
      const file = join(root, 'framework/utilities/auth-state.ts');
      const api = {};
      const { outputText } = ts.transpileModule(bytes(file).toString(), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      compileFunction(outputText, ['require', 'exports'])(createRequire(file), api);
      const scope = { runId: randomUUID(), application: 'records', account: 'primary', browserProject: 'chromium', parallelIndex: 0 };
      const directory = join(root, 'artifacts/auth', scope.runId);
      let token = 'synthetic-old';
      let logins = 0;
      const get = () => api.getAuthState(scope, {
        login: async () => {
          logins++;
          return { cookies: [], origins: [{ origin: 'https://example.invalid', localStorage: [{ name: 'token', value: token }] }] };
        },
        isAuthenticated: async state => state.origins[0].localStorage[0].value === token,
      });
      await get();
      const target = join(directory, fs.readdirSync(directory)[0]);
      token = 'synthetic-replacement';
      const error = await locked(t, root, target, false, persistent, get, true);
      if (error) {
        assert.match(error.message, /^Authentication state unavailable/);
        assert.ok(!error.message.includes(token) && !error.message.includes(root));
        token = 'synthetic-old';
      }
      assert.deepEqual(await get(), json(target));
      assert.equal(logins, 2);
      assert.equal(fs.readdirSync(directory).length, 1);
    });
  }
}

function installProbe(root, kind, source, persistent) {
  fs.writeFileSync(join(root, 'probe.cjs'), `
    const fs = require('node:fs');
    const { once } = require('node:events');
    const { join } = require('node:path');
    const { randomUUID } = require('node:crypto');
    const { spawn } = require('node:child_process');
    const pause = new Int32Array(new SharedArrayBuffer(4));
    ${until}
    ${hold}
    const rename = fs.renameSync;
    let holder;
    let temp;
    fs.renameSync = (from, to) => {
      const kind = '${kind}';
      if (!to.endsWith(kind === 'pointer' ? 'latest.json' : 'summary.json')) return rename(from, to);
      const value = JSON.parse(fs.readFileSync(from));
      const selected = kind === 'gate' ? value.stages[0].status === 'passed' :
        kind === 'reporter' ? value.status === 'running' && value.outcome === 'passed' :
          kind === 'launcher' ? value.status === 'completed' : true;
      if (!holder && selected) {
        fs.copyFileSync(to, 'before');
        temp = from;
        holder = hold(${source} ? from : to, process.cwd());
        process.on('beforeExit', () => holder.release());
      }
      try { return rename(from, to); } catch (error) {
        if (temp !== from) throw Error('unexpected temporary');
        fs.appendFileSync('attempts', error.code + ' ');
        if (!${persistent} || fs.readFileSync('attempts', 'utf8').trim().split(' ').length === 5) holder.release();
        throw error;
      }
    };
  `);
}

if (windows) {
  for (const kind of ['reporter', 'launcher', 'pointer']) {
    test('T01 native Playwright process fails safely on persistent ' + kind + ' lock', async () => {
      const { root, load } = syntheticProject({ publication: undefined });
      fs.copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(root, 'playwright.config.ts'));
      fs.mkdirSync(join(root, 'automation/tests'));
      fs.writeFileSync(join(root, 'automation/tests/outcome.spec.ts'),
        "import { test } from '@playwright/test'; test('outcome', { tag: '@smoke' }, () => {});");
      const { default: lifecycle } = await load('configuration/independent-run.cjs');
      const { default: selection } = await load('configuration/run-selection.cjs');
      const { runId } = lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
      lifecycle.recordRunOutcome(runId, 'passed', ['chromium']);
      await lifecycle.finishRun(runId, { code: 0 });
      installProbe(root, kind, false, true);
      const result = spawnSync(process.execPath, ['framework/configuration/test-suite.cjs', 'smoke'],
        { cwd: root, env: validationEnvironment({ ENV: 'qa', NODE_OPTIONS: '--require=./probe.cjs' }), encoding: 'utf8' });
      const output = result.stdout + result.stderr;
      assert.equal(result.status, 1, output);
      const id = output.match(/Independent run: (\S+)/)?.[1];
      assert.ok(id, output);
      assert.equal(bytes(join(root, 'attempts')).toString(), 'EPERM '.repeat(5));
      assert.equal(selection.selectRun().runId, runId);
      const saved = selection.selectRun(id);
      assert.equal(saved.status, { reporter: 'aborted', launcher: 'running', pointer: 'completed' }[kind]);
      assert.equal(json(join(root, 'artifacts/runs', id, 'reports/json/results.json')).stats.expected, 1);
      if (kind === 'pointer') {
        assert.ok(output.includes('--run=' + id));
        const build = spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs', '--run=' + id],
          { cwd: root, env: validationEnvironment({ ENV: 'qa', REPORT_MODE: 'local' }), encoding: 'utf8' });
        assert.equal(build.status, 0, build.stderr);
        assert.ok(fs.existsSync(join(root, 'artifacts/runs', id, 'dashboard/local/index.html')));
        assert.equal(selection.selectRun().runId, runId);
      }
      if (kind === 'launcher') assert.match(output, /Could not finalize independent run metadata/);
      if (kind === 'reporter') {
        assert.match(output, /Independent outcome save failed \(EPERM\)/);
        assert.match(output, /Independent outcome unavailable/);
      }
    });
  }

  for (const source of [true, false]) for (const persistent of [false, true]) {
    test('T01 gate checkpoint ' + (source ? 'source ' : 'destination ') + (persistent ? 'exhaustion' : 'recovery'), async t => {
      const { root, load } = syntheticProject({ publication: undefined }, { linkDependencies: false });
      // Stand in only for the browser worker. Use the real gate launcher, checkpoint and resolver.
      fs.writeFileSync(join(root, 'framework/configuration/test-suite.cjs'), `
        const fs = require('node:fs');
        const project = require('./project.cjs');
        const suite = process.argv[2];
        const listing = process.argv.includes('--list');
        const report = { errors: [], stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
          config: { metadata: { environment: 'qa' } }, suites: [{ specs: [{ id: suite, title: suite, file: suite + '.ts',
            line: 1, column: 1, tests: [{ projectName: 'chromium', expectedStatus: 'passed',
              status: 'expected', results: listing ? [] : [{ status: 'passed', retry: 0 }] }] }] }] };
        if (listing) console.log(JSON.stringify(report));
        else {
          fs.appendFileSync('executed', suite + ' ');
          fs.mkdirSync(project.executionArtifactPath('reports', 'json'), { recursive: true });
          fs.writeFileSync(project.executionArtifactPath('reports', 'json', 'results.json'), JSON.stringify(report));
        }
      `);
      installProbe(root, 'gate', source, persistent);
      const result = spawnSync(process.execPath, ['--require', './probe.cjs', 'framework/configuration/quality-gate.mjs', 'quick'],
        { cwd: root, env: validationEnvironment({ ENV: 'qa' }), encoding: 'utf8' });
      assert.equal(result.status, persistent ? 1 : 0, result.stdout + result.stderr);
      const attempts = bytes(join(root, 'attempts')).toString().trim().split(' ');
      t.diagnostic(attempts.join(','));
      assert.deepEqual(attempts, Array(persistent ? 5 : 1).fill(source ? 'EBUSY' : 'EPERM'));
      const gates = join(root, 'artifacts/quality-gates');
      const [id] = fs.readdirSync(gates);
      const { readGate } = await load('configuration/gate-terminal.mjs');
      assert.equal(bytes(join(root, 'executed')).toString(), persistent ? 'smoke ' : 'smoke sanity ');
      if (persistent) {
        assert.match(result.stderr, /Gate checkpoint failed/);
        assert.deepEqual(bytes(join(gates, id, 'summary.json')), bytes(join(root, 'before')));
        assert.throws(() => readGate(id));
        assert.ok(!fs.existsSync(join(gates, id, 'complete.json')));
        assert.ok(fs.existsSync(join(gates, id, 'smoke/reports/json/results.json')));
      } else assert.equal(readGate(id).status, 'passed');
    });
  }
}

test('T01 cleanup failure keeps the primary error and never reuses temporary siblings', async t => {
  const { runs, start, outcome, selection } = await independent();
  const id = start();
  const path = join(runs, id, 'summary.json');
  const before = bytes(path);
  const temps = new Set();
  const primary = Object.assign(new Error('replacement'), { code: 'ENOSPC' });
  const rename = t.mock.method(fs, 'renameSync', (from, to) => {
    assert.equal(to, path);
    assert.ok(from.startsWith(path + '.') && from.endsWith('.tmp'));
    temps.add(from);
    throw primary;
  });
  const cleanup = t.mock.method(fs, 'unlinkSync', () => { throw new Error('cleanup'); });
  for (let n = 0; n < 2; n++) assert.throws(() => outcome(id), error => error === primary);
  assert.equal(temps.size, 2);
  assert.equal(rename.mock.callCount(), 2);
  assert.equal(cleanup.mock.callCount(), 2);
  rename.mock.restore();
  cleanup.mock.restore();
  assert.deepEqual(bytes(path), before);
  assert.equal(selection.selectRun(id).outcome, null);
  outcome(id);
  assert.equal(selection.selectRun(id).outcome, 'passed');
  for (const temp of temps) assert.ok(fs.existsSync(temp));
});

test('T01 overlapping replacements keep separate exclusive siblings until their own rename', async t => {
  const { runs, load, prior } = await independent();
  const { replaceJson } = await load('configuration/replace-json.cjs');
  const path = join(runs, 'overlap.json');
  const rename = fs.renameSync;
  const pending = [];
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    pending.push(from);
    assert.throws(() => fs.openSync(from, 'wx'), { code: 'EEXIST' });
    if (pending.length === 1) {
      replaceJson(path, { prior, turn: 2 });
      assert.equal(json(path).turn, 2);
      assert.equal(json(from).turn, 1);
    } else {
      assert.notEqual(from, pending[0]);
      assert.ok(fs.existsSync(pending[0]));
    }
    rename(from, to);
  });
  replaceJson(path, { prior, turn: 1 });
  mock.mock.restore();
  assert.equal(json(path).turn, 1);
  assert.equal(pending.length, 2);
  assert.ok(pending.every(file => !fs.existsSync(file)));
});

test('T04 malformed and stale pointers fail closed and leave completed runs explicitly readable', async () => {
  const { start, outcome, finish, selection, pointer } = await independent();
  const original = json(pointer);
  for (const invalid of ['{', 'null', JSON.stringify({ ...original, completionTick: 'NaN' }),
    JSON.stringify({ ...original, completedAt: '2099-01-01T00:00:00.000Z' }),
    JSON.stringify({ ...original, runId: start() })]) {
    fs.writeFileSync(pointer, invalid);
    assert.throws(() => selection.selectRun(), /--run=/);
    const id = start();
    outcome(id);
    await assert.rejects(finish(id), error => error.code === 'LATEST_UPDATE_FAILED' && error.message.includes('--run=' + id));
    assert.equal(bytes(pointer).toString(), invalid);
    assert.equal(selection.selectRun(id).status, 'completed');
    assert.throws(() => selection.selectHostedRun(undefined), /explicit hosted/);
  }
});

test('T04 same-time writers preserve the higher monotonic tick and do not release a substituted lock', async t => {
  const { runs, start, outcome, finish, selection, pointer } = await independent();
  const ids = [start(), start(), start()];
  ids.forEach(outcome);
  const completedAt = '2099-01-01T00:00:00.000Z';
  const lock = join(runs, '.latest-lock');
  fs.mkdirSync(lock);
  const pending = ids.map((id, index) => finish(id, { completedAt, completionTick: [3n, 7n, 5n][index] }));
  for (const id of ids) assert.equal(selection.selectRun(id).status, 'completed');
  assert.ok(!ids.includes(selection.selectRun().runId));
  fs.rmdirSync(lock);
  await Promise.all(pending);
  assert.equal(selection.selectRun().runId, ids[1]);
  assert.equal(json(pointer).completionTick, '7');
  const next = start();
  outcome(next);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === pointer) {
      rename(lock, lock + '-original');
      fs.mkdirSync(lock);
    }
    return rename(from, to);
  });
  await assert.rejects(finish(next, { completedAt, completionTick: 8n }), /lock release failed/);
  mock.mock.restore();
  assert.ok(fs.existsSync(lock));
  assert.equal(selection.selectRun(next).status, 'completed');
  assert.equal(selection.selectRun().runId, next);
});
