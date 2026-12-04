import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../dashboard/assets/history.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

class Element {
  children = [];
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
  addEventListener(event, handler) { this.handlers.set(event, handler); }
  append(...children) { this.children.push(...children); }
  add(option) { this.append(option); }
  replaceChildren(...children) { this.children = children; this.value = children[0]?.value ?? ''; }
}

class Option {
  constructor(textContent, value) { Object.assign(this, { textContent, value }); }
}

function dashboard() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const names = ['suite', 'strategy', 'environment', 'application', 'browsers', 'limit'];
  const field = name => element('history-' + name);
  field('limit').value = '10';
  element('history-filters').elements = { namedItem: field };
  const pending = [];
  runInNewContext(script, {
    AbortController, Intl, Option, URL, URLSearchParams,
    location: { href: 'http://127.0.0.1/synthetic-project/history.html', origin: 'http://127.0.0.1' },
    document: { documentElement: { dataset: {} }, getElementById: element,
      createElement: () => new Element(), createElementNS: () => new Element() },
    localStorage: { getItem: () => null },
    FormData: class { *[Symbol.iterator]() {
      for (const name of names) if (!field(name).disabled) yield [name, field(name).value];
    } },
    fetch: (url, { signal }) => new Promise(resolve => pending.push({
      query: new URLSearchParams(url.split('?')[1]), signal, resolve,
    })),
  });
  return { field, pending, async respond(payload, ok = true) {
    pending.shift().resolve({ ok, json: async () => ({ schemaVersion: 1, ...payload }) });
    await tick();
  } };
}

const options = { options: { suites: ['settlement'], strategies: [], environments: ['preview'],
  applications: [null, 'ledger'], browsers: ['chromium'] } };
const totals = matchingExecutions => ({ independent: { matchingExecutions, returnedExecutions: matchingExecutions } });
const trends = { records: [], groups: [], totals: totals(0) };
const criteria = { complete: 1, partial: 0, unavailable: 0, unknownApplicationInstances: 0 };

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
    titlePath: [hostile], file: 'ledger/test.spec.ts', application: null, browsers: [], occurrences: 1,
    lastFlakyAt: '2026-01-01T00:00:00.000Z', executions: [],
  }]));
  assert.match(field('flaky-coverage').textContent, /Partial historical coverage/);
  const [testCell, applicationCell] = field('flaky-ranking').children[0].children;
  assert.equal(testCell.children[0].textContent, hostile);
  assert.equal(applicationCell.children[0], 'Unavailable');
  field('filters').handlers.get('change')();
  await respond(flaky(null, { ...criteria, complete: 0, unavailable: 1 }));
  assert.match(field('flaky-coverage').textContent, /unavailable or have been cleaned/);
  assert.equal(field('flaky-stats').children[3].children[1].textContent, 'Unavailable');
  field('filters').handlers.get('change')();
  await respond(null, false);
  assert.match(field('message').textContent, /Flaky analytics unavailable/);
  assert.equal(field('flaky-panel').hidden, true);
});
