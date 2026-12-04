import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';

const startedAt = '2026-01-01T00:00:00.000Z';
const stamp = seconds => new Date(Date.parse(startedAt) + seconds * 1000).toISOString();
const idFor = n => 'run-20260101T000000000Z-' + n.toString(16).padStart(32, '0');
const gateId = 'gate-' + 'a'.repeat(32);
const prefix = '/synthetic-project/';
const gateURL = '_executions/gate/' + gateId + '/';
const runURL = id => '_executions/independent/' + id + '/';
const write = (file, data) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); };
const json = (file, data) => write(file, JSON.stringify(data));

function fixture(t) {
  const previews = [];
  // Stop child processes before the synthetic fixture removes their working
  // directory. Windows holds that directory open while a preview is running.
  t.after(async () => {
    for (const { child } of previews) child.kill();
    await Promise.all(previews.map(({ closed }) => closed));
  });
  const { root, load } = syntheticProject({ publication: undefined });
  const env = { ...process.env, GITHUB_ACTIONS: '', ENV: 'qa', GITHUB_RUN_ID: '', GITHUB_SHA: '' };
  function run(n, options = {}) {
    const id = idFor(n);
    const folder = join(root, 'artifacts/runs', id);
    const summary = {
      schemaVersion: 1, runId: id, suite: 'regression', environment: 'qa', application: null, browsers: ['chromium'],
      frameworkVersion: '1.0.0', configurationSchemaVersion: 1, repeatEach: 1, selectionScope: 'suite',
      startedAt, completedAt: stamp(10 + n), status: 'completed', outcome: 'passed', executionType: 'independent', ...options,
    };
    json(join(folder, 'summary.json'), summary);
    const { environment, application, browsers: [browser] } = summary;
    const report = {
      config: { workers: 1, forbidOnly: true, metadata: { independentRunId: id, environment, application },
        projects: [{ name: browser, retries: 0, repeatEach: 1 }], filteredProjects: [{ name: browser }] },
      suites: [{ title: 'case.spec.ts', specs: [{ title: 'Synthetic case', file: 'case.spec.ts', tests: [
        { projectName: browser, status: 'expected', expectedStatus: 'passed',
          results: [{ status: 'passed', retry: 0, duration: 100, startTime: stamp(1) }] },
      ] }] }],
      stats: { startTime: stamp(1), duration: 500, expected: 1, unexpected: 0, flaky: 0, skipped: 0 }, errors: [],
    };
    const jsonPath = join(folder, 'reports/json/results.json');
    json(jsonPath, report);
    write(join(folder, 'reports/playwright/index.html'), '<p>Synthetic native report</p>');
    write(join(folder, 'test-results/download.pdf'), '%PDF-Synthetic');
    return { id, folder, jsonPath, summary };
  }
  function build(mode, args = []) {
    const result = spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs', ...args], {
      cwd: root, env: { ...env, REPORT_MODE: mode }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  function gate(mode) {
    const folder = join(root, 'artifacts/quality-gates', gateId);
    json(join(folder, 'summary.json'), {
      schemaVersion: 1, runId: gateId, strategy: 'release', environment: 'qa', startedAt, endedAt: stamp(9),
      durationMs: 9000, status: 'blocked', policy: { failOnFlaky: true, failOnSkipped: true },
      sequence: ['smoke', 'sanity', 'regression'], stages: [
        { suite: 'smoke', status: 'passed', startedAt, endedAt: stamp(2), durationMs: 2000,
          planned: 1, executed: 1, counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 } },
        { suite: 'sanity', status: 'blocked', startedAt: stamp(2), endedAt: stamp(3) },
        { suite: 'regression', status: 'not-executed' },
      ],
    });
    write(join(folder, 'dashboard', mode, 'index.html'), '<p>Synthetic gate dashboard</p>');
  }
  return { root, env, load, run, build, gate, previews };
}

async function preview(fixture, mode, args = [], env = {}) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['framework/dashboard/preview-dashboard.mjs', ...args], {
    cwd: fixture.root, env: { ...fixture.env, REPORT_MODE: mode, DASHBOARD_PORT: String(port), ...env },
  });
  const closed = once(child, 'close');
  fixture.previews.push({ child, closed });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  await Promise.race([
    once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) }),
    closed.then(() => { throw new Error('Preview exited before listening. ' + errors); }),
  ]);
  const origin = 'http://127.0.0.1:' + port;
  return {
    get: path => fetch(origin + prefix + path, { signal: AbortSignal.timeout(5000) }),
    raw: path => new Promise((resolve, reject) => {
      const request = httpRequest(origin, { path: prefix + path }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    }),
  };
}

