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

function fixture(loadText = async () => '{"example":true}') {
  function element(tag) {
    return {
      tag, children: [], attributes: {}, options: [], value: '', textContent: '',
      set innerHTML(_) { throw new Error('Artifact content must be displayed as text.'); },
      set selectedIndex(value) { if (value === 0) this.value = ''; },
      set length(value) { this.options.length = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      classList: { add() {} },
      add(option) { this.options.push(option); },
      setAttribute(key, value) { this.attributes[key] = value; },
      insertRow() { const row = element('tr'); this.append(row); return row; },
      insertCell() { const cell = element('td'); this.append(cell); return cell; },
      createTHead() { const head = element('thead'); this.append(head); return head; },
      createTBody() { const body = element('tbody'); this.append(body); return body; },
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
      createElementNS: (_namespace, tag) => element(tag),
    },
    Option: function (text, value) { this.textContent = text; this.value = value; },
    fetch: async url => { requests.push(url); return { ok: true, text: () => loadText(url) }; },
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

function metadataText(list) {
  return list.children.flatMap(field => field.children.map(child => child.children[0]?.textContent ?? child.textContent));
}

function inspectDetails(row, toggle) {
  assert.equal(row.hidden, true);
  assert.equal(row.children[0].colSpan, 4);
  const panel = row.children[0].children[0];
  assert.equal(toggle.attributes['aria-controls'], panel.id);
  toggle.onclick();
  assert.equal(row.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  const [, fields, technical] = panel.children;
  assert.equal(technical.open, undefined);
  toggle.onclick();
  assert.equal(row.hidden, true);
  return [metadataText(fields), metadataText(technical.children[1])];
}

test('runtime exports show four columns, shared execution context and accessible actions in every mode', async () => {
  assert.deepEqual([...markup.matchAll(/<th scope="col">(.*?)<\/th>/g)].slice(-4).map(([, label]) => label),
    ['Test case', 'Browser', 'Export', 'Actions']);
  for (const mode of ['local', 'internal', 'public']) {
    const { node, render, requests, clipboard } = fixture();
    render(summaryFor([first, second], mode));
    assert.equal(node('runtime-context').textContent, 'QA · Regression suite · 1 Jan 2026, 10:00:00 UTC');
    assert.equal(node('runtime-count').textContent, '2 exports');
    assert.equal(node('runtime-zip').href, './runtime/exports.zip?download=exports.zip');
    const [testCase, browser, type, actions] = node('runtime-rows').children[0].children;
    assert.deepEqual(testCase.children.map(child => child.textContent), ['CASE-1', 'Record processing']);
    assert.equal(browser.textContent, 'Chromium');
    assert.equal(browser.children.length, 0);
    assert.equal(type.textContent, 'Record JSON');
    const [view, download, toggle] = actions.children[0].children;
    assert.equal(view.attributes['aria-label'], 'View JSON for CASE-1 on Chromium, Repeat 0 / retry 0');
    assert.equal(view.children[0].attributes['aria-hidden'], 'true');
    assert.match(download.attributes['aria-label'], /^Download JSON for CASE-1/);
    assert.equal(download.href, './runtime/first.json?download=original-first.json');
    assert.equal(download.download, first.name);
    const [metadata, technical] = inspectDetails(node('runtime-rows').children[1], toggle);
    assert.deepEqual(metadata, [
      'Test ID', first.testId, 'Test title', first.title, 'File size', '120 bytes', 'Environment', 'QA',
      'Execution timestamp', first.executedAt, 'Attempt', 'Repeat 0 / retry 0',
      'Browser / project', 'Chromium', 'Attempt outcome', 'Unavailable', 'Final test outcome', 'Unavailable',
    ]);
    assert.deepEqual(technical, ['Full run ID', runId, 'Filename', first.name]);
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
  const [, browser] = node('runtime-rows').children[2].children;
  assert.equal(browser.children[0].textContent, 'UAT · run-…bbbbbbbbbbbb · 1 Jan 2026, 12:00:01 UTC');
  assert.equal(node('runtime-count').textContent, '2 exports');

  filter('browser', 'firefox');
  filter('testId', 'CASE-2');
  filter('attempt', 'Repeat 1 / retry 1');
  assert.equal(node('runtime-context').textContent, 'UAT · 1 Jan 2026, 12:00:01 UTC');
  assert.equal(node('runtime-count').textContent, 'Showing 1 of 2 exports');
  assert.match(node('runtime-kpis').textContent, /Finalised exports 1 of 2/);
  assert.equal(node('runtime-filtered-zip').hidden, false);
  assert.equal(node('runtime-zip').hidden, false);
  filter('testId', 'CASE-1');
  assert.equal(node('runtime-context').hidden, true);
  assert.equal(node('runtime-count').textContent, 'Showing 0 of 2 exports');
  assert.equal(node('runtime-rows').children[0].children[0].colSpan, 4);
  assert.equal(node('runtime-filtered-zip').hidden, true);
  node('runtime-reset').onclick();
  assert.equal(node('runtime-count').textContent, '2 exports');

  render(summaryFor([first, mixed]), 'records');
  assert.equal(node('runtime-count').textContent, '1 export');
  assert.equal(node('runtime-zip').hidden, true);
  assert.equal(node('runtime-rows').children.length, 2);
});

test('runtime preview copies the payload, preserves envelope access and treats payload text as inert', async () => {
  const payload = { custom: '<img src=x onerror=alert(1)>', nested: [true, 15, null] };
  const envelope = JSON.stringify({ schemaVersion: 1, data: payload });
  const { node, render, clipboard } = fixture(async () => envelope);
  const gateId = 'gate-' + 'c'.repeat(32);
  render({ ...summaryFor([{ ...first, attemptOutcome: 'passed', finalOutcome: 'flaky' }]),
    runtimeExecution: { type: 'gate-stage', gateId, gateOutcome: 'blocked' } });
  const actions = node('runtime-rows').children[0].children[3].children;
  assert.deepEqual(inspectDetails(node('runtime-rows').children[1], actions[0].children[2])[0].slice(-6),
    ['Attempt outcome', 'Passed', 'Final test outcome', 'Flaky', 'Parent gate outcome', 'Blocked']);
  assert.equal(node('runtime-identity').children[0].textContent, 'Quality gate stage');
  assert.equal(node('runtime-identity').children[2].children[1].textContent, gateId);
  await actions[0].children[0].onclick();
  assert.equal(node('json-toggle').hidden, false);
  assert.ok(node('json-content').children.some(token => token.className === 'json-string' && token.textContent.includes('<img')));
  await node('json-copy').onclick();
  assert.deepEqual(JSON.parse(clipboard.at(-1)), payload);
  node('json-toggle').onclick();
  await node('json-copy').onclick();
  assert.equal(clipboard.at(-1), envelope);
  assert.equal(actions[0].children[1].href, './runtime/first.json?download=original-first.json');

  const malformed = fixture(async () => '{broken');
  malformed.render(summaryFor([first]));
  await malformed.node('runtime-rows').children[0].children[3].children[0].children[0].onclick();
  assert.equal(malformed.node('json-copy').disabled, true);
  assert.match(malformed.node('json-feedback').textContent, /unavailable/);
});

test('execution artifacts group the permitted manifest, expose details, and preview supported formats', async () => {
  const { node, render, requests } = fixture();
  const files = [
    { path: first.path, name: first.name, type: first.type, size: first.size },
    { path: 'artifacts/proof.pdf', name: 'proof.pdf', type: 'Approved document', size: 2048 },
    { path: 'artifacts/results.xml', name: 'results.xml', type: 'JUnit XML', size: 1024 ** 2 },
    { path: 'artifacts/trace.zip', name: 'trace.zip', type: 'Trace ZIP', size: 0 },
    { path: 'artifacts/page.html', name: 'page.html', type: 'HTML file', size: 2048 },
    { path: 'artifacts/../unsafe.pdf', name: 'unsafe.pdf', type: 'Unsafe', size: 1 },
  ];
  const summary = { ...summaryFor([first]), artifacts: files, artifactStatus: 'available' };
  render(summary);
  assert.equal(node('artifact-count').textContent, '4 artifacts');
  const groups = node('artifact-groups');
  assert.deepEqual(groups.children.map(group => group.children[0].textContent), [
    'Business documents (1)', 'Reports and diagnostics (1)', 'Archives (1)', 'Other files (1)',
  ]);
  assert.deepEqual(groups.children.map(group => group.open), [true, false, false, false]);
  const table = index => groups.children[index].children[1].children[0];
  const cells = index => table(index).children[1].children[0].children;
  assert.deepEqual(table(0).children[0].children[0].children.map(cell => cell.textContent), ['Artifact', 'Format', 'Size', 'Actions']);
  assert.deepEqual(cells(0).slice(0, 3).map(cell => cell.textContent), ['Approved document', 'PDF', '2 KB']);
  assert.equal(cells(1)[2].textContent, '1 MB');
  const buttons = index => cells(index)[3].children[0].children;
  assert.deepEqual(requests, []);
  assert.equal(buttons(0)[0].href, './artifacts/proof.pdf');
  assert.equal(buttons(0)[0].rel, 'noopener noreferrer');
  for (const index of [1, 2, 3]) {
    assert.equal(buttons(index).length, 2);
    assert.match(buttons(index)[0].attributes['aria-label'], /^Download /);
  }
  const details = index => inspectDetails(table(index).children[1].children[1], buttons(index).at(-1));
  assert.deepEqual(details(0), [['Exact file size', '2,048 bytes', 'Environment', 'QA'],
    ['Original filename', 'proof.pdf', 'Relative path', 'artifacts/proof.pdf', 'Execution ID', 'Unavailable']]);

  const select = node('artifact-category');
  select.value = 'Archives';
  select.onchange();
  assert.equal(node('artifact-count').textContent, 'Showing 1 of 4 artifacts');
  node('artifact-reset').onclick();
  assert.equal(node('artifact-count').textContent, '4 artifacts');
  select.value = 'Archives';
  select.onchange();
  assert.equal(groups.children.length, 1);
  assert.equal(groups.children[0].open, true);
  select.value = '';
  render(summary, 'reviews');
  assert.equal(node('artifact-count').textContent, '4 artifacts');
  assert.equal(groups.children[0].children[0].textContent, 'Business documents (1)');

  render({ ...summary, mode: 'public', artifacts: [files[1]] });
  assert.deepEqual(details(0), [['Exact file size', '2,048 bytes'], ['Original filename', 'proof.pdf']]);
  assert.equal(buttons(0)[1].download, 'proof.pdf');
  render({ ...summary, mode: 'public', artifacts: [], artifactStatus: 'blocked-policy' });
  assert.equal(groups.hidden, true);
  assert.match(node('artifact-status').textContent, /reporting policy/);
});

test('artifact facets combine recorded metadata, retain unavailable evidence, and reset', () => {
  const { node, render } = fixture();
  const files = [
    { ...first, path: 'artifacts/evidence/first.zip', name: 'trace.zip', type: 'Trace ZIP',
      attemptOutcome: 'failed', finalOutcome: 'flaky' },
    { ...second, path: 'artifacts/evidence/second.zip', name: 'trace.zip', type: 'Trace ZIP',
      attemptOutcome: 'passed', finalOutcome: 'passed' },
    { path: 'artifacts/evidence/legacy.md', name: 'error-context.md', size: 10 },
    { path: 'artifacts/proof.pdf', name: 'proof.pdf', size: 10 },
    first,
  ];
  render({ ...summaryFor([first]), artifacts: files });
  const change = (key, value) => {
    const select = node('artifact-' + key);
    assert.ok(select.options.some(option => option?.value === value));
    select.value = value;
    select.onchange();
  };
  assert.equal(node('artifact-count').textContent, '4 artifacts');
  for (const [key, value] of [['purpose', 'Technical'], ['format', 'ZIP'], ['test', first.testId],
    ['browser', 'chromium'], ['repeat', '0'], ['retry', '0'], ['attempt-outcome', 'failed'], ['final-outcome', 'flaky']]) change(key, value);
  assert.equal(node('artifact-count').textContent, 'Showing 1 of 4 artifacts');
  const body = node('artifact-groups').children[0].children[1].children[0].children[1];
  assert.equal(body.children[0].children[3].children[0].children[0].href, './artifacts/evidence/first.zip?download=trace.zip');
  node('artifact-group-attempt').checked = true;
  node('artifact-group-attempt').onchange();
  const grouped = node('artifact-groups').children[0].children[1].children[0].children[1];
  assert.equal(grouped.children[0].children[0].scope, 'rowgroup');
  assert.match(grouped.children[0].children[0].textContent, /CASE-1.*Chromium.*Repeat 0 · Retry 0/);
  change('retry', '1');
  assert.equal(node('artifact-empty').hidden, false);
  node('artifact-reset').onclick();
  assert.equal(node('artifact-count').textContent, '4 artifacts');
  change('browser', 'Unavailable');
  assert.equal(node('artifact-count').textContent, 'Showing 2 of 4 artifacts');
  render({ ...summaryFor([], 'public'), artifacts: files });
  assert.equal(node('artifact-count').textContent, '1 artifact');
  assert.equal(node('artifact-test').options.filter(Boolean).length, 0);
});

test('artifact reset clears all nine filters and grouping repeatedly without affecting runtime filters', () => {
  const { node, render, filter } = fixture();
  render({ ...summaryFor([first, second]), artifacts: [
    { ...first, path: 'artifacts/evidence/first.md', name: 'error-context.md', attemptOutcome: 'failed', finalOutcome: 'failed' },
    { ...second, path: 'artifacts/evidence/second.zip', name: 'trace.zip', attemptOutcome: 'passed', finalOutcome: 'passed' },
  ] });
  filter('browser', 'firefox');
  const reset = node('artifact-reset');
  const group = node('artifact-group-attempt');
  const values = {
    category: 'Reports and diagnostics', purpose: 'Technical', format: 'Markdown', test: first.testId,
    browser: 'chromium', repeat: '0', retry: '1', 'attempt-outcome': 'failed', 'final-outcome': 'failed',
  };
  const assertReset = () => {
    reset.onclick();
    for (const key of Object.keys(values)) assert.equal(node('artifact-' + key).value, '');
    assert.equal(group.checked, false);
    assert.equal(reset.disabled, true);
    assert.equal(node('artifact-empty').hidden, true);
    assert.equal(node('artifact-count').textContent, '2 artifacts');
    assert.equal(node('artifact-groups').children.length, 2);
    assert.equal(node('filter-browser').value, 'firefox');
  };
  group.checked = true;
  group.onchange();
  assert.equal(reset.disabled, false);
  assertReset();
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const [key, value] of Object.entries(values)) {
      const select = node('artifact-' + key);
      assert.ok(select.options.some(option => option?.value === value));
      select.value = value;
      select.onchange();
    }
    group.checked = true;
    group.onchange();
    assert.equal(node('artifact-count').textContent, 'Showing 0 of 2 artifacts');
    assert.equal(node('artifact-empty').hidden, false);
    assertReset();
  }
});

test('error-context Markdown is private, distinguishable by attempt, and displayed as inert text', async () => {
  const pending = new Map();
  const { node, render } = fixture(url => new Promise(resolve => pending.set(url, resolve)));
  const artifacts = [0, 1].map(retry => ({
    path: `artifacts/evidence/attempt-${retry}.md`, sourcePath: `test-results/case-${retry}/error-context.md`,
    name: 'error-context.md', type: 'Error context', title: 'Case <img>', size: 123,
    runId, browser: 'chromium', retry,
  }));
  const summary = { ...summaryFor([]), environmentLabel: 'Integration East', artifacts, artifactStatus: 'available' };
  render(summary);
  const group = node('artifact-groups').children[0];
  assert.equal(group.children[0].textContent, 'Reports and diagnostics (2)');
  assert.equal(node('artifact-count').textContent, '2 artifacts');
  const rows = group.children[1].children[0].children[1].children;
  const evidenceRows = rows.filter(row => row.className !== 'evidence-detail-row');
  for (const [index, row] of evidenceRows.entries()) {
    const cells = row.children;
    assert.deepEqual(cells.slice(0, 2).map(cell => cell.textContent), ['Error context — Case <img> · Retry ' + index, 'Markdown']);
    const [view, download, toggle] = cells[3].children[0].children;
    assert.equal(view.tag, 'button');
    assert.equal(download.href, './' + artifacts[index].path + '?download=' + artifacts[index].name);
    assert.equal(download.download, 'error-context.md');
    const [metadata, technical] = inspectDetails(rows[index * 2 + 1], toggle);
    assert.deepEqual(metadata, [
      'Exact file size', '123 bytes', 'Environment', 'Integration East', 'Consumer case ID', 'Unavailable', 'Test title', 'Case <img>',
      'Application', 'Unavailable', 'Browser', 'Chromium', 'Execution timestamp', 'Unavailable',
      'Repeat index', 'Unavailable', 'Retry index', String(index), 'Attempt outcome', 'Unavailable', 'Final test outcome', 'Unavailable',
    ]);
    assert.deepEqual(technical, ['Original filename', 'error-context.md', 'Relative path', artifacts[index].sourcePath,
      'Execution ID', runId, 'Native test ID', 'Unavailable']);
  }

  const view = evidenceRows.map(row => row.children[3].children[0].children[0]);
  const first = view[0].onclick();
  const retry = view[1].onclick();
  await new Promise(resolve => setImmediate(resolve));
  const payload = '# Failure <img src=x onerror=alert(1)><script>alert(1)</script>';
  pending.get('./' + artifacts[1].path)(payload);
  await retry;
  pending.get('./' + artifacts[0].path)('Earlier attempt');
  await first;
  assert.equal(node('json-dialog').open, true);
  assert.equal(node('json-content').textContent, payload);

  render({ ...summary, mode: 'public' });
  assert.equal(node('artifact-groups').hidden, true);
  assert.equal(node('artifact-groups').children.length, 0);
});
