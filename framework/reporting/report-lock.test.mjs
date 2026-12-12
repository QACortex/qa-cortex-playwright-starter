import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { syntheticSettings, validationEnvironment, writeAllureFixture } from '../security/validation-fixture.mjs';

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
