import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../dashboard/assets/history.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

class Element {
  children = [];
  dataset = {};
  handlers = new Map();
  attributes = new Map();
  value = '';
  textContent = '';
  hidden = false;
  disabled = false;

  set innerHTML(_) { throw new Error('History must render text with DOM nodes.'); }
  get selectedOptions() { return this.children.filter(child => child.value === this.value); }
  set length(value) { this.children.length = value; }
  setAttribute(key, value) { this.attributes.set(key, value); }
  focus() { this.focused = true; }
  addEventListener(event, handler) { this.handlers.set(event, handler); }
  append(...children) { this.children.push(...children); }
  querySelector() { return null; }
  add(option) { this.append(option); }
  replaceChildren(...children) { this.children = children; this.value = children[0]?.value ?? ''; }
}

class Option {
  constructor(textContent, value) { Object.assign(this, { textContent, value }); }
}

function dashboard(writeText = async () => {}, dataset = {}) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const names = ['suite', 'strategy', 'policy', 'environment', 'application', 'browsers', 'limit'];
  const field = name => element('history-' + name);
  field('limit').value = '10';
  element('history-filters').elements = { namedItem: field };
  const pending = [];
  const scheduled = [];
  runInNewContext(script, {
    AbortController, Intl, Option, URL, URLSearchParams,
    location: { href: 'http://127.0.0.1/synthetic-project/history.html', origin: 'http://127.0.0.1' },
    document: { documentElement: { dataset }, getElementById: element,
      createElement: () => new Element(), createElementNS: () => new Element() },
    localStorage: { getItem: () => null },
    navigator: { clipboard: { writeText } },
    setTimeout(callback) { scheduled.push(callback); return callback; },
    clearTimeout() {},
    FormData: class { *[Symbol.iterator]() {
      for (const name of names) if (!field(name).disabled) yield [name, field(name).value];
    } },
    fetch: (url, { signal }) => new Promise(resolve => pending.push({
      query: new URLSearchParams(url.split('?')[1]), signal, resolve,
    })),
  });
  return { field, pending, scheduled, async respond(payload, ok = true) {
    pending.shift().resolve({ ok, json: async () => ({ schemaVersion: 1, ...payload }) });
    await tick();
  } };
}

const options = { options: { suites: ['settlement'], strategies: [], environments: ['preview'],
  applications: [null, 'ledger'], browsers: ['chromium'] } };
const totals = matchingExecutions => ({ independent: { matchingExecutions, returnedExecutions: matchingExecutions } });
const trends = { records: [], groups: [], totals: totals(0) };
const criteria = { complete: 1, partial: 0, unavailable: 0, unknownApplicationInstances: 0 };

test('first-run guidance appears only when confirmed and clears when saved history arrives', async () => {
  const copied = [];
  const { field, respond, scheduled } = dashboard(async command => copied.push(command));
  await respond(options);
  await respond({ ...trends, firstExecution: true });
  assert.equal(field('onboarding').hidden, false);
  assert.equal(field('content').hidden, true);
  field('report-command').textContent = 'npm run report:html';
  await field('copy-report').handlers.get('click')();
  assert.deepEqual(copied, ['npm run report:html']);
  scheduled.shift()();
  await respond(options);
  await respond({ ...trends, totals: totals(1), firstExecution: false });
  assert.equal(field('onboarding').hidden, true);
  assert.match(field('pass-rate').children[0].textContent, /No eligible executions/);
  field('filters').handlers.get('change')();
  await respond({ ...trends, firstExecution: false });
  assert.equal(field('onboarding').hidden, true);
  assert.match(field('outcomes').children[0].textContent, /No executions match/);
  field('filters').handlers.get('change')();
  await respond(null, false);
  assert.equal(field('onboarding').hidden, true);
  assert.match(field('message').textContent, /History unavailable/);
});

function flaky(occurrences, coverage = criteria, ranking = []) {
  return { records: [], trend: [], totals: totals(1), metrics: {
    independent: { coverage, ranking, browserBreakdown: [], uniqueFlakyTests: occurrences,
      flakyOccurrences: occurrences, eligibleInstances: occurrences == null ? null : 1,
      flakyRate: occurrences == null ? null : occurrences * 100 },
    failedTestRerun: { coverage: { complete: 0, partial: 0, unavailable: 0 } },
  } };
}

