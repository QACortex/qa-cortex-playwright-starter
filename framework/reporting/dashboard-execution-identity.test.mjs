import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { syntheticSettings, validationEnvironment } from '../security/validation-fixture.mjs';

const prefix = '/synthetic-project/';
const dataPath = 'data/execution-summary.json';
const time = n => new Date(Date.UTC(2026, 0, 1, 10, n)).toISOString();

function write(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = validationEnvironment({ ENV: 'qa' });
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), { recursive: true });
  write(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({ ...syntheticSettings, publication: undefined }));

  function execution(n, suite, outcome, sourceRunId) {
    const id = 'run-20260101T100' + n + '00000Z-' + String(n).padStart(32, '0');
    const folder = join(root, 'artifacts', 'runs', id);
    const completedAt = time(n + 1);
    const failed = outcome === 'failed';
    write(join(folder, 'summary.json'), JSON.stringify({
      schemaVersion: 1, runId: id, suite, environment: 'qa', application: null, browsers: ['chromium'],
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, startedAt: time(n), completedAt,
      status: 'completed', outcome, executionType: sourceRunId ? 'failed-test-rerun' : 'independent',
      ...(sourceRunId && { sourceRunId }),
    }));
    write(join(folder, 'reports/json/results.json'), JSON.stringify({
      config: { metadata: { independentRunId: id, environment: 'qa' } },
      suites: [{ specs: [{ tests: [{ projectName: 'chromium', status: failed ? 'unexpected' : 'expected',
        results: [{ status: outcome, retry: 0, duration: 100 }] }] }] }],
      stats: { expected: failed ? 0 : 1, unexpected: failed ? 1 : 0, skipped: 0, flaky: 0,
        startTime: time(n), duration: 100 },
      errors: [],
    }));
    for (const kind of ['playwright', 'allure']) write(join(folder, 'reports', kind, 'index.html'), id + ' ' + kind);
    return { id, folder, completedAt, startedAt: time(n) };
  }

  const original = execution(1, 'smoke', 'failed');
  const rerun = execution(2, 'smoke', 'passed', original.id);
  const latest = execution(3, 'sanity', 'passed');
  write(join(root, 'artifacts/runs/latest.json'), JSON.stringify({
    schemaVersion: 1, runId: latest.id, completedAt: latest.completedAt, completionTick: '1',
  }));
  function build(mode, id) {
    return spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs', ...(id ? ['--run=' + id] : [])], {
      cwd: root, env: { ...env, REPORT_MODE: mode }, encoding: 'utf8', timeout: 15000,
    });
  }
  return { root, env, original, rerun, latest, build };
}

function render(directory, summary) {
  const markup = readFileSync(join(directory, 'index.html'), 'utf8');
  const elements = new Map();
  function node() {
    return {
      dataset: {}, children: [], add() {}, setAttribute() {},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children.length = 0; },
      createTHead: node, createTBody: node, insertRow: node, insertCell: node,
    };
  }
  for (const [, id, attributes, text] of markup.matchAll(/\bid="([^"]+)"([^>]*?)>([^<]*)/g)) {
    elements.set(id, { ...node(), hidden: /\bhidden\b/.test(attributes), textContent: text });
  }
  let initializing = true;
  runInNewContext(readFileSync(join(directory, 'assets/dashboard.js'), 'utf8') + '\nrender(summary);', {
    summary,
    document: {
      getElementById(id) {
        if (id === 'theme') return null;
        if (id === 'execution-status' && initializing) { initializing = false; return null; }
        return elements.get(id);
      },
      documentElement: { dataset: {} }, querySelectorAll: () => [], createElement: node,
    },
    Option: function (text, value) { this.textContent = text; this.value = value; },
  });
  return elements;
}