test('Local history filters before limits, keeps groups and gates separate, and serves same-mode previous assets read-only', async t => {
  const instance = fixture(t);
  const earlier = instance.run(1, { suite: 'smoke', environment: 'uat' });
  const current = instance.run(2);
  for (let n = 3; n < 10; n++) instance.run(n, { frameworkVersion: n === 9 ? '2.0.0' : '1.0.0' });
  instance.run(10, { application: 'notes', browsers: ['firefox'] });
  const cleaned = instance.run(11, { selectionScope: undefined });
  rmSync(cleaned.jsonPath);
  instance.build('local', ['--run=' + earlier.id]);
  instance.build('local', ['--run=' + current.id]);
  instance.gate('local');
  const prior = join(earlier.folder, 'dashboard/local');
  const outside = join(instance.root, 'outside');
  write(join(outside, 'index.html'), 'Unrelated fixture');
  symlinkSync(outside, join(prior, 'unsafe'), 'junction');
  const files = [earlier.jsonPath, current.jsonPath, join(prior, 'index.html'), join(prior, 'artifacts/test-results/download.pdf')];
  const hashes = () => files.map(file => createHash('sha256').update(readFileSync(file)).digest('hex'));
  const before = hashes();
  const server = await preview(instance, 'local', ['--run=' + current.id]);
  const overview = await (await server.get('')).text();
  assert.match(overview, /aria-current="page" href="\.\/index\.html">Execution Overview/);
  assert.match(overview, /id="overview"/);
  assert.match(overview, /href="\.\/history\.html">Execution History/);
  const history = await (await server.get('history.html')).text();
  assert.match(history, /aria-current="page" href="\.\/history\.html"/);
  assert.match(history, /History requires the Local or explicitly selected Internal loopback preview/);
  const options = (await (await server.get('history-data.json?options=1')).json()).options;
  assert.deepEqual(options.suites, ['regression', 'smoke']);
  assert.deepEqual(options.environments, ['qa', 'uat']);
  assert.deepEqual(options.browsers, ['chromium', 'firefox']);
  assert.deepEqual(options.applications, [null, 'notes']);

  const older = await (await server.get('history-data.json?kind=independent&suite=smoke&environment=uat&limit=5')).json();
  assert.deepEqual(older.records.map(record => record.id), [earlier.id]);
  assert.equal(older.records[0].dashboardHref, prefix + runURL(earlier.id));
  const ranged = await (await server.get('history-data.json?kind=independent&suite=regression&application=all&browsers=chromium&limit=5')).json();
  assert.equal(ranged.records.length, 5);
  assert.equal(ranged.totals.independent.matchingExecutions, 9);
  assert.equal(ranged.records[0].id, cleaned.id);
  assert.equal(ranged.records[0].counts, null);
  assert.equal(ranged.records[0].dashboardHref, null);
  assert.equal(ranged.groups[0].series.at(-1).breakBefore, 'execution-settings-changed');
  assert.equal(ranged.groups[0].series.at(-1).averagePassRate, 1);
  assert.equal((await (await server.get('history-data.json?application=notes&browsers=firefox')).json()).records[0].selection.application, 'notes');
  const gates = await (await server.get('history-data.json?kind=gate&strategy=release')).json();
  assert.equal(gates.totals.gate.matchingExecutions, 1);
  assert.deepEqual(gates.records[0].stages.map(stage => stage.status), ['passed', 'blocked', 'not-executed']);
  assert.equal(gates.records[0].dashboardHref, prefix + gateURL);
  assert.equal((await server.get(gateURL)).status, 200);

  for (const path of [runURL(earlier.id), runURL(earlier.id) + 'history.html', runURL(earlier.id) + 'assets/dashboard.js',
    runURL(earlier.id) + 'playwright/index.html', runURL(earlier.id) + 'artifacts/test-results/download.pdf']) {
    assert.equal((await server.get(path)).status, 200, path);
  }
  assert.equal((await server.get(runURL(earlier.id) + 'history-data.json?suite=smoke')).status, 200);
  for (const path of [runURL(earlier.id) + '%2e%2e/index.html', runURL(earlier.id) + 'assets%2Fdashboard.js',
    runURL(earlier.id) + 'unsafe/index.html', runURL(earlier.id) + 'index.html::$DATA.json', runURL(cleaned.id),
    '_executions/independent/not-valid/', runURL(earlier.id) + 'dashboard/internal/index.html']) {
    assert.equal(await server.raw(path), 404, path);
  }
  for (const query of ['limit=100', 'suite=../x', 'environment=qa&environment=uat', 'browsers=unknown', 'kind=gate&application=all',
    'options=1&limit=5', 'mode=public']) assert.equal((await server.get('history-data.json?' + query)).status, 400);
  assert.deepEqual(hashes(), before);
  rmSync(join(prior, 'index.html'));
  assert.equal((await server.get(runURL(earlier.id))).status, 404);
});

