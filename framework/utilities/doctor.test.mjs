import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { diagnose } from './doctor.mjs';
import executionOwner from '../configuration/execution-owner.cjs';

const secret = 'synthetic-secret-never-show';
const suits = ['smoke', 'sanity', 'regression', 'all'];
const configurationProbePath = fileURLToPath(new URL('./doctor-configuration-probe.cjs', import.meta.url));

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'doctor-validation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    engines: { node: '>=26.13.1 <27' }, devDependencies: { '@playwright/test': '1.65.1', 'allure-commandline': '2.46.2' },
  }));
  writeFileSync(join(root, '.nvmrc'), '26.13.1\n');
  if (!options.missingManifest) {
    mkdirSync(join(root, 'framework'));
    copyFileSync(new URL('../version.json', import.meta.url), join(root, 'framework/version.json'));
  }
  if (!options.missingDependencies) {
    mkdirSync(join(root, 'node_modules/@playwright/test'), { recursive: true });
    writeFileSync(join(root, 'node_modules/@playwright/test/package.json'), '{}');
  }
  if (!options.optionalMissing) {
    mkdirSync(join(root, 'node_modules/allure-commandline/bin'), { recursive: true });
    writeFileSync(join(root, 'node_modules/allure-commandline/bin/allure'), '');
  }
  if (options.badStorage) writeFileSync(join(root, 'artifacts'), 'unusable');
  const discoveryPaths = [];
  const tools = [];
  function run(command, args, childOptions) {
    assert.ok(childOptions.timeout > 0);
    if (command === 'git') {
      tools.push('git');
      if (args[0] === '--version') return { status: 0, stdout: 'git version 2.50.0' };
      assert.equal(childOptions.env.GIT_OPTIONAL_LOCKS, '0');
      return { status: options.noGitMetadata ? 128 : 0, stdout: '', stderr: secret };
    }
    if (command === 'java') {
      tools.push('java');
      return { status: options.optionalMissing ? 1 : 0, stderr: secret };
    }
    if (args[0] === configurationProbePath) {
      assert.deepEqual(args, [configurationProbePath]);
      tools.push('configuration');
      return options.badConfig ? { status: 1, stderr: secret } : { status: 0, output: [null, null, null, JSON.stringify(
        options.unsupportedSchema ? { unsupportedSchema: true } : {
        name: 'Field Records', environment: !options.badEnvironment, applications: 0, schema: 1,
        browsers: options.browsers ?? ['chromium'], headless: true, credentials: options.credentials,
        suites: options.suites ?? suits,
      })] };
    }
    if (args[0] === '-e') {
      tools.push('browser');
      return { status: 0, output: [null, null, null, JSON.stringify({
        version: '1.65.1', browsers: { chromium: true, firefox: !options.missingFirefox, webkit: true },
        headlessChromium: !options.missingShell,
      })] };
    }
    if (args.includes('--list')) {
      const { QA_TEST_SUITE: suite, PLAYWRIGHT_JSON_OUTPUT_FILE: file, QA_TEST_APPLICATION: app } = childOptions.env;
      assert.equal(app, '');
      assert.ok(args.includes('--pass-with-no-tests'));
      tools.push(suite);
      discoveryPaths.push(file);
      if (options.discoveryTimeout === suite) return { status: null, error: { code: 'ETIMEDOUT', message: secret } };
      if (options.discoveryFailure === suite) return { status: 1, stderr: secret };
      writeFileSync(file, JSON.stringify({ errors: [], suites: [{ suites: [
        { specs: [{ tests: options.emptySuite === suite ? [] : [{}, {}] }] },
      ] }] }));
      return { status: 0, stdout: secret };
    }
    assert.ok(args.some(arg => arg.endsWith('--version')), args.join(' '));
    tools.push('npm');
    return { status: 0, stdout: '11.20.0\n' };
  }
  options.prepare?.(root);
  const initial = readdirSync(root, { recursive: true }).sort();
  const result = diagnose({ root, run, version: options.version ?? '26.13.1', discoveryTimeout: 250 });
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.deepEqual(readdirSync(root, { recursive: true }).sort(), initial);
  for (const file of discoveryPaths) assert.equal(existsSync(file), false);
  assert.equal(Object.values(result.totals).reduce((a, b) => a + b, 0), result.rows.length);
  for (const status of ['PASS', 'WARN', 'FAIL', 'SKIP']) {
    assert.equal(result.totals[status], result.rows.filter(row => row.status === status).length);
  }
  assert.equal(result.exitCode, result.totals.FAIL ? 1 : 0);
  return { ...result, tools };
}

