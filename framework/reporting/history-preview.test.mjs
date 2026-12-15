import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { repository, syntheticProject, syntheticSettings } from '../security/validation-fixture.mjs';

const startedAt = '2026-01-01T00:00:00.000Z';
const stamp = seconds => new Date(Date.parse(startedAt) + seconds * 1000).toISOString();
const idFor = n => 'run-20260101T000000000Z-' + n.toString(16).padStart(32, '0');
const gateId = 'gate-' + 'a'.repeat(32);
const prefix = '/synthetic-project/';
const gateURL = '_executions/gate/' + gateId + '/';
const runURL = id => '_executions/independent/' + id + '/';
const write = (file, data) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); };
const json = (file, data) => write(file, JSON.stringify(data));

function fixture(t, overrides = {}, options) {
  const previews = [];
  // Stop child processes before the synthetic fixture removes their working
  // directory. Windows holds that directory open while a preview is running.
  t.after(async () => {
    for (const { child } of previews) child.kill();
    await Promise.all(previews.map(({ closed }) => closed));
  });
  const { root, load } = syntheticProject({ publication: undefined, ...overrides }, options);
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
        { suite: 'smoke', status: 'passed', browsers: ['chromium'], startedAt, endedAt: stamp(2), durationMs: 2000,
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
    // Tests block this process with spawnSync between requests. A pooled connection that the preview closed after its
    // keep-alive timeout during that time is reset when reused, so every request uses its own connection.
    get: (path, method = 'GET') => fetch(origin + prefix + path,
      { method, headers: { connection: 'close' }, signal: AbortSignal.timeout(5000) }),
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

test('T06 a live preview reads completed trees through a partial write, failed build and handoff', async t => {
  const instance = fixture(t, {}, { linkDependencies: false });
  const run = instance.run(1);
  const args = ['--run=' + run.id];
  instance.build('local', args);
  const server = await preview(instance, 'local', args);
  const summary = 'data/execution-summary.json';
  const native = 'playwright/index.html';
  const old = await (await server.get(summary)).text();
  const oldHtml = await (await server.get(native)).text();
  write(join(run.folder, 'reports', native), '<p>replacement</p>');
  const hook = join(instance.root, 'pause.cjs');
  write(hook, `
    const fs = require('node:fs');
    const write = fs.writeFileSync, rename = fs.renameSync;
    function pause() {
      fs.writeSync(1, 'ready');
      fs.readSync(0, Buffer.alloc(1), 0, 1, null);
    }
    fs.writeFileSync = (path, data, ...options) => {
      if (String(path).endsWith('execution-summary.json')) {
        write(path, '{');
        pause();
        if (process.env.FAIL_WRITE) throw Object.assign(Error('write failure'), { code: 'EPERM' });
      }
      return write(path, data, ...options);
    };
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (to.endsWith('prior')) pause();
    };
  `);
  for (const fail of [true, false]) {
    const child = spawn(process.execPath, ['--require', hook, 'framework/dashboard/build-dashboard.mjs', ...args],
      { cwd: instance.root, env: { ...instance.env, REPORT_MODE: 'local', FAIL_WRITE: fail ? '1' : '' } });
    const done = once(child, 'close');
    const ready = async () => assert.equal(String((await Promise.race([once(child.stdout, 'data'), done]))[0]), 'ready');
    try {
      await ready();
      assert.equal(await (await server.get(summary)).text(), old);
      assert.equal(await (await server.get(native)).text(), oldHtml);
      assert.equal((await server.get('assets/dashboard.js')).status, 200);
      const swapped = fail ? null : ready();
      child.stdin.write('x');
      if (swapped) {
        await swapped;
        const pending = server.get(summary);
        setTimeout(() => child.stdin.end('x'), 35);
        assert.equal((await pending).status, 200);
      }
      assert.equal((await done)[0], fail ? 1 : 0);
      assert.equal(await (await server.get(native)).text(), fail ? oldHtml : '<p>replacement</p>');
      assert.equal((await (await server.get(summary)).json()).executionIdentity.runId, run.id);
    } finally {
      if (child.exitCode === null) child.kill();
      await done;
    }
  }
});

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
  const nestedTrace = 'stages/assets/artifacts/evidence/' + 'a'.repeat(24) + '.zip';
  write(join(instance.root, 'artifacts/quality-gates', gateId, 'dashboard/local', nestedTrace), 'Nested stage trace');
  const prior = join(earlier.folder, 'dashboard/local');
  const trace = 'artifacts/evidence/' + 'a'.repeat(24) + '.zip';
  write(join(prior, trace), 'Archived trace');
  const outside = join(instance.root, 'outside');
  write(join(outside, 'index.html'), 'Unrelated fixture');
  symlinkSync(outside, join(prior, 'unsafe'), 'junction');
  const files = [earlier.jsonPath, current.jsonPath, join(prior, 'index.html'), join(prior, 'artifacts/test-results/download.pdf')];
  const hashes = () => files.map(file => createHash('sha256').update(readFileSync(file)).digest('hex'));
  const before = hashes();
  const server = await preview(instance, 'local', ['--run=' + current.id]);
  const overview = await (await server.get('')).text();
  assert.ok(overview.includes('aria-current="page" href="' + prefix + 'overview.html">Execution Overview'));
  assert.match(overview, /id="overview"/);
  assert.ok(overview.includes('href="' + prefix + 'history.html">Execution History'));
  const history = await (await server.get('history.html')).text();
  assert.ok(history.includes('aria-current="page" href="' + prefix + 'history.html"'));
  assert.match(history, /data-history-kind="independent" data-history-view="trends"/);
  assert.match(await (await server.get('execution-flaky.html')).text(), /data-history-kind="independent" data-history-view="flaky"/);
  assert.match(await (await server.get('gate-history.html')).text(), /data-history-kind="gate" data-history-view="trends"/);
  assert.match(await (await server.get('gate-flaky.html')).text(), /data-history-kind="gate" data-history-view="flaky"/);
  assert.equal(new URL((await server.get('quality-gates.html')).url).pathname, prefix + gateURL);
  assert.match(await (await server.get('quality-gates.html')).text(), /aria-current="page"[^>]+>Quality Gates/);
  assert.equal((await server.get('gate-history.html?gate=invalid')).status, 404);
  assert.match(history, /id="history-trends-view"[^>]+aria-pressed="true"/);
  assert.match(history, /id="history-flaky-panel" hidden/);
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
  const strictGates = await (await server.get('history-data.json?kind=gate&policy=strict')).json();
  assert.deepEqual(strictGates.records.map(row => row.id), gates.records.map(row => row.id));
  const noTolerantGates = await (await server.get('history-data.json?kind=gate&policy=tolerant')).json();
  assert.deepEqual(noTolerantGates.records, []);
  assert.equal((await server.get(gateURL)).status, 200);
  const nested = await server.get(gateURL + nestedTrace);
  assert.equal(nested.headers.get('content-disposition'), 'attachment; filename="trace.zip"');
  assert.equal(await nested.text(), 'Nested stage trace');

  for (const path of [runURL(earlier.id), runURL(earlier.id) + 'history.html', runURL(earlier.id) + 'assets/dashboard.js',
    runURL(earlier.id) + 'playwright/index.html', runURL(earlier.id) + 'artifacts/test-results/download.pdf']) {
    assert.equal((await server.get(path)).status, 200, path);
  }
  assert.equal((await server.get(runURL(earlier.id) + 'history-data.json?suite=smoke')).status, 200);
  const document = runURL(earlier.id) + 'artifacts/test-results/download.pdf';
  const inline = await server.get(document);
  assert.equal(inline.headers.get('content-disposition'), null);
  const download = await server.get(document + '?download=download.pdf', 'HEAD');
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="download.pdf"');
  assert.equal(Number(download.headers.get('content-length')), (await inline.arrayBuffer()).byteLength);
  for (const query of ['download=evil%0D%0A.pdf', 'download=..%2Ffile.pdf', 'download=one.pdf&download=two.pdf', 'download=file.zip']) {
    assert.equal((await server.get(document + '?' + query)).headers.get('content-disposition'), null);
  }
  const archivedTrace = await server.get(runURL(earlier.id) + trace);
  assert.equal(archivedTrace.headers.get('content-disposition'), 'attachment; filename="trace.zip"');
  assert.equal(archivedTrace.headers.get('content-type'), 'application/zip');
  assert.equal(await archivedTrace.text(), 'Archived trace');
  assert.equal((await server.get('index.html?download=index.html')).headers.get('content-disposition'), null);
  for (const path of [runURL(earlier.id) + '%2e%2e/index.html', runURL(earlier.id) + 'assets%2Fdashboard.js',
    runURL(earlier.id) + 'unsafe/index.html', runURL(earlier.id) + 'index.html::$DATA.json', runURL(cleaned.id),
    '_executions/independent/not-valid/', runURL(earlier.id) + 'dashboard/internal/index.html']) {
    assert.equal(await server.raw(path), 404, path);
  }
  for (const query of ['limit=100', 'suite=../x', 'environment=qa&environment=uat', 'browsers=unknown', 'kind=gate&application=all',
    'options=1&limit=5', 'mode=public', 'policy=strict', 'kind=gate&policy=invalid']) {
    assert.equal((await server.get('history-data.json?' + query)).status, 400);
  }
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
  assert.match(await (await chosen.get('quality-gates.html')).text(), /No saved gate dashboard is authorised/);
  instance.gate('internal');
  const gate = await preview(instance, 'internal', [gateId]);
  assert.deepEqual((await (await gate.get('history-data.json?kind=gate')).json()).records.map(row => row.id), [gateId]);
  assert.equal((await gate.get(runURL(own.id))).status, 404);
  assert.equal(new URL((await gate.get('quality-gates.html')).url).pathname, prefix + gateURL);
  assert.match(await (await gate.get('overview.html')).text(), /No independent dashboard is authorised/);
  assert.equal((await gate.get('gate-flaky.html?gate=gate-' + 'b'.repeat(32))).status, 404);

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

test('primary landings use recorded latest executions and retain legacy and empty states', async t => {
  const instance = fixture(t);
  const empty = await preview(instance, 'local');
  const gates = await (await empty.get('quality-gates.html')).text();
  const overview = await (await empty.get('overview.html')).text();
  assert.match(gates, /No quality gates are saved yet/);
  assert.match(overview, /latest independent dashboard is unavailable/);
  for (const html of [gates, overview]) assert.doesNotMatch(html, /<script\b|\{\{HISTORY_SCRIPT\}\}/i);
  assert.match(await (await empty.get('history.html')).text(), /<script src="[^"]*history\.js" defer><\/script>/);
  instance.gate('local');
  const gateFolder = join(instance.root, 'artifacts/quality-gates', gateId);
  const newestId = 'gate-' + '0'.repeat(32);
  const newestFolder = join(instance.root, 'artifacts/quality-gates', newestId);
  const newest = JSON.parse(readFileSync(join(gateFolder, 'summary.json'), 'utf8'));
  json(join(newestFolder, 'summary.json'), { ...newest, runId: newestId, endedAt: stamp(11) });
  assert.match(await (await empty.get('quality-gates.html')).text(), /latest gate dashboard is unavailable/);
  write(join(newestFolder, 'dashboard/local/index.html'), '<main>Latest gate</main>');
  assert.equal(new URL((await empty.get('quality-gates.html')).url).pathname, prefix + '_executions/gate/' + newestId + '/');
  assert.equal((await empty.get(gateURL)).status, 200);
  const run = instance.run(1);
  instance.build('local', ['--run=' + run.id]);
  json(join(instance.root, 'artifacts/runs/latest.json'), {
    schemaVersion: 1, runId: run.id, completedAt: run.summary.completedAt, completionTick: '1',
  });
  assert.equal(new URL((await empty.get('overview.html')).url).pathname, prefix + runURL(run.id));
  const unavailable = instance.run(2);
  json(join(instance.root, 'artifacts/runs/latest.json'), {
    schemaVersion: 1, runId: unavailable.id, completedAt: unavailable.summary.completedAt, completionTick: '2',
  });
  const missing = await preview(instance, 'local');
  assert.match(await (await missing.get('overview.html')).text(), /latest independent dashboard is unavailable/);
  assert.equal(new URL((await missing.get('quality-gates.html')).url).pathname, prefix + '_executions/gate/' + newestId + '/');
});

test('live dashboard navigation keeps the gate and independent views on separate routes', {
  skip: !process.env.QA_DASHBOARD_TEST_BROWSER && 'Set QA_DASHBOARD_TEST_BROWSER to a Chromium executable.',
}, async t => {
  const instance = fixture(t);
  const run = instance.run(1);
  instance.build('local', ['--run=' + run.id]);
  instance.gate('local');
  const server = await preview(instance, 'local', ['--run=' + run.id]);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.QA_DASHBOARD_TEST_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await server.get('')).url);
  const primary = page.getByRole('navigation', { name: 'Execution views' });
  await primary.getByRole('link', { name: 'Quality Gates' }).click();
  await page.waitForURL('**/' + gateURL);
  assert.equal(await primary.getByRole('link', { name: 'Quality Gates' }).getAttribute('aria-current'), 'page');
  const secondary = page.getByRole('navigation', { name: 'Section views' });
  await secondary.getByRole('link', { name: 'Gate Overview' }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await secondary.getByRole('link', { name: 'Gate History' }).evaluate(link => link.matches(':focus-visible')), true);
  const [gateResults] = await Promise.all([
    page.waitForResponse(response => response.url().includes('kind=gate&view=trends&limit=')),
    page.keyboard.press('Enter'),
  ]);
  assert.deepEqual((await gateResults.json()).records.map(record => record.id), [gateId]);
  await secondary.getByRole('link', { name: 'Flaky Insights' }).click();
  await page.waitForURL('**/gate-flaky.html?gate=' + gateId);
  await page.goBack();
  assert.match(page.url(), /gate-history\.html\?gate=/);
  await page.goForward();
  await page.reload();
  assert.equal(await secondary.getByRole('link', { name: 'Flaky Insights' }).getAttribute('aria-current'), 'page');
  const [runResults] = await Promise.all([
    page.waitForResponse(response => response.url().includes('kind=independent&view=trends&limit=')),
    primary.getByRole('link', { name: 'Execution History' }).click(),
  ]);
  assert.deepEqual((await runResults.json()).records.map(record => record.id), [run.id]);
});

