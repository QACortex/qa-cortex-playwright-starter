import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { saveLegacyGate, syntheticSettings, validationEnvironment, writeAllureFixture } from '../security/validation-fixture.mjs';

const acquire = "const release = require('./framework/configuration/run-selection.cjs').lockArtifacts(null);";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'report-lock-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), { recursive: true });
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config/project.config.ts'), 'module.exports = ' +
    JSON.stringify({ ...syntheticSettings, publication: undefined }));
  const env = validationEnvironment({ ENV: 'qa', REPORT_MODE: 'local' });
  const options = { cwd: root, env, encoding: 'utf8' };
  return {
    root,
    lock: join(root, 'artifacts', '.report-lock'),
    run: (...args) => spawnSync(process.execPath, args, { ...options, timeout: 10_000 }),
    start: (args, overrides = {}) => spawn(process.execPath, args, { ...options, env: { ...env, ...overrides } }),
  };
}

async function until(predicate) {
  for (let attempt = 0; attempt < 250; attempt++) {
    if (predicate()) return;
    await delay(20);
  }
  assert.fail('Timed out waiting for fixture.');
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  child.kill('SIGKILL');
  await exit;
}

test('report locks protect a live owner and serialize recovery after forced termination', async t => {
  const { root, lock, run, start } = fixture(t);
  assert.equal(run('-e', acquire + 'release()').status, 0);
  assert.equal(existsSync(lock), false);
  const ready = join(root, 'owner-ready');
  const hold = acquire + 'require("node:fs").writeFileSync("owner-ready", ""); setInterval(() => {}, 1000)';
  const owner = start(['-e', hold]);
  try {
    await until(() => existsSync(ready));
    const active = run('-e', acquire + 'release()');
    assert.equal(active.status, 1);
    assert.match(active.stderr, new RegExp('locked by active process ' + owner.pid));
  } finally {
    await stop(owner);
  }
  assert.equal(existsSync(lock), true);

  rmSync(ready);
  const first = start(['-e', hold]);
  const second = start(['-e', hold]);
  try {
    await until(() => existsSync(ready));
    await until(() => first.exitCode !== null || second.exitCode !== null);
    assert.equal(first.exitCode ?? second.exitCode, 1);
    assert.equal(first.exitCode === null || second.exitCode === null, true);
    assert.match(run('-e', acquire + 'release()').stderr, /locked by active process/);
  } finally {
    await Promise.all([stop(first), stop(second)]);
  }
  assert.equal(run('-e', acquire + 'release()').status, 0);
  assert.equal(existsSync(lock), false);

  mkdirSync(lock);
  const unverified = run('-e', acquire + 'release()');
  assert.equal(unverified.status, 1);
  assert.match(unverified.stderr, /ownership cannot be verified.*docs\/reporting\.md/);
  assert.equal(existsSync(lock), true);
});

test('T06 foreign or malformed ownership never permits report-lock recovery', t => {
  const { lock, run } = fixture(t);
  assert.equal(run('-e', acquire).status, 0);
  const [owner] = readdirSync(lock);
  let previous = owner;
  for (const invalid of [owner.replace(/^owner-.{64}/, 'owner-' + 'f'.repeat(64)),
    owner.replace(/-\d+-[a-f0-9-]{36}$/, '-9999999999-' + owner.slice(-36)),
    owner.slice(0, -36) + '-'.repeat(36)]) {
    renameSync(join(lock, previous), join(lock, invalid));
    const result = run('-e', acquire + 'release()');
    assert.equal(result.status, 1, invalid);
    assert.match(result.stderr, /ownership cannot be verified/);
    assert.deepEqual(readdirSync(lock), [invalid]);
    previous = invalid;
  }
});

