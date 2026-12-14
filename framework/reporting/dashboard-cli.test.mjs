import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import executionOwner from '../configuration/execution-owner.cjs';
import { reportCliError } from '../dashboard/dashboard-cli.mjs';
import { renameFaultInjector, saveLegacyGate, syntheticSettings, validationEnvironment } from '../security/validation-fixture.mjs';
import { pathToFileURL } from 'node:url';

const runId = n => 'run-20260101T10' + String(n).padStart(2, '0') + '00000Z-' + String(n).repeat(32).slice(0, 32);
const gateId = c => 'gate-' + c.repeat(32);
const finished = runId(1);
const latest = runId(2);
const active = runId(3);
const gate = gateId('a');
const orphanedGate = gateId('b');
const legacyRunningGate = gateId('c');
const unknownRun = runId(9);
const unknownGate = gateId('f');

function write(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

async function exitedPid() {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
}

const marker = pid => `owner-${executionOwner.hostIdentity}-${pid}-${randomUUID().replaceAll('-', '')}`;

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), {
    recursive: true, filter: path => !path.endsWith('.test.mjs') && !path.endsWith('.test.cjs'),
  });
  write(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({ ...syntheticSettings, publication: undefined }));
  const report = id => JSON.stringify({
    config: { metadata: { independentRunId: id, environment: 'qa' } },
    suites: [{ specs: [{ tests: [{ projectName: 'chromium', status: 'expected', results: [{ status: 'passed', retry: 0, duration: 100 }] }] }] }],
    stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 0, startTime: '2026-01-01T10:00:00.000Z', duration: 100 }, errors: [],
  });
  for (const [id, status] of [[finished, 'completed'], [latest, 'completed'], [active, 'running']]) {
    const folder = join(root, 'artifacts/runs', id);
    write(join(folder, 'summary.json'), JSON.stringify({
      schemaVersion: 1, runId: id, suite: 'smoke', environment: 'qa', application: null, browsers: ['chromium'],
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, startedAt: '2026-01-01T10:00:00.000Z',
      completedAt: status === 'running' ? null : '2026-01-01T10:30:00.000Z', status,
      outcome: status === 'running' ? null : 'passed', executionType: 'independent',
    }));
    write(join(folder, 'reports/json/results.json'), report(id));
    for (const kind of ['playwright', 'allure']) write(join(folder, 'reports', kind, 'index.html'), id + ' ' + kind);
  }
  write(join(root, 'artifacts/runs/latest.json'), JSON.stringify({
    schemaVersion: 1, runId: latest, completedAt: '2026-01-01T10:30:00.000Z', completionTick: '1' }));
  const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => live.kill());
  mkdirSync(join(root, 'artifacts/.owners/runs', active, marker(live.pid)), { recursive: true });
  // A finalised gate without a dashboard, a gate whose process was killed and a running gate from an earlier version.
  saveLegacyGate(root, { runId: gate });
  write(join(root, 'artifacts/quality-gates', orphanedGate, 'allocation.json'), '{}');
  write(join(root, 'artifacts/quality-gates', orphanedGate, 'summary.json'), '{"status":"running"}');
  mkdirSync(join(root, 'artifacts/.owners/quality-gates', orphanedGate, marker(await exitedPid())), { recursive: true });
  saveLegacyGate(root, { runId: legacyRunningGate, status: 'running' });
  write(join(root, 'legacy/results.json'), report(finished));
  const env = validationEnvironment({ ENV: 'qa', REPORT_MODE: 'local' });
  write(join(root, 'inject.mjs'), renameFaultInjector);
  const build = (...args) => faulty([], ...args);
  // Runs the build with deterministic rename faults from the shared injector.
  function faulty(faults, ...args) {
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'inject.mjs')).href,
      'framework/dashboard/build-dashboard.mjs', ...args], {
      cwd: root, env: { ...env, FAULTS: JSON.stringify(faults), FAULT_LOG: join(root, 'faults.log') }, encoding: 'utf8', timeout: 60_000 });
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  }
  const previews = [];
  t.after(() => previews.forEach(child => child.kill()));
  async function preview(...args) {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    const child = spawn(process.execPath, ['framework/dashboard/preview-dashboard.mjs', ...args], {
      cwd: root, env: { ...env, DASHBOARD_PORT: String(port) } });
    previews.push(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const closed = once(child, 'close');
    const listening = new Promise(resolve => child.stdout.on('data', () => { if (stdout.includes('Dashboard preview: ')) resolve(); }));
    const outcome = await Promise.race([listening.then(() => 'listening'), closed.then(([code]) => code)]);
    if (outcome !== 'listening') return { code: outcome, stdout, stderr };
    const base = stdout.match(/Dashboard preview: (\S+)/)[1];
    const summary = await (await fetch(base + 'data/execution-summary.json')).json();
    child.kill();
    await closed;
    return { code: 'listening', summary, stdout, stderr };
  }
  const tree = () => digest(join(root, 'artifacts'));
  return { root, build, faulty, preview, tree };
}