test('views retain shared selections and stale analytics cannot replace the active response', async () => {
  const { field, pending, respond } = dashboard();
  assert.equal(pending[0].query.get('view'), 'trends');
  await respond(options);
  await respond(trends);
  assert.equal(field('rows').children[0].className, 'history-empty-row');
  assert.equal(field('rows').children[0].children[0].textContent, 'No matching executions.');
  for (const [name, value] of [['suite', 'settlement'], ['environment', 'preview'], ['application', 'ledger'],
    ['browsers', 'chromium'], ['limit', '30']]) field(name).value = value;
  field('flaky-view').handlers.get('click')();
  await respond(options);
  assert.deepEqual([...pending[0].query], [['kind', 'independent'], ['view', 'flaky'], ['suite', 'settlement'],
    ['environment', 'preview'], ['application', 'ledger'], ['browsers', 'chromium'], ['limit', '30']]);
  field('limit').value = 'all';
  field('filters').handlers.get('change')();
  const stale = pending.shift();
  assert.equal(stale.signal.aborted, true);
  assert.equal(pending[0].query.get('limit'), 'all');
  await respond(flaky(0));
  stale.resolve({ ok: true, json: async () => ({ schemaVersion: 1, ...flaky(1) }) });
  await tick();
  assert.match(field('flaky-coverage').textContent, /No confirmed flaky tests/);
  assert.equal(field('flaky-stats').children[3].children[1].textContent, '0%');
  const empty = field('flaky-ranking').children[0].children[0];
  assert.equal(empty.textContent, 'No confirmed flaky tests.');
  assert.equal(empty.className, 'flaky-empty-confirmed');
  assert.equal(field('flaky-ranking').children[0].className, 'history-empty-row');
  field('trends-view').handlers.get('click')();
  await respond({ options: { ...options.options, applications: [null] } });
  assert.equal(pending[0].query.get('application'), 'ledger');
  assert.equal(pending[0].query.get('limit'), 'all');
  await respond(trends);
  assert.equal(field('trends-panel').hidden, false);
  assert.equal(field('flaky-panel').hidden, true);
});

test('history renders hostile titles as text and distinguishes partial and unavailable coverage', async () => {
  const { field, respond } = dashboard();
  await respond(options);
  await respond(trends);
  field('flaky-view').handlers.get('click')();
  await respond(options);
  const hostile = '<img src=x onerror=alert(1)>';
  await respond(flaky(1, { ...criteria, unavailable: 1 }, [{
    titlePath: ['ledger\\test.spec.ts', hostile], file: 'ledger/test.spec.ts', application: null, browsers: [], occurrences: 1,
    lastFlakyAt: '2026-01-01T00:00:00.000Z', executions: [],
  }]));
  assert.match(field('flaky-coverage').textContent, /Partial historical coverage/);
  const [testCell] = field('flaky-ranking').children[0].children;
  assert.equal(field('flaky-ranking').children[0].className, undefined);
  assert.equal(testCell.children[0].textContent, hostile);
  assert.equal(testCell.children[0].children[0].textContent, 'ledger/test.spec.ts');
  assert.equal(testCell.children[0].children[1].children[0].textContent, 'Unavailable');
  field('filters').handlers.get('change')();
  await respond(flaky(null, { ...criteria, complete: 0, unavailable: 1 }));
  assert.match(field('flaky-coverage').textContent, /unavailable or have been cleaned/);
  assert.equal(field('flaky-stats').hidden, true);
  assert.match(field('flaky-stats-reasons').children[0].children[0].textContent, /Overall flaky rate/);
  assert.equal(field('flaky-ranking').children[0].children[0].textContent, 'Flaky test rankings are unavailable.');
  field('filters').handlers.get('change')();
  const insufficient = flaky(0);
  insufficient.metrics.independent.eligibleInstances = 0;
  insufficient.metrics.independent.flakyRate = null;
  await respond(insufficient);
  assert.equal(field('flaky-ranking').children[0].children[0].textContent, 'No eligible test instances.');
  assert.equal(field('flaky-ranking').children[0].children[0].className, undefined);
  field('filters').handlers.get('change')();
  await respond({ ...flaky(null, { ...criteria, complete: 0 }), totals: totals(0) });
  for (const id of ['flaky-ranking', 'flaky-browsers', 'flaky-executions']) {
    assert.equal(field(id).children[0].className, 'history-empty-row');
    assert.equal(field(id).children[0].children[0].textContent, 'No matching executions.');
  }
  field('filters').handlers.get('change')();
  await respond(null, false);
  assert.match(field('message').textContent, /Flaky analytics unavailable/);
  assert.equal(field('flaky-panel').hidden, true);
});

