import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const dashboard = new URL('../dashboard/', import.meta.url);
const script = readFileSync(new URL('assets/dashboard.js', dashboard), 'utf8');
const markup = readFileSync(new URL('index.html', dashboard), 'utf8');
const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
const runId = 'run-20260101T100000000Z-' + 'a'.repeat(32);
const differentRun = 'run-20260101T120000000Z-' + 'b'.repeat(32);
const startedAt = '2026-01-01T10:00:00.000Z';
const first = {
  runId, browser: 'chromium', testId: 'CASE-1', title: 'CASE-1 – Record processing', type: 'Record JSON',
  path: 'runtime/first.json', name: 'original-first.json', size: 120, environment: 'qa',
  executedAt: '2026-01-01T10:00:01.000Z', repeatIndex: 0, retry: 0, application: 'records',
};
const second = {
  ...first, browser: 'firefox', testId: 'CASE-2', title: 'Review entry', type: 'Review JSON', path: 'runtime/second.json',
  name: 'original-second.json', executedAt: '2026-01-01T10:00:02.000Z', repeatIndex: 1, retry: 1, application: 'reviews',
};
const summaryFor = (runtime, mode = 'local') => ({
  mode, runtime, suite: 'regression', environment: 'qa', startedAt,
  runtimeZip: 'runtime/exports.zip', runtimeStatus: { state: 'available' },
});

function fixture() {
  function element(tag) {
    return {
      tag, children: [], attributes: {}, options: [], value: '', textContent: '',
      set selectedIndex(value) { if (value === 0) this.value = ''; },
      set length(value) { this.options.length = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children.length = 0; },
      add(option) { this.options.push(option); },
      setAttribute(key, value) { this.attributes[key] = value; },
      insertRow() { const row = element('tr'); this.append(row); return row; },
      insertCell() { const cell = element('td'); this.append(cell); return cell; },
      showModal() { this.open = true; },
    };
  }
  const elements = new Map(ids.map(id => [id, element(id)]));
  const node = id => elements.get(id);
  const requests = [];
  const clipboard = [];
  const context = {
    document: {
      getElementById: id => ['theme', 'execution-status'].includes(id) ? null : node(id),
      createElement: element,
    },
    Option: function (text, value) { this.textContent = text; this.value = value; },
    fetch: async url => { requests.push(url); return { ok: true, text: async () => '{"example":true}' }; },
    navigator: { clipboard: { writeText: async value => clipboard.push(value) } },
  };
  const render = (summary, application) => runInNewContext(script + '\nrenderDownloads(summary, application);',
    { ...context, summary, application });
  function filter(key, value) {
    node('filter-' + key).value = value;
    node('filter-' + key).onchange();
  }
  return { node, render, filter, requests, clipboard };
}

test('runtime exports show four columns, shared execution context and accessible actions in every mode', async () => {
  assert.deepEqual([...markup.matchAll(/<th scope="col">(.*?)<\/th>/g)].slice(-4).map(([, label]) => label),
    ['Test case', 'Browser', 'Export', 'Actions']);
  for (const mode of ['local', 'internal', 'public']) {
    const { node, render, requests, clipboard } = fixture();
    render(summaryFor([first, second], mode));
    assert.equal(node('runtime-context').textContent, 'QA · Regression suite · 1 Jan 2026, 10:00:00 UTC');
    assert.equal(node('runtime-count').textContent, '2 exports');
    assert.equal(node('runtime-zip').href, './runtime/exports.zip');
    const [testCase, browser, type, actions] = node('runtime-rows').children[0].children;
    assert.deepEqual(testCase.children.map(child => child.textContent), ['CASE-1', 'Record processing']);
    assert.equal(browser.textContent, 'Chromium');
    assert.equal(browser.children.length, 0);
    assert.equal(type.textContent, 'Record JSON');
    const [view, download] = actions.children[0].children;
    assert.equal(view.attributes['aria-label'], 'View JSON for CASE-1 on Chromium, Repeat 0 / retry 0');
    assert.equal(view.children[0].attributes['aria-hidden'], 'true');
    assert.match(download.attributes['aria-label'], /^Download JSON for CASE-1/);
    assert.equal(download.href, './runtime/first.json');
    assert.equal(download.download, first.name);
    const [toggle, metadata] = actions.children[1].children;
    assert.equal(toggle.textContent, 'Details');
    assert.deepEqual(metadata.children.map(child => child.textContent), [
      'Full run ID', runId, 'Filename', first.name, 'File size', '120 bytes', 'Environment', 'QA',
      'Execution timestamp', first.executedAt, 'Attempt', 'Repeat 0 / retry 0',
    ]);
    await view.onclick();
    assert.equal(node('json-dialog').open, true);
    assert.equal(node('json-content').textContent, '{"example":true}');
    await node('json-copy').onclick();
    assert.deepEqual(requests, ['./runtime/first.json']);
    assert.deepEqual(clipboard, ['{"example":true}']);
  }
});

test('filters update counts and shared context while preserving mixed rows, ZIP scope and safe paths', () => {
  const { node, render, filter } = fixture();
  const mixed = { ...second, runId: differentRun, environment: 'uat', executedAt: '2026-01-01T12:00:01.000Z' };
  const unsafe = { ...first, path: 'runtime/../private.json' };
  render(summaryFor([first, mixed, unsafe]));
  assert.equal(node('runtime-context').hidden, true);
  const [, browser] = node('runtime-rows').children[1].children;
  assert.equal(browser.children[0].textContent, 'UAT · run-…bbbbbbbbbbbb · 1 Jan 2026, 12:00:01 UTC');
  assert.equal(node('runtime-count').textContent, '2 exports');

  filter('browser', 'firefox');
  filter('testId', 'CASE-2');
  filter('attempt', 'Repeat 1 / retry 1');
  assert.equal(node('runtime-context').textContent, 'UAT · 1 Jan 2026, 12:00:01 UTC');
  assert.equal(node('runtime-count').textContent, 'Showing 1 of 2 exports');
  assert.equal(node('runtime-zip').hidden, false);
  filter('testId', 'CASE-1');
  assert.equal(node('runtime-context').hidden, true);
  assert.equal(node('runtime-count').textContent, 'Showing 0 of 2 exports');
  assert.equal(node('runtime-rows').children[0].children[0].colSpan, 4);

  render(summaryFor([first, mixed]), 'records');
  assert.equal(node('runtime-count').textContent, '1 export');
  assert.equal(node('runtime-zip').hidden, true);
  assert.equal(node('runtime-rows').children.length, 1);
});
