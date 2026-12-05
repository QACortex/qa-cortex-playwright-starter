'use strict';

const element = id => document.getElementById('history-' + id);
const form = element('filters');
const seriesSelect = element('series');
const missing = 'Unavailable';
const outcomes = ['passed', 'failed', 'flaky', 'skipped'];
const gatePopulationNotes = {
  legacy: 'Discovery fingerprint unavailable for this historical stage',
  mismatch: 'Reported tests differ from discovery',
  unavailable: 'Test population could not be verified',
};
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const labels = {
  'not-executed': 'Not executed', 'failed-test-rerun': 'Failed-test rerun', incomplete: 'Incomplete results',
  suite: 'Full-suite selection', filtered: 'Filtered selection', unknown: 'Unknown selection scope',
  'test-population-changed': 'Test population changed', 'execution-settings-changed': 'Execution settings changed',
  'unavailable-results': 'Unavailable results separate these series',
};
const label = value => Object.hasOwn(labels, value) ? labels[value] :
  typeof value === 'string' && value ? value[0].toUpperCase() + value.slice(1) : missing;
const recordedLabel = value => {
  const starter = { qa: 'QA', uat: 'UAT' };
  return Object.hasOwn(starter, value) ? starter[value] :
    typeof value === 'string' && value ? value.split(/[-_]/).map(label).join(' ') : missing;
};
const number = value => Number.isFinite(value) ? numberFormat.format(value) : missing;
const percent = value => Number.isFinite(value) ? percentFormat.format(value) : missing;
const duration = value => Number.isFinite(value) ? number(value / 1000) + ' s' : missing;
const date = value => Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) + ' UTC' : missing;
const browserSet = values => Array.isArray(values) && values.length ? values.join(' + ') : missing;
const application = id => id === null ? 'All applications' : recordedLabel(id);
const countText = counts => counts ? outcomes.map(key => label(key) + ' ' + number(counts[key])).join(' · ') : missing;
let kind = 'independent';
let view = 'trends';
let request;
let current;
let flakyHistory;

function html(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function updateTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const button = element('theme');
  button.setAttribute('aria-pressed', String(theme === 'light'));
  button.textContent = theme === 'light' ? 'Dark mode' : 'Light mode';
}
try {
  const theme = localStorage.getItem('automation-dashboard-theme');
  if (['light', 'dark'].includes(theme)) updateTheme(theme);
} catch { /* Keep the default when storage is unavailable. */ }
element('theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  updateTheme(theme);
  try { localStorage.setItem('automation-dashboard-theme', theme); } catch { /* The current page already uses the theme. */ }
});