test('explicit rerun builds private overviews and reports from its own execution', t => {
  const { original, rerun, latest, build } = fixture(t);
  for (const mode of ['local', 'internal']) {
    const result = build(mode, rerun.id);
    assert.equal(result.status, 0, result.stderr);
    const directory = join(rerun.folder, 'dashboard', mode);
    const data = JSON.parse(readFileSync(join(directory, dataPath), 'utf8'));
    assert.deepEqual(data.executionIdentity, { runId: rerun.id, rerun: true, sourceRunId: original.id });
    assert.equal(data.suite, 'smoke');
    assert.equal(data.startedAt, rerun.startedAt);
    assert.equal(data.statistics.passed, 1);
    for (const kind of ['playwright', 'allure']) {
      assert.equal(data.reports[kind], true);
      assert.equal(readFileSync(join(directory, kind, 'index.html'), 'utf8'), rerun.id + ' ' + kind);
    }
    const elements = render(directory, data);
    assert.equal(elements.get('overview-title').textContent, 'Selected execution');
    assert.equal(elements.get('suite').textContent, 'Smoke');
    assert.equal(elements.get('started-at').textContent, '1 Jan 2026, 10:02');
    assert.equal(elements.get('execution-run').hidden, false);
    assert.equal(elements.get('execution-run-short').textContent, 'run-…' + rerun.id.slice(-12));
    assert.equal(elements.get('execution-run-full').textContent, rerun.id);
    assert.equal(elements.get('execution-rerun').hidden, false);
    assert.equal(elements.get('execution-rerun').textContent, 'Failed-test rerun');
    assert.equal(elements.get('execution-source').hidden, false);
    assert.equal(elements.get('execution-source-short').textContent, 'run-…' + original.id.slice(-12));
    assert.equal(elements.get('execution-source-full').textContent, original.id);
    const legacy = render(directory, { ...data, executionIdentity: undefined });
    assert.equal(legacy.get('execution-run').hidden, true);
    assert.equal(legacy.get('execution-rerun').hidden, true);
    assert.equal(legacy.get('execution-source').hidden, true);
    const missingSource = render(directory, { ...data, executionIdentity: { runId: rerun.id, rerun: true } });
    assert.equal(missingSource.get('execution-rerun').hidden, false);
    assert.equal(missingSource.get('execution-source').hidden, true);
    const publicView = render(directory, { ...data, mode: 'public' });
    assert.equal(publicView.get('execution-run').hidden, true);
    assert.equal(publicView.get('execution-source').hidden, true);
  }

  assert.equal(build('local').status, 0);
  const directory = join(latest.folder, 'dashboard/local');
  const normal = JSON.parse(readFileSync(join(directory, dataPath), 'utf8'));
  assert.deepEqual(normal.executionIdentity, { runId: latest.id });
  const elements = render(directory, normal);
  assert.equal(elements.get('execution-run').hidden, false);
  assert.equal(elements.get('execution-rerun').hidden, true);
  assert.equal(elements.get('execution-source').hidden, true);
  assert.match(build('public', rerun.id).stderr, /requires a matching authorized hosted execution/);
});

