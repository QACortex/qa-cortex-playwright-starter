import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import executionOwner from '../configuration/execution-owner.cjs';
import { renameFaultInjector, saveLegacyGate, syntheticSettings, validationEnvironment } from '../security/validation-fixture.mjs';

const windows = process.platform === 'win32';
// One attempt plus the bounded Windows retries for sharing violations; other platforms fail at once.
const persistentAttempts = windows ? 8 : 1;
const runId = 'run-20260101T100100000Z-' + '1'.repeat(32);
const gateId = 'gate-' + 'b'.repeat(32);

function write(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-replacement-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), {
    recursive: true, filter: path => !path.endsWith('.test.mjs') && !path.endsWith('.test.cjs'),
  });
  write(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({ ...syntheticSettings, publication: undefined }));
  write(join(root, 'inject.mjs'), renameFaultInjector);
  const run = join(root, 'artifacts/runs', runId);
  write(join(run, 'summary.json'), JSON.stringify({
    schemaVersion: 1, runId, suite: 'smoke', environment: 'qa', application: null, browsers: ['chromium'],
    frameworkVersion: '1.0.0', configurationSchemaVersion: 1, startedAt: '2026-01-01T10:01:00.000Z',
    completedAt: '2026-01-01T10:02:00.000Z', status: 'completed', outcome: 'passed', executionType: 'independent',
  }));
  write(join(run, 'reports/json/results.json'), JSON.stringify({
    config: { metadata: { independentRunId: runId, environment: 'qa' } },
    suites: [{ specs: [{ tests: [{ projectName: 'chromium', status: 'expected', results: [{ status: 'passed', retry: 0, duration: 100 }] }] }] }],
    stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 0, startTime: '2026-01-01T10:01:00.000Z', duration: 100 }, errors: [],
  }));
  for (const kind of ['playwright', 'allure']) write(join(run, 'reports', kind, 'index.html'), runId + ' ' + kind);
  write(join(root, 'artifacts/runs/latest.json'), JSON.stringify({
    schemaVersion: 1, runId, completedAt: '2026-01-01T10:02:00.000Z', completionTick: '1' }));
  saveLegacyGate(root, { runId: gateId });
  const gate = join(root, 'artifacts/quality-gates', gateId);
  const env = validationEnvironment({ ENV: 'qa', REPORT_MODE: 'local' });
  function build(kind = 'run', faults = []) {
    const log = join(root, randomUUID() + '.json');
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'inject.mjs')).href,
      'framework/dashboard/build-dashboard.mjs', kind === 'gate' ? '--gate=' + gateId : '--run=' + runId], {
      cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...env, FAULTS: JSON.stringify(faults), FAULT_LOG: log },
    });
    return { code: result.status, output: result.stdout + result.stderr, renames: existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [] };
  }
  return { root, run, gate, build, output: kind => join(kind === 'gate' ? gate : run, 'dashboard/local') };
}

// Digest of every file in a tree, keyed by relative path.
function digest(root, skip = () => false) {
  const files = {};
  if (!existsSync(root)) return files;
  if (lstatSync(root).isFile()) return { '.': createHash('sha256').update(readFileSync(root)).digest('hex') };
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const relative = path.slice(root.length + 1).replaceAll('\\', '/');
    if (entry.isFile() && !skip(relative)) files[relative] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return files;
}

const evidence = folder => digest(folder, relative => relative.startsWith('dashboard/'));
const staging = output => readdirSync(dirname(output)).filter(name => name.startsWith('.build-'));

function assertDashboard(output) {
  assert.ok(readFileSync(join(output, 'index.html')).length > 0);
  JSON.parse(readFileSync(join(output, 'data/execution-summary.json'), 'utf8'));
}

const attempts = (renames, kind) => renames.filter(entry => entry.startsWith(kind)).length;