test('Internal history requires explicit context and hosted Internal rejects mismatched attempts', async t => {
  const instance = fixture(t);
  const unrelated = instance.run(1);
  const own = instance.run(2);
  instance.build('internal', ['--run=' + own.id]);
  instance.build('internal', ['--run=' + unrelated.id]);
  json(join(instance.root, 'artifacts/runs/latest.json'), {
    schemaVersion: 1, runId: own.id, completedAt: own.summary.completedAt, completionTick: '1',
  });
  const implicit = await preview(instance, 'internal');
  assert.equal((await implicit.get('history-data.json')).status, 403);
  const chosen = await preview(instance, 'internal', ['--run=' + own.id]);
  const body = await (await chosen.get('history-data.json')).json();
  assert.deepEqual(body.records.map(record => record.id), [own.id]);
  assert.equal((await chosen.get(runURL(own.id))).status, 200);
  assert.equal((await chosen.get(runURL(unrelated.id))).status, 404);
  instance.gate('internal');
  const gate = await preview(instance, 'internal', [gateId]);
  assert.deepEqual((await (await gate.get('history-data.json?kind=gate')).json()).records.map(row => row.id), [gateId]);
  assert.equal((await gate.get(runURL(own.id))).status, 404);

  const github = { GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: 'a'.repeat(40),
    SELECTED_SUITE: 'regression', SELECTED_APPLICATION: 'all' };
  own.summary.hosted = {
    workflowRun: '123', attempt: '2', repository, ref: 'refs/heads/main', event: 'workflow_dispatch', commit: 'a'.repeat(40),
    demoApproved: false, digests: { json: createHash('sha256').update(readFileSync(own.jsonPath)).digest('hex') },
  };
  json(join(own.folder, 'summary.json'), own.summary);
  const hosted = await preview(instance, 'internal', ['--run=' + own.id], github);
  assert.deepEqual((await (await hosted.get('history-data.json')).json()).records.map(record => record.id), [own.id]);
  const mismatch = await preview(instance, 'internal', ['--run=' + own.id], { ...github, GITHUB_RUN_ATTEMPT: '3' });
  assert.equal((await mismatch.get('history-data.json')).status, 403);
  assert.equal((await mismatch.get(runURL(own.id))).status, 404);
});

test('Public builds and serves its existing overview without loading the history engine', async t => {
  const local = fixture(t);
  const execution = local.run(1);
  local.build('local', ['--run=' + execution.id]);
  const instance = fixture(t);
  const engine = join(instance.root, 'framework/reporting/execution-history.mjs');
  renameSync(engine, engine + '.unavailable');
  instance.build('public');
  const output = join(instance.root, 'artifacts/dashboard/public');
  const files = readdirSync(output, { recursive: true });
  assert.equal(existsSync(join(output, 'index.html')), true);
  assert.ok(files.every(name => !/history|_executions/i.test(name)));
  const index = readFileSync(join(output, 'index.html'), 'utf8');
  const privateIndex = readFileSync(join(execution.folder, 'dashboard/local/index.html'), 'utf8')
    .replace(/ {2}<link rel="stylesheet" href="\.\/assets\/history\.css">\r?\n/, '')
    .replace(/\r?\n {4}<div class="history-tabs"[^\n]*<\/div>/, '');
  assert.equal(index, privateIndex);
  assert.doesNotMatch(index, /Execution History|run-2026/);
  const server = await preview(instance, 'public');
  for (const path of ['history-data.json', 'history.html', 'assets/history.css', 'assets/history.js',
    'History.html', runURL(execution.id)]) assert.equal((await server.get(path)).status, 404);
});

test('preview serves at most one simultaneous historical collection', async t => {
  const { load } = fixture(t);
  const { createHistoryPreview } = await load('dashboard/history-preview.mjs');
  const history = createHistoryPreview({ mode: 'local', prefix });
  const result = () => ({ writeHead(status) { this.status = status; }, end() {} });
  const first = result(), second = result();
  await Promise.all([history.serve({ method: 'GET' }, first, 'options=1'), history.serve({ method: 'GET' }, second, 'options=1')]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 429);
});