test('metric cards consolidate only unavailable values with genuinely shared reasons', async () => {
  const { field, respond } = dashboard();
  const content = id => field(id).children.map(item => item.children.map(child => child.textContent));
  await respond(options);
  await respond(trends);
  assert.deepEqual(content('stats'), [['Matching executions', '0']]);
  assert.deepEqual(content('stats-reasons'), [[
    'Comparable executions in series, Average clean pass rate, Average overall pass rate, Average duration (0 samples), Latest overall pass rate, Latest clean pass rate, Passed, Clean passed, Failed, Flaky, Skipped',
    'No executions match the selected filters.',
  ]]);

  const row = {
    id: 'run', kind: 'independent', executionType: 'independent', completedAt: '2026-01-01T00:00:00.000Z',
    selection: { suite: 'settlement', environment: 'preview', application: null, browsers: ['chromium'], scope: 'suite' },
    status: 'completed', outcome: 'failed', metricsStatus: 'complete',
    counts: { passed: 0, failed: 1, flaky: 0, skipped: 0 }, passRate: 0, durationMs: 1000,
    comparison: { eligibility: 'comparable', groupId: '1', seriesId: '1/1', coverageVerified: true },
  };
  const series = { id: '1/1', runIds: [row.id], counts: row.counts, contributingExecutions: 1, averagePassRate: 0, latestPassRate: 0 };
  const selection = { records: [row], totals: totals(1), groups: [{ id: '1', latestPassRate: 0, series: [series] }] };
  field('filters').handlers.get('change')();
  await respond(selection);
  assert.equal(field('stats-unavailable').hidden, true);
  assert.deepEqual(content('stats').slice(1), [['Comparable executions in series', '1'], ['Average clean pass rate', '0%'],
    ['Average overall pass rate', '0%'],
    ['Average duration (1 sample)', '1 s']]);
  assert.deepEqual(content('outcome-stats'), [['Passed', '0'], ['Clean passed', '0'], ['Failed', '1'], ['Flaky', '0'], ['Skipped', '0']]);
  assert.equal(field('latest-pass-rate').textContent, 'Latest overall pass rate 0% · Latest clean pass rate 0%');
  const passChart = field('pass-rate');
  const marks = passChart.children[1].children[0].children.filter(node => node.attributes.get('role') === 'button');
  assert.deepEqual(marks.map(node => node.attributes.get('class')), ['point clean-rate', 'point overall-rate']);

  field('filters').handlers.get('change')();
  const newest = { ...row, id: 'missing', counts: null, metricsStatus: 'unavailable', passRate: null,
    comparison: { eligibility: 'unavailable', groupId: '1', seriesId: null } };
  await respond({ ...selection, records: [newest, row], totals: totals(2), groups: [{ ...selection.groups[0], latestPassRate: null }] });
  assert.equal(content('stats').length, 5);
  assert.deepEqual(content('stats-reasons'), []);
  assert.match(field('series-note').textContent, /The newest matching execution has unavailable metrics/);

  field('flaky-view').handlers.get('click')();
  await respond(options);
  await respond(flaky(0));
  assert.equal(field('flaky-stats-unavailable').hidden, true);
  assert.deepEqual(content('flaky-stats'), [
    ['Unique flaky tests', '0'], ['Flaky occurrences', '0'], ['Eligible test instances', '1'], ['Overall flaky rate', '0%'],
  ]);
  field('filters').handlers.get('change')();
  const insufficient = flaky(0);
  Object.assign(insufficient.metrics.independent, { eligibleInstances: 0, flakyRate: null });
  await respond(insufficient);
  assert.deepEqual(content('flaky-stats-reasons'), [['Overall flaky rate', 'No eligible test instances.']]);
  assert.deepEqual(content('flaky-stats').map(([, value]) => value), ['0', '0', '0']);

  field('filters').handlers.get('change')();
  await respond(flaky(null, { ...criteria, complete: 0, unavailable: 1 }));
  assert.equal(field('flaky-stats').hidden, true);
  assert.deepEqual(content('flaky-stats-reasons'), [[
    'Unique flaky tests, Flaky occurrences, Eligible test instances, Overall flaky rate',
    'Native results are unavailable or have been cleaned.',
  ]]);
});