if (windows) {
  test('transient sharing failures on first and replacement builds are retried and succeed', async t => {
    const { run, build, output } = fixture(t);
    const before = evidence(run);
    const first = build('run', [{ kind: 'next-output', code: 'EPERM', times: 2 }]);
    assert.equal(first.code, 0, first.output);
    assert.equal(attempts(first.renames, 'next-output'), 3);
    assertDashboard(output());
    const replaced = build('run', [{ kind: 'output-prior', code: 'EBUSY', times: 3 }]);
    assert.equal(replaced.code, 0, replaced.output);
    assert.equal(attempts(replaced.renames, 'output-prior'), 4);
    assertDashboard(output());
    assert.deepEqual(staging(output()), []);
    assert.deepEqual(evidence(run), before);
  });

  test('a transient rollback failure is retried and restores the previous dashboard', async t => {
    const { build, output } = fixture(t);
    assert.equal(build().code, 0);
    const previous = digest(output());
    const result = build('run', [{ kind: 'next-output', code: 'EPERM', times: -1 }, { kind: 'prior-output', code: 'EBUSY', times: 2 }]);
    assert.equal(result.code, 1);
    assert.equal(attempts(result.renames, 'prior-output'), 3);
    assert.deepEqual(digest(output()), previous);
    assert.deepEqual(staging(output()), []);
  });
}

test('a persistent first-build failure is bounded, reported and leaves no partial dashboard', async t => {
  const { run, build, output } = fixture(t);
  const before = evidence(run);
  const failed = build('run', [{ kind: 'next-output', code: 'EPERM', times: -1 }]);
  assert.equal(failed.code, 1);
  assert.match(failed.output, /EPERM/);
  assert.equal(attempts(failed.renames, 'next-output'), persistentAttempts);
  assert.equal(existsSync(output()), false);
  assert.deepEqual(staging(output()), []);
  assert.equal(build().code, 0);
  assertDashboard(output());
  assert.deepEqual(evidence(run), before);
});

test('permanent errors are not retried', async t => {
  const { build, output } = fixture(t);
  const failed = build('run', [{ kind: 'next-output', code: 'ENOSPC', times: -1 }]);
  assert.equal(failed.code, 1);
  assert.equal(attempts(failed.renames, 'next-output'), 1);
  assert.equal(existsSync(output()), false);
});

test('an existing dashboard survives a persistent replacement failure and a successful rollback', async t => {
  const { build, output } = fixture(t);
  assert.equal(build().code, 0);
  const previous = digest(output());
  const blocked = build('run', [{ kind: 'output-prior', code: 'EPERM', times: -1 }]);
  assert.equal(blocked.code, 1);
  assert.equal(attempts(blocked.renames, 'output-prior'), persistentAttempts);
  assert.deepEqual(digest(output()), previous);
  const rolledBack = build('run', [{ kind: 'next-output', code: 'EPERM', times: -1 }]);
  assert.equal(rolledBack.code, 1);
  assert.equal(attempts(rolledBack.renames, 'prior-output'), 1);
  assert.deepEqual(digest(output()), previous);
  assert.deepEqual(staging(output()), []);
});

test('a replaced dashboard that fails validation is rejected and the previous dashboard is restored', async t => {
  const { build, output } = fixture(t);
  assert.equal(build().code, 0);
  const previous = digest(output());
  const result = build('run', [{ kind: 'next-output', corrupt: true, times: 1 }]);
  assert.equal(result.code, 1);
  assert.match(result.output, /replaced dashboard failed validation/);
  assert.deepEqual(result.renames, ['output-prior', 'next-output:corrupt', 'output-rejected', 'prior-output']);
  assert.deepEqual(digest(output()), previous);
  assert.deepEqual(staging(output()), []);
});

for (const kind of ['run', 'gate']) {
  test(`a ${kind} dashboard kept after replacement and rollback both fail is restored and never lost`, async t => {
    const fx = fixture(t);
    const target = fx.output(kind);
    const folder = kind === 'gate' ? fx.gate : fx.run;
    const before = evidence(folder);
    const initial = fx.build(kind);
    assert.equal(initial.code, 0, initial.output);
    const previous = digest(target);
    const both = [{ kind: 'next-output', code: 'EPERM', times: -1 }, { kind: 'prior-output', code: 'EPERM', times: -1 }];
    const failed = fx.build(kind, both);
    assert.equal(failed.code, 1);
    assert.equal(attempts(failed.renames, 'prior-output'), persistentAttempts);
    assert.match(failed.output, /replacement and rollback both failed\. The previous dashboard is kept in .*prior.*restores it automatically/s);
    assert.equal(existsSync(target), false);
    const [kept] = staging(target);
    assert.deepEqual(digest(join(dirname(target), kept, 'prior')), previous);
    // The next build restores the kept dashboard first, so a further replacement failure cannot lose it.
    const again = fx.build(kind, [{ kind: 'next-output', code: 'EPERM', times: -1 }]);
    assert.equal(again.code, 1);
    assert.match(again.output, /Restored the previous dashboard/);
    assert.deepEqual(digest(target), previous);
    assert.deepEqual(staging(target), []);
    const recovered = fx.build(kind);
    assert.equal(recovered.code, 0, recovered.output);
    assertDashboard(target);
    assert.deepEqual(staging(target), []);
    assert.deepEqual(evidence(folder), before);
  });
}

