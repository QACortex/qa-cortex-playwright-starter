'use strict';

const element = id => document.getElementById('history-' + id);
const form = element('filters');
const seriesSelect = element('series');
const missing = 'Unavailable';
const outcomes = ['passed', 'failed', 'flaky', 'skipped'];
const outcomeLabels = { passed: 'Clean passed', failed: 'Failed', flaky: 'Passed on retry (Flaky)', skipped: 'Skipped' };
const gatePopulationNotes = {
  legacy: 'Discovery fingerprint unavailable for this historical stage',
  mismatch: 'Reported tests differ from discovery',
  unavailable: 'Test population could not be verified',
};
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const labels = {
  'not-executed': 'Not executed', 'failed-test-rerun': 'Failed-test rerun', incomplete: 'Incomplete results',
  suite: 'Full-suite selection', filtered: 'Filtered selection', unknown: 'Unknown selection scope',
  'test-population-changed': 'Test population changed', 'execution-settings-changed': 'Execution settings changed',
  'unavailable-results': 'Unavailable results separate these series',
};
const label = value => Object.hasOwn(labels, value) ? labels[value] :
  typeof value === 'string' && value ? value[0].toUpperCase() + value.slice(1) : missing;
const recordedLabel = value => typeof value === 'string' && value ? value.split(/[-_]/).map(label).join(' ') : missing;
const policyLabel = policy => typeof policy?.failOnFlaky === 'boolean' ? policy.failOnFlaky ? 'Strict' : 'Tolerant' : missing;
const gateReason = reason => reason === 'flaky-tests' ? 'Strict flaky-test policy' : recordedLabel(reason);
const environmentLabel = value => typeof value === 'string' && value ? value.toUpperCase() : missing;
const number = value => Number.isFinite(value) ? numberFormat.format(value) : missing;
const percent = value => Number.isFinite(value) ? percentFormat.format(value) : missing;
const duration = value => Number.isFinite(value) ? number(value / 1000) + ' s' : missing;
const date = value => Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) + ' UTC' : missing;
const executionDateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const executionTimeFormat = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', hourCycle: 'h23', timeZone: 'UTC' });
const browserNames = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' };
const browserName = value => typeof value === 'string' && value.trim()
  ? Object.hasOwn(browserNames, value) ? browserNames[value] : value : missing;
const browserSet = values => Array.isArray(values) && values.length ? values.map(browserName).join(' + ') : missing;
const application = id => id === null ? 'All applications' : recordedLabel(id);
const executionEnvironment = row => row.environmentLabel ?? environmentLabel(row.selection.environment);
const executionApplication = row => row.applicationName ?? application(row.selection.application);
const overallPassed = counts => Number.isSafeInteger(counts?.passed) && Number.isSafeInteger(counts?.flaky)
  ? counts.passed + counts.flaky : null;
const overallRate = record => record?.metricsStatus === 'complete' && Number.isFinite(record.passRate) &&
  overallPassed(record.counts) !== null
  ? overallPassed(record.counts) / (overallPassed(record.counts) + record.counts.failed) : null;
const countText = counts => counts ? ['Passed ' + number(overallPassed(counts)),
  ...outcomes.map(key => (key === 'passed' ? 'Clean passed' : label(key)) + ' ' + number(counts[key]))].join(' · ') : missing;
const exclusiveCounts = counts => counts ? outcomes.map(key => outcomeLabels[key] + ' ' + number(counts[key])).join(' · ') : missing;
const historyContext = document.documentElement.dataset;
let kind = historyContext.historyKind === 'gate' ? 'gate' : 'independent';
let view = historyContext.historyView === 'flaky' ? 'flaky' : 'trends';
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
  const response = await fetch((historyContext.historyApi || './history-data.json') + '?' + params, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('History unavailable.');
  const data = await response.json();
  if (data.schemaVersion !== 1) throw new Error('Unexpected history format.');
  return data;
}

function populate(options, preserve) {
  const definitions = {
    suite: options.suites.map(value => [value, recordedLabel(value)]),
    strategy: options.strategies.map(value => [value, recordedLabel(value) + ' Gate']),
    policy: ['tolerant', 'strict', ...(options.policies?.includes('unavailable') ? ['unavailable'] : [])]
      .map(value => [value, label(value)]),
    environment: options.environments.map(value => [value, environmentLabel(value)]),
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
  for (const name of ['suite', 'strategy', 'policy', 'application', 'browsers']) {
    const visible = ['strategy', 'policy'].includes(name) ? kind === 'gate' : kind === 'independent' ||
      (name === 'browsers' && view === 'flaky' && options.browsers.length > 0);
    element(name + '-field').hidden = !visible;
    form.elements.namedItem(name).disabled = !visible;
  }
}

function dashboardLink(record, compact = false) {
  if (typeof record.dashboardHref !== 'string' || !URL.canParse(record.dashboardHref, location.href)) return html('span', missing);
  const url = new URL(record.dashboardHref, location.href);
  const route = /^\/[a-z0-9_-]+\/_executions\/(independent|gate)\/(run-[A-Za-z0-9-]+|gate-[a-f0-9]{32})\/$/.exec(url.pathname);
  if (url.origin !== location.origin || !route || route[2] !== record.id || (record.kind && route[1] !== record.kind)) {
    return html('span', missing);
  }
  const link = html('a', compact ? undefined : 'Open dashboard');
  link.href = url.pathname;
  link.setAttribute('aria-label', 'Open dashboard for ' + record.id);
  if (compact) {
    link.className = 'icon-action';
    link.setAttribute('title', 'Open dashboard for ' + record.id);
    link.append(historyIcon('open'));
  }
  return link;
}

function outcomeBadge(outcome) {
  const badge = html('span', label(outcome));
  badge.className = 'status history-outcome';
  if (typeof outcome === 'string') badge.setAttribute('data-state', outcome);
  return badge;
}

function executionTimestamp(value, stacked = false) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return html('span', missing);
  const time = html('time');
  time.dateTime = value;
  if (stacked) time.className = 'history-stacked-time';
  time.append(html('span', executionDateFormat.format(timestamp)), ' ',
    html('span', executionTimeFormat.format(timestamp) + ' UTC'));
  return time;
}