test('gate approval distinguishes clean test results, unavailable outcomes and the selected series', async () => {
  const { field, respond } = dashboard(undefined, { historyKind: 'gate' });
  const counts = { passed: 1, failed: 0, flaky: 0, skipped: 1 };
  const row = (n, status, eligible, durationMs = n * 1000) => ({
    kind: 'gate', id: 'gate-' + n, strategy: 'release', outcome: status, status, passRate: 1, counts, durationMs,
    completedAt: '2026-01-0' + n + 'T00:00:00.000Z', selection: { environment: 'sit' }, stages: [],
    blockingStage: status === 'blocked' ? 'regression' : null, reason: 'unexpected-skips',
    policy: { skipPolicy: 'unexpected-only', failOnFlaky: true },
    comparison: { groupId: '1', seriesId: eligible ? '1/1' : null },
  });
  const blocked = [row(2, 'blocked', true), row(1, 'blocked', true)];
  const passed = [row(5, 'passed', true, null), row(4, 'passed', true), row(3, 'passed', true)];
  const interrupted = row(7, 'interrupted', false);
  const unavailable = row(6, 'blocked', false);
  const payload = (records, comparable) => ({
    records, totals: { gate: { matchingExecutions: records.length, returnedExecutions: records.length } },
    groups: comparable.length ? [{ id: '1', latestPassRate: 1, series: [{
      id: '1/1', runIds: comparable.map(record => record.id).reverse(),
      contributingExecutions: comparable.length, averagePassRate: 1, counts,
    }] }] : [],
  });
  const approval = () => field('approval-stats').children.map(item => item.children[1].textContent);
  await respond(options);
  await respond(payload(blocked, blocked));
  assert.equal(field('approval-stats').children[0].children[0].textContent, 'Latest gate outcome in series');
  assert.deepEqual(approval(), ['Blocked', '0%', '2', '0 / 2']);
  assert.equal(field('stats').children[2].children[1].textContent, '100%');
  field('filters').handlers.get('change')();
  await respond(payload([interrupted, unavailable, ...passed, ...blocked], [...passed, ...blocked]));
  assert.deepEqual(approval(), ['Passed', '60%', '5', '3 / 5']);
  assert.match(field('approval-scope').textContent, /1 interrupted · 1 with comparison unavailable/);
  assert.deepEqual(field('stats').children[3].children.map(item => item.textContent), ['Average duration (4 samples)', '2.5 s']);
  const descendants = node => [node, ...node.children.filter(child => child instanceof Element).flatMap(descendants)];
  const chart = field('approval-chart');
  const markers = descendants(chart).filter(node => node.attributes.get('class')?.startsWith('point '));
  assert.deepEqual(markers.map(node => node.attributes.get('class')),
    ['point blocked', 'point blocked', 'point passed', 'point passed', 'point passed']);
  assert.match(markers[0].attributes.get('aria-label'), /gate-1 · Blocked · Gate approval: 0%/);
  assert.match(markers.at(-1).attributes.get('aria-label'), /gate-5 · Passed · Gate approval: 100%/);
  const legend = chart.children.find(node => node.className === 'history-legend');
  assert.deepEqual(legend.children.map(node => [node.dataset.outcome, node.textContent]),
    [['passed', 'Passed (100%)'], ['blocked', 'Blocked (0%)']]);
  field('filters').handlers.get('change')();
  await respond(payload([interrupted, unavailable], []));
  assert.deepEqual(approval(), ['Unavailable', 'Unavailable', '0', '0 / 0']);
});