test('Gate History shows a blocked gate with partial results as a styled Blocked outcome and its recorded reason', {
  skip: !process.env.QA_DASHBOARD_TEST_BROWSER && 'Set QA_DASHBOARD_TEST_BROWSER to a Chromium executable.',
}, async t => {
  const instance = fixture(t);
  const run = instance.run(1);
  instance.build('local', ['--run=' + run.id]);
  const gateRoot = join(instance.root, 'artifacts/quality-gates', gateId);
  const stageReport = JSON.parse(readFileSync(run.jsonPath, 'utf8'));
  stageReport.config.metadata = { environment: 'qa' };
  json(join(gateRoot, 'smoke/reports/json/results.json'), stageReport);
  json(join(gateRoot, 'summary.json'), {
    schemaVersion: 1, runId: gateId, strategy: 'release', environment: 'qa', startedAt, endedAt: stamp(9),
    durationMs: 9000, status: 'blocked', reason: 'credential-error', blockingStage: 'sanity',
    policy: { failOnFlaky: false, failOnSkipped: true }, sequence: ['smoke', 'sanity', 'regression'],
    stages: [
      { suite: 'smoke', status: 'passed', exitCode: 0, browsers: ['chromium'], startedAt, endedAt: stamp(2), durationMs: 2000,
        planned: 1, executed: 1, counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 } },
      { suite: 'sanity', status: 'blocked', exitCode: null, reason: 'credential-error' },
      { suite: 'regression', status: 'not-executed', exitCode: null },
    ],
  });
  write(join(gateRoot, 'dashboard/local/index.html'), '<p>Synthetic gate dashboard</p>');
  const server = await preview(instance, 'local', ['--run=' + run.id]);
  const [{ records: [record] }] = [await (await server.get('history-data.json?kind=gate&view=trends&limit=all')).json()];
  assert.deepEqual([record.id, record.outcome, record.metricsStatus], [gateId, 'blocked', 'partial']);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.QA_DASHBOARD_TEST_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await server.get('gate-history.html')).url);
  const row = page.locator('#history-rows tr', { hasText: gateId.slice(-12) });
  const outcome = row.locator('td').nth(5);
  await outcome.locator('.history-outcome').waitFor({ timeout: 10_000 });
  const cell = await outcome.evaluate(cell => {
    const badge = cell.querySelector('.history-outcome');
    const { getComputedStyle } = cell.ownerDocument.defaultView;
    const reference = cell.ownerDocument.createElement('span');
    reference.style.color = 'var(--negative)';
    cell.append(reference);
    const expectedColor = getComputedStyle(reference).color;
    reference.remove();
    return {
      text: cell.textContent, badge: badge.textContent, state: badge.dataset.state, classes: [...badge.classList],
      color: getComputedStyle(badge).color, expectedColor,
      notes: [...cell.querySelectorAll('small')].map(note => note.textContent),
    };
  });
  assert.doesNotMatch(cell.text, /\[object /);
  assert.equal(cell.badge, 'Blocked');
  assert.equal(cell.state, 'blocked');
  assert.deepEqual(cell.classes, ['status', 'history-outcome']);
  assert.equal(cell.color, cell.expectedColor);
  assert.deepEqual(cell.notes, ['Sanity · Credential Error', 'Partial results']);
});

