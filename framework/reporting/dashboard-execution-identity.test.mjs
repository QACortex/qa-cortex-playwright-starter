import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