async function fetchHistory(params, signal) {
  const response = await fetch('./history-data.json?' + params, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('History unavailable.');
  const data = await response.json();
  if (data.schemaVersion !== 1) throw new Error('Unexpected history format.');
  return data;
}

function populate(options, preserve) {
  const definitions = {
    suite: options.suites.map(value => [value, recordedLabel(value)]),
    strategy: options.strategies.map(value => [value, recordedLabel(value) + ' Gate']),
    environment: options.environments.map(value => [value, recordedLabel(value)]),
    application: options.applications.map(value => [value ?? 'all', application(value)]),
    browsers: options.browsers.map(value => [value, browserSet(value.split(','))]),
  };
  for (const [key, choices] of Object.entries(definitions)) {
    const select = form.elements.namedItem(key);
    const selected = preserve ? select.value : '';
    const caption = select.selectedOptions[0]?.textContent;
    select.length = 1;
    for (const [value, title] of choices) select.add(new Option(title, value));
    if (selected && !choices.some(([value]) => value === selected)) select.add(new Option(caption, selected));
    select.value = selected;
  }
  for (const name of ['suite', 'strategy', 'application', 'browsers']) {
    const visible = name === 'strategy' ? kind === 'gate' : kind === 'independent';
    element(name + '-field').hidden = !visible;
    form.elements.namedItem(name).disabled = !visible;
  }
}

function dashboardLink(record) {
  if (typeof record.dashboardHref !== 'string') return html('span', missing);
  const url = new URL(record.dashboardHref, location.href);
  if (url.origin !== location.origin || !/^\/[a-z0-9_-]+\/_executions\/(?:independent|gate)\/(?:run-[A-Za-z0-9-]+|gate-[a-f0-9]{32})\/$/.test(url.pathname)) {
    return html('span', missing);
  }
  const link = html('a', 'Open dashboard');
  link.href = url.pathname;
  link.setAttribute('aria-label', 'Open dashboard for ' + record.id);
  return link;
}

function applicationCell(record) {
  const selected = record.selection.application;
  const cell = html('div', application(selected));
  if (selected !== null) return cell;
  if (!record.applicationResults) {
    const note = html('p', 'Application breakdown unavailable');
    note.className = 'hint';
    cell.append(note);
    return cell;
  }
  const entries = record.applicationResults.map(item => [item.name ?? application(item.application), item.counts]);
  if (outcomes.some(key => record.unassignedApplicationCounts?.[key] > 0)) {
    entries.push(['Unassigned', record.unassignedApplicationCounts]);
  }
  if (entries.length) {
    const details = html('details');
    const list = html('ul');
    for (const [name, counts] of entries) list.append(html('li', name + ' · ' + countText(counts)));
    details.append(html('summary', 'Application breakdown'), list);
    cell.append(details);
  }
  return cell;
}

function table(records) {
  const gate = kind === 'gate';
  const headers = gate ? ['Completed (UTC)', 'Execution ID', 'Strategy', 'Environment', 'Outcome', 'Final counts', 'Duration', 'Stages', 'Dashboard']
    : ['Completed (UTC)', 'Execution ID', 'Suite', 'Environment', 'Application', 'Browsers', 'Execution type and scope',
      'Outcome', 'Final counts', 'Pass rate', 'Duration', 'Framework', 'Dashboard'];
  const headings = html('tr');
  for (const heading of headers) {
    const column = html('th', heading);
    column.scope = 'col';
    headings.append(column);
  }
  element('head').replaceChildren(headings);
  element('rows').replaceChildren();
  for (const record of records) {
    const row = html('tr');
    const selection = record.selection;
    const cells = [date(record.completedAt), html('code', record.id)];
    if (gate) {
      const stages = html('details');
      stages.append(html('summary', record.stages.length + ' stages'));
      const list = html('ol');
      for (const stage of record.stages) {
        const note = gatePopulationNotes[stage.populationVerification];
        const details = [recordedLabel(stage.suite), label(stage.status), countText(stage.counts)];
        if (note) details.push(note);
        list.append(html('li', details.join(' · ')));
      }
      stages.append(list);
      cells.push(recordedLabel(record.strategy) + ' Gate', recordedLabel(selection.environment), label(record.outcome), countText(record.counts),
        duration(record.durationMs), stages);
    } else {
      const execution = [label(record.executionType), label(selection.scope)];
      if (selection.scope === 'suite' && !record.comparison.coverageVerified) execution.push('Coverage unverified');
      execution.push(record.comparison.seriesId ? 'Group/series ' + record.comparison.seriesId : 'Outside comparable series');
      cells.push(recordedLabel(selection.suite), recordedLabel(selection.environment), applicationCell(record),
        browserSet(selection.browsers), execution.join(' · '),
        label(['aborted', 'interrupted'].includes(record.status) ? record.status : record.outcome),
        countText(record.counts), percent(record.passRate), duration(record.durationMs), record.frameworkVersion ?? missing);
    }
    if (record.metricsStatus === 'partial') {
      const index = gate ? 5 : 8;
      cells[index] += ' · Partial results';
    }
    cells.push(dashboardLink(record));
    for (const value of cells) {
      const cell = html('td');
      cell.append(value);
      row.append(cell);
    }
    element('rows').append(row);
  }
}

const svgNamespace = 'http://www.w3.org/2000/svg';
function svg(tag, attributes, text) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}