test('charts render confirmed zero, missing evidence, and disconnected series separately', async () => {
  const { field, respond } = dashboard();
  const completedAt = '2026-01-01T00:00:00.000Z';
  const row = (id, counts, passRate, seriesId) => ({
    id, kind: 'independent', selection: { suite: 'settlement', environment: 'preview', application: null,
      browsers: ['chromium'], scope: 'suite' },
    completedAt, executionType: 'independent', counts, passRate, durationMs: 1000, status: 'completed',
    comparison: { groupId: '1', seriesId, coverageVerified: true },
  });
  const outcome = (passed, failed = 0) => ({ passed, failed, flaky: 0, skipped: 0 });
  const records = [
    row('latest', outcome(1), 1, '1/2'),
    row('missing', null, null, null),
    row('failed', outcome(0, 1), 0, '1/1'),
    row('zero', outcome(0), null, null),
  ];
  await respond(options);
  await respond(trends);
  assert.match(field('outcomes').children[0].textContent, /No executions match/);
  assert.equal(field('pass-rate').children[0].className, 'history-chart-empty hint');
  field('filters').handlers.get('change')();
  await respond({ records: [records[1]], totals: totals(1), groups: [] });
  assert.match(field('outcomes').children[0].textContent, /Outcome counts are unavailable/);
  assert.equal(field('outcomes').children.length, 1);
  field('filters').handlers.get('change')();
  await respond({ records, totals: totals(4), groups: [{ id: '1', latestPassRate: 1, series: [
    { id: '1/1', runIds: ['failed'], counts: outcome(0, 1), averagePassRate: 0, latestPassRate: 0, contributingExecutions: 1 },
    { id: '1/2', runIds: ['latest'], counts: outcome(1), averagePassRate: 1, latestPassRate: 1, contributingExecutions: 1,
      breakBefore: 'unavailable-results' },
  ] }] });
  const svg = id => field(id).children[1].children[0];
  const has = (chart, key, value) => chart.children.filter(mark => mark.attributes.get(key) === value);
  const results = svg('outcomes');
  assert.ok(field('series').children.every(option => /Settlement · PREVIEW/.test(option.textContent)));
  assert.ok(field('series').children.every(option => !/Group 1, series/.test(option.textContent)));
  assert.equal(has(results, 'data-history-marker', 'gap').length, 1);
  const zero = results.children.find(mark => mark.children.some(child => child.attributes.get('class') === 'zero'));
  assert.match(zero.attributes.get('aria-label'), /zero.*Clean passed 0/);
  const passRate = svg('pass-rate');
  const points = has(passRate, 'class', 'point clean-rate');
  assert.ok(passRate.children.some(node => node.textContent === '100%'));
  assert.equal(points.length, 2);
  assert.match(points[0].attributes.get('aria-label'), /failed.*Clean pass rate: 0%/);
  points[0].handlers.get('focus')();
  assert.equal(field('pass-rate').children[3].textContent, points[0].attributes.get('aria-label'));
  assert.equal(has(passRate, 'class', 'trend').length, 0);
  assert.equal(has(passRate, 'data-history-marker', 'break').length, 1);
  assert.match(field('pass-rate').children.at(-1).textContent, /No two eligible points/);

  field('flaky-view').handlers.get('click')();
  await respond(options);
  await respond({ ...flaky(0), records, trend: [{ kind: 'independent', groupId: '1', series: [
    { id: '1/2', breakBefore: null, points: [{ id: 'latest', flakyRate: 0 }] },
  ] }] });
  assert.match(has(svg('flaky-rate'), 'class', 'point')[0].attributes.get('aria-label'), /Flaky rate: 0%/);
  assert.match(has(svg('flaky-occurrences'), 'class', 'point')[0].attributes.get('aria-label'), /Flaky test instances: 0 · Outcome counts:/);
  assert.match(field('flaky-rate').children.at(-1).textContent, /A trend line needs two eligible points/);
  field('filters').handlers.get('change')();
  await respond(flaky(null));
  assert.match(field('flaky-rate').children[0].textContent, /No eligible executions/);
  assert.equal(field('flaky-rate').children[0].className, 'history-chart-empty hint');
  field('filters').handlers.get('change')();
  const recovered = records.filter(record => record.comparison.seriesId)
    .map(record => ({ ...record, comparison: { ...record.comparison, seriesId: '1/1' } }));
  await respond({ ...flaky(0), records: recovered, trend: [{ kind: 'independent', groupId: '1', series: [
    { id: '1/1', points: [{ id: 'failed', flakyRate: 0 }, { id: 'latest', flakyRate: 0 }] },
  ] }] });
  assert.equal(has(svg('flaky-rate'), 'class', 'point').length, 2);
  assert.equal(has(svg('flaky-rate'), 'class', 'trend').length, 1);
});

test('small charts fill the measured width and dense charts keep a scrollable plot', async () => {
  const { field, respond } = dashboard();
  const target = field('outcomes');
  let width = 900;
  Object.defineProperty(target, 'clientWidth', { get: () => field('trends-panel').hidden ? 0 : width });
  const records = Array.from({ length: 30 }, (_, index) => ({
    id: String(index), kind: 'independent', executionType: 'independent',
    selection: { suite: 'settlement', environment: 'preview', application: null, browsers: ['chromium'], scope: 'suite' },
    completedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 },
    comparison: { eligibility: 'unavailable' },
  }));
  await respond(options);
  const show = selected => respond({ records: selected, groups: [], totals: totals(selected.length) });
  await show(records.slice(0, 2));
  const chart = () => target.children[1].children[0];
  assert.equal(chart().attributes.get('width'), 900);
  const bars = chart().children.filter(mark => mark.attributes.get('role') === 'button').map(mark => mark.children[0]);
  const [first, last] = bars.map(bar => bar.attributes.get('x'));
  assert.ok(last - first > 650);
  assert.ok(bars[0].attributes.get('width') > 30);
  width = 320;
  field('filters').handlers.get('change')();
  await show(records);
  assert.ok(chart().attributes.get('width') > 320);
  assert.equal(target.children[1].tabIndex, 0);
  assert.equal(chart().children.filter(mark => mark.attributes.get('role') === 'button').length, 30);
});