function applicationCell(record) {
  const selected = record.selection.application;
  const cell = html('div', executionApplication(record));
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

function comparisonReason(record) {
  const { comparison, selection, stages } = record;
  if (record.executionType === 'failed-test-rerun') return 'Reruns cover recorded failures only.';
  if (record.status === 'interrupted' || record.status === 'aborted') return 'The execution did not complete.';
  if (record.kind === 'gate' && !record.policy) return 'The historical gate policy is unavailable.';
  if (record.kind === 'gate' && record.durationMs === null) return 'A valid gate duration was not recorded.';
  if (record.outcome === 'timedout') return 'The execution timed out.';
  if (selection?.scope === 'filtered') return 'The execution used a restricted test scope.';
  if (selection?.scope === 'unknown') return 'Full-suite selection was not recorded.';
  if (record.kind === 'independent' && selection?.browsers === null) return 'Browser selection was not recorded.';
  if (stages?.some(stage => stage.populationVerification === 'mismatch')) return 'A stage report differs from its discovery plan.';
  if (stages?.some(stage => stage.status === 'not-executed')) return 'The gate did not execute every stage.';
  if (record.metricsStatus === 'invalid') return 'Result evidence failed validation.';
  if (record.metricsStatus === 'unavailable') return 'Native result evidence is unavailable.';
  if (record.metricsStatus === 'partial') return 'Result evidence is incomplete.';
  if (stages?.some(stage => stage.populationVerification === 'legacy')) return 'A legacy gate stage has no discovery fingerprint.';
  if (stages?.some(stage => stage.populationVerification === 'unavailable')) return 'Stage population could not be verified.';
  if (comparison?.population === 'unknown') return 'The test population could not be confirmed.';
  if (comparison?.reason === 'forbid-only-unverified') {
    const unverified = 'Playwright did not verify that focused tests were forbidden.';
    // Suite and application IDs are validated configuration selectors, so they form a valid command for this run.
    const selector = /^[a-z][a-z0-9_-]*$/;
    if (!selector.test(selection?.suite ?? '')) return unverified + ' Run the suite again with --forbid-only to compare it.';
    const application = selector.test(selection.application ?? '') ? ' --app=' + selection.application : '';
    return unverified + ' For a comparable ' + recordedLabel(selection.suite) + ' run, use npm run test:suite -- ' +
      selection.suite + application + ' --forbid-only.';
  }
  if (comparison?.coverageVerified === false) return 'Full execution coverage could not be verified.';
  if (record.passRate === null && record.metricsStatus === 'complete') return 'No test instances contribute to a pass rate.';
  if (record.frameworkVersion === null || record.configurationSchemaVersion === null) return 'Framework or schema version was not recorded.';
  return 'The available metadata does not establish comparability.';
}

function unavailableMetricReason(record) {
  if (record.coverage === 'partial') return 'Flaky evidence is incomplete for this selection.';
  if (record.coverage === 'unavailable') return 'Flaky evidence is unavailable for this selection.';
  if (record.eligibleInstances === 0) return 'No eligible instances contribute to a flaky rate.';
  return 'This metric is unavailable.';
}

function comparisonNote(record) {
  const note = html('div');
  note.className = 'history-comparison';
  const seriesId = record.comparison?.seriesId;
  if (seriesId) {
    const reason = record.coverage && (record.coverage !== 'complete' || record.eligibleInstances === 0)
      ? unavailableMetricReason(record) : 'Results and execution coverage were verified.';
    note.append(html('span', 'Eligible for trends'), html('small', reason));
  } else {
    const state = record.comparison?.eligibility === 'excluded' ? 'Excluded from trends' : 'Comparison unavailable';
    note.append(html('span', state), html('small', comparisonReason(record)));
  }
  return note;
}

function table(records) {
  const gate = kind === 'gate';
  element('results-table').dataset.kind = kind;
  const headers = gate ? ['Completed (UTC)', 'Execution ID', 'Strategy', 'Environment', 'Recorded policy', 'Outcome', 'Final counts', 'Duration', 'Stages', 'Dashboard']
    : ['Completed (UTC)', 'Execution ID', 'Suite', 'Environment', 'Application', 'Browsers', 'Execution type and scope',
      'Outcome', 'Final counts', 'Overall / clean pass rate', 'Duration', 'Framework', 'Dashboard'];
  const headings = html('tr');
  for (const heading of headers) {
    const column = html('th', heading);
    column.scope = 'col';
    headings.append(column);
  }
  element('head').replaceChildren(headings);
  if (!records.length) {
    rows(element('rows'), [], headers.length, 'No matching executions.');
    return;
  }
  element('rows').replaceChildren();
  for (const record of records) {
    const row = html('tr');
    const selection = record.selection;
    const cells = [executionTimestamp(record.completedAt, true), executionIdentifier(record.id)];
    if (gate) {
      const stages = html('details');
      stages.className = 'history-compact-disclosure';
      const toggle = html('summary');
      toggle.append(historyIcon('chevron'), html('span', record.stages.length + ' stages'));
      stages.append(toggle);
      const list = html('ol');
      for (const stage of record.stages) {
        const note = gatePopulationNotes[stage.populationVerification];
        const details = [recordedLabel(stage.suite), label(stage.status), countText(stage.counts)];
        if (note) details.push(note);
        if (stage.reason) details.push(gateReason(stage.reason));
        if (stage.additionalViolations?.length) details.push('Additional violations: ' + stage.additionalViolations.map(gateReason).join(', '));
        list.append(html('li', details.join(' · ')));
      }
      stages.append(list);
      if (record.blockingStage) stages.append(html('p', 'Stopped at ' + recordedLabel(record.blockingStage) +
        ' · ' + gateReason(record.reason)));
      stages.append(html('p', record.policy ? 'Recorded policy · ' + (record.policy.failOnFlaky ? 'Strict' : 'Tolerant') +
        ' · Skips: ' + record.policy.skipPolicy : 'Recorded policy · Unavailable'));
      stages.append(html('p', 'Overall pass rate: ' + percent(overallRate(record)) +
        ' · Clean pass rate: ' + percent(record.passRate)));
      stages.append(comparisonNote(record));
      const outcome = html('div');
      outcome.append(outcomeBadge(record.outcome));
      if (record.blockingStage) outcome.append(html('small', recordedLabel(record.blockingStage) + ' · ' + gateReason(record.reason)));
      cells.push(recordedLabel(record.strategy) + ' Gate', executionEnvironment(record), policyLabel(record.policy), outcome, countText(record.counts),
        duration(record.durationMs), stages);
    } else {
      const execution = html('details');
      execution.className = 'history-compact-disclosure';
      const toggle = html('summary');
      toggle.append(historyIcon('chevron'), html('span', [label(record.executionType), label(selection.scope)].join(' · ')));
      execution.append(toggle, comparisonNote(record));
      cells.push(recordedLabel(selection.suite), executionEnvironment(record), applicationCell(record),
        browserSet(selection.browsers), execution,
        outcomeBadge(['aborted', 'interrupted'].includes(record.status) ? record.status : record.outcome),
        countText(record.counts), [overallRate(record), record.passRate].map(percent).join(' / '),
        duration(record.durationMs), record.frameworkVersion ?? missing);
    }
    if (record.metricsStatus === 'partial') {
      // The gate outcome cell is an element holding the badge and recorded reason; independent counts are text.
      if (gate) cells[5].append(html('small', 'Partial results'));
      else cells[8] += ' · Partial results';
    }
    cells.push(dashboardLink(record, true));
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

const chartRedraw = new Map();

// Each execution keeps one number across the page: its position in the displayed range, oldest first.
let executionNumbers = new Map();
const executionNumber = (record, index) => executionNumbers.get(record.id) ?? index + 1;

function axis(target, count, max, format, title, units, bars = false, positionLabel = index => index + 1) {
  const ticks = Array.from({ length: 5 }, (_, index) => max * index / 4);
  const left = Math.max(46, ...ticks.map(value => format(value).length * 8 + 14));
  const availableWidth = Math.floor(target.clientWidth || 0);
  const width = Math.max(240, left + count * 26 + 18, availableWidth || 268);
  const right = width - 18, top = 14, bottom = 166;
  const barWidth = Math.min(112, (right - left) / count * .66);
  const inset = bars ? barWidth / 2 + 4 : 10;
  const span = right - left - 2 * inset;
  const x = index => count === 1 ? (left + right) / 2 : left + inset + index * span / (count - 1);
  const y = value => bottom - value / max * (bottom - top);
  const chart = svg('svg', { viewBox: '0 0 ' + width + ' 196', width, height: 196, role: 'group', 'aria-label': title });
  const viewport = html('div');
  viewport.className = 'history-chart-viewport';
  if (availableWidth && width > availableWidth) {
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', title + ' (scroll for more executions)');
  }
  for (const value of ticks) {
    chart.append(svg('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'axis' }),
      svg('text', { x: left - 8, y: y(value) + 4, 'text-anchor': 'end' }, format(value)));
  }
  const step = Math.max(1, Math.ceil(42 * (count - 1) / span));
  for (let index = 0; index < count; index += step) {
    chart.append(svg('text', { x: x(index), y: bottom + 22, 'text-anchor': 'middle' }, number(positionLabel(index))));
  }
  viewport.append(chart);
  const readout = html('p');
  readout.className = 'history-chart-readout hint';
  readout.setAttribute('aria-live', 'polite');
  const axisLabel = text => {
    const caption = html('p', text);
    caption.className = 'history-axis-label hint';
    return caption;
  };
  target.replaceChildren(axisLabel(units), viewport, axisLabel('Execution order · oldest to newest'), readout);
  return { chart, x, y, top, bottom, readout, barWidth, target };
}

function chartDetails(plot, record, detail) {
  if (!plot.details) {
    plot.details = html('div');
    plot.details.className = 'history-point-details';
    plot.details.tabIndex = -1;
    plot.details.setAttribute('role', 'group');
    plot.details.setAttribute('aria-label', 'Chart execution details');
    plot.target.append(plot.details);
  }
  const browsers = record.selection.browsers ?? [...new Set(record.stages?.flatMap(stage =>
    stage.browsers ?? stage.browserResults?.map(result => result.browser) ?? []) ?? [])];
  const dashboard = dashboardLink(record);
  plot.details.replaceChildren(html('p', detail.replace(' · ' + record.id + ' · ', ' · ')), executionIdentifier(record.id), html('p', [
    comparableLabel(record), record.kind === 'gate' && browsers.length ? browserSet(browsers) : '',
    'Execution outcome ' + label(record.outcome), countText(record.counts), 'Duration ' + duration(record.durationMs),
    record.comparison?.seriesId ? 'Eligible for comparison' : comparisonReason(record),
  ].filter(Boolean).join(' · ')), dashboard);
  if (!dashboard.href) dashboard.textContent = 'Dashboard unavailable';
  (dashboard.href ? dashboard : plot.details).focus();
}

function describeMark(plot, node, detail, record) {
  const tooltip = record ? [detail, 'Outcome counts: ' + exclusiveCounts(record.counts), 'Duration: ' + duration(record.durationMs),
    'Overall pass rate: ' + percent(overallRate(record)), 'Clean pass rate: ' + percent(record.passRate)].join(' · ') : detail;
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', record ? 'button' : 'img');
  node.setAttribute('aria-label', tooltip);
  node.append(svg('title', {}, tooltip));
  node.addEventListener('focus', () => { plot.readout.textContent = tooltip; });
  node.addEventListener('blur', () => { plot.readout.textContent = ''; });
  node.addEventListener('pointerenter', () => { plot.readout.textContent = tooltip; });
  node.addEventListener('pointerleave', () => {
    if (document.activeElement !== node) plot.readout.textContent = '';
  });
  if (record) {
    const activate = () => chartDetails(plot, record, detail);
    node.addEventListener('click', activate);
    node.addEventListener('keydown', event => {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      activate();
    });
  }
  plot.chart.append(node);
}

function gap(plot, x, title, boundary = false, record) {
  const marker = svg('line', { x1: x, x2: x, y1: plot.top, y2: plot.bottom, class: 'break',
    'data-history-marker': boundary ? 'break' : 'gap' });
  describeMark(plot, marker, title, record);
}

function chartNote(target, message) {
  const note = html('p', message);
  note.className = 'history-chart-note hint';
  target.append(note);
}

function emptyChart(target, message) {
  const note = html('p', message);
  note.className = 'history-chart-empty hint';
  target.replaceChildren(note);
}

function chartLegend(target, entries) {
  const legend = html('ul');
  legend.className = 'history-legend';
  for (const [key, caption] of entries) {
    const item = html('li', caption);
    item.dataset.outcome = key;
    legend.append(item);
  }
  target.append(legend);
}

function resultChart(records) {
  const target = element('outcomes');
  chartRedraw.set(target, () => resultChart(records));
  if (!records.some(record => record.counts)) {
    emptyChart(target, records.length ? 'Outcome counts are unavailable for the selected executions. Check the table for retained results.'
      : 'No executions match these filters. Change the filters or widen the range.');
    return;
  }
  const max = records.reduce((maximum, record) =>
    Math.max(maximum, record.counts ? outcomes.reduce((sum, key) => sum + record.counts[key], 0) : 0), 1);
  const plot = axis(target, records.length, Math.ceil(max / 4) * 4, number, 'Final execution outcome counts', 'Test instances', true);
  const { x, y, barWidth } = plot;
  let unavailable = false;
  let zero = false;
  for (const [index, record] of records.entries()) {
    const detail = 'Execution ' + executionNumber(record, index) + ' · ' + date(record.completedAt) + ' · ' + record.id;
    if (!record.counts) {
      unavailable = true;
      gap(plot, x(index), detail + ' · Outcome counts unavailable', false, record);
      continue;
    }
    const bars = svg('g', {});
    let sum = 0;
    for (const key of outcomes) {
      const count = record.counts[key];
      if (count > 0) bars.append(svg('rect', { x: x(index) - barWidth / 2, y: y(sum + count), width: barWidth,
        height: y(sum) - y(sum + count), class: key }));
      sum += count;
    }
    if (sum === 0) {
      zero = true;
      bars.append(svg('circle', { cx: x(index), cy: y(0), r: 4, class: 'zero' }));
    }
    describeMark(plot, bars, detail, record);
  }
  chartLegend(target, [...outcomes.map(key => [key, outcomeLabels[key]]),
    ...(zero ? [['zero', 'Confirmed zero tests']] : []),
    ...(unavailable ? [['gap', 'Unavailable counts']] : [])]);
}

function trend(target, records, group, settings) {
  const { field, max, format, tickFormat = format, title, units, matching, connect = true, outcomeLegend, pairedField } = settings;
  chartRedraw.set(target, () => trend(target, records, group, settings));
  const available = records.filter(record => record.comparison.seriesId && Number.isFinite(record[field]));
  if (!available.length) {
    emptyChart(target, matching ? 'No eligible executions with this metric in the selected range. Check coverage and result availability, or widen the range.'
      : 'No executions match these filters. Change the filters or widen the range.');
    return;
  }
  const plot = axis(target, records.length, max(available), tickFormat, title, pairedField ? 'Pass rate' : units, false,
    index => executionNumber(records[index], index));
  const { chart, x, y } = plot;
  const indexes = new Map(records.map((record, index) => [record.id, index]));
  let hasBreak = false;
  let hasGap = false;
  let hasLine = false;
  for (const series of group.series) {
    const lines = [[]];
    for (const id of series.runIds) {
      const index = indexes.get(id);
      if (index === undefined || !Number.isFinite(records[index][field])) {
        if (lines.at(-1).length) lines.push([]);
        continue;
      }
      lines.at(-1).push([index, records[index]]);
    }
    const points = lines.flat();
    if (!points.length) continue;
    if (series.breakBefore) {
      const first = points[0][0];
      hasBreak = true;
      gap(plot, first ? (x(first - 1) + x(first)) / 2 : x(first) - 5, label(series.breakBefore), true);
    }
    for (const line of lines) {
      if (!connect || line.length < 2) continue;
      hasLine = true;
      chart.append(svg('polyline', {
        points: line.map(([index, record]) => x(index) + ',' + y(record[field])).join(' '), class: pairedField ? 'trend clean-rate' : 'trend',
      }));
      if (pairedField && line.every(([, record]) => Number.isFinite(record[pairedField]))) {
        chart.append(svg('polyline', {
          points: line.map(([index, record]) => x(index) + ',' + y(record[pairedField])).join(' '), class: 'trend overall-rate',
        }));
      }
    }
    for (const [index, record] of points) {
      const outcome = outcomeLegend ? record.outcome : null;
      const dot = svg('circle', { cx: x(index), cy: y(record[field]), r: pairedField ? 6 : 4,
        class: outcome ? 'point ' + outcome : pairedField ? 'point clean-rate' : 'point' });
      describeMark(plot, dot, 'Execution ' + executionNumber(record, index) + ' · ' + date(record.completedAt) +
        ' · ' + record.id + ' · ' + (outcome ? label(outcome) + ' · ' : '') + units + ': ' + format(record[field]), record);
      if (pairedField && Number.isFinite(record[pairedField])) {
        const overall = svg('circle', { cx: x(index), cy: y(record[pairedField]), r: 3, class: 'point overall-rate' });
        describeMark(plot, overall, 'Execution ' + executionNumber(record, index) + ' · ' + date(record.completedAt) +
          ' · ' + record.id + ' · Overall pass rate: ' + format(record[pairedField]), record);
      }
    }
  }
  for (const [index, record] of records.entries()) {
    if (!record.comparison.seriesId || !Number.isFinite(record[field])) {
      hasGap = true;
      gap(plot, x(index), 'Execution ' + executionNumber(record, index) + ' · ' + date(record.completedAt) + ' · ' +
        record.id + ' · ' + (record.comparison.seriesId ? unavailableMetricReason(record) : comparisonReason(record)), false, record);
    }
  }
  chartLegend(target, [...(outcomeLegend ?? (pairedField
    ? [['overall-rate', 'Overall pass rate'], ['clean-rate', 'Clean pass rate']] : [['point', 'Comparable result']])),
    ...(hasGap ? [['gap', 'Unavailable or ineligible result']] : []),
    ...(hasBreak ? [['break', 'Series break']] : [])]);
  if (connect && !hasLine) chartNote(target, available.length === 1
    ? 'One comparable execution. A trend line needs two eligible points in the same series.'
    : 'No two eligible points form a continuous series in this range.');
}

function card(name, value) {
  const item = html('div');
  item.className = 'stat';
  item.append(html('dt', name), html('dd', value));
  return item;
}

function renderMetricCards(target, metrics) {
  const cards = [];
  const outcomeCards = [];
  const unavailable = new Map();
  for (const [name, value, format = number, reason, placement] of metrics) {
    if (Number.isFinite(value)) {
      const metric = card(name, format(value));
      if (placement === 'latest') {
        const field = element('latest-pass-rate');
        field.textContent += (field.textContent ? ' · ' : '') + name + ' ' + format(value);
      } else if (placement) {
        metric.setAttribute('data-outcome', placement);
        outcomeCards.push(metric);
      } else {
        cards.push(metric);
      }
      continue;
    }
    const key = reason ?? Symbol(name);
    if (!unavailable.has(key)) unavailable.set(key, { names: [], reason: reason ?? 'No value was recorded for this metric.' });
    unavailable.get(key).names.push(name);
  }
  element(target).replaceChildren(...cards);
  element(target).hidden = cards.length === 0;
  if (target === 'stats') {
    element('outcome-stats').replaceChildren(...outcomeCards);
    element('outcome-stats').hidden = !outcomeCards.length;
  }
  const reasons = [...unavailable.values()].map(({ names, reason }) => {
    const item = html('div');
    item.append(html('dt', names.join(', ')), html('dd', reason));
    return item;
  });
  element(target + '-reasons').replaceChildren(...reasons);
  element(target + '-unavailable').hidden = reasons.length === 0;
}

function durationAxisMax(values) {
  const secondsPerTick = values.reduce((max, row) => Math.max(max, row.durationMs), 1000) / 4000;
  const magnitude = 10 ** Math.floor(Math.log10(secondsPerTick));
  const step = [1, 2, 2.5, 5, 10].find(value => value >= secondsPerTick / magnitude);
  return step * magnitude * 4000;
}

function renderComparison() {
  const { records, groups, totals } = current;
  const group = groups.find(candidate => candidate.series.some(series => series.id === seriesSelect.value));
  const series = group?.series.find(item => item.id === seriesSelect.value);
  const newestSeries = group?.series.at(-1) === series;
  const latest = series?.latestPassRate;
  const matching = totals[kind].matchingExecutions;
  const missingSeries = series ? undefined : matching === 0 ? 'No executions match the selected filters.'
    : 'No comparable series is available in the selected range. See the execution table for exclusion reasons.';
  const newerUnavailable = series && newestSeries && group.latestPassRate === null;
  const indexes = new Map(records.map(row => [row.id, row]));
  const selectedRecords = (series?.runIds ?? []).map(id => indexes.get(id)).filter(Boolean);
  const latestOverall = Number.isFinite(latest) ? overallRate(selectedRecords.at(-1)) : null;
  const overallRates = selectedRecords.map(overallRate).filter(Number.isFinite);
  const averageOverallRate = overallRates.length && overallRates.length === selectedRecords.length
    ? overallRates.reduce((total, rate) => total + rate, 0) / overallRates.length : null;
  const durations = selectedRecords.map(record => record.durationMs).filter(value => Number.isSafeInteger(value) && value >= 0);
  const durationSampleLabel = 'Average duration (' + number(durations.length) +
    (durations.length === 1 ? ' sample)' : ' samples)');
  const averageDuration = durations.length ? durations.reduce((sum, value) => sum + value / durations.length, 0) : null;
  element('latest-pass-rate').textContent = '';
  renderMetricCards('stats', [
    ['Matching executions', matching],
    ['Comparable executions in series', series?.contributingExecutions, number, missingSeries],
    ['Average clean pass rate', series?.averagePassRate, percent, missingSeries],
    ['Average overall pass rate', averageOverallRate, percent, missingSeries],
    [durationSampleLabel, averageDuration, duration, missingSeries ?? 'No verified durations in the selected series.'],
    ['Latest overall pass rate', latestOverall, percent, missingSeries, 'latest'],
    ['Latest clean pass rate', latest, percent, missingSeries, 'latest'],
    ['Passed', overallPassed(series?.counts), number, missingSeries, 'overall-passed'],
    ...outcomes.map(key => [key === 'passed' ? 'Clean passed' : label(key), series?.counts?.[key], number, missingSeries, key]),
  ]);
  const notes = series ? [
    'Cards summarize the selected series. Charts connect eligible points within each series. See the execution table for exclusion reasons.',
    ...(newerUnavailable ? ['The newest matching execution has unavailable metrics. Latest rates refer to the selected eligible series.'] : []),
    ...(series.breakBefore ? [label(series.breakBefore) + '.'] : []),
  ] : [];
  element('series-note').textContent = notes.join(' ');
  const first = indexes.get(series?.runIds[0]);
  const last = indexes.get(series?.runIds.at(-1));
  renderSelectionDetails('series-details', first, last, series?.contributingExecutions);
  const chronological = records.filter(record => group && record.comparison.groupId === group.id).reverse()
    .map(record => ({ ...record, overallPassRate: overallRate(record) }));
  trend(element('pass-rate'), chronological, group, {
    field: 'passRate', pairedField: 'overallPassRate', max: () => 1, format: percent,
    title: 'Overall and clean pass rates for the selected comparison group', units: 'Clean pass rate',
    matching: totals[kind].matchingExecutions,
  });
  trend(element('duration'), chronological, group, {
    field: 'durationMs', max: durationAxisMax,
    format: duration, tickFormat: value => number(value / 1000), title: 'Wall-clock duration for the selected comparison group',
    units: 'Duration (seconds)', matching: totals[kind].matchingExecutions,
  });
  element('approval').hidden = kind !== 'gate';
  if (kind === 'gate') renderGateApproval(records, selectedRecords, series);
}

function renderGateApproval(records, selectedRecords, series) {
  const approvals = selectedRecords.filter(record => ['passed', 'blocked'].includes(record.outcome))
    .map(record => ({ ...record, approval: Number(record.outcome === 'passed') }));
  const passed = approvals.filter(record => record.approval === 1).length;
  const interrupted = records.filter(record => record.status === 'interrupted').length;
  const unavailable = records.filter(record => record.status !== 'interrupted' && !record.comparison.seriesId).length;
  const latest = card('Latest gate outcome in series', label(approvals.at(-1)?.outcome));
  const rate = card('Approval rate', approvals.length ? percent(passed / approvals.length) : missing);
  if (approvals.length) {
    latest.dataset.outcome = approvals.at(-1).outcome === 'passed' ? 'passed' : 'failed';
    rate.dataset.outcome = passed === approvals.length ? 'passed' : passed === 0 ? 'failed' : 'flaky';
  }
  element('approval-stats').replaceChildren(
    latest, rate,
    card('Eligible gates in series', number(approvals.length)),
    card('Passed / eligible', number(passed) + ' / ' + number(approvals.length)),
  );
  element('approval-scope').textContent = 'Selected series approval uses passed and blocked gates only. In the displayed range: ' +
    number(interrupted) + ' interrupted · ' + number(unavailable) + ' with comparison unavailable.';
  trend(element('approval-chart'), approvals, { series: [{ ...series, breakBefore: null }] }, {
    field: 'approval', max: () => 1, format: percent, title: 'Individual gate outcomes in the selected series',
    units: 'Gate approval', matching: records.length, connect: false,
    outcomeLegend: [['passed', 'Passed (100%)'], ['blocked', 'Blocked (0%)']],
  });
}

function render(data) {
  current = data;
  const { records, groups } = data;
  const indexes = new Map(records.map(row => [row.id, row]));
  const previous = seriesSelect.value;
  const choices = groups.flatMap(group => group.series.map(series => {
    const first = indexes.get(series.runIds[0]);
    const last = indexes.get(series.runIds.at(-1));
    return new Option(selectionCaption(first, last), series.id);
  }));
  seriesSelect.replaceChildren(...(choices.length ? choices : [new Option(missing, '')]));
  if (choices.some(option => option.value === previous)) seriesSelect.value = previous;
  else if (choices.length) {
    const newest = records.find(row => row.comparison.seriesId);
    seriesSelect.value = newest.comparison.seriesId;
  }
  seriesSelect.disabled = !choices.length;
  table(records);
  executionNumbers = new Map([...records].reverse().map((record, index) => [record.id, index + 1]));
  resultChart([...records].reverse());
  renderComparison();
  showMatching(data);
}

function showMatching(data) {
  const { totals } = data;
  const { returnedExecutions, matchingExecutions } = totals[kind];
  element('message').textContent = matchingExecutions
    ? 'Showing ' + number(returnedExecutions) + ' of ' + number(matchingExecutions) + ' matching executions.' +
      (Number.isFinite(totals[kind].contributingExecutions) ? ' ' + number(totals[kind].contributingExecutions) +
        ' eligible for comparison in this range.' : '')
    : Array.from(new FormData(form)).some(([key, value]) => key !== 'limit' && value)
      ? 'No executions match these filters.' : 'No historical executions are available in this context.';
}

function rows(target, values, columns, empty, emptyClass) {
  target.replaceChildren();
  if (!values.length) {
    const cell = html('td', empty);
    cell.colSpan = columns;
    if (emptyClass) cell.className = emptyClass;
    const row = html('tr');
    row.className = 'history-empty-row';
    row.append(cell);
    target.append(row);
    return;
  }
  for (const cells of values) target.append(dataRow(cells));
}

function dataRow(cells) {
  const row = html('tr');
  for (const value of cells) {
    const cell = html('td');
    cell.append(value);
    row.append(cell);
  }
  return row;
}

const flakyPercent = value => Number.isFinite(value) ? percent(value / 100) : missing;
const comparableLabel = row => row.kind === 'gate'
  ? recordedLabel(row.strategy) + ' Gate · ' + executionEnvironment(row)
  : [recordedLabel(row.selection.suite), executionEnvironment(row),
    executionApplication(row), browserSet(row.selection.browsers)].join(' · ');

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
function selectionCaption(first, last) {
  const scope = last.kind === 'gate' ? recordedLabel(last.strategy) + ' Gate' : recordedLabel(last.selection.suite);
  const start = Date.parse(first.completedAt);
  const end = Date.parse(last.completedAt);
  const period = Number.isFinite(end)
    ? (Number.isFinite(start) && start <= end ? shortDate.formatRange(start, end) : shortDate.format(end)) : missing;
  const app = last.selection.application && executionApplication(last);
  return [scope, executionEnvironment(last), last.kind === 'gate' ? policyLabel(last.policy) : null,
    app, period, '…' + last.id.slice(-8)].filter(Boolean).join(' · ');
}

function renderSelectionDetails(target, first, last, count) {
  const details = element(target);
  details.hidden = !last;
  if (!last) {
    details.replaceChildren();
    return;
  }
  const period = first.id === last.id ? date(last.completedAt) : date(first.completedAt) + ' → ' + date(last.completedAt);
  const context = html('p', comparableLabel(last));
  context.className = 'history-selection-context';
  const boundaries = html('details');
  const toggle = html('summary');
  toggle.append(historyIcon('chevron'), html('strong', 'Comparison details'),
    html('span', period + ' · ' + number(count) + ' comparable executions'));
  const ids = html('div');
  ids.className = 'history-boundary-ids';
  ids.append(executionIdentifier(first.id, first.id === last.id ? 'First and latest execution' : 'First execution'));
  if (first.id !== last.id) ids.append(executionIdentifier(last.id, 'Latest execution'));
  boundaries.append(toggle, ids);
  details.replaceChildren(context, boundaries);
}

function historyIcon(name) {
  const icon = svg('svg', { class: 'ui-icon', 'aria-hidden': 'true' });
  const assets = historyContext.historyApi ? new URL('_navigation/', new URL(historyContext.historyApi, location.href)).pathname : './assets/';
  icon.append(svg('use', { href: assets + 'icons.svg#' + name }));
  return icon;
}

function executionIdentifier(id, caption) {
  if (typeof id !== 'string' || !id) return html('span', missing);
  const details = html('details');
  details.className = 'history-execution-details';
  const shortId = id.length > 20 ? id.slice(0, id.indexOf('-') + 1) + '…' + id.slice(-12) : id;
  const toggle = html('summary');
  toggle.setAttribute('aria-label', 'Details for ' + shortId);
  toggle.append(historyIcon('chevron'), html('code', shortId));
  const identifier = html('p');
  identifier.className = 'history-full-id';
  identifier.append(html('code', id));
  const copy = html('button');
  copy.type = 'button';
  copy.className = 'icon-action';
  copy.setAttribute('aria-label', 'Copy full ID');
  copy.setAttribute('title', 'Copy full ID');
  copy.append(historyIcon('copy'));
  const feedback = html('p');
  feedback.className = 'hint';
  feedback.setAttribute('role', 'status');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(id);
      feedback.textContent = 'Execution ID copied.';
    } catch {
      details.open = true;
      feedback.textContent = 'Clipboard unavailable. Select and copy the full ID above.';
    }
  });
  details.append(toggle, identifier);
  const reference = html('div');
  reference.className = 'history-id-reference';
  if (caption) reference.append(html('strong', caption));
  reference.append(details, copy, feedback);
  return reference;
}

function coverageExecution(row) {
  const execution = html('div');
  const kindLabel = row.kind === 'gate' ? recordedLabel(row.strategy) + ' Gate' : label(row.executionType);
  const reference = executionIdentifier(row.id);
  const details = reference.children[0];
  const metadata = html('dl');
  for (const [name, value] of [
    ['Source run ID', row.sourceRunId],
    ['Suite', row.selection.suite && recordedLabel(row.selection.suite)],
    ['Environment', row.selection.environment && executionEnvironment(row)],
    ['Application', executionApplication(row)],
    ['Browsers', browserSet(row.selection.browsers)],
    ['Outcome', row.outcome && label(row.outcome)],
    ['Scope', row.selection.scope && label(row.selection.scope)],
  ]) {
    if (value && value !== missing) metadata.append(html('dt', name), html('dd', value));
  }
  if (metadata.children.length) details.append(metadata);
  if (row.stages?.length) {
    const list = html('ol');
    for (const stage of row.stages) list.append(html('li', recordedLabel(stage.suite) + ' · ' +
      label(stage.status) + (stage.status === 'not-executed' ? '' :
        ' · ' + (stage.counts ? number(stage.counts.flaky) + ' flaky' : missing))));
    details.append(html('p', 'Stages'), list);
  }
  execution.append(reference, html('small', date(row.completedAt) + ' · ' + kindLabel), comparisonNote(row));
  return execution;
}

function renderFlakyTrend() {
  const choice = flakyChoices.find(item => item.series.id === element('flaky-group').value);
  const selected = new Map(choice?.series.points.map(point => [point.id, point]));
  const records = flakyHistory.records.filter(row => selected.has(row.id)).reverse()
    .map(row => ({ ...row, flakyRate: selected.get(row.id)?.flakyRate,
      occurrences: selected.get(row.id)?.flakyRate != null ? row.counts?.flaky : null }));
  const eligible = records.filter(row => Number.isFinite(row.flakyRate));
  renderSelectionDetails('flaky-group-details', eligible[0], eligible.at(-1), eligible.length);
  const series = choice && { series: [{ ...choice.series, runIds: [...selected.keys()] }] };
  trend(element('flaky-rate'), records, series, {
    field: 'flakyRate', max: () => 100, format: flakyPercent, title: 'Flaky rate for the selected comparison series',
    units: 'Flaky rate', matching: flakyHistory.totals[kind]?.matchingExecutions,
  });
  trend(element('flaky-occurrences'), records, series, {
    field: 'occurrences', max: values => Math.ceil(values.reduce((maximum, row) => Math.max(maximum, row.occurrences), 4) / 4) * 4,
    format: number, title: 'Confirmed flaky occurrences for the selected comparison series',
    units: 'Flaky test instances', matching: flakyHistory.totals[kind]?.matchingExecutions,
  });
}

function browserOccurrences(browsers) {
  const list = html('ul');
  list.className = 'history-browser-occurrences';
  for (const { browser, occurrences } of browsers) {
    list.append(html('li', browserName(browser) + ' (' + number(occurrences) + ')'));
  }
  return list;
}

function rankingRate(rate) {
  const result = html('div');
  result.className = 'history-ranking-rate';
  result.append(html('span', flakyPercent(rate)));
  if (Number.isFinite(rate) && rate >= 0 && rate <= 100) {
    const meter = html('meter');
    meter.min = 0;
    meter.max = 100;
    meter.value = rate;
    meter.setAttribute('aria-label', 'Test flaky rate');
    meter.setAttribute('aria-valuetext', flakyPercent(rate));
    result.append(meter);
  }
  return result;
}

let rankingDetailSequence = 0;
function rankingDetails(item, records, testTitle) {
  const references = item.executions;
  const count = references.length;
  const toggle = html('button', number(count) + (count === 1 ? ' execution' : ' executions'));
  toggle.type = 'button';
  toggle.className = 'history-ranking-toggle';
  toggle.setAttribute('aria-label', toggle.textContent + ' for ' + testTitle);
  toggle.setAttribute('title', 'Show or hide execution references for ' + testTitle);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.append(historyIcon('chevron'));
  const row = html('tr');
  row.hidden = true;
  row.className = 'history-ranking-details-row';
  const cell = html('td');
  cell.colSpan = 5;
  const panel = html('div');
  panel.className = 'history-ranking-details';
  panel.id = 'history-ranking-details-' + ++rankingDetailSequence;
  toggle.setAttribute('aria-controls', panel.id);
  row.append(cell);
  cell.append(panel);

  const region = html('div');
  region.className = 'history-reference-region';
  region.tabIndex = 0;
  region.setAttribute('role', 'region');
  region.setAttribute('aria-label', 'Execution references');
  const table = html('table');
  table.className = 'history-execution-references';
  const head = html('thead');
  const headings = html('tr');
  const gate = kind === 'gate';
  for (const title of ['Execution ID', 'Completed (UTC)', 'Stage', gate ? 'Gate outcome' : 'Execution outcome', 'Dashboard action']) {
    const heading = html('th', title);
    heading.scope = 'col';
    headings.append(heading);
  }
  head.append(headings);
  const body = html('tbody');
  table.append(head, body);
  region.append(table);
  const more = html('button');
  more.type = 'button';
  more.className = 'history-ranking-toggle';
  let rendered = 0;
  function reveal(limit) {
    const end = Math.min(count, rendered + limit);
    const previous = rendered;
    for (; rendered < end; rendered++) {
      const reference = references[rendered];
      const record = records.get(reference.id);
      const stages = reference.stages?.map(recordedLabel).join(' · ');
      const dashboard = dashboardLink({ ...reference, kind: record?.kind }, true);
      if (!dashboard.href) dashboard.textContent = 'Dashboard unavailable';
      const outcome = outcomeBadge(record?.outcome);
      const decision = gate ? html('div') : outcome;
      if (gate) decision.append(html('small', policyLabel(record?.policy)), outcome);
      body.append(dataRow([executionIdentifier(reference.id), executionTimestamp(record?.completedAt, true),
        stages || (record?.kind === 'independent' ? 'Not applicable' : missing), decision, dashboard]));
    }
    const remaining = count - rendered;
    more.textContent = remaining <= 12 ? 'Show ' + number(remaining) + ' more ' + (remaining === 1 ? 'execution' : 'executions')
      : 'Show 12 more (' + number(remaining) + ' remaining)';
    more.hidden = !remaining;
    return body.children[previous];
  }
  more.addEventListener('click', () => {
    const first = reveal(12);
    first?.querySelector('summary')?.focus();
  });
  toggle.addEventListener('click', () => {
    row.hidden = !row.hidden;
    toggle.setAttribute('aria-expanded', String(!row.hidden));
    if (row.hidden || panel.children.length) return;
    const facts = html('div');
    facts.className = 'history-ranking-facts';
    const last = html('div');
    last.append(html('strong', 'Last confirmed occurrence'), html('div', date(item.lastFlakyAt)));
    const browsers = html('div');
    browsers.append(html('strong', 'Occurrences by browser'), browserOccurrences(item.browsers));
    facts.append(last, browsers);
    if (item.nativeTestId) {
      const identity = html('div');
      identity.append(html('strong', 'Native test ID'), html('div', item.nativeTestId));
      facts.append(identity);
    }
    panel.append(html('h3', 'Execution details'), facts);
    if (item.browserRates?.length) {
      const breakdown = html('dl');
      breakdown.className = 'history-ranking-browser-rates';
      breakdown.setAttribute('aria-label', 'Flaky rate by browser for this test');
      for (const entry of item.browserRates) {
        const metric = html('div');
        metric.append(html('dt', browserName(entry.browser)), html('dd',
          flakyPercent(entry.flakyRate) + ' · ' + number(entry.occurrences) + ' flaky / ' + number(entry.eligibleInstances) + ' eligible'));
        breakdown.append(metric);
      }
      panel.append(breakdown);
    }
    if (count) {
      panel.append(region, more);
      reveal(3);
    } else panel.append(html('p', 'Execution references unavailable.'));
  });
  return { toggle, row };
}

function renderRanking(target, ranking, records, empty, emptyClass) {
  if (!ranking.length) {
    rows(target, [], 5, empty, emptyClass);
    return;
  }
  target.replaceChildren();
  const byId = new Map(records.map(record => [record.id, record]));
  const applications = new Map(records.filter(record => record.applicationName)
    .map(record => [record.selection.application, record.applicationName]));
  for (const item of ranking) {
    const file = item.file?.replaceAll('\\', '/');
    const first = item.titlePath[0]?.replaceAll('\\', '/');
    const path = item.titlePath.length > 1 && (first === file || first === file?.split('/').at(-1))
      ? item.titlePath.slice(1) : item.titlePath;
    const title = path.join(' › ');
    const test = html('div', title);
    test.className = 'history-test-title';
    if (item.file) test.append(html('small', item.file));
    const ownership = html('div');
    ownership.className = 'history-ranking-ownership';
    ownership.append(html('span', item.applicationName ?? (item.application ? applications.get(item.application) ?? application(item.application) : missing)),
      browserOccurrences(item.browsers));
    test.append(ownership);
    const { toggle, row } = rankingDetails(item, byId, title);
    target.append(dataRow([test, number(item.occurrences), number(item.eligibleInstances), rankingRate(item.flakyRate), toggle]), row);
  }
}

let flakyChoices = [];
let explicitFlakySeries = null;
function renderFlaky(data) {
  flakyHistory = data;
  const metrics = data.metrics[kind === 'gate' ? 'qualityGate' : 'independent'];
  const { complete, partial, unavailable, unknownApplicationInstances } = metrics.coverage;
  const confirmedZero = (complete || partial) && metrics.eligibleInstances > 0 && metrics.flakyOccurrences === 0;
  const noMatches = data.totals[kind]?.matchingExecutions === 0;
  const missingEvidence = !complete && !partial
    ? unavailable ? 'Native results are unavailable or have been cleaned.' : 'No matching executions for these metrics.'
    : undefined;
  const noEligible = 'No eligible test instances.';
  const rateReason = missingEvidence ?? (metrics.eligibleInstances === 0 ? noEligible : undefined);
  renderMetricCards('flaky-stats', [
    ['Unique flaky tests', metrics.uniqueFlakyTests, number, missingEvidence],
    ['Flaky occurrences', metrics.flakyOccurrences, number, missingEvidence],
    ['Eligible test instances', metrics.eligibleInstances, number, missingEvidence],
    ['Overall flaky rate', metrics.flakyRate, flakyPercent, rateReason],
  ]);
  const evidence = missingEvidence ?? (!metrics.eligibleInstances ? noEligible :
    confirmedZero ? 'No confirmed flaky tests in the available results.' : '');
  element('flaky-coverage').textContent = [
    evidence,
    partial || (unavailable && complete) ? 'Partial historical coverage.' : '',
    complete || partial || unavailable ? `${complete} complete, ${partial} partial, ${unavailable} unavailable executions.` : '',
    unknownApplicationInstances ? 'Some instances have unavailable application ownership.' : '',
  ].filter(Boolean).join(' ');
  rows(element('flaky-browsers'), metrics.browserBreakdown.map(item => [
    browserSet([item.browser]), number(item.counts.flaky), number(item.eligibleInstances), flakyPercent(item.flakyRate),
  ]), 4, noMatches ? 'No matching executions.' : 'Browser metrics are unavailable for this selection.');
  renderRanking(element('flaky-ranking'), metrics.ranking, data.records, confirmedZero ? 'No confirmed flaky tests.' :
    metrics.eligibleInstances === 0 ? 'No eligible test instances.' :
      noMatches ? 'No matching executions.' : 'Flaky test rankings are unavailable.',
  confirmedZero ? 'flaky-empty-confirmed' : undefined);
  rows(element('flaky-executions'), data.records.map(row => {
    const coverage = html('span', label(row.coverage));
    coverage.className = 'history-coverage-value';
    return [coverageExecution(row), coverage, number(row.counts?.flaky), number(row.eligibleInstances), dashboardLink(row)];
  }), 5, 'No matching executions.');
  const reruns = data.metrics.failedTestRerun;
  const showReruns = reruns.coverage.complete + reruns.coverage.partial + reruns.coverage.unavailable > 0;
  element('flaky-reruns').hidden = !showReruns;
  element('flaky-rerun-summary').textContent = `Flaky occurrences ${number(reruns.flakyOccurrences)} · Eligible instances ${number(reruns.eligibleInstances)} · Flaky rate ${flakyPercent(reruns.flakyRate)}`;

  const groupSelect = element('flaky-group');
  const records = new Map(data.records.map(record => [record.id, record]));
  flakyChoices = data.trend.flatMap(group => group.series.map(series => ({
    series, eligible: series.points.filter(point => Number.isFinite(point.flakyRate) && records.has(point.id)),
  }))).filter(choice => choice.eligible.length)
    .sort((a, b) => Date.parse(records.get(b.eligible.at(-1).id).completedAt) - Date.parse(records.get(a.eligible.at(-1).id).completedAt)
      || records.get(b.eligible.at(-1).id).id.localeCompare(records.get(a.eligible.at(-1).id).id));
  const choices = flakyChoices.map(({ series, eligible }) =>
    new Option(selectionCaption(records.get(eligible[0].id), records.get(eligible.at(-1).id)), series.id));
  const retained = explicitFlakySeries && flakyChoices.find(choice =>
    choice.eligible.some(point => explicitFlakySeries.has(point.id)));
  explicitFlakySeries = retained ? new Set(retained.eligible.map(point => point.id)) : null;
  groupSelect.replaceChildren(...(choices.length ? choices : [new Option(missing, '')]));
  groupSelect.value = retained?.series.id ?? choices[0]?.value ?? '';
  groupSelect.disabled = !choices.length;
  renderFlakyTrend();
  showMatching(data);
}

let onboardingRefresh;
async function refresh(reset, preserve = false, quiet = false) {
  if (onboardingRefresh !== undefined) clearTimeout(onboardingRefresh);
  request?.abort();
  const controller = new AbortController();
  request = controller;
  if (reset && !preserve) element('content').hidden = true;
  element('trends-panel').hidden = true;
  element('flaky-panel').hidden = true;
  if (!quiet) element('message').textContent = 'Loading execution history…';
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
    element('onboarding').hidden = data.firstExecution !== true;
    if (data.firstExecution === true) {
      element('content').hidden = true;
      element('message').textContent = 'No managed executions are saved yet.';
      onboardingRefresh = setTimeout(() => void refresh(true, true, true), 5000);
      return;
    }
    element(view + '-panel').hidden = false;
    element('content').hidden = false;
    (view === 'flaky' ? renderFlaky : render)(data);
  } catch {
    if (controller.signal.aborted) return;
    element('onboarding').hidden = true;
    element(view + '-panel').hidden = true;
    element('message').textContent = (view === 'flaky' ? 'Flaky analytics unavailable.' : 'History unavailable.') +
      ' Use the Local preview or start Internal preview with an explicitly selected execution.';
  }
}