test('T06 gate recovery retains the previous tree on failed promotion and rejects uncommitted or hosted input', async t => {
  const { root, run } = fixture(t);
  const runId = 'gate-' + 'a'.repeat(32);
  const gate = saveLegacyGate(root, { runId });
  const folder = join(root, 'artifacts/quality-gates', runId);
  const output = join(folder, 'dashboard/local');
  const report = join(folder, 'smoke/reports/playwright');
  mkdirSync(report, { recursive: true });
  const index = join(report, 'index.html');
  writeFileSync(index, 'original stage report');
  const command = ['framework/dashboard/build-dashboard.mjs', '--gate=' + runId];
  const first = run(...command);
  assert.equal(first.status, 0, first.stderr);
  const selected = join(output, 'smoke/playwright/index.html');
  const summary = join(output, 'data/execution-summary.json');
  assert.equal(readFileSync(selected, 'utf8'), 'original stage report');
  const saved = readFileSync(summary);
  writeFileSync(index, 'replacement stage report');
  const hook = join(root, 'promotion.cjs');
  writeFileSync(hook, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from.endsWith('next')) throw Object.assign(Error('promotion failed'), { code: 'EPERM' });
      return rename(from, to);
    };
  `);
  assert.equal(run('--require', hook, ...command).status, 1);
  assert.deepEqual(readFileSync(summary), saved);
  assert.equal(readFileSync(selected, 'utf8'), 'original stage report');
  if (process.platform === 'win32') {
    const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$h=[IO.File]::Open($env:LOCK_FILE,'Open','Read','ReadWrite'); try { [Console]::WriteLine('locked'); [Console]::ReadLine() } finally { $h.Dispose() }"],
    { windowsHide: true, env: { ...process.env, LOCK_FILE: selected } });
    const closed = once(holder, 'close');
    try {
      assert.match(String((await Promise.race([once(holder.stdout, 'data'), closed]))[0]), /locked/);
      for (let n = 0; n < 2; n++) {
        const blocked = run(...command);
        assert.equal(blocked.status, 1);
        assert.match(blocked.stderr, /EPERM|EBUSY/);
        assert.equal(readFileSync(selected, 'utf8'), 'original stage report');
      }
    } finally {
      holder.stdin.end('\n');
      await closed;
    }
    // Windows keeps a directory handle open for a process's working directory.
    const reader = spawn(process.execPath, ['-e', "console.log('ready'); process.stdin.resume()"], { cwd: output });
    const stopped = once(reader, 'close');
    try {
      assert.match(String((await Promise.race([once(reader.stdout, 'data'), stopped]))[0]), /ready/);
      const blocked = run(...command);
      assert.equal(blocked.status, 1);
      assert.match(blocked.stderr, /EPERM|EBUSY/);
      assert.deepEqual(readFileSync(summary), saved);
    } finally {
      reader.stdin.end();
      await stopped;
    }
  }
  assert.equal(run(...command).status, 0);
  assert.equal(readFileSync(selected, 'utf8'), 'replacement stage report');
  const overview = JSON.parse(readFileSync(summary)).qualityGate;
  assert.equal(overview.runId, runId);
  assert.equal(overview.stages[0].reports.playwright, './smoke/playwright/');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'summary.json'))), gate);
  writeFileSync(hook, `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, data, ...args) => {
      write(path, path.endsWith('execution-summary.json') && path.includes('smoke') ? '{' : data, ...args);
    };
  `);
  const partial = run('--require', hook, ...command);
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stderr, /Stage dashboard unavailable for smoke/);
  assert.equal(JSON.parse(readFileSync(summary)).qualityGate.stages[0].dashboard, undefined);
  assert.equal(existsSync(selected), false);
  assert.equal(run(...command).status, 0);
  for (const env of [{ GITHUB_ACTIONS: 'true' }, { REPORT_MODE: 'public' }, { QA_CORTEX_HOSTED_REPORT: '1' }]) {
    const result = spawnSync(process.execPath, command, { cwd: root, env: validationEnvironment(env) });
    assert.equal(result.status, 1);
  }
  writeFileSync(join(folder, 'allocation.json'), '{}');
  assert.equal(run(...command).status, 1);
  assert.equal(readFileSync(selected, 'utf8'), 'replacement stage report');
});

test('consecutive Allure generation and dashboard previews keep the published report usable', async t => {
  const { root, lock, run, start } = fixture(t);
  const cli = join(root, 'node_modules', 'allure-commandline');
  const raw = join(root, 'artifacts', 'allure-results');
  const dashboard = join(root, 'artifacts', 'dashboard', 'local');
  for (const directory of [join(cli, 'bin'), raw, dashboard]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(cli, 'package.json'), '{}');
  writeFileSync(join(raw, 'synthetic-result.json'), '{}');
  writeFileSync(join(dashboard, 'index.html'), 'dashboard fixture');
  writeFileSync(join(cli, 'bin', 'allure'), `
const { existsSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const output = process.argv.at(-1);
function generate() { (${writeAllureFixture})(output, process.env.REPORT_FIXTURE ?? 'fresh report'); }
if (process.env.REPORT_FIXTURE === 'hold') {
  writeFileSync('generator-ready', output);
  const deadline = Date.now() + 8000;
  const timer = setInterval(() => {
    if (existsSync('finish-generator')) {
      clearInterval(timer);
    } else if (Date.now() >= deadline) process.exit(1);
  }, 20);
} else generate();
`);
  const command = ['framework/reporting/local-reports.cjs', 'allure-generate'];
  const selected = () => run('-e', `const p = require('./framework/configuration/project.cjs');
    const report = require('./framework/reporting/allure-generations.cjs').resolveReport(p.artifactPath('reports'));
    if (report) console.log(require('node:fs').readFileSync(require('node:path').join(report,'index.html'),'utf8'));`).stdout.trim();
  const interrupted = start(command, { REPORT_FIXTURE: 'hold' });
  const ready = join(root, 'generator-ready');
  try {
    await until(() => existsSync(ready) && readFileSync(ready, 'utf8').length > 0);
    assert.equal(existsSync(lock), true);
    await stop(interrupted);
    assert.equal(selected(), '');
    const recovered = run(...command);
    assert.equal(recovered.status, 0, recovered.stderr);
    // Some hosts terminate descendants as well. Simulate a late write to the
    // destination actually passed to the generator before the interruption.
    writeFileSync(join(readFileSync(ready, 'utf8'), 'index.html'), 'abandoned output');
    assert.match(selected(), /fresh report/);
  } finally {
    await stop(interrupted);
    writeFileSync(join(root, 'finish-generator'), '');
  }
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise((resolve, reject) => reserve.close(error => error ? reject(error) : resolve()));
  for (let iteration = 0; iteration < 2; iteration++) {
    const result = run(...command);
    assert.equal(result.status, 0, result.stderr);
    assert.match(selected(), /fresh report/);
    assert.equal(existsSync(lock), false);
    const preview = start(['framework/dashboard/preview-dashboard.mjs'], { DASHBOARD_PORT: String(port) });
    try {
      let stdout = '';
      preview.stdout.on('data', chunk => { stdout += chunk; });
      await until(() => stdout.includes('Dashboard preview:'));
      assert.match(stdout, new RegExp(`127\\.0\\.0\\.1:${port}/synthetic-project/`));
      assert.equal(existsSync(lock), false);
    } finally {
      await stop(preview);
    }
  }
});