test('chart activation reveals recorded details and opens only the exact authorised execution', async () => {
  const { field, respond } = dashboard();
  const id = 'run-20260101T100000000Z-' + 'a'.repeat(32);
  const href = '/synthetic-project/_executions/independent/' + id + '/';
  const record = {
    id, kind: 'independent', completedAt: '2026-01-01T10:00:00Z', outcome: 'passed', durationMs: 2500,
    selection: { suite: 'sanity', environment: 'sit', browsers: ['chromium'] },
    counts: { passed: 2, failed: 0, flaky: 0, skipped: 1 }, comparison: { seriesId: '1/1' },
  };
  await respond(options);
  const show = dashboardHref => respond({ records: [{ ...record, dashboardHref }], totals: totals(1), groups: [] });
  await show(href);
  const chart = field('outcomes');
  const mark = () => chart.children[1].children[0].children.find(node => node.attributes.get('role') === 'button');
  const required = /UTC.*Outcome counts: Clean passed 2 · Failed 0 · Passed on retry \(Flaky\) 0 · Skipped 1 · Duration: 2.5 s/;
  assert.match(mark().attributes.get('aria-label'), required);
  for (const event of ['focus', 'pointerenter']) {
    mark().handlers.get(event)();
    assert.match(chart.children[3].textContent, required);
  }
  let cancelled = false;
  mark().handlers.get('keydown')({ key: 'Enter', preventDefault() { cancelled = true; } });
  assert.equal(cancelled, true);
  const info = chart.children.at(-1);
  assert.match(info.children[0].textContent, /UTC/);
  assert.match(info.children[2].textContent, /Sanity · SIT.*Chromium.*Passed 2.*Duration 2.5 s.*Eligible for comparison/);
  assert.equal(info.children.at(-1).href, href);
  assert.equal(info.children.at(-1).focused, true);
  field('filters').handlers.get('change')();
  await show(href.replace('a'.repeat(32), 'b'.repeat(32)));
  mark().handlers.get('click')();
  const unavailable = chart.children.at(-1);
  assert.equal(unavailable.children.at(-1).textContent, 'Dashboard unavailable');
  assert.equal(unavailable.children.at(-1).href, undefined);
  assert.equal(unavailable.focused, true);
});

test('flaky defaults follow the newest finite eligible series and retain explicit choices through filter changes', async () => {
  const { field, respond } = dashboard(undefined, { historyView: 'flaky' });
  const record = (id, day) => ({
    id, kind: 'independent', completedAt: '2026-01-0' + day + 'T00:00:00Z',
    selection: { suite: 'sanity', environment: 'sit', application: null, browsers: ['chromium'] },
    comparison: { seriesId: id }, counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 },
  });
  const older = record('older', 1);
  const latest = record('latest', 2);
  const missing = record('missing', 3);
  const series = (id, run, flakyRate) => ({ groupId: id, series: [{ id, points: [{ id: run.id, flakyRate }] }] });
  const records = [missing, latest, older];
  const show = trend => respond({ ...flaky(0), records, trend, totals: totals(3) });
  await respond(options);
  await show([series('older-id', older, 50), series('ineligible-id', missing, null), series('latest-id', latest, 0)]);
  const select = field('flaky-group');
  assert.equal(select.value, 'latest-id');
  assert.equal(select.children.length, 2);
  select.value = 'older-id';
  select.handlers.get('change')();
  field('filters').handlers.get('change')();
  await show([series('older-renumbered', older, 50), series('latest-renumbered', latest, 0)]);
  assert.equal(select.value, 'older-renumbered');
  field('filters').handlers.get('change')();
  await show([series('older-renumbered', missing, null), series('latest-renumbered', latest, 0)]);
  assert.equal(select.value, 'latest-renumbered');
  field('filters').handlers.get('change')();
  await show([series('only-unavailable', missing, null)]);
  assert.equal(select.value, '');
  assert.equal(select.disabled, true);
});