for (const step of ['setup', 'suite', 'report']) {
  element('copy-' + step).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(element(step + '-command').textContent);
      element('copy-feedback').textContent = 'Command copied.';
    } catch {
      element('copy-feedback').textContent = 'Clipboard unavailable. Select and copy the command above.';
    }
  });
}

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('change', () => void refresh(false));
seriesSelect.addEventListener('change', renderComparison);
element('flaky-group').addEventListener('change', () => {
  const choice = flakyChoices.find(item => item.series.id === element('flaky-group').value);
  explicitFlakySeries = choice ? new Set(choice.eligible.map(point => point.id)) : null;
  renderFlakyTrend();
});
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
    explicitFlakySeries = null;
    seriesSelect.value = '';
    for (const choice of ['independent', 'gate']) element(choice).setAttribute('aria-pressed', String(choice === kind));
    void refresh(true);
  });
}
if (typeof ResizeObserver === 'function') {
  const observedWidths = new WeakMap();
  const charts = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const width = target.clientWidth;
      if (!width || observedWidths.get(target) === width) continue;
      observedWidths.set(target, width);
      chartRedraw.get(target)?.();
    }
  });
  for (const name of ['outcomes', 'pass-rate', 'duration', 'flaky-rate', 'flaky-occurrences']) charts.observe(element(name));
}
void refresh(true);
