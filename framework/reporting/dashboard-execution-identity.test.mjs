import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { saveLegacyGate, syntheticSettings, validationEnvironment, writeAllureFixture } from '../security/validation-fixture.mjs';

const prefix = '/synthetic-project/';
const dataPath = 'data/execution-summary.json';
const time = n => new Date(Date.UTC(2026, 0, 1, 10, n)).toISOString();

function write(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

function fixture(t, config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = validationEnvironment({ ENV: 'qa' });
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), { recursive: true });
  write(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({ ...syntheticSettings, publication: undefined, ...config }));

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
      dataset: {}, style: {}, children: [], add() {}, setAttribute() {}, classList: { add() {} },
      set id(value) { elements.set(value, this); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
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
      documentElement: { dataset: {} }, querySelectorAll: () => [], createElement: node, createElementNS: node,
    },
    Option: function (text, value) { this.textContent = text; this.value = value; },
  });
  return elements;
}

test('functional pass rates reconcile with independent native outcome counts', () => {
  const directory = new URL('../dashboard/', import.meta.url);
  const scenarios = [
    [[95, 5, 0, 0], ['100', '100%', '95%', '5%']],
    [[85, 7, 5, 3], ['92', '94.85%', '87.63%', '7.22%']],
    [[0, 1, 0, 0], ['1', '100%', '0%', '100%']],
    [[1, 0, 0, 0], ['1', '100%', '100%', '0%']],
    [[0, 0, 1, 0], ['0', '0%', '0%', '0%']],
    [[0, 0, 0, 1], ['0', 'Unavailable', 'Unavailable', 'Unavailable']],
  ];
  for (const [[passed, flaky, failed, skipped], expected] of scenarios) {
    const statistics = { total: passed + flaky + failed + skipped, passed, flaky, failed, skipped };
    const elements = render(fileURLToPath(directory), {
      schemaVersion: 1, mode: 'public', dataStatus: 'complete', status: failed ? 'failed' : 'passed', statistics,
    });
    assert.deepEqual(['passed', 'pass-percentage', 'clean-pass-rate', 'flaky-rate']
      .map(id => elements.get(id).textContent), expected);
    const [panel, note] = elements.get('execution-outcome-summary').children;
    const segments = panel.children[1].children;
    assert.equal(segments.reduce((total, segment) => total + Number(segment.style.flexGrow), 0), statistics.total);
    assert.equal(Boolean(note), flaky > 0);
    if (note) assert.equal(note.children.includes(' All tests eventually passed.'), failed === 0 && skipped === 0);
  }
});