const row = (result, name) => result.rows.find(item => item.check === name);

test('configuration subprocess treats paths and environment values as data and reads suites from config', t => {
  const root = mkdtempSync(join(tmpdir(), "doctor probe ' $ "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, 'framework', 'configuration');
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'project.cjs'), `
    exports.settings = { name: process.env.PROBE_NAME,
      execution: { browsers: ['chromium'], suites: { critical: {}, functional: {} } }, browser: { headless: true } };
    exports.configurationSchemaVersion = 1;
    exports.loadLocalEnvironment = () => {};
    exports.resolveEnvironment = () => {};
  `);
  writeFileSync(join(config, 'suite-preflight.cjs'), `
    exports.loadSuitePreflight = () => ({
      validate(suite) {
        if (suite !== 'critical') throw new Error(process.env.PROBE_SECRET);
      },
    });
  `);
  const name = 'Field notes \' "` ${value};';
  const result = spawnSync(process.execPath, [configurationProbePath], {
    cwd: root, encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, PROBE_NAME: name, PROBE_SECRET: secret },
    stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.output[3]), {
    name, browsers: ['chromium'], headless: true, schema: 1, applications: 0,
    environment: true, credentials: [true, false], suites: ['critical', 'functional'],
  });
});

test('healthy single-application consumer needs no examples, Git metadata, local env file or preflight', t => {
  const result = fixture(t, { noGitMetadata: true });
  assert.equal(result.brand, 'Field Records');
  assert.deepEqual(result.totals, { PASS: 17, WARN: 0, FAIL: 0, SKIP: 4 });
  assert.equal(row(result, 'Repository').status, 'SKIP');
  assert.deepEqual(row(result, 'Unfinalised executions'), {
    group: 'Reporting and Storage', status: 'PASS', check: 'Unfinalised executions', detail: 'None found.' });
  for (const suite of suits) assert.match(row(result, suite).detail, /2 test instances/);
});

test('unfinalised executions are classified without changing saved evidence', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { randomUUID } = await import('node:crypto');
  const exited = spawn(process.execPath, ['-e', '']);
  await once(exited, 'exit');
  const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => live.kill());
  const id = (prefix, n) => prefix + n.toString(16).padStart(32, '0');
  const runId = n => 'run-20260101T000000000Z-' + n.toString(16).padStart(32, '0');
  const marker = pid => 'owner-' + executionOwner.hostIdentity + '-' + pid + '-' + randomUUID().replaceAll('-', '');
  const result = fixture(t, { prepare(root) {
    const save = (path, value) => {
      mkdirSync(join(root, 'artifacts', path, '..'), { recursive: true });
      writeFileSync(join(root, 'artifacts', path), JSON.stringify(value));
    };
    save(`runs/${runId(1)}/summary.json`, { status: 'running' });
    mkdirSync(join(root, 'artifacts/.owners/runs', runId(1), marker(exited.pid)), { recursive: true });
    save(`runs/${runId(2)}/summary.json`, { status: 'running' });
    mkdirSync(join(root, 'artifacts/.owners/runs', runId(2), marker(live.pid)), { recursive: true });
    save(`runs/${runId(3)}/summary.json`, { status: 'running' });
    save(`runs/${runId(4)}/summary.json`, { status: 'completed' });
    save(`runs/${runId(5)}/summary.json`, { status: 'interrupted' });
    save(`quality-gates/${id('gate-', 6)}/summary.json`, { status: 'running' });
    save(`quality-gates/${id('gate-', 7)}/allocation.json`, {});
    save(`quality-gates/${id('gate-', 8)}/allocation.json`, {});
    save(`quality-gates/${id('gate-', 8)}/complete.json`, {});
    save(`quality-gates/${id('gate-', 9)}/summary.json`, { status: 'passed' });
  } });
  assert.equal(row(result, 'Unfinalised executions'), undefined);
  assert.equal(row(result, 'Active executions').status, 'PASS');
  assert.match(row(result, 'Active executions').detail, new RegExp(`^1 in progress: ${runId(2)} \\(PID ${live.pid}\\)`));
  const orphaned = row(result, 'Orphaned executions');
  assert.equal(orphaned.status, 'WARN');
  assert.match(orphaned.detail, new RegExp(`^1 found: ${runId(1)} \\(PID ${exited.pid}\\)\\. .*never completed automatically`));
  const unknown = row(result, 'Unverified executions');
  assert.equal(unknown.status, 'WARN');
  assert.match(unknown.detail, /^3 found without a verifiable owner: /);
  for (const expected of [runId(3), id('gate-', 6), id('gate-', 7)]) assert.ok(unknown.detail.includes(expected), expected);
  for (const excluded of [runId(4), runId(5), id('gate-', 8), id('gate-', 9)]) {
    assert.equal(JSON.stringify(result.rows).includes(excluded), false, excluded);
  }
  assert.match(unknown.detail, /docs\/troubleshooting\.md#unfinalised-executions/);
});