test('history explains recorded eligibility and presents browser names without changing selectors', async () => {
  const { field, respond } = dashboard();
  const browsers = ['chromium', 'firefox', 'webkit', 'Custom-Preview'];
  const selection = { suite: 'settlement', environment: 'preview', application: null, browsers, scope: 'suite' };
  const eligible = { id: 'eligible', kind: 'independent', selection, executionType: 'independent',
    status: 'completed', outcome: 'passed', completedAt: '2026-01-01T00:00:00.000Z',
    counts: { passed: 1, failed: 0, flaky: 0, skipped: 0 }, passRate: 1, durationMs: 1000,
    comparison: { eligibility: 'comparable', groupId: '1', seriesId: '1/1', coverageVerified: true, population: 'known' } };
  const outside = (id, extra) => ({ ...eligible, id, ...extra, comparison: { eligibility: 'excluded' } });
  const unavailable = { eligibility: 'unavailable', groupId: '1', seriesId: null, coverageVerified: false, population: 'known' };
  const unguarded = { ...eligible, id: 'unguarded', metricsStatus: 'complete',
    comparison: { ...unavailable, reason: 'forbid-only-unverified' } };
  const records = [eligible, unguarded, { ...unguarded, id: 'unverified', comparison: unavailable },
    outside('filtered', { selection: { ...selection, scope: 'filtered' } }),
    outside('rerun', { executionType: 'failed-test-rerun' }),
    outside('missing', { counts: null, metricsStatus: 'unavailable' }),
    outside('partial', { metricsStatus: 'partial' }),
    { ...unguarded, id: 'application', selection: { ...selection, application: 'ledger' } },
    { ...unguarded, id: 'unrecorded-suite', selection: { ...selection, suite: null } }];
  const namedOptions = { options: { ...options.options, browsers: [browsers.join(',')] } };
  await respond(namedOptions);
  await respond({ records, totals: totals(records.length), groups: [{ id: '1', latestPassRate: 1, series: [
    { id: '1/1', runIds: ['eligible'], counts: eligible.counts, latestPassRate: 1, averagePassRate: 1, contributingExecutions: 1 },
  ] }] });
  const option = field('browsers').children.at(-1);
  assert.equal(option.value, browsers.join(','));
  assert.equal(option.textContent, 'Chromium + Firefox + WebKit + Custom-Preview');
  assert.equal(field('rows').children[0].children[5].children[0], option.textContent);
  assert.match(field('series').children[0].textContent, /Settlement.*PREVIEW/i);
  const [context, fullSeries] = field('series-details').children;
  assert.match(context.textContent, /Chromium \+ Firefox \+ WebKit \+ Custom-Preview/);
  const firstReference = fullSeries.children[1].children[0];
  assert.equal(firstReference.children[1].children[1].children[0].textContent, 'eligible');
  const labels = field('rows').children.map(row => row.children[6].children[0].children[1].children.map(item => item.textContent));
  assert.deepEqual(labels, [
    ['Eligible for trends', 'Results and execution coverage were verified.'],
    ['Comparison unavailable', 'Playwright did not verify that focused tests were forbidden. For a comparable Settlement run, use npm run test:suite -- settlement --forbid-only.'],
    ['Comparison unavailable', 'Full execution coverage could not be verified.'],
    ['Excluded from trends', 'The execution used a restricted test scope.'],
    ['Excluded from trends', 'Reruns cover recorded failures only.'],
    ['Excluded from trends', 'Native result evidence is unavailable.'],
    ['Excluded from trends', 'Result evidence is incomplete.'],
    ['Comparison unavailable', 'Playwright did not verify that focused tests were forbidden. For a comparable Settlement run, use npm run test:suite -- settlement --app=ledger --forbid-only.'],
    ['Comparison unavailable', 'Playwright did not verify that focused tests were forbidden. Run the suite again with --forbid-only to compare it.'],
  ]);
  assert.match(field('pass-rate').children.at(-1).textContent, /One comparable execution/);

  field('flaky-view').handlers.get('click')();
  await respond(namedOptions);
  await respond({ ...flaky(0, criteria, [{
    titlePath: ['Case'], file: 'case.spec.ts', browsers: [{ browser: 'webkit', occurrences: 1 }],
    executions: [], occurrences: 1,
  }]), records: [{ ...eligible, coverage: 'partial' }] });
  const note = field('flaky-executions').children[0].children[0].children[0].children[2];
  assert.equal(note.children[1].textContent, 'Flaky evidence is incomplete for this selection.');
  assert.equal(field('flaky-ranking').children[0].children[0].children[0].children[1].children[1].children[0].textContent, 'WebKit (1)');
});

test('ranking expands a full-width panel and progressively reveals all saved references', async () => {
  const { field, respond } = dashboard();
  await respond(options);
  await respond(trends);
  field('flaky-view').handlers.get('click')();
  await respond(options);
  const executions = Array.from({ length: 107 }, (_, index) => ({ id: 'gate-' + index.toString(16).padStart(32, '0'),
    stages: ['regression'], dashboardHref: null }));
  const first = executions[0];
  first.dashboardHref = '/synthetic-project/_executions/gate/' + first.id + '/';
  const payload = flaky(1, criteria, [{
    titlePath: ['Case'], file: 'case.spec.ts', application: 'ledger', browsers: [{ browser: 'chromium', occurrences: 107 }],
    executions, occurrences: 107, eligibleInstances: 107, flakyRate: 100, lastFlakyAt: '2026-01-01T10:00:00Z', nativeTestId: 'native-1',
  }]);
  payload.records = [{ ...first, kind: 'gate', strategy: 'release', outcome: 'blocked', completedAt: '2026-01-01T10:00:00Z',
    selection: { environment: 'sit', application: null }, comparison: {} }];
  await respond(payload);
  const [row, detail] = field('flaky-ranking').children;
  assert.equal(row.children.length, 5);
  const toggle = row.children[4].children[0];
  assert.equal(toggle.textContent, '107 executions');
  assert.equal(detail.hidden, true);
  assert.equal(detail.children[0].colSpan, 5);
  const panel = detail.children[0].children[0];
  assert.equal(panel.children.length, 0);
  toggle.handlers.get('click')();
  assert.equal(toggle.attributes.get('aria-expanded'), 'true');
  const [, facts, region, more] = panel.children;
  assert.equal(facts.children.at(-1).children[1].textContent, 'native-1');
  assert.equal(region.attributes.get('aria-label'), 'Execution references');
  const [head, body] = region.children[0].children;
  assert.deepEqual(head.children[0].children.map(child => [child.scope, child.textContent]),
    ['Execution ID', 'Completed (UTC)', 'Stage', 'Execution outcome', 'Dashboard action'].map(title => ['col', title]));
  assert.equal(body.children.length, 3);
  const cells = body.children[0].children;
  assert.equal(cells.length, 5);
  assert.equal(cells[1].children[0].dateTime, payload.records[0].completedAt);
  assert.equal(cells[2].children[0], 'Regression');
  assert.equal(cells[3].children[0].textContent, 'Blocked');
  assert.equal(cells[4].children[0].href, first.dashboardHref);
  assert.equal(body.children[1].children[4].children[0].textContent, 'Dashboard unavailable');
  while (!more.hidden) more.handlers.get('click')();
  assert.equal(body.children.length, executions.length);
  assert.equal(body.children.at(-1).children[0].children[0].children[0].children[1].children[0].textContent, executions.at(-1).id);
  toggle.handlers.get('click')();
  assert.equal(detail.hidden, true);
  assert.equal(toggle.attributes.get('aria-expanded'), 'false');
});