test('quick links are opt-in and reject invalid destinations across dashboard types', t => {
  const options = {
    repository: undefined,
    homeUrl: 'javascript:alert(1)',
    repositoryUrl: 'https://docs.example.invalid/repository',
    actionsUrl: 'https://user:secret@actions.example.invalid/',
    links: [
      { label: '<Docs>', url: 'https://docs.example.invalid/guides/a&b' },
      { label: 'Malformed', url: 'https://' },
      { label: 'Relative', url: '/private' },
      { label: 'Backslash', url: 'https://docs.example.invalid\\private' },
      { label: 'Unsafe query', url: 'https://docs.example.invalid/?token=secret' },
      { label: 'Unsafe fragment', url: 'https://docs.example.invalid/#fragment' },
      { label: 'Unsafe protocol', url: 'data:text/html,private' },
      { label: 'Missing' },
    ],
  };
  const { root, env, original, rerun, build } = fixture(t, options);
  const gateId = 'gate-' + 'a'.repeat(32);
  saveLegacyGate(root, { runId: gateId });
  const gate = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { buildGateDashboard } from './framework/dashboard/build-dashboard.mjs';
      await buildGateDashboard({ runId: '${gateId}', strategy: 'quick', environment: 'qa',
        status: 'passed', stages: [] }, 'local', new Map());`],
  { cwd: root, env, encoding: 'utf8', timeout: 15000 });
  assert.equal(gate.status, 0, gate.stderr);
  for (const run of [original, rerun]) {
    const result = build('local', run.id);
    assert.equal(result.status, 0, result.stderr);
  }
  for (const folder of [original.folder, rerun.folder, join(root, 'artifacts/quality-gates', gateId)]) {
    const html = readFileSync(join(folder, 'dashboard/local/index.html'), 'utf8');
    const section = html.match(/<section class="section quick-links"[\s\S]*?<\/section>/)?.[0];
    assert.ok(section);
    assert.deepEqual([...section.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [
      'https://docs.example.invalid/repository', 'https://docs.example.invalid/guides/a&amp;b',
    ]);
    assert.match(section, /&lt;Docs&gt;/);
    assert.doesNotMatch(html, /javascript:alert|token=secret|user:secret|github\.com\/undefined/);
    assert.match(html, /class="brand" href="\.\/index\.html"/);
  }

  const local = fixture(t, { repository: undefined, homeUrl: undefined, links: undefined });
  const result = local.build('local', local.original.id);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(readFileSync(join(local.original.folder, 'dashboard/local/index.html'), 'utf8'), /quick-links|undefined\/actions/);
});

test('managed independent outcome details retain distinct retries and repetitions without raw errors', async t => {
  const { root, latest, build } = fixture(t);
  const { independentOutcomes } = await import(pathToFileURL(join(root, 'framework/dashboard/build-dashboard.mjs')));
  const reportPath = join(latest.folder, 'reports/json/results.json');
  const report = JSON.parse(readFileSync(reportPath));
  const native = (status, ...attempts) => ({ projectName: 'chromium', status,
    expectedStatus: status === 'skipped' ? 'skipped' : 'passed',
    results: attempts.map((status, retry) => ({ status, retry, duration: 0, error: { message: 'private-probe-value' } })),
  });
  const spec = (id, ...tests) => ({
    id, title: 'CASE-1 ' + id, file: 'records.spec.ts', line: 1, column: 1, tests,
  });
  report.suites[0].specs = [spec('clean', native('expected', 'passed'))];
  const run = { status: 'completed', application: 'records' };
  const integrity = { reportIntegrity: true };
  const retryCount = rows => rows.flatMap(row => row.attempts).filter(attempt => attempt.retry > 0).length;
  assert.equal(retryCount(independentOutcomes(report, integrity, run, null)), 0);
  report.config.projects = [{ name: 'chromium', repeatEach: 2 }];
  report.suites[0].specs[0].tests.push(native('expected', 'passed'));
  const repeated = independentOutcomes(report, integrity, run, null);
  assert.deepEqual(repeated.map(row => row.repeat), [0, 1]);
  assert.equal(retryCount(repeated), 0);
  report.suites[0].specs[0].tests.pop();
  report.suites[0].specs.push(spec('failed-a', native('unexpected', 'failed', 'failed')),
    spec('failed-b', native('unexpected', 'failed', 'failed')),
    spec('flaky', native('flaky', 'failed', 'passed')), spec('skipped', native('skipped')));
  Object.assign(report.stats, { expected: 1, unexpected: 2, flaky: 1, skipped: 1 });
  write(reportPath, JSON.stringify(report));
  const result = build('local', latest.id);
  assert.equal(result.status, 0, result.stderr);
  const view = JSON.parse(readFileSync(join(latest.folder, 'dashboard/local', dataPath)));
  const rows = view.independentOutcomes;
  assert.equal(retryCount(rows), 3);
  assert.equal(rows.length, view.statistics.total);
  assert.deepEqual(rows.map(row => row.outcome), ['passed', 'failed', 'failed', 'flaky', 'skipped']);
  assert.deepEqual(rows[3].attempts.map(attempt => attempt.status), ['failed', 'passed']);
  assert.doesNotMatch(JSON.stringify(rows), /private-probe-value/);
  delete report.suites[0].specs[0].tests[0].results[0].retry;
  assert.equal(independentOutcomes(report, integrity, run, null), null);
});

test('missing private HTML or JSON keeps evidence scoped to the selected run', t => {
  const { original, rerun, build } = fixture(t);
  rmSync(join(rerun.folder, 'reports/playwright'), { recursive: true });
  rmSync(join(rerun.folder, 'reports/json/results.json'));
  write(join(rerun.folder, 'test-results/case/test-failed.png'), 'retained screenshot');
  const result = build('local', rerun.id);
  assert.equal(result.status, 0, result.stderr);
  const dashboard = join(rerun.folder, 'dashboard/local');
  const data = JSON.parse(readFileSync(join(dashboard, dataPath)));
  assert.equal(data.executionIdentity.runId, rerun.id);
  assert.equal(data.reports.playwright, false);
  assert.equal(data.reportStatus.playwright.state, 'not-generated');
  assert.equal(data.reportStatus.allure.state, 'available');
  assert.equal(readFileSync(join(dashboard, 'allure/index.html'), 'utf8'), rerun.id + ' allure');
  assert.equal(existsSync(join(dashboard, 'playwright/index.html')), false);
  assert.equal(readFileSync(join(dashboard, data.artifacts[0].path), 'utf8'), 'retained screenshot');
  assert.equal(data.artifacts[0].testId, undefined);
  assert.equal(existsSync(join(original.folder, 'reports/playwright/index.html')), true);
});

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

test('presentation uses saved consumer names and browser configuration for mixed and missing evidence', t => {
  const { original, build } = fixture(t);
  const summaryPath = join(original.folder, 'summary.json');
  const reportPath = join(original.folder, 'reports/json/results.json');
  const saved = JSON.parse(readFileSync(summaryPath));
  const report = JSON.parse(readFileSync(reportPath));
  saved.environment = 'sit';
  saved.environmentLabel = 'Integration East';
  saved.configuredBrowsers = ['chromium'];
  saved.git = { workspace: 'non-git' };
  saved.applicationSnapshot = { ledger: { name: 'Original Ledger', testDir: 'automation/tests/ledger' } };
  report.config.metadata.environment = 'sit';
  const spec = report.suites[0].specs[0];
  spec.file = 'automation/tests/ledger/fixture.spec.ts';
  spec.tests = ['expected', 'unexpected', 'flaky', 'skipped'].map(status => ({
    projectName: 'chromium', status, results: [{ duration: 100 }],
  }));
  Object.assign(report.stats, { expected: 1, unexpected: 1, flaky: 1, skipped: 1 });
  const directory = join(original.folder, 'dashboard/local');
  function rebuild() {
    write(summaryPath, JSON.stringify(saved));
    write(reportPath, JSON.stringify(report));
    const result = build('local', original.id);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(readFileSync(join(directory, dataPath)));
  }
  let data = rebuild();
  let elements = render(directory, data);
  assert.equal(elements.get('environment').textContent, 'Integration East');
  assert.equal(elements.get('commit').textContent, 'Non-Git workspace');
  assert.equal(elements.get('application-filter').hidden, true);
  assert.match(elements.get('application-scope').textContent, /Original Ledger/);
  assert.equal(elements.get('chromium-row').hidden, false);
  assert.equal(elements.get('firefox-row').hidden, true);
  for (const outcome of ['passed', 'failed', 'flaky', 'skipped']) {
    assert.equal(elements.get(outcome).textContent, outcome === 'passed' ? '2' : '1');
    assert.equal(elements.get(outcome).dataset.state, outcome);
  }

  saved.applicationSnapshot.audit = { name: 'Audit', testDir: 'automation/tests/audit' };
  saved.configuredBrowsers.push('firefox', 'webkit');
  saved.browsers.push('firefox');
  data = rebuild();
  elements = render(directory, data);
  assert.equal(elements.get('application-filter').hidden, false);
  assert.equal(elements.get('firefox-status').textContent, 'Unavailable');
  assert.equal(elements.get('webkit-status').textContent, 'Not Run');
  assert.equal(elements.get('firefox-counts').textContent, '—');
  const select = elements.get('application-filter');
  select.value = 'audit';
  select.onchange();
  assert.equal(elements.get('passed').textContent, '—');

  saved.browsers = ['chromium'];
  saved.applicationSnapshot = {};
  spec.tests = spec.tests.filter(test => test.status === 'expected');
  Object.assign(report.stats, { unexpected: 0, flaky: 0, skipped: 0 });
  elements = render(directory, rebuild());
  assert.equal(elements.get('application-controls').hidden, true);
  assert.equal(elements.get('failed').textContent, '0');
  assert.equal(elements.get('failed').dataset.state, '');
  assert.equal(elements.get('pass-percentage').dataset.state, 'passed');
  elements = render(directory, { ...data, dataStatus: 'complete',
    statistics: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0, passPercentage: 0 } });
  assert.equal(elements.get('pass-percentage').textContent, '0%');
  assert.equal(elements.get('pass-percentage').dataset.state, 'passed');
  assert.equal(elements.get('failure-rate').dataset.state, 'failed');
  elements = render(directory, { schemaVersion: 1, mode: 'local', qualityGate: {
    runId: 'gate-' + 'a'.repeat(32), status: 'blocked', strategy: 'quick', counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 },
    stages: [{ suite: 'smoke', status: 'blocked', browsers: ['chromium'], reportedBrowsers: ['chromium'],
      additionalViolations: ['unexpected-skips'], evidence: './smoke/#artifacts' }, { suite: 'sanity', status: 'not-executed' }],
  } });
  assert.equal(elements.get('execution-status').dataset.state, 'blocked');
  assert.equal(elements.get('execution-statistics').hidden, true);
  assert.equal(elements.get('overview-title').textContent, 'Selected execution');
  assert.equal(elements.get('browser').textContent, 'Chromium (partial selection)');
  assert.equal(elements.get('gate-identity').hidden, false);
  assert.equal(elements.get('artifacts').hidden, true);
  const cards = elements.get('gate-stages').children;
  assert.deepEqual(cards.map(card => card.children[1].textContent), ['Blocked', 'Not executed']);
  assert.ok(cards[0].children.some(node => node.textContent === 'Additional policy violations: Unexpected skips.'));
  assert.ok(cards[0].children.some(node => node.textContent === 'Run ID unavailable.'));
  assert.equal(elements.get('gate-evidence-links').children[0].children[0].href, './smoke/#artifacts');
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
    assert.match(collision.errors, /EADDRINUSE.*DASHBOARD_PORT/);
    assert.ok(existsSync(join(rerun.folder, 'dashboard/local/index.html')));
    assert.deepEqual(await readIdentity(), { runId: original.id });
    await before.stop();

    const after = preview(rerun.id);
    await once(after.child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.deepEqual(await readIdentity(), { runId: rerun.id, rerun: true, sourceRunId: original.id });
  } finally {
    await Promise.all(children.map(stop => stop()));
  }
});

test('implicit preview retries occupied ports and stops at the end of the allowed range', async t => {
  const { root, env, original, build } = fixture(t);
  assert.equal(build('local', original.id).status, 0);
  const previewEnv = Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== 'DASHBOARD_PORT'));
  const servers = new Map();
  t.after(async () => {
    await Promise.all([...servers.values()].map(server => new Promise(resolve => server.close(resolve))));
  });
  for (let port = 8000; port <= 8010; port++) {
    const server = createServer((_request, response) => response.end('reserved'));
    server.listen(port, '127.0.0.1');
    try {
      await once(server, 'listening');
      servers.set(port, server);
    } catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) {
        t.skip('Loopback listeners are blocked by sandbox permissions.');
        return;
      }
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  const args = ['framework/dashboard/preview-dashboard.mjs', '--run=' + original.id];
  const options = { cwd: root, env: { ...previewEnv, REPORT_MODE: 'local' } };
  const exhausted = spawnSync(process.execPath, args, { ...options, encoding: 'utf8', timeout: 10000 });
  assert.equal(exhausted.status, 1, exhausted.error?.message);
  assert.match(exhausted.stderr, /8000–8010 are occupied.*DASHBOARD_PORT/);
  if (!servers.has(8010)) {
    t.diagnostic('The last candidate is already occupied by another process.');
    return;
  }
  const last = servers.get(8010);
  await new Promise(resolve => last.close(resolve));
  servers.delete(8010);
  const child = spawn(process.execPath, args, options);
  const closed = once(child, 'close');
  try {
    const [message] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.match(String(message), /Dashboard preview: http:\/\/127\.0\.0\.1:8010\//);
    const response = await fetch('http://127.0.0.1:8010' + prefix + dataPath, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).executionIdentity, { runId: original.id });
    if (servers.has(8000)) assert.equal(await (await fetch('http://127.0.0.1:8000')).text(), 'reserved');
  } finally {
    child.kill();
    await closed;
  }
});

test('dashboard layout and navigation work across widths and themes', {
  skip: !process.env.QA_DASHBOARD_TEST_BROWSER && 'Set QA_DASHBOARD_TEST_BROWSER to a Chromium executable.',
}, async t => {
  const destinations = {
    Repository: 'https://links.example.invalid/repository',
    'GitHub Actions': 'https://links.example.invalid/workflows',
    Synthetic: 'https://links.example.invalid/home',
  };
  const { original, build } = fixture(t, { repositoryUrl: destinations.Repository,
    actionsUrl: destinations['GitHub Actions'], homeUrl: destinations.Synthetic });
  const result = build('local', original.id);
  assert.equal(result.status, 0, result.stderr);
  const directory = join(original.folder, 'dashboard/local');
  const summary = JSON.parse(readFileSync(join(directory, dataPath)));
  summary.artifactStatus = 'available';
  summary.artifacts = [{ path: 'artifacts/report.pdf', name: 'report.pdf', size: 20 }];
  summary.runtimeExecution = { type: 'independent' };
  const exported = '  ' + JSON.stringify({ schemaVersion: 1, data: { custom: '<script>alert(1)</script>' } }) + '\n';
  summary.runtime = ['chromium', 'firefox'].map(browser => ({
    browser, runId: original.id, title: 'Records from an arbitrary consumer', testId: 'FIXTURE',
    type: 'Receipt JSON', path: 'runtime/' + browser + '.json', name: browser + '.json',
    retry: 0, repeatIndex: 0, size: Buffer.byteLength(exported),
  }));
  summary.runtimeStatus = { state: 'available' };
  summary.runtimeZip = 'runtime/exports.zip';
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.QA_DASHBOARD_TEST_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://dashboard.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (file === dataPath) return route.fulfill({ json: summary });
    if (summary.runtime.some(item => item.path === file)) return route.fulfill({ contentType: 'application/json', body: exported });
    if (/^(?:index\.html|history\.html|assets\/[a-z.-]+)$/.test(file)) {
      return route.fulfill({ path: join(directory, file) });
    }
    return route.fulfill({ status: 404 });
  });

  await page.route('https://links.example.invalid/**', route => route.fulfill({ status: 200, body: 'Configured destination' }));
  for (const [caption, href] of Object.entries(destinations)) {
    await page.goto('http://dashboard.test/index.html');
    const response = page.waitForResponse(item => item.url() === href && item.request().isNavigationRequest());
    await page.locator('.quick-links').getByRole('link', { name: caption, exact: true }).click();
    assert.equal((await response).status(), 200);
    assert.equal(page.url(), href);
  }

  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://dashboard.test/index.html');
    const actions = page.locator('.artifact-actions a');
    await actions.first().waitFor();
    for (const theme of ['dark', 'light']) {
      const themeButton = page.locator('#theme');
      if (await page.locator('html').getAttribute('data-theme') !== theme) {
        await themeButton.focus();
        await page.keyboard.press('Enter');
      }
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      assert.equal(await themeButton.getAttribute('aria-pressed'), String(theme === 'light'));
      assert.equal(await page.locator('html').evaluate(element => element.scrollWidth), width);
      if (width > 390) assert.equal((await actions.nth(0).boundingBox()).y, (await actions.nth(1).boundingBox()).y);
    }
    assert.match(await page.locator('#runtime-kpis').textContent(), /Finalised exports 2 · Distinct test cases 1 · Distinct browsers 2/);
    await page.locator('#filter-browser').selectOption('firefox');
    assert.equal(await page.locator('#runtime-count').textContent(), 'Showing 1 of 2 exports');
    assert.equal(await page.locator('#runtime-zip').getAttribute('href'), './runtime/exports.zip?download=exports.zip');
    const exportRow = page.locator('#runtime-rows tr').first();
    await exportRow.getByRole('button', { name: /View JSON/ }).click();
    await page.locator('#json-content .json-string').first().waitFor();
    assert.equal(await page.locator('#json-dialog script').count(), 0);
    await page.getByRole('button', { name: 'Show envelope' }).click();
    assert.equal(await page.locator('#json-content').textContent(), exported);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    if (width === 390) {
      const downloaded = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download filtered ZIP' }).click();
      const file = await downloaded;
      assert.equal(file.suggestedFilename(), 'filtered-exports.zip');
      const save = page.getByRole('link', { name: 'Save filtered exports (ZIP)' });
      assert.equal(await save.isVisible(), true);
      const [manual] = await Promise.all([page.waitForEvent('download'), save.click()]);
      assert.equal(manual.suggestedFilename(), 'filtered-exports.zip');
      assert.deepEqual(readFileSync(await manual.path()), readFileSync(await file.path()));
      const { yauzl } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');
      const archive = readFileSync(await file.path());
      await new Promise((resolve, reject) => {
        yauzl.fromBuffer(archive, (error, zip) => {
          if (error) { reject(error); return; }
          try { assert.equal(zip.entryCount, 1); } catch (failure) { reject(failure); return; }
          zip.on('error', reject);
          zip.on('entry', entry => {
            try { assert.equal(entry.fileName, 'firefox.json'); } catch (failure) { reject(failure); return; }
            zip.openReadStream(entry, async (err, stream) => {
              if (err) { reject(err); return; }
              try {
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                assert.equal(Buffer.concat(chunks).toString(), exported);
                resolve();
              } catch (failure) { reject(failure); }
            });
          });
        });
      });
    }
    await page.getByRole('button', { name: 'Reset filters' }).click();
    assert.equal(await page.locator('#runtime-filtered-save').isVisible(), false);
    assert.equal(await page.locator('#runtime-rows tr:not(.evidence-detail-row)').count(), 2);
    const overviewThemeRight = await page.locator('#theme').evaluate(button => button.getBoundingClientRect().right);
    const historyLink = page.getByRole('link', { name: 'Execution History' });
    await historyLink.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/history.html');
    assert.equal(await page.getByRole('link', { name: 'Execution History' }).getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#history-theme').evaluate(button => button.getBoundingClientRect().right), overviewThemeRight);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  }
  await page.goto('http://dashboard.test/index.html');
  await page.locator('#outcome-passed').click();
  assert.equal(await page.locator('#overview-retries').innerText(), 'Unavailable');
  assert.match(await page.locator('#overview-outcome-status').innerText(), /details are unavailable/);
  assert.equal(await page.locator('#overview-outcome-region').isVisible(), false);

  summary.browser = 'all';
  summary.applications = [{ id: 'records', name: 'Records', statistics: { passed: 2 } },
    { id: 'reviews', name: 'Reviews', statistics: { failed: 1 } }];
  summary.independentOutcomes = [
    ...[0, 1].map(repeat => ({ nativeId: 'record', title: 'Record', application: 'records', browser: 'chromium',
      repeat, outcome: 'passed', attempts: [{ retry: 0, status: 'passed' }] })),
    { nativeId: 'review', title: 'Review', application: 'reviews', browser: 'firefox', repeat: 0, outcome: 'failed',
      attempts: [{ retry: 0, status: 'failed' }, { retry: 1, status: 'failed' }] },
  ];
  await page.goto('http://dashboard.test/index.html');
  await page.locator('#application-filter').selectOption('records');
  assert.equal(await page.locator('#overview-retries').innerText(), '0');
  await page.locator('#outcome-passed').click();
  assert.deepEqual(await page.locator('#overview-outcome-rows td:nth-child(4)').allTextContents(), ['0', '1']);
  await page.locator('#application-filter').selectOption('reviews');
  assert.equal(await page.locator('#overview-retries').innerText(), '1');
  assert.match(await page.locator('#overview-outcome-status').innerText(), /No test instances/);
  await page.locator('#outcome-failed').click();
  assert.deepEqual(await page.locator('#overview-outcome-rows td:nth-child(3)').allTextContents(), ['Firefox']);

  summary.qualityGate = {
    strategy: 'certification', status: 'interrupted', environment: 'qa', blockingStage: 'verify', reason: 'interrupted',
    stages: [{ suite: 'prepare', status: 'passed' }, { suite: 'verify', status: 'interrupted' },
      { suite: 'finish', status: 'not-executed' }],
  };
  for (const [width, flow] of [[1280, 'column'], [390, 'row']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://dashboard.test/index.html');
    const cards = page.locator('#gate-stages .gate-card');
    await cards.last().waitFor();
    assert.deepEqual(await cards.locator('h3').allTextContents(), ['Prepare', 'Verify', 'Finish']);
    assert.deepEqual(await cards.locator('.status').allTextContents(), ['Passed', 'Interrupted', 'Not executed']);
    assert.equal(await cards.first().evaluate(card => card.ownerDocument.defaultView.getComputedStyle(card, '::before').content), 'none');
    assert.equal(await cards.nth(1).evaluate(card => card.ownerDocument.defaultView.getComputedStyle(card, '::before').content), '""');
    assert.equal(await page.locator('#gate-stages').evaluate(grid => grid.ownerDocument.defaultView.getComputedStyle(grid).gridAutoFlow), flow);
  }
});

test('dashboard command prepares Allure for the selected execution and opens the preview without Git', async t => {
  const { root, env, original, rerun, latest } = fixture(t);
  assert.equal(existsSync(join(root, '.git')), false);
  const cli = join(root, 'node_modules/allure-commandline');
  const generated = join(root, 'generator-calls');
  write(join(cli, 'package.json'), '{}');
  write(join(cli, 'bin/allure'), `
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
appendFileSync('generator-calls', process.argv[3] + '\\n');
if (process.env.FAIL_GENERATION) process.exit(3);
(${writeAllureFixture})(process.argv.at(-1), 'generated Allure');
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
  assert.match(readFileSync(join(first.folder, 'allure/index.html'), 'utf8'), /generated Allure/);
  assert.equal((await open(rerun)).summary.reports.allure, true);
  assert.equal((await open()).summary.reports.allure, false);
  assert.deepEqual(readFileSync(generated, 'utf8').trim().split('\n'), [join(rerun.folder, 'allure-results')]);
  const failed = await open(original, true);
  assert.match(failed.errors, /Allure generation exited with code 3/);
  assert.equal(failed.summary.reports.allure, false);
});