test('missing framework metadata and incompatible schema fail and skip discovery', t => {
  const missing = fixture(t, { missingManifest: true });
  assert.equal(row(missing, 'Framework version').status, 'FAIL');
  assert.equal(row(missing, 'Configuration').status, 'SKIP');
  const incompatible = fixture(t, { unsupportedSchema: true });
  assert.equal(row(incompatible, 'Configuration schema').status, 'FAIL');
  assert.equal(row(incompatible, 'Suite discovery').status, 'SKIP');
  assert.equal(incompatible.exitCode, 1);
});

test('unsupported Node and missing dependencies skip dependent checks but retain independent diagnostics', t => {
  for (const options of [{ version: '25.0.0' }, { missingDependencies: true }]) {
    const result = fixture(t, options);
    assert.equal(result.exitCode, 1);
    assert.equal(row(result, 'Configuration').status, 'SKIP');
    assert.equal(row(result, 'Configured browsers').status, 'SKIP');
    assert.equal(row(result, 'Suite discovery').status, 'SKIP');
    assert.ok(result.tools.includes('java'));
    assert.ok(!result.tools.includes('configuration'));
  }
});

test('invalid configuration or environment blocks discovery while other sections continue', t => {
  for (const options of [{ badConfig: true }, { badEnvironment: true }]) {
    const result = fixture(t, options);
    assert.equal(result.exitCode, 1);
    assert.equal(row(result, options.badConfig ? 'Configuration' : 'Selected environment').status, 'FAIL');
    assert.equal(row(result, options.badConfig ? 'Suite discovery' : 'smoke').status, 'SKIP');
    assert.equal(row(result, 'Artifacts').status, 'PASS');
  }
});

test('checks only configured browsers and detects unavailable regular and headless executables', t => {
  const custom = fixture(t, { browsers: ['firefox', 'webkit'], missingFirefox: true });
  assert.equal(row(custom, 'chromium'), undefined);
  assert.equal(row(custom, 'firefox').status, 'FAIL');
  assert.match(row(custom, 'firefox').detail, /install firefox/);
  assert.equal(row(custom, 'webkit').status, 'PASS');
  assert.equal(row(fixture(t, { missingShell: true }), 'chromium').status, 'FAIL');
  assert.equal(row(custom, 'regression').status, 'PASS');
});

test('missing credentials, optional reporting tools and empty suites only warn', t => {
  const result = fixture(t, { credentials: [true, false, false, false], optionalMissing: true, emptySuite: 'smoke' });
  assert.equal(result.exitCode, 0);
  assert.equal(result.totals.WARN, 6);
  assert.equal(row(result, 'sanity credentials').status, 'WARN');
  assert.match(row(result, 'smoke').detail, /0 test instances/);
});

test('discovery errors and timeouts fail without leaking output and later checks still run', t => {
  const result = fixture(t, { discoveryFailure: 'smoke', discoveryTimeout: 'sanity', badStorage: true });
  assert.equal(result.exitCode, 1);
  assert.match(row(result, 'smoke').detail, /Discovery failed/);
  assert.match(row(result, 'sanity').detail, /timed out/);
  assert.equal(row(result, 'all').status, 'PASS');
  assert.equal(row(result, 'Artifacts').status, 'FAIL');
  assert.equal(result.totals.FAIL, 3);
});