test('compact ranking uses accessible bars on a shared scale and does not make an unavailable value zero', async () => {
  const { field, respond } = dashboard(undefined, { historyView: 'flaky' });
  const row = (flakyRate, index) => ({ titlePath: ['Case ' + index], browsers: [], executions: [],
    occurrences: 3 - index, eligibleInstances: 5, flakyRate });
  await respond(options);
  await respond(flaky(1, criteria, [0, 40, 100, null].map(row)));
  const rows = field('flaky-ranking').children.filter((_, index) => index % 2 === 0);
  const rates = rows.map(row => row.children[3].children[0]);
  assert.deepEqual(rates.map(rate => rate.children[0].textContent), ['0%', '40%', '100%', 'Unavailable']);
  assert.deepEqual(rates.slice(0, 3).map(rate => {
    const meter = rate.children[1];
    return [meter.min, meter.max, meter.value, meter.attributes.get('aria-valuetext')];
  }), [[0, 100, 0, '0%'], [0, 100, 40, '40%'], [0, 100, 100, '100%']]);
  assert.equal(rates[3].children.length, 1);
});

test('execution coverage abbreviates display IDs and copies the unchanged execution ID', async () => {
  const copied = [];
  let clipboardUnavailable = false;
  const { field, respond } = dashboard(async value => {
    if (clipboardUnavailable) throw new Error('Clipboard unavailable');
    copied.push(value);
  });
  const id = 'run-20260101T100000000Z-' + 'a'.repeat(32);
  const sourceRunId = 'run-20260101T090000000Z-' + 'b'.repeat(32);
  const dashboardHref = '/synthetic-project/_executions/independent/' + id + '/';
  await respond(options);
  await respond(trends);
  field('flaky-view').handlers.get('click')();
  await respond(options);
  await respond({ ...flaky(0), records: [{
    id, sourceRunId, dashboardHref, completedAt: '2026-01-01T10:00:00Z', kind: 'independent',
    executionType: 'failed-test-rerun', outcome: 'passed', coverage: 'complete', counts: { flaky: 0 }, eligibleInstances: 1,
    selection: { suite: 'settlement', environment: 'preview', application: 'ledger', browsers: ['chromium'], scope: 'filtered' },
    comparison: { eligibility: 'excluded' },
  }] });
  const [execution, coverage, occurrences, eligible, link] = field('flaky-executions').children[0].children;
  const [reference, , eligibility] = execution.children[0].children;
  const [details, copy, feedback] = reference.children;
  const [toggle, full, metadata] = details.children;
  assert.equal(toggle.children[1].textContent, 'run-…aaaaaaaaaaaa');
  assert.equal(full.children[0].textContent, id);
  assert.deepEqual(metadata.children.slice(0, 2).map(item => item.textContent), ['Source run ID', sourceRunId]);
  assert.equal(coverage.children[0].textContent, 'Complete');
  assert.equal(eligibility.children[0].textContent, 'Excluded from trends');
  assert.equal(occurrences.children[0], '0');
  assert.equal(eligible.children[0], '1');
  assert.equal(link.children[0].href, dashboardHref);
  await copy.handlers.get('click')();
  assert.deepEqual(copied, [id]);
  assert.equal(feedback.textContent, 'Execution ID copied.');
  clipboardUnavailable = true;
  await copy.handlers.get('click')();
  assert.match(feedback.textContent, /Select and copy the full ID/);
  assert.equal(full.children[0].textContent, id);
});