function axis(target, count, max, format, title, units) {
  const width = Math.max(460, count * 18 + 70);
  const left = 55, right = width - 17, top = 23, bottom = 142;
  const x = index => left + (index + .5) * (right - left) / count;
  const y = value => bottom - value / max * (bottom - top);
  const chart = svg('svg', { viewBox: '0 0 ' + width + ' 178', role: 'img', 'aria-label': title });
  chart.style.minWidth = width + 'px';
  chart.append(svg('text', { x: 3, y: 14 }, units));
  for (let i = 0; i <= 4; i++) {
    const value = max * i / 4;
    chart.append(svg('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'axis' }),
      svg('text', { x: left - 6, y: y(value) + 4, 'text-anchor': 'end' }, format(value)));
  }
  chart.append(svg('text', { x: (left + right) / 2, y: 170, 'text-anchor': 'middle' }, 'Execution order (oldest to newest)'));
  target.replaceChildren(chart);
  return { chart, x, y, barWidth: Math.min(28, (right - left) / count * .64) };
}

function gap(chart, x, title, boundary = false) {
  const marker = svg('line', { x1: x, x2: x, y1: 23, y2: 142, class: 'break',
    'data-history-marker': boundary ? 'break' : 'gap' });
  marker.append(svg('title', {}, title));
  chart.append(marker);
}

function resultChart(records) {
  const target = element('outcomes');
  if (!records.some(record => record.counts)) {
    target.replaceChildren(html('p', 'Execution result counts are unavailable.'));
    return;
  }
  const max = records.reduce((maximum, record) =>
    Math.max(maximum, record.counts ? outcomes.reduce((sum, key) => sum + record.counts[key], 0) : 0), 1);
  const { chart, x, y, barWidth } = axis(target, records.length, Math.ceil(max / 4) * 4, number, 'Final execution outcome counts', 'Tests');
  for (const [index, record] of records.entries()) {
    if (!record.counts) {
      gap(chart, x(index), date(record.completedAt) + ' · ' + missing);
      continue;
    }
    const bars = svg('g', {});
    bars.append(svg('title', {}, date(record.completedAt) + ' · ' + countText(record.counts)));
    let sum = 0;
    for (const key of outcomes) {
      const count = record.counts[key];
      bars.append(svg('rect', { x: x(index) - barWidth / 2, y: y(sum + count), width: barWidth,
        height: y(sum) - y(sum + count), class: key }));
      sum += count;
    }
    chart.append(bars);
  }
  const legend = html('ul');
  legend.className = 'history-legend';
  for (const key of outcomes) {
    const item = html('li', label(key));
    item.dataset.outcome = key;
    legend.append(item);
  }
  target.append(legend);
}

function trend(target, records, group, { field, max, format, title, units, identify = false }) {
  const available = records.filter(record => record.comparison.seriesId && Number.isFinite(record[field]));
  if (!available.length) {
    target.replaceChildren(html('p', 'No comparable execution metrics in this range.'));
    return;
  }
  const { chart, x, y } = axis(target, records.length, max(available), format, title, units);
  const indexes = new Map(records.map((record, index) => [record.id, index]));
  for (const series of group.series) {
    const lines = [[]];
    for (const id of series.runIds) {
      const index = indexes.get(id);
      if (index === undefined || !Number.isFinite(records[index][field])) {
        if (identify && lines.at(-1).length) lines.push([]);
        continue;
      }
      lines.at(-1).push([index, records[index]]);
    }
    const points = lines.flat();
    if (!points.length) continue;
    if (series.breakBefore) {
      const first = points[0][0];
      gap(chart, first ? (x(first - 1) + x(first)) / 2 : x(first) - 5, label(series.breakBefore), true);
    }
    for (const line of lines) if (line.length > 1) chart.append(svg('polyline', {
      points: line.map(([index, record]) => x(index) + ',' + y(record[field])).join(' '), class: 'trend',
    }));
    for (const [index, record] of points) {
      const dot = svg('circle', { cx: x(index), cy: y(record[field]), r: 4, class: 'point' });
      dot.append(svg('title', {}, (identify ? record.id + ' · ' : '') + date(record.completedAt) + ' · ' + format(record[field])));
      chart.append(dot);
    }
  }
  for (const [index, record] of records.entries()) {
    if (!record.comparison.seriesId || (identify && !Number.isFinite(record[field]))) {
      gap(chart, x(index), (identify ? record.id + ' · ' : '') + date(record.completedAt) + ' · ' + missing);
    }
  }
  if (available.length === 1) target.append(html('p', 'One comparable execution.'));
}

function card(name, value) {
  const item = html('div');
  item.className = 'stat';
  item.append(html('dt', name), html('dd', value));
  return item;
}

function renderComparison() {
  const { records, groups, totals } = current;
  const group = groups.find(candidate => candidate.series.some(series => series.id === seriesSelect.value));
  const series = group?.series.find(item => item.id === seriesSelect.value);
  const newestSeries = group?.series.at(-1) === series;
  const latest = newestSeries ? group?.latestPassRate : series?.latestPassRate;
  const stats = [
    card('Matching executions', number(totals[kind].matchingExecutions)),
    card('Latest pass rate', percent(latest)),
    card('Average pass rate', percent(series?.averagePassRate)),
    card('Comparable executions in series', number(series?.contributingExecutions)),
    ...outcomes.map(key => card(label(key), number(series?.counts?.[key]))),
  ];
  element('stats').replaceChildren(...stats);
  const notes = series ? [
    'Cards summarize the selected series. Charts show its comparison group, with breaks between series.',
    ...(series.breakBefore ? [label(series.breakBefore) + '.'] : []),
    ...(newestSeries && latest === null ? ['The newest matching execution has unavailable metrics.'] : []),
  ] : ['Select a comparable series when one is available. Other executions remain in the table.'];
  element('series-note').textContent = notes.join(' ');
  const chronological = records.filter(record => group && record.comparison.groupId === group.id).reverse();
  trend(element('pass-rate'), chronological, group, {
    field: 'passRate', max: () => 1, format: percent, title: 'Pass rate for the selected comparison group', units: 'Pass rate',
  });
  trend(element('duration'), chronological, group, {
    field: 'durationMs', max: values => Math.ceil(values.reduce((m, row) => Math.max(m, row.durationMs), 1000) / 1000) * 1000,
    format: duration, title: 'Wall-clock duration for the selected comparison group', units: 'Duration',
  });
}

function render(data) {
  current = data;
  const { records, groups } = data;
  const indexes = new Map(records.map(row => [row.id, row]));
  const previous = seriesSelect.value;
  const choices = groups.flatMap(group => group.series.map((series, index) => {
    const row = indexes.get(series.runIds.at(-1));
    const scope = row.kind === 'gate' ? recordedLabel(row.strategy) + ' Gate · ' + recordedLabel(row.selection.environment)
      : [recordedLabel(row.selection.suite), recordedLabel(row.selection.environment), application(row.selection.application),
        browserSet(row.selection.browsers)].join(' · ');
    return new Option(scope + ' · Group ' + group.id + ', series ' + (index + 1), series.id);
  }));
  seriesSelect.replaceChildren(...(choices.length ? choices : [new Option(missing, '')]));
  if (choices.some(option => option.value === previous)) seriesSelect.value = previous;
  else if (choices.length) {
    const newest = records.find(row => row.comparison.seriesId);
    seriesSelect.value = newest.comparison.seriesId;
  }
  seriesSelect.disabled = !choices.length;
  table(records);
  resultChart([...records].reverse());
  renderComparison();
  showMatching(data);
}

function showMatching(data) {
  const { totals } = data;
  const { returnedExecutions, matchingExecutions } = totals[kind];
  element('message').textContent = matchingExecutions
    ? 'Showing ' + number(returnedExecutions) + ' of ' + number(matchingExecutions) + ' matching executions.'
    : Array.from(new FormData(form)).some(([key, value]) => key !== 'limit' && value)
      ? 'No executions match these filters.' : 'No historical executions are available in this context.';
}

function rows(target, values, columns, empty) {
  target.replaceChildren();
  if (!values.length) {
    const cell = html('td', empty);
    cell.colSpan = columns;
    const row = html('tr');
    row.append(cell);
    target.append(row);
    return;
  }
  for (const cells of values) {
    const row = html('tr');
    for (const value of cells) {
      const cell = html('td');
      cell.append(value);
      row.append(cell);
    }
    target.append(row);
  }
}

const flakyPercent = value => Number.isFinite(value) ? percent(value / 100) : missing;
const comparableLabel = row => row.kind === 'gate'
  ? recordedLabel(row.strategy) + ' Gate · ' + recordedLabel(row.selection.environment)
  : [recordedLabel(row.selection.suite), recordedLabel(row.selection.environment),
    application(row.selection.application), browserSet(row.selection.browsers)].join(' · ');

function renderFlakyTrend() {
  const group = flakyHistory.trend.find(item => item.groupId === element('flaky-group').value);
  const selected = new Map(group?.series.flatMap(series => series.points.map(point => [point.id, point])));
  const records = flakyHistory.records.filter(row => row.comparison.groupId === group?.groupId).reverse()
    .map(row => ({ ...row, flakyRate: selected.get(row.id)?.flakyRate,
      occurrences: selected.get(row.id)?.flakyRate != null ? row.counts?.flaky : null }));
  const series = group && { series: group.series.map(item => ({ ...item, runIds: item.points.map(point => point.id) })) };
  trend(element('flaky-rate'), records, series, {
    field: 'flakyRate', max: () => 100, format: flakyPercent, title: 'Flaky rate for the selected comparison group',
    units: 'Flaky rate', identify: true,
  });
  trend(element('flaky-occurrences'), records, series, {
    field: 'occurrences', max: values => Math.ceil(values.reduce((maximum, row) => Math.max(maximum, row.occurrences), 4) / 4) * 4,
    format: number, title: 'Confirmed flaky occurrences for the selected comparison group', units: 'Occurrences', identify: true,
  });
}

function renderFlaky(data) {
  flakyHistory = data;
  const metrics = data.metrics[kind === 'gate' ? 'qualityGate' : 'independent'];
  const { complete, partial, unavailable, unknownApplicationInstances } = metrics.coverage;
  element('flaky-stats').replaceChildren(
    card('Unique flaky tests', number(metrics.uniqueFlakyTests)),
    card('Flaky occurrences', number(metrics.flakyOccurrences)),
    card('Eligible test instances', number(metrics.eligibleInstances)),
    card('Overall flaky rate', flakyPercent(metrics.flakyRate)),
  );
  const evidence = !complete && !partial
    ? unavailable ? 'Native results are unavailable or have been cleaned.' : 'No matching executions for these metrics.'
    : !metrics.eligibleInstances ? 'No eligible test instances.'
      : metrics.flakyOccurrences === 0 ? 'No confirmed flaky tests in the available results.' : '';
  element('flaky-coverage').textContent = [
    evidence,
    partial || (unavailable && complete) ? 'Partial historical coverage.' : '',
    complete || partial || unavailable ? `${complete} complete, ${partial} partial, ${unavailable} unavailable executions.` : '',
    unknownApplicationInstances ? 'Some instances have unavailable application ownership.' : '',
  ].filter(Boolean).join(' ');
  rows(element('flaky-browsers'), metrics.browserBreakdown.map(item => [
    browserSet([item.browser]), number(item.counts.flaky), number(item.eligibleInstances), flakyPercent(item.flakyRate),
  ]), 4, 'Browser metrics are unavailable for this selection.');
  rows(element('flaky-ranking'), metrics.ranking.map(item => {
    const test = html('div', item.titlePath.join(' › '));
    test.append(html('small', item.file));
    const executions = html('ul');
    for (const execution of item.executions) {
      const entry = html('li');
      entry.append(html('code', execution.id), ' ', dashboardLink(execution));
      if (execution.stages.length) entry.append(' · ' + execution.stages.map(recordedLabel).join(', '));
      executions.append(entry);
    }
    return [test, item.application ? application(item.application) : missing,
      item.browsers.map(({ browser, occurrences }) => browser + ' (' + number(occurrences) + ')').join(' · '),
      number(item.occurrences), date(item.lastFlakyAt), executions];
  }), 6, metrics.flakyOccurrences === 0 ? 'No confirmed flaky tests.' : 'Flaky test rankings are unavailable.');
  rows(element('flaky-executions'), data.records.map(row => {
    const execution = html('div');
    execution.append(html('code', row.id), html('small', date(row.completedAt) + ' · ' +
      (row.kind === 'gate' ? recordedLabel(row.strategy) + ' Gate' : label(row.executionType))));
    if (row.stages?.length) {
      const stages = html('details');
      const list = html('ol');
      for (const stage of row.stages) list.append(html('li', recordedLabel(stage.suite) + ' · ' +
        label(stage.status) + (stage.status === 'not-executed' ? '' :
          ' · ' + (stage.counts ? number(stage.counts.flaky) + ' flaky' : missing))));
      stages.append(html('summary', 'Stages'), list);
      execution.append(stages);
    }
    return [execution, label(row.coverage), number(row.counts?.flaky), number(row.eligibleInstances), dashboardLink(row)];
  }), 5, 'No matching executions.');
  const reruns = data.metrics.failedTestRerun;
  const showReruns = reruns.coverage.complete + reruns.coverage.partial + reruns.coverage.unavailable > 0;
  element('flaky-reruns').hidden = !showReruns;
  element('flaky-rerun-summary').textContent = `Flaky occurrences ${number(reruns.flakyOccurrences)} · Eligible instances ${number(reruns.eligibleInstances)} · Flaky rate ${flakyPercent(reruns.flakyRate)}`;

  const groupSelect = element('flaky-group');
  const previous = groupSelect.value;
  const records = new Map(data.records.map(record => [record.id, record]));
  const choices = data.trend.filter(group => group.series.length).map(group =>
    new Option(comparableLabel(records.get(group.series.at(-1).points.at(-1).id)) + ' · Group ' + group.groupId, group.groupId));
  groupSelect.replaceChildren(...(choices.length ? choices : [new Option(missing, '')]));
  if (choices.some(option => option.value === previous)) groupSelect.value = previous;
  groupSelect.disabled = !choices.length;
  renderFlakyTrend();
  showMatching(data);
}

async function refresh(reset, preserve = false) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  if (reset && !preserve) element('content').hidden = true;
  element('trends-panel').hidden = true;
  element('flaky-panel').hidden = true;
  element('message').textContent = 'Loading execution history…';
  try {
    if (reset) {
      const options = await fetchHistory(new URLSearchParams({ kind, view, options: '1' }), controller.signal);
      if (controller.signal.aborted) return;
      populate(options.options, preserve);
    }
    const params = new URLSearchParams({ kind, view });
    for (const [key, value] of new FormData(form)) if (value) params.set(key, value);
    const data = await fetchHistory(params, controller.signal);
    if (controller.signal.aborted) return;
    (view === 'flaky' ? renderFlaky : render)(data);
    element(view + '-panel').hidden = false;
    element('content').hidden = false;
  } catch {
    if (controller.signal.aborted) return;
    element('message').textContent = (view === 'flaky' ? 'Flaky analytics unavailable.' : 'History unavailable.') +
      ' Use the Local preview or start Internal preview with an explicitly selected execution.';
  }
}

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('change', () => void refresh(false));
seriesSelect.addEventListener('change', renderComparison);
element('flaky-group').addEventListener('change', renderFlakyTrend);
for (const name of ['trends', 'flaky']) {
  element(name + '-view').addEventListener('click', () => {
    if (view === name) return;
    view = name;
    for (const choice of ['trends', 'flaky']) element(choice + '-view').setAttribute('aria-pressed', String(choice === view));
    void refresh(true, true);
  });
}
for (const name of ['independent', 'gate']) {
  element(name).addEventListener('click', () => {
    if (kind === name) return;
    kind = name;
    seriesSelect.value = '';
    for (const choice of ['independent', 'gate']) element(choice).setAttribute('aria-pressed', String(choice === kind));
    void refresh(true);
  });
}
void refresh(true);