function ownerMarker(directory, pid) {
  mkdirSync(join(directory, '.owner', `owner-${executionOwner.hostIdentity}-${pid}-${randomUUID().replaceAll('-', '')}`), { recursive: true });
}

async function exitedPid() {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
}

test('staging recovery removes only stale derived folders and preserves active, legacy, unexpected and linked ones', async t => {
  const { root, build, output } = fixture(t);
  assert.equal(build().code, 0);
  const target = output();
  const parent = dirname(target);
  const dead = await exitedPid();
  const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => live.kill());
  const copy = name => cpSync(target, join(parent, name, 'prior'), { recursive: true });
  // Stale and recoverable: a dead builder's folder, while a valid live dashboard exists.
  copy('.build-stale');
  mkdirSync(join(parent, '.build-stale', 'next'));
  ownerMarker(join(parent, '.build-stale'), dead);
  // Never touched: an active builder, an earlier-version folder, unexpected content, links and a non-directory.
  copy('.build-active');
  ownerMarker(join(parent, '.build-active'), live.pid);
  copy('.build-legacy');
  copy('.build-unexpected');
  ownerMarker(join(parent, '.build-unexpected'), dead);
  write(join(parent, '.build-unexpected', 'notes.txt'), 'keep');
  const outside = join(root, 'outside');
  write(join(outside, 'keep.txt'), 'outside');
  symlinkSync(outside, join(parent, '.build-junction'), 'junction');
  mkdirSync(join(parent, '.build-linked-prior'));
  ownerMarker(join(parent, '.build-linked-prior'), dead);
  symlinkSync(outside, join(parent, '.build-linked-prior', 'prior'), 'junction');
  write(join(parent, '.build-file'), 'not a folder');
  const preserved = ['.build-active', '.build-legacy', '.build-unexpected', '.build-junction', '.build-linked-prior', '.build-file'];
  const snapshot = Object.fromEntries(preserved.map(name => [name, digest(join(parent, name))]));
  const result = build();
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Kept dashboard staging folders/);
  assert.deepEqual(staging(target).sort(), [...preserved].sort());
  for (const name of preserved) assert.deepEqual(digest(join(parent, name)), snapshot[name], name);
  assert.deepEqual(digest(outside), { 'keep.txt': digest(outside)['keep.txt'] });
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'outside');
  assertDashboard(target);
});

test('concurrent builds of one dashboard are serialized and never leave a partial or lost dashboard', async t => {
  const { root, run, output } = fixture(t);
  const before = evidence(run);
  const env = validationEnvironment({ ENV: 'qa', REPORT_MODE: 'local' });
  const results = await Promise.all(Array.from({ length: 6 }, async () => {
    const child = spawn(process.execPath, ['framework/dashboard/build-dashboard.mjs', '--run=' + runId], { cwd: root, env });
    let text = '';
    child.stdout.on('data', data => { text += data; });
    child.stderr.on('data', data => { text += data; });
    const [code] = await once(child, 'close');
    return { code, text };
  }));
  assert.ok(results.some(result => result.code === 0));
  for (const result of results) {
    // A contender either builds or is refused by the report lock without changing the dashboard.
    if (result.code !== 0) assert.match(result.text, /report|lock|active/i, result.text);
  }
  assertDashboard(output());
  assert.deepEqual(staging(output()), []);
  assert.deepEqual(evidence(run), before);
});