function digest(root) {
  const files = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    files[path.slice(root.length + 1)] = entry.isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : 'dir';
  }
  return files;
}

// An expected CLI error: exit code 1, one concise message, no stack trace and no change to saved artifacts.
function assertRefused(fx, result, message, before) {
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /^\s+at /m, result.stderr);
  assert.doesNotMatch(result.stderr, /Error:|node:internal/, result.stderr);
  if (message instanceof RegExp) assert.match(result.stderr.trim(), message);
  else assert.equal(result.stderr.trim(), message);
  assert.equal(result.stdout.includes('Generated'), false);
  if (before) assert.deepEqual(fx.tree(), before);
}

test('build selections: --run, no argument, --gate, positional gate and legacy JSON report', async t => {
  const fx = await fixture(t);
  const legacy = join(fx.root, 'artifacts/dashboard');
  const run = fx.build('--run=' + finished);
  assert.equal(run.code, 0, run.stderr);
  assert.ok(existsSync(join(fx.root, 'artifacts/runs', finished, 'dashboard/local/index.html')));
  const defaults = fx.build();
  assert.equal(defaults.code, 0, defaults.stderr);
  assert.ok(existsSync(join(fx.root, 'artifacts/runs', latest, 'dashboard/local/index.html')));
  for (const args of [['--gate=' + gate], [gate], ['--', gate]]) {
    const result = fx.build(...args);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Recovered local gate dashboard at .*${gate}.*\\nOpen it with: npm run dashboard -- --gate=${gate}\\n$`));
    const view = JSON.parse(readFileSync(join(fx.root, 'artifacts/quality-gates', gate, 'dashboard/local/data/execution-summary.json')));
    assert.equal(view.qualityGate.runId, gate);
    // A gate ID is never treated as a report path, so no shared legacy dashboard is produced.
    assert.equal(existsSync(legacy), false);
  }
  const report = fx.build('legacy/results.json');
  assert.equal(report.code, 0, report.stderr);
  assert.ok(existsSync(join(legacy, 'local/index.html')));
});

test('preview selections: default, --run, positional gate and --gate serve the selected dashboard', async t => {
  const fx = await fixture(t);
  assert.equal(fx.build('--run=' + finished).code, 0);
  assert.equal(fx.build().code, 0);
  assert.equal(fx.build('--gate=' + gate).code, 0);
  const defaults = await fx.preview();
  assert.equal(defaults.code, 'listening', defaults.stderr);
  assert.equal(defaults.summary.executionIdentity.runId, latest);
  const run = await fx.preview('--run=' + finished);
  assert.equal(run.code, 'listening', run.stderr);
  assert.equal(run.summary.executionIdentity.runId, finished);
  for (const args of [[gate], ['--gate=' + gate]]) {
    const result = await fx.preview(...args);
    assert.equal(result.code, 'listening', result.stderr);
    assert.equal(result.summary.qualityGate.runId, gate);
  }
});

test('malformed, missing, duplicate, conflicting and unsupported arguments are refused without side effects', async t => {
  const fx = await fixture(t);
  const before = fx.tree();
  const cases = [
    [['--run=run-1'], 'Malformed run ID "run-1". Expected run-<UTC timestamp>-<32 hexadecimal characters>.'],
    [['--gate=gate-xyz'], 'Malformed gate ID "gate-xyz". Expected gate- followed by 32 lowercase hexadecimal characters.'],
    [['GATE-' + 'A'.repeat(32)], `Malformed gate ID "GATE-${'A'.repeat(32)}". Expected gate- followed by 32 lowercase hexadecimal characters.`],
    [['--gate=../../outside'], 'Malformed gate ID "../../outside". Expected gate- followed by 32 lowercase hexadecimal characters.'],
    [['--run=../runs/' + finished], `Malformed run ID "../runs/${finished}". Expected run-<UTC timestamp>-<32 hexadecimal characters>.`],
    [['--run'], 'Missing value for --run. Use --run=<run-id>.'],
    [['--gate'], 'Missing value for --gate. Use --gate=<gate-id>.'],
    [['--gate='], 'Missing value for --gate. Use --gate=<gate-id>.'],
    [['--run=' + finished, '--run=' + latest], 'Specify --run only once.'],
    [['--gate=' + gate, '--gate=' + gate], 'Specify --gate only once.'],
    [['--run=' + finished, '--gate=' + gate], 'Select either --run=<run-id> or --gate=<gate-id>, not both.'],
    [['--gate=' + gate, gate], /^Select only one execution( or JSON report)?\. Use --run=<run-id>, --gate=<gate-id> or <gate-id>\.$/],
    [[gate, orphanedGate], /^Select only one execution/],
    [['--foo'], 'Unsupported option "--foo". Use --run=<run-id>, --gate=<gate-id> or <gate-id>.'],
    [['-g'], 'Unsupported option "-g". Use --run=<run-id>, --gate=<gate-id> or <gate-id>.'],
    [[finished], `Use --run=${finished} to select an independent run.`],
  ];
  for (const [args, message] of cases) {
    assertRefused(fx, fx.build(...args), message, before);
    assertRefused(fx, await fx.preview(...args), message, before);
  }
  assertRefused(fx, fx.build('--run=' + finished, 'legacy/results.json'), /^Select only one execution or JSON report\./, before);
  assertRefused(fx, fx.build('--open'), 'Unsupported option "--open". Use --run=<run-id>, --gate=<gate-id> or <gate-id>.', before);
  assertRefused(fx, fx.build('missing/results.json'), 'JSON report not found: missing/results.json.', before);
  assertRefused(fx, fx.build('legacy'), 'JSON report not found: legacy.', before);
  assertRefused(fx, await fx.preview('legacy/results.json'),
    'Unsupported argument "legacy/results.json". Use --run=<run-id>, --gate=<gate-id> or <gate-id>.', before);
  assert.equal(existsSync(join(fx.root, 'artifacts/dashboard')), false);
});

test('unknown, active, orphaned and owner-unknown executions are refused with matching guidance', async t => {
  const fx = await fixture(t);
  const before = fx.tree();
  const guide = 'See docs/troubleshooting.md#unfinalised-executions.';
  const cases = [
    [['--run=' + unknownRun], `Unknown run ${unknownRun}. No saved independent run has this ID in artifacts/runs. Check the ID.`],
    [['--gate=' + unknownGate], `Unknown gate ${unknownGate}. No saved quality gate has this ID in artifacts/quality-gates. Check the ID.`],
    [[unknownGate], `Unknown gate ${unknownGate}. No saved quality gate has this ID in artifacts/quality-gates. Check the ID.`],
    [['--run=' + active], new RegExp(`^Run ${active} is still running \\(PID \\d+\\)\\. Wait for it to finish, then retry\\.$`)],
    [['--gate=' + orphanedGate], new RegExp(`^Gate ${orphanedGate} did not finalize: its process \\(PID \\d+\\) stopped before saving a final record\\. ` +
      `It cannot be rebuilt or reported\\. Run npm run doctor for details\\. ${guide.replaceAll('.', '\\.')}$`)],
    [[legacyRunningGate], new RegExp(`^Gate ${legacyRunningGate} did not finalize and its owner cannot be verified, .*Confirm no QA Cortex process still uses it\\. ${guide.replaceAll('.', '\\.')}$`)],
  ];
  for (const [args, message] of cases) {
    for (const result of [fx.build(...args), await fx.preview(...args)]) {
      assertRefused(fx, result, message, before);
      // Rebuilding is recommended only for finalised executions.
      assert.doesNotMatch(result.stderr, /build-dashboard\.mjs/);
    }
  }
});

test('a finalised gate without a dashboard prints exact commands that recover it', async t => {
  const fx = await fixture(t);
  const missing = await fx.preview('--gate=' + gate);
  assertRefused(fx, missing, `The local dashboard for gate ${gate} has not been generated. Rebuild the dashboard, then open it:\n` +
    `  node framework/dashboard/build-dashboard.mjs --gate=${gate}\n  npm run dashboard -- --gate=${gate}`);
  const [buildCommand, previewCommand] = missing.stderr.split('\n').filter(line => line.startsWith('  ')).map(line => line.trim());
  // Run the printed build command exactly. The npm script is the preview with --open, which only launches a browser.
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(packageJson.scripts.dashboard, 'node framework/dashboard/preview-dashboard.mjs --open');
  const [node, script, ...buildArgs] = buildCommand.split(' ');
  assert.equal(node, 'node');
  const rebuilt = fx.build(...buildArgs);
  assert.equal(script, 'framework/dashboard/build-dashboard.mjs');
  assert.equal(rebuilt.code, 0, rebuilt.stderr);
  const previewArgs = previewCommand.replace('npm run dashboard -- ', '').split(' ');
  const served = await fx.preview(...previewArgs);
  assert.equal(served.code, 'listening', served.stderr);
  assert.equal(served.summary.qualityGate.runId, gate);
});

test('generation, replacement and rollback failures name the cause, the kept dashboard and exact retry commands', async t => {
  const fx = await fixture(t);
  const retry = (kind, id) => `Retry when the cause is resolved. Rebuild the dashboard, then open it:\n` +
    `  node framework/dashboard/build-dashboard.mjs --${kind}=${id}\n  npm run dashboard -- --${kind}=${id}`;
  const first = fx.faulty([{ kind: 'next-output', code: 'ENOSPC', times: -1 }], '--run=' + finished);
  assertRefused(fx, first, `Dashboard for run ${finished} was not generated: ENOSPC: injected rename failure\n` + retry('run', finished));
  assert.equal(existsSync(join(fx.root, 'artifacts/runs', finished, 'dashboard/local')), false);
  assert.equal(fx.build('--gate=' + gate).code, 0);
  const output = join(fx.root, 'artifacts/quality-gates', gate, 'dashboard/local');
  const previous = digest(output);
  const both = fx.faulty([{ kind: 'next-output', code: 'ENOSPC', times: -1 }, { kind: 'prior-output', code: 'ENOSPC', times: -1 }], gate);
  assert.equal(both.code, 1);
  assert.doesNotMatch(both.stderr, /^\s+at /m);
  const kept = both.stderr.match(/The previous dashboard is kept in (\S+prior)\./)?.[1];
  assert.ok(kept, both.stderr);
  assert.deepEqual(digest(kept), previous);
  assert.ok(both.stderr.trim().endsWith(`Dashboard for gate ${gate} was not generated: ENOSPC: injected rename failure\n` + retry('gate', gate)), both.stderr);
  // Running the printed command restores the kept dashboard and builds a fresh one.
  const recovered = fx.build('--gate=' + gate);
  assert.equal(recovered.code, 0, recovered.stderr);
  assert.ok(existsSync(join(output, 'index.html')));
});

test('expected errors print only their message while programming errors keep their stack', t => {
  const errors = [];
  t.mock.method(console, 'error', value => errors.push(value));
  const exitCode = process.exitCode;
  t.after(() => { process.exitCode = exitCode; });
  reportCliError(new Error('Plain validation failure.'));
  reportCliError(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }));
  const bug = new TypeError('Cannot read properties of undefined');
  reportCliError(bug);
  reportCliError(new SyntaxError('Unexpected token'));
  assert.deepEqual(errors, ['Plain validation failure.', 'EPERM: operation not permitted', bug, 'Invalid report metadata JSON.']);
  assert.equal(process.exitCode, 1);
});