test('consumer dashboards and history survive changed and removed selectors with framework files unchanged', async t => {
  const chromium = { browsers: ['chromium'], workers: 1 };
  const suites = {
    critical: { ...chromium, tag: '@critical' }, functional: { ...chromium, tag: '@functional' },
    e2e: { ...chromium, tag: '@e2e' }, complete: { ...chromium, matchAll: true },
  };
  const environments = { sit: { baseURL: 'https://sit.example.invalid' }, preprod: { baseURL: 'https://preprod.example.invalid' } };
  const applications = {
    banking: { name: 'Banking', testDir: 'automation/tests/banking' },
    payments: { name: '<b>Payments</b>', testDir: 'automation/tests/payments' },
  };
  const policy = { failOnFlaky: true, failOnSkipped: true };
  const gates = { deployment: ['critical', 'functional'], certification: ['critical', 'functional', 'e2e', 'complete'] };
  const instance = fixture(t, { defaultEnvironment: 'sit', environments, applications,
    execution: { ...syntheticSettings.execution, suites, defaultSuite: 'complete' }, qualityGates: { gates, ...policy } });
  const { root } = instance;
  for (const { testDir } of Object.values(applications)) mkdirSync(join(root, testDir), { recursive: true });
  const original = { suite: 'critical', environment: 'sit', environmentLabel: 'Integration East',
    application: 'payments', applicationSnapshot: applications };
  const first = instance.run(21, { ...original, selectionFingerprint: 'a'.repeat(64) });
  const second = instance.run(22, { ...original, selectionFingerprint: 'b'.repeat(64) });
  const legacy = instance.run(23, { suite: 'functional', environment: 'preprod', application: null });
  instance.build('local', ['--run=' + first.id]);
  instance.build('internal', ['--run=' + first.id]);
  const date = stamp(12);
  const gate = {
    schemaVersion: 1, runId: gateId, strategy: 'certification', environment: 'sit', policy, startedAt, endedAt: date,
    durationMs: 12000, status: 'blocked', reason: 'credential-error', blockingStage: 'functional',
    sequence: gates.certification,
    stages: gates.certification.map((suite, index) => ({ suite, exitCode: index === 0 ? 0 : null,
      ...(index === 0 && { startedAt, endedAt: stamp(3), planned: 1, executed: 1 }),
      status: ['passed', 'blocked', 'not-executed', 'not-executed'][index] })),
  };
  const gateRoot = join(root, 'artifacts/quality-gates', gateId);
  const stage = join(gateRoot, 'critical');
  const stageReport = JSON.parse(readFileSync(first.jsonPath, 'utf8'));
  stageReport.config.metadata = { environment: 'sit' };
  json(join(stage, 'reports/json/results.json'), stageReport);
  write(join(stage, 'reports/playwright/index.html'), '<p>Custom stage Playwright report</p>');
  write(join(stage, 'reports/allure/index.html'), '<p>Custom stage Allure report</p>');
  write(join(stage, 'test-results/download.pdf'), '%PDF-Synthetic');
  json(join(gateRoot, 'summary.json'), gate);
  const { buildGateDashboard } = await instance.load('dashboard/build-dashboard.mjs');
  await buildGateDashboard(gate, 'local', new Map());
  const otherId = 'gate-' + 'b'.repeat(32);
  const sequence = ['e2e', 'critical'];
  json(join(root, 'artifacts/quality-gates', otherId, 'summary.json'), {
    ...gate, runId: otherId, sequence, blockingStage: 'critical',
    stages: sequence.map((suite, index) => ({ suite, status: index ? 'blocked' : 'passed' })),
  });

  const configPath = join(root, 'config/project.config.ts');
  const settings = JSON.parse(readFileSync(configPath, 'utf8').slice('module.exports = '.length));
  settings.defaultEnvironment = 'stage';
  settings.environments = { stage: environments.preprod };
  settings.applications = { ledger: { name: 'Ledger', testDir: applications.payments.testDir } };
  settings.execution.browsers = ['firefox'];
  settings.execution.suites = { renamed: { ...chromium, browsers: ['firefox'], tag: '@new' } };
  settings.execution.defaultSuite = 'renamed';
  delete settings.qualityGates;
  writeFileSync(configPath, 'module.exports = ' + JSON.stringify(settings));

  const protectedFiles = [join(first.folder, 'summary.json'), first.jsonPath, join(gateRoot, 'summary.json')];
  const hashes = files => files.map(path => createHash('sha256').update(readFileSync(path)).digest('hex'));
  const before = hashes(protectedFiles);
  const server = await preview(instance, 'local', ['--run=' + first.id]);
  const options = (await (await server.get('history-data.json?options=1')).json()).options;
  assert.deepEqual(options.suites, ['critical', 'functional']);
  assert.deepEqual(options.environments, ['preprod', 'sit']);
  assert.deepEqual(options.applications, [null, 'payments']);
  const rows = await (await server.get('history-data.json?suite=critical&environment=sit&application=payments')).json();
  assert.deepEqual(rows.records.map(row => row.id), [second.id, first.id]);
  assert.deepEqual(rows.records.map(row => [row.environmentLabel, row.applicationName]),
    [['Integration East', '<b>Payments</b>'], ['Integration East', '<b>Payments</b>']]);
  assert.deepEqual(rows.groups[0].series.map(series => series.breakBefore), [null, 'execution-settings-changed']);
  assert.doesNotMatch(JSON.stringify(rows), /selectionFingerprint|applicationSnapshot|a{64}|b{64}/);
  assert.equal((await server.get(runURL(first.id))).status, 200);
  assert.equal((await server.get(gateURL)).status, 200);
  assert.equal((await server.get(gateURL + 'critical/playwright/index.html')).status, 200);
  assert.equal((await server.get(gateURL + 'critical/allure/index.html')).status, 200);
  assert.equal((await server.get(gateURL + 'critical/artifacts/test-results/download.pdf')).status, 200);
  const gateOptions = (await (await server.get('history-data.json?kind=gate&options=1')).json()).options;
  assert.deepEqual(gateOptions.strategies, ['certification']);
  const history = await (await server.get('history-data.json?kind=gate&strategy=certification')).json();
  assert.equal(history.groups.length, 2);
  assert.deepEqual(history.records.find(row => row.id === gateId).sequence, gates.certification);
  assert.deepEqual(hashes(protectedFiles), before);
  const rerun = spawnSync(process.execPath, ['framework/configuration/test-suite.cjs', '--failed', '--run=' + first.id], {
    cwd: root, env: instance.env, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(rerun.status, 1);
  assert.match(rerun.stderr, /Unsupported ENV value/);
  assert.doesNotMatch(rerun.stdout, /Independent run:/);

  const internal = await preview(instance, 'internal', ['--run=' + first.id]);
  assert.equal((await internal.get(runURL(first.id))).status, 200);
  assert.equal((await internal.get(gateURL)).status, 404);
  const { createHistoryPreview } = await instance.load('dashboard/history-preview.mjs');
  const publicHistory = createHistoryPreview({ mode: 'public', prefix, context: { kind: 'independent', id: first.id } });
  assert.equal(publicHistory.resolve(runURL(first.id)), null);

  instance.build('local', ['--run=' + first.id]);
  instance.build('local', ['--run=' + legacy.id]);
  const dashboard = await (await server.get('data/execution-summary.json')).json();
  assert.equal(dashboard.suite, 'critical');
  assert.equal(dashboard.environment, 'sit');
  assert.equal(dashboard.browser, 'chromium');
  assert.equal(dashboard.applications.find(app => app.id === 'payments').name, '<b>Payments</b>');
  assert.equal(dashboard.applications.some(app => app.id === 'ledger'), false);
  assert.doesNotMatch(JSON.stringify(dashboard), /selectionFingerprint|applicationSnapshot/);
  const oldDashboard = JSON.parse(readFileSync(join(legacy.folder, 'dashboard/local/data/execution-summary.json'), 'utf8'));
  assert.equal(oldDashboard.applicationOwnership, 'unavailable');
  assert.equal(oldDashboard.applications, undefined);

  const dom = new Map();
  const node = () => ({ children: [], dataset: {}, style: {}, childrenOptions: [], classList: { add() {} },
    add(option) { this.childrenOptions.push(option); },
    setAttribute(name, value) { this[name] = String(value); },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    createTHead() { return this.insertRow(); },
    createTBody() { return this.insertRow(); },
    insertRow() { const child = node(); this.append(child); return child; },
    insertCell() { return this.insertRow(); },
    set innerHTML(_) { throw new Error('Dashboard content must use text nodes.'); },
  });
  let initializing = true;
  runInNewContext(readFileSync(join(root, 'framework/dashboard/assets/dashboard.js'), 'utf8') +
    '\nrender(independent); render(gateSummary);', {
    independent: dashboard,
    gateSummary: await (await server.get(gateURL + 'data/execution-summary.json')).json(),
    document: { getElementById(id) {
      if (id === 'theme') return null;
      if (id === 'execution-status' && initializing) { initializing = false; return null; }
      if (!dom.has(id)) dom.set(id, node());
      return dom.get(id);
    }, documentElement: { dataset: {} }, querySelectorAll: () => [], createElement: node, createElementNS: node },
    Option: function (name, value) { this.textContent = name; this.value = value; },
  });
  assert.equal(dom.get('application-filter').childrenOptions.find(item => item.value === 'payments').textContent, '<b>Payments</b>');
  assert.equal(dom.get('suite').textContent, 'Certification Gate');
  assert.equal(dom.get('browser').textContent, 'Unavailable');
  assert.deepEqual(dom.get('gate-stages').children.map(panel => panel.children.slice(0, 2).map(item => item.textContent).join(' · ')),
    ['Critical · Passed', 'Functional · Blocked', 'End-to-end · Not executed', 'Complete · Not executed']);
  assert.deepEqual(hashes(protectedFiles), before);

  const checkout = fileURLToPath(new URL('../', import.meta.url));
  const paths = readdirSync(checkout, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile() && !/\.test\.(mjs|cjs)$/.test(file.name))
    .map(file => join(file.parentPath, file.name));
  const relativePaths = paths.map(path => relative(checkout, path));
  assert.deepEqual(hashes(relativePaths.map(path => join(root, 'framework', path))), hashes(paths));
});

test('Public builds and serves its existing overview without loading the history engine', async t => {
  const noLinks = { homeUrl: undefined, repository: undefined };
  const local = fixture(t, noLinks);
  const execution = local.run(1);
  local.build('local', ['--run=' + execution.id]);
  const instance = fixture(t, noLinks);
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
  for (const path of ['history-data.json', 'history-data.json?view=flaky', 'history.html', 'assets/history.css', 'assets/history.js',
    'History.html', 'overview.html', 'quality-gates.html', 'gate-history.html', 'gate-flaky.html',
    'execution-flaky.html', '_navigation/history.js', runURL(execution.id)]) assert.equal((await server.get(path)).status, 404);
});

test('Public output withholds private URLs while keeping approved links', async t => {
  const privateHome = 'https://private.example.invalid/console';
  const privateTarget = 'https://shared.example.invalid/private';
  const publicHome = 'https://shared.example.invalid/docs';
  const instance = fixture(t, {
    publication: syntheticSettings.publication,
    environments: { qa: { baseURL: publicHome }, sit: { baseURL: privateTarget } },
    homeUrl: privateHome,
    repositoryUrl: privateHome,
    actionsUrl: privateHome,
    links: [{ url: privateTarget + '/admin', label: 'Private administration' }, { url: publicHome, label: 'Documentation' }],
  });
  const policy = join(instance.root, 'automation/synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8').replace('approvedHosts: new Set()', "approvedHosts: new Set(['shared.example.invalid'])"));
  instance.build('public');
  const output = join(instance.root, 'artifacts/dashboard/public');
  for (const name of ['index.html', 'playwright/index.html', 'allure/index.html']) {
    const html = readFileSync(join(output, name), 'utf8');
    assert.doesNotMatch(html, /private\.example\.invalid|shared\.example\.invalid\/private|Private administration/);
  }
  assert.match(readFileSync(join(output, 'index.html'), 'utf8'), /href="https:\/\/shared\.example\.invalid\/docs"/);
  const { scanText } = await instance.load('security/public-content-validation.mjs');
  assert.doesNotThrow(() => scanText(publicHome));
  assert.throws(() => scanText('Report opened (' + privateTarget + '/admin).'), /private environment URL/);
  assert.throws(() => scanText(privateTarget.replace('/private', '/%70rivate') + '/admin'), /private environment URL/);
});

test('flaky history scopes filters, redacts sensitive labels and serves only authorized dashboard links', async t => {
  const instance = fixture(t);
  const options = { suite: 'settlement', environment: 'preview',
    applicationSnapshot: { ledger: { name: 'Ledger', testDir: 'automation/tests/ledger' } } };
  const earlier = instance.run(1, options);
  const current = instance.run(2, options);
  const missing = instance.run(3, options);
  rmSync(missing.jsonPath);
  const secret = 'synthetic-history-password-not-for-export';
  const hostile = '<img src=x onerror=alert(1)>';
  for (const execution of [earlier, current]) {
    const report = JSON.parse(readFileSync(execution.jsonPath, 'utf8'));
    const [spec] = report.suites[0].specs;
    spec.title = execution === earlier ? hostile : 'Token: ' + secret;
    spec.file = 'ledger/case.spec.ts';
    spec.tests[0].status = 'flaky';
    spec.tests[0].results.unshift({ status: 'failed', retry: 0, error: { message: secret, stack: 'C:/private/secret' } });
    spec.tests[0].results[1].retry = 1;
    report.stats.expected = 0;
    report.stats.flaky = 1;
    json(execution.jsonPath, report);
  }
  instance.build('local', ['--run=' + earlier.id]);
  instance.build('internal', ['--run=' + earlier.id]);
  instance.gate('local');
  const local = await preview(instance, 'local', ['--run=' + earlier.id], { PREVIEW_PASSWORD: secret });
  const query = 'history-data.json?view=flaky';
  const optionsResponse = await (await local.get(query + '&options=1')).json();
  assert.deepEqual(optionsResponse.options.suites, ['settlement']);
  assert.deepEqual(optionsResponse.options.environments, ['preview']);
  assert.deepEqual(optionsResponse.options.applications, [null, 'ledger']);
  const body = await (await local.get(query + '&suite=settlement&environment=preview&application=ledger&browsers=chromium&limit=5')).json();
  assert.deepEqual(body.records.map(row => row.id), [missing.id, current.id, earlier.id]);
  const metrics = body.metrics.independent;
  assert.equal(metrics.flakyRate, 100);
  assert.deepEqual(metrics.coverage, { complete: 2, partial: 0, unavailable: 1, unknownApplicationInstances: 0 });
  assert.deepEqual(metrics.ranking.map(item => item.titlePath.at(-1)), ['Unavailable', hostile]);
  assert.deepEqual(metrics.ranking.map(item => item.executions[0].dashboardHref), [null, prefix + runURL(earlier.id)]);
  assert.doesNotMatch(JSON.stringify(body), /synthetic-history-password|C:\/private|selectionFingerprint|independentRunId/);
  assert.equal((await local.get(runURL(earlier.id) + query)).status, 200);
  const gateOptions = await (await local.get(query + '&kind=gate&options=1')).json();
  assert.deepEqual(gateOptions.options.browsers, ['chromium']);
  assert.equal((await local.get(query + '&kind=gate&browsers=chromium')).status, 200);
  assert.equal((await local.get('history-data.json?kind=gate&browsers=chromium')).status, 400);
  const gateData = await (await local.get(query + '&kind=gate')).json();
  assert.equal(gateData.records[0].stages[2].status, 'not-executed');
  assert.equal(gateData.records[0].stages[2].counts, null);
  for (const bad of ['view=private', 'view=flaky&view=trends', 'view=flaky&executionId=' + current.id,
    'view=flaky&browsers=unknown', 'view=flaky&limit=31', 'view=flaky&suite=../outside']) {
    assert.equal((await local.get('history-data.json?' + bad)).status, 400);
  }
  const internal = await preview(instance, 'internal', ['--run=' + earlier.id]);
  const own = await (await internal.get(query)).json();
  assert.deepEqual(own.records.map(record => record.id), [earlier.id]);
  assert.equal((await internal.get(runURL(current.id) + query)).status, 404);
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