test('restarting preview on the same port changes the selected execution after the old server stops', async t => {
  const probe = createServer((_request, response) => response.end('ok')).listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  const origin = 'http://127.0.0.1:' + port;
  try {
    await (await fetch(origin, { signal: AbortSignal.timeout(3000) })).text();
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.cause?.code)) {
      t.skip('Loopback connections are blocked by sandbox permissions.');
      return;
    }
    throw error;
  } finally {
    probe.closeAllConnections();
    await new Promise(resolve => probe.close(resolve));
  }

  const { root, env, original, rerun, build } = fixture(t);
  assert.equal(build('local', original.id).status, 0);
  assert.equal(build('local', rerun.id).status, 0);
  const children = [];
  function preview(id) {
    const child = spawn(process.execPath, ['framework/dashboard/preview-dashboard.mjs', '--run=' + id], {
      cwd: root, env: { ...env, REPORT_MODE: 'local', DASHBOARD_PORT: String(port) },
    });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    const closed = once(child, 'close').then(([code]) => ({ code, errors }));
    const stop = async () => { child.kill(); await closed; };
    children.push(stop);
    return { child, closed, stop };
  }
  const readIdentity = async () => {
    const response = await fetch(origin + prefix + dataPath, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    return (await response.json()).executionIdentity;
  };
  try {
    const before = preview(original.id);
    await once(before.child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.deepEqual(await readIdentity(), { runId: original.id });
    const collision = await preview(rerun.id).closed;
    assert.equal(collision.code, 1);
    assert.match(collision.errors, /EADDRINUSE/);
    assert.deepEqual(await readIdentity(), { runId: original.id });
    await before.stop();

    const after = preview(rerun.id);
    await once(after.child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.deepEqual(await readIdentity(), { runId: rerun.id, rerun: true, sourceRunId: original.id });
  } finally {
    await Promise.all(children.map(stop => stop()));
  }
});

test('dashboard command prepares Allure for the selected execution and opens the preview without Git', async t => {
  const { root, env, original, rerun, latest } = fixture(t);
  assert.equal(existsSync(join(root, '.git')), false);
  const cli = join(root, 'node_modules/allure-commandline');
  const generated = join(root, 'generator-calls');
  write(join(cli, 'package.json'), '{}');
  write(join(cli, 'bin/allure'), `
const { appendFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
appendFileSync('generator-calls', process.argv[3] + '\\n');
if (process.env.FAIL_GENERATION) process.exit(3);
writeFileSync(join(process.argv.at(-1), 'index.html'), 'generated Allure');
`);
  write(join(rerun.folder, 'allure-results/example-result.json'), '{}');
  write(join(original.folder, 'allure-results/example-result.json'), '{}');
  rmSync(join(rerun.folder, 'reports/allure'), { recursive: true });
  rmSync(join(original.folder, 'reports/allure'), { recursive: true });
  rmSync(join(latest.folder, 'reports/allure'), { recursive: true });

  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const url = 'http://127.0.0.1:' + port + prefix;
  const interceptBrowser = 'data:text/javascript,' + encodeURIComponent(`
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
childProcess.spawn = (_command, args) => {
  console.log('Browser requested: ' + args.at(-1));
  return Object.assign(new EventEmitter(), { unref() {} });
};
syncBuiltinESMExports();
`);
  const command = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts.dashboard;
  const [, ...args] = command.split(' ');
  async function open(execution, fail = false) {
    const child = spawn(process.execPath, ['--import', interceptBrowser, ...args,
      ...(execution ? ['--run=' + execution.id] : [])], {
      cwd: root, env: { ...env, PATH: '', DASHBOARD_PORT: String(port), ...(fail && { FAIL_GENERATION: '1' }) },
    });
    const closed = once(child, 'close');
    let output = '';
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    try {
      for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
        output += chunk;
        if (output.includes('Browser requested: ' + url)) break;
      }
      assert.ok(output.includes('Dashboard preview: ' + url), errors);
      assert.ok(output.includes('Browser requested: ' + url), output);
      const folder = join((execution ?? latest).folder, 'dashboard/local');
      const summary = JSON.parse(readFileSync(join(folder, dataPath), 'utf8'));
      assert.equal(summary.executionIdentity.runId, (execution ?? latest).id);
      assert.equal(summary.reports.playwright, true);
      return { summary, folder, errors };
    } finally {
      child.kill();
      await closed;
    }
  }

  const first = await open(rerun);
  assert.equal(first.summary.reports.allure, true);
  assert.equal(readFileSync(join(first.folder, 'allure/index.html'), 'utf8'), 'generated Allure');
  assert.equal((await open(rerun)).summary.reports.allure, true);
  assert.equal((await open()).summary.reports.allure, false);
  assert.deepEqual(readFileSync(generated, 'utf8').trim().split('\n'), [join(rerun.folder, 'allure-results')]);
  const failed = await open(original, true);
  assert.match(failed.errors, /Allure generation exited with code 3/);
  assert.equal(failed.summary.reports.allure, false);
});
