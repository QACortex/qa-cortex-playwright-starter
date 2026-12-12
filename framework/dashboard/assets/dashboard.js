'use strict';

const byId = id => document.getElementById(id);
const themeButton = byId('theme');
const knownThemes = ['dark', 'light'];

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute('aria-pressed', String(theme === 'light'));
}

if (themeButton) {
  try {
    const preference = localStorage.getItem('automation-dashboard-theme');
    if (knownThemes.includes(preference)) setTheme(preference);
  } catch {
    // The default theme still works when browser storage is unavailable.
  }
  themeButton.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(theme);
    try { localStorage.setItem('automation-dashboard-theme', theme); } catch { /* Theme remains usable for this page. */ }
  });
}

const labels = {
  passed: 'Passed', failed: 'Failed', flaky: 'Flaky', skipped: 'Skipped',
  'not-run': 'Not Run', 'not-executed': 'Not executed', blocked: 'Blocked', unavailable: 'Unavailable', partial: 'Partial',
  all: 'All', chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit',
  available: 'Available', 'not-generated': 'Not generated', 'not-applicable': 'Not applicable',
  'blocked-policy': 'Blocked by reporting policy', 'failed-validation': 'Failed validation', interrupted: 'Interrupted', timedOut: 'Timed out',
  local: 'Local', internal: 'Internal', public: 'Public',
  sanity: 'Sanity',
  smoke: 'Smoke', regression: 'Regression', e2e: 'End-to-end',
};
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const displayNumber = value => Number.isFinite(value) && value >= 0 ? number.format(value) : '—';
const displayDuration = value => Number.isFinite(value) && value >= 0 ? `${displayNumber(value)} s` : '—';
const label = value => Object.hasOwn(labels, value) ? labels[value] : '—';
const selectorLabel = value => Object.hasOwn(labels, value) ? labels[value] :
  typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value)
    ? value.split(/[-_]/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : '—';
const environmentName = (id, execution) => {
  if (id === execution?.environment && execution?.environmentLabel) return execution.environmentLabel;
  return typeof id === 'string' && /^[a-z][a-z0-9_-]*$/.test(id) ? id.toUpperCase() : '—';
};
const text = (id, value) => { byId(id).textContent = value; };

function displayDate(id, value, suffix = '') {
  if (typeof value !== 'string') return;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return;
  text(id, date.format(parsed) + suffix);
  if (byId(id).tagName === 'TIME') byId(id).dateTime = parsed.toISOString();
}

function setStatus(id, value) {
  const state = Object.hasOwn(labels, value) ? value : 'unavailable';
  const element = byId(id);
  element.dataset.state = state;
  element.textContent = labels[state];
}

function showExecutionId(field, id) {
  if (typeof id !== 'string' || !/^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/.test(id)) return false;
  text(field + '-short', 'run-…' + id.slice(-12));
  text(field + '-full', id);
  byId(field).hidden = false;
  return true;
}

function render(summary) {
  if (!summary || summary.schemaVersion !== 1) throw new Error('Unexpected dashboard format.');
  text('framework-version', summary.frameworkVersion ?? 'Unavailable');
  const commit = /^[a-f0-9]{7}$/.test(summary.commit ?? '') ? summary.commit : null;
  text('commit', commit ? commit + (summary.workingTreeDirty === true ? ' (uncommitted changes)' : '') : summary.gitWorkspace === 'non-git' ? 'Non-Git workspace' : 'Unavailable');
  if (summary.qualityGate) {
    renderGate(summary.qualityGate, summary.mode, summary.artifacts);
    if (summary.artifacts?.length) renderArtifacts(summary);
    return;
  }
  if (['../', '../../'].includes(summary.gateParent)) {
    text('overview-title', 'Selected execution');
    byId('gate-parent').hidden = false;
    byId('gate-parent-link').href = summary.gateParent;
    if (summary.mode === 'local' || summary.mode === 'internal') {
      const parent = gateIdentity(summary.runtimeExecution?.gateId, gateRunPattern, 'Parent gate ID');
      if (parent) {
        byId('gate-identity').hidden = false;
        byId('gate-id').replaceChildren(parent);
      }
    }
  }
  const identity = summary.executionIdentity;
  if ((summary.mode === 'local' || summary.mode === 'internal') && showExecutionId('execution-run', identity?.runId)) {
    text('overview-title', 'Selected execution');
    if (identity.rerun === true) {
      byId('execution-rerun').hidden = false;
      showExecutionId('execution-source', identity.sourceRunId);
    }
  }
  setStatus('execution-status', summary.status);
  text('report-mode', label(summary.mode));
  text('environment', environmentName(summary.environment, summary));
  text('browser', summary.browser === 'all'
    ? summary.browsers?.filter(result => result.status !== 'not-run').map(result => label(result.name)).join(', ') || '—'
    : label(summary.browser));
  text('suite', selectorLabel(summary.suite));
  text('duration', displayDuration(summary.durationSeconds));
  displayDate('started-at', summary.startedAt);
  displayDate('updated-at', summary.updatedAt, ' UTC');

  const notes = {
    partial: 'Partial results. Counts reflect only reported tests.',
    unavailable: summary.mode === 'public' ? 'No published execution results are available. Reports appear after an eligible workflow publishes them.'
      : 'Execution results are unavailable.',
    complete: 'Counts represent logical tests across the selected browser projects.',
  };
  text('data-note', Object.hasOwn(notes, summary.dataStatus) ? notes[summary.dataStatus] : notes.unavailable);
  const repository = document.documentElement.dataset.repositoryUrl;
  const runPrefix = repository && repository + '/actions/runs/';
  if (runPrefix && summary.runUrl?.startsWith(runPrefix) && /^\d{1,20}$/.test(summary.runUrl.slice(runPrefix.length))) {
    const runLink = byId('run-link');
    runLink.href = summary.runUrl;
    runLink.hidden = false;
  }
  for (const report of ['playwright', 'allure']) {
    const available = summary.reports?.[report] === true;
    byId(`${report}-report`).hidden = !available;
    const status = summary.reportStatus?.[report];
    setStatus(`${report}-unavailable`, available ? 'available' : status?.state);
    const reason = byId(`${report}-reason`);
    reason.textContent = !available && status?.reason || '';
    reason.hidden = !reason.textContent;
  }
  const applications = Array.isArray(summary.applications) ? summary.applications : [];
  const executionApplication = applications.find(item => item.id === summary.executionApplication);
  const select = byId('application-filter');
  const showFilter = applications.length > 1 && (!executionApplication ||
    applications.some(item => item !== executionApplication && item.statistics?.total > 0));
  byId('application-controls').hidden = !applications.length && summary.applicationOwnership !== 'unavailable';
  select.hidden = !showFilter;
  byId('application-label').hidden = !showFilter;
  for (const application of applications) select.add(new Option(application.name, application.id));
  select.onchange = () => {
    const application = applications.find(item => item.id === select.value);
    text('application-scope', application
      ? 'Statistics, browser results and individual runtime exports are filtered. Native reports and other evidence cover the full run.'
      : executionApplication
        ? `This run selected ${executionApplication.name}. Reports and downloads cover that execution.`
        : applications.length === 1 ? `Application: ${applications[0].name}`
        : summary.applicationOwnership === 'unavailable'
          ? 'Application ownership: Unavailable.' + (summary.executionApplication
            ? ` Recorded selection: ${selectorLabel(summary.executionApplication)}.` : '')
          : 'Statistics and downloads cover the full run.');
    renderApplicationView(summary, application);
  };
  select.onchange();
}

const outcomeKeys = ['passed', 'flaky', 'failed', 'skipped'];
const outcomeLabels = { passed: 'Clean passed', flaky: 'Passed on retry (Flaky)', failed: 'Failed', skipped: 'Skipped' };
const hasCounts = counts => outcomeKeys.every(key => Number.isSafeInteger(counts?.[key]) && counts[key] >= 0);
const overallPassed = counts => hasCounts(counts) ? counts.passed + counts.flaky : null;
const outcomePercent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });

function renderOutcomeSummary(id, counts, complete, { policy, gateView = false, privateMode = false, gateId } = {}) {
  const target = byId(id);
  const valid = hasCounts(counts);
  const total = valid ? outcomeKeys.reduce((sum, key) => sum + counts[key], 0) : null;
  const eligible = valid ? overallPassed(counts) + counts.failed : 0;
  const rate = value => complete && eligible > 0 ? outcomePercent.format(value / eligible) : 'Unavailable';
  const panel = document.createElement('section');
  panel.className = 'panel outcome-summary';
  const heading = document.createElement('h3');
  heading.textContent = 'Outcome distribution';
  const distribution = document.createElement('div');
  distribution.className = 'outcome-distribution';
  distribution.setAttribute('aria-hidden', 'true');
  const legend = document.createElement('ul');
  for (const key of outcomeKeys) {
    if (valid && counts[key] > 0) {
      const segment = document.createElement('span');
      segment.dataset.outcome = key;
      segment.style.flexGrow = String(counts[key]);
      distribution.append(segment);
    }
    const item = document.createElement('li');
    item.dataset.outcome = key;
    item.textContent = outcomeLabels[key] + ' ' + (valid ? displayNumber(counts[key]) : 'Unavailable');
    legend.append(item);
  }
  const rates = document.createElement('dl');
  rates.className = 'stat-grid';
  for (const [key, name, value] of [
    ['pass-percentage', 'Overall pass rate', overallPassed(counts)],
    ['clean-pass-rate', 'Clean pass rate', counts?.passed],
    ['flaky-rate', 'Flaky rate', counts?.flaky],
    ['failure-rate', 'Failure rate', counts?.failed],
  ]) {
    const card = document.createElement('div');
    card.className = 'stat';
    const caption = document.createElement('dt');
    caption.textContent = name;
    const metric = document.createElement('dd');
    metric.id = (gateView ? 'gate-' : '') + key;
    metric.textContent = rate(value);
    metric.dataset.state = !complete || !eligible ? '' : key === 'pass-percentage' ? 'passed'
      : key === 'flaky-rate' && value > 0 ? 'flaky' : key === 'failure-rate' && value > 0 ? 'failed' : '';
    card.append(caption, metric);
    rates.append(card);
  }
  panel.append(heading, distribution, legend, rates);
  target.replaceChildren(panel);
  if (!valid || !counts.flaky) return;
  const note = document.createElement('p');
  note.className = 'reliability-note';
  note.textContent = displayNumber(counts.flaky) + (counts.flaky === 1 ? ' test passed on retry.' : ' tests passed on retry.');
  if (policy === false) note.append(' Flaky tests are permitted under the tolerant policy.');
  else if (policy === true) note.append(' The strict policy can block gate approval despite functional success.');
  else if (complete && total === overallPassed(counts)) note.append(' All tests eventually passed.');
  const historyLink = privateMode && document.querySelector?.('.history-tabs a[href$="/history.html"]');
  if (historyLink) {
    const link = document.createElement('a');
    const destination = new URL(gateView ? 'gate-flaky.html' : 'execution-flaky.html', historyLink.href);
    if (gateView && gateRunPattern.test(gateId ?? '')) destination.searchParams.set('gate', gateId);
    link.href = destination.href;
    link.textContent = 'Flaky Insights';
    note.append(' ', link);
  }
  target.append(note);
}

function renderApplicationView(summary, application) {
  const view = application ?? summary;
  const statistics = view.statistics;
  for (const key of ['total', 'passed', 'failed', 'flaky', 'skipped']) {
    const count = key === 'passed' ? overallPassed(statistics) : statistics?.[key];
    text(key, displayNumber(count));
    byId(key).dataset.state = count > 0 ? key : '';
  }
  text('passed-breakdown', hasCounts(statistics) ? `Clean passed ${displayNumber(statistics.passed)} · Passed on retry ${displayNumber(statistics.flaky)}` : '');
  renderOutcomeSummary('execution-outcome-summary', statistics, summary.dataStatus === 'complete' &&
    summary.status !== 'interrupted', { privateMode: summary.mode === 'local' || summary.mode === 'internal' });
  byId('browser-results').hidden = !view.browsers?.length;
  byId('browser-evidence').hidden = !byId('browser-results').hidden;
  for (const name of ['chromium', 'firefox', 'webkit']) {
    const result = Array.isArray(view.browsers) ? view.browsers.find(browser => browser?.name === name) : null;
    byId(`${name}-row`).hidden = !result;
    setStatus(`${name}-status`, result?.status === 'flaky' ? 'passed' : result?.status);
    const flaky = result?.counts?.flaky;
    const badge = byId(`${name}-flaky`);
    badge.hidden = !(flaky > 0 && ['passed', 'failed', 'flaky'].includes(result.status));
    badge.textContent = badge.hidden ? '' : `${displayNumber(flaky)} flaky`;
    text(`${name}-duration`, displayDuration(result?.durationSeconds));
    text(`${name}-counts`, hasCounts(result?.counts) && !['unavailable', 'not-run'].includes(result.status)
      ? 'Passed ' + displayNumber(overallPassed(result.counts)) + ' · ' +
        outcomeKeys.map(key => outcomeLabels[key] + ' ' + displayNumber(result.counts[key])).join(' · ') : '—');
  }
  renderDownloads(summary, application?.id);
  if (summary.runtimeExecution?.type === 'independent' && ['local', 'internal'].includes(summary.mode)) {
    renderIndependentOutcomes(summary, application);
  }
}

let selectedOverviewOutcome;
function renderIndependentOutcomes(summary, application) {
  const outcomes = ['passed', 'failed', 'flaky', 'skipped'];
  const rows = Array.isArray(summary.independentOutcomes) ? summary.independentOutcomes.filter(row =>
    (!application || row.application === application.id) && (summary.browser === 'all' || row.browser === summary.browser)) : null;
  const retryStat = byId('overview-retry-stat');
  retryStat.hidden = false;
  text('overview-retries', rows ? displayNumber(rows.reduce((count, row) =>
    count + row.attempts.filter(attempt => attempt.retry > 0).length, 0)) : 'Unavailable');
  const panel = byId('overview-outcomes');
  const region = byId('overview-outcome-region');
  const table = byId('overview-outcome-rows');
  const applications = new Map((summary.applications ?? []).map(({ id, name }) => [id, name]));

  function show() {
    panel.hidden = !selectedOverviewOutcome;
    for (const outcome of outcomes) byId('outcome-' + outcome).setAttribute('aria-pressed', String(outcome === selectedOverviewOutcome));
    if (panel.hidden) return;
    const matching = rows?.filter(row => row.outcome === selectedOverviewOutcome ||
      (selectedOverviewOutcome === 'passed' && row.outcome === 'flaky'));
    text('overview-outcome-title', label(selectedOverviewOutcome) + ' logical tests');
    text('overview-outcome-status', !matching ? 'Test outcome details are unavailable for this execution.'
      : matching.length ? displayNumber(matching.length) + ' matching test instances' : 'No test instances have this outcome.');
    region.hidden = !matching?.length;
    table.replaceChildren();
    for (const item of matching ?? []) {
      const row = table.insertRow();
      const identity = row.insertCell();
      identity.textContent = item.title;
      const native = document.createElement('small');
      native.textContent = (item.caseId ? 'Case ID ' + item.caseId + ' · ' : '') + 'Native ID ' + item.nativeId;
      identity.append(native);
      for (const value of [applications.get(item.application) ?? (item.application || 'Unavailable'),
        label(item.browser), displayNumber(item.repeat), outcomeLabels[item.outcome]]) row.insertCell().textContent = value;
      const evidence = row.insertCell();
      const attempts = document.createElement('details');
      const toggle = document.createElement('summary');
      toggle.textContent = item.attempts.length ? displayNumber(item.attempts.length) +
        (item.attempts.length === 1 ? ' attempt' : ' attempts') : 'No recorded attempts';
      attempts.append(toggle);
      for (const attempt of item.attempts) {
        const entry = document.createElement('p');
        entry.textContent = (attempt.retry ? 'Retry ' + attempt.retry : 'Initial attempt') + ' · ' + label(attempt.status) +
          ' · ' + (attempt.durationMs == null ? 'Duration unavailable' : displayDuration(attempt.durationMs / 1000));
        for (const file of summary.artifacts ?? []) {
          if (file.testId === item.nativeId && file.browser === item.browser && file.repeatIndex === item.repeat &&
              file.retry === attempt.retry && safeDownload(file.path)) entry.append(' · ', download(file, file.type || file.name));
        }
        attempts.append(entry);
      }
      if (summary.reports?.playwright) {
        const link = document.createElement('a');
        link.href = './playwright/' + (item.reportLink ? '#?testId=' + encodeURIComponent(item.nativeId) : '');
        link.textContent = item.reportLink ? 'Open Playwright test report' : 'Open execution Playwright report';
        attempts.append(link);
      }
      evidence.append(attempts);
    }
  }
  for (const outcome of outcomes) {
    const button = byId('outcome-' + outcome);
    button.hidden = false;
    button.onclick = () => {
      selectedOverviewOutcome = outcome;
      show();
      byId('overview-outcome-title').focus();
    };
  }
  byId('overview-outcome-close').onclick = () => {
    const trigger = byId('outcome-' + selectedOverviewOutcome);
    selectedOverviewOutcome = undefined;
    show();
    trigger?.focus();
  };
  show();
}

function gateIdentity(id, pattern, label) {
  if (typeof id !== 'string' || !pattern.test(id)) return null;
  const details = document.createElement('details');
  details.className = 'gate-identity';
  const toggle = document.createElement('summary');
  toggle.append(evidenceIcon('chevron'), label + ' …' + id.slice(-12));
  const full = document.createElement('code');
  full.textContent = id;
  const copy = exportAction(document.createElement('button'), 'copy', 'Copy ' + label);
  copy.type = 'button';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(id);
      status.textContent = 'Copied.';
    } catch {
      status.textContent = 'Select and copy the full identifier.';
    }
  };
  details.append(toggle, full, copy, status);
  return details;
}

const gateRunPattern = /^gate-[a-f0-9]{32}$/;
const stageRunPattern = /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const policyLabels = { 'failed-tests': 'Failed tests', 'flaky-tests': 'Strict flaky-test policy', 'unexpected-skips': 'Unexpected skips',
  'skipped-tests': 'Skipped tests', 'no-tests-executed': 'No tests executed' };
const gateReason = reason => policyLabels[reason] ?? (typeof reason === 'string' ? reason.replaceAll('-', ' ') : 'Unavailable');
const accountingMetrics = [
  ['planned', 'Planned'], ['executed', 'Executed'], ['passed', 'Passed'], ['failed', 'Failed'],
  ['flaky', 'Flaky — included in Passed'], ['skipped', 'Skipped'], ['neverStarted', 'Never started'],
];
const accountingText = (accounting, metrics) => metrics.map(([key, name]) =>
  name + ' ' + (accounting[key] == null ? 'Unavailable' : displayNumber(accounting[key]))).join(' · ');
const secondaryAccounting = [['started', 'Started'], ['expectedSkipped', 'Expected skipped'],
  ['unexpectedSkipped', 'Unexpected skipped'], ['interruptedInstances', 'Interrupted instances'], ['retries', 'Retries']];

function stageMetrics(stage, functional) {
  const values = functional(stage.accounting ?? { ...stage.counts, planned: stage.planned, executed: stage.executed, retries: stage.retries });
  values.duration = stage.durationMs == null ? 'Unavailable' : displayDuration(stage.durationMs / 1000);
  const list = document.createElement('dl');
  list.className = 'gate-stage-metrics';
  for (const [key, caption] of [
    ['planned', 'Planned'], ['started', 'Started'], ['executed', 'Executed'],
    ['passed', 'Passed'], ['cleanPassed', 'Clean passed'], ['flaky', 'Passed on retry'],
    ['failed', 'Failed'], ['skipped', 'Skipped'], ['expectedSkipped', 'Expected skipped'],
    ['unexpectedSkipped', 'Unexpected skipped'], ['neverStarted', 'Never started'], ['interruptedInstances', 'Interrupted'],
    ['duration', 'Duration'], ['retries', 'Retries'],
  ]) {
    const item = document.createElement('div');
    const title = document.createElement('dt');
    title.textContent = caption;
    const value = document.createElement('dd');
    value.textContent = typeof values[key] === 'string' ? values[key]
      : values[key] == null ? 'Unavailable' : displayNumber(values[key]);
    if (key === 'duration') value.className = 'duration-value';
    item.append(title, value);
    list.append(item);
  }
  return list;
}

function gateLink(parent, href, caption) {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = caption;
  parent.append(link);
}

function renderGate(gate, mode, artifacts) {
  text('overview-title', 'Selected execution');
  const privateMode = mode === 'local' || mode === 'internal';
  const identity = privateMode && gateIdentity(gate.runId, gateRunPattern, 'Gate ID');
  if (identity) {
    byId('gate-identity').hidden = false;
    byId('gate-id').append(identity);
  }
  const names = browsers => [...new Set(browsers)].map(label).filter(name => name !== '—').join(', ');
  const selection = names(gate.stages.flatMap(stage => stage.browsers ?? []));
  text('browser', selection ? selection + (gate.stages.some(stage => !stage.browsers?.length) ? ' (partial selection)' : '') : 'Unavailable');
  const reported = gate.stages.flatMap(stage => stage.reportedBrowsers ?? []);
  const coverage = byId('gate-browser-coverage');
  coverage.hidden = false;
  coverage.textContent = 'Stage results include ' + (names(reported) || 'no verified browser evidence') + '.';
  byId('artifacts').hidden = !artifacts?.length;
  setStatus('execution-status', gate.status);
  text('report-mode', label(mode));
  text('environment', environmentName(gate.environment, gate));
  text('suite-label', 'Execution strategy');
  text('suite', selectorLabel(gate.strategy) + ' Gate');
  if (privateMode) {
    byId('gate-policy-field').hidden = false;
    text('gate-policy', gate.policy ? gate.policy.failOnFlaky ? 'Strict' : 'Tolerant' : 'Unavailable');
    byId('gate-skip-policy').hidden = !gate.policy;
    text('gate-skip-policy', gate.policy ? 'Recorded skip policy · ' + gate.policy.skipPolicy : '');
  }
  text('duration', displayDuration(gate.durationMs / 1000));
  displayDate('started-at', gate.startedAt);
  displayDate('updated-at', gate.endedAt, ' UTC');
  const functional = counts => ({
    ...counts, passed: overallPassed(counts), cleanPassed: counts?.passed,
  });
  const counts = stage => accountingText(functional(stage.counts),
    [['passed', 'Passed'], ['cleanPassed', 'Clean passed'], ['flaky', 'Passed on retry'], ['failed', 'Failed'], ['skipped', 'Skipped']]);
  text('data-note', `Planned ${displayNumber(gate.planned)} · Executed ${displayNumber(gate.executed)} · ${counts(gate)}`);
  for (const id of ['execution-statistics', 'execution-details', 'runtime']) byId(id).hidden = true;
  for (const link of document.querySelectorAll('.dashboard-nav a')) {
    if (link.getAttribute('href') !== '#overview') link.hidden = true;
  }
  byId('gate').hidden = false;
  const gateCounts = gate.accounting ?? gate.counts;
  const complete = ['passed', 'blocked'].includes(gate.status) && gate.stages.every(stage =>
    ['passed', 'blocked'].includes(stage.status) && hasCounts(stage.counts) &&
    overallPassed(stage.counts) + stage.counts.failed === stage.executed &&
    stage.executed + stage.counts.skipped === stage.planned &&
    !['execution-error', 'missing-or-invalid-result'].includes(stage.reason));
  renderOutcomeSummary('gate-outcome-summary', gateCounts, complete, {
    policy: gate.policy?.failOnFlaky, gateView: true, privateMode, gateId: gate.runId,
  });
  if (privateMode && gate.accounting) {
    text('data-note', 'Test instance accounting is shown below.');
    const grid = byId('gate-accounting');
    grid.hidden = false;
    const metrics = functional(gate.accounting);
    for (const [key, caption] of [['total', 'Total tests'], ...accountingMetrics]) {
      const item = document.createElement('div');
      item.className = 'stat';
      item.dataset.metric = key;
      const name = document.createElement('dt');
      name.textContent = caption;
      const value = document.createElement('dd');
      const amount = key === 'total' && hasCounts(metrics)
        ? metrics.passed + metrics.failed + metrics.skipped : metrics[key];
      if (amount == null) value.className = 'gate-count-unavailable';
      value.textContent = amount == null ? 'Unavailable' : displayNumber(amount);
      item.append(name, value);
      grid.append(item);
      if (key === 'passed' && metrics.passed != null) {
        const breakdown = document.createElement('dd');
        breakdown.className = 'hint';
        breakdown.textContent = accountingText(metrics, [['cleanPassed', 'Clean passed'], ['flaky', 'Passed on retry']]);
        item.append(breakdown);
      }
    }
    byId('gate-accounting-detail').hidden = false;
    text('gate-accounting-detail', accountingText(gate.accounting, secondaryAccounting));
  }
  if (gate.blockingStage) {
    const reason = gateReason(gate.reason);
    const blockingStage = gate.stages.find(stage => stage.suite === gate.blockingStage);
    const flaky = blockingStage?.counts?.flaky;
    const policyReason = gate.reason === 'flaky-tests' && gate.policy?.failOnFlaky === true && Number.isSafeInteger(flaky)
      ? ' ' + displayNumber(flaky) + (flaky === 1 ? ' flaky test violates' : ' flaky tests violate') + ' the configured strict flaky-test policy.'
      : '';
    text('gate-blocker', `Blocked at ${selectorLabel(gate.blockingStage)} (${reason}).` + policyReason);
    byId('gate-blocker').hidden = false;
  }
  for (const stage of gate.stages) {
    if (typeof stage.suite !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(stage.suite)) continue;
    const stagePath = ['assets', 'data', 'stages'].includes(stage.suite) ? 'stages/' + stage.suite : stage.suite;
    const panel = document.createElement('article');
    panel.className = 'panel gate-card';
    const heading = document.createElement('h3');
    heading.textContent = selectorLabel(stage.suite);
    const badge = document.createElement('span');
    badge.className = 'status';
    badge.dataset.state = stage.status;
    badge.textContent = label(stage.status);
    panel.append(heading, badge, stageMetrics(stage, functional));
    if (privateMode) {
      const stageReason = document.createElement('p');
      if (stage.status === 'not-executed') {
        stageReason.textContent = gate.blockingStage && gate.reason
          ? 'Progression stopped at ' + selectorLabel(gate.blockingStage) + ' (' + gateReason(gate.reason) + ').'
          : 'Progression reason unavailable.';
      } else if (stage.reason) stageReason.textContent = 'Recorded reason: ' + gateReason(stage.reason);
      if (stageReason.textContent) panel.append(stageReason);
    }
    if (privateMode && stage.status !== 'not-executed') {
      const stageIdentity = gateIdentity(stage.runId, stageRunPattern, 'Run ID');
      if (stageIdentity) panel.append(stageIdentity);
      else {
        const unavailable = document.createElement('p');
        unavailable.textContent = 'Run ID unavailable.';
        panel.append(unavailable);
      }
    }
    const violations = Object.keys(policyLabels).filter(reason => stage.additionalViolations?.includes(reason));
    if (violations.length) {
      const detail = document.createElement('p');
      detail.textContent = 'Additional policy violations: ' + violations.map(reason => policyLabels[reason]).join(', ') + '.';
      panel.append(detail);
    }
    const links = document.createElement('div');
    links.className = 'gate-stage-links';
    for (const [caption, value, expected] of [
      ['Stage overview', stage.dashboard, `./${stagePath}/`],
      ['Playwright HTML', stage.reports?.playwright, `./${stagePath}/playwright/`],
      ['Allure', stage.reports?.allure, `./${stagePath}/allure/`],
      ['Runtime data', stage.runtime, `./${stagePath}/#runtime`],
      ['Execution artifacts', stage.evidence, `./${stagePath}/#artifacts`],
      ['Runtime data and evidence', !stage.dashboard && stage.downloads, `./${stagePath}/#runtime`],
    ]) {
      if (value !== expected) continue;
      gateLink(links, value, caption);
    }
    panel.append(links);
    for (const [kind, caption] of [['playwright', 'Playwright HTML'], ['allure', 'Allure']]) {
      const state = stage.reportStatus?.[kind]?.state;
      if (!state || stage.reports?.[kind] || stage.status === 'not-executed') continue;
      const notice = document.createElement('p');
      notice.textContent = caption + ' · ' + label(state);
      panel.append(notice);
    }
    const evidenceHref = [`./${stagePath}/#artifacts`, `./${stagePath}/playwright/`,
      `./${stagePath}/allure/`, `./${stagePath}/#runtime`].find(path =>
      [stage.evidence, stage.reports?.playwright, stage.reports?.allure, stage.runtime, stage.downloads].includes(path));
    const evidence = document.createElement('li');
    if (evidenceHref && stage.status !== 'not-executed') {
      gateLink(evidence, evidenceHref, selectorLabel(stage.suite) + ' evidence');
      if (!stage.reports?.playwright || !stage.reports?.allure) {
        const note = document.createElement('span');
        note.textContent = ' · Some reports unavailable';
        evidence.append(note);
      }
    } else {
      evidence.textContent = selectorLabel(stage.suite) + (stage.status === 'not-executed' ? ' · Not executed' : ' · Evidence unavailable');
    }
    byId('gate-evidence-links').append(evidence);
    byId('gate-stages').append(panel);
  }
  text('gate-evidence-note', 'Native reports, runtime exports and execution artifacts belong to their individual stage executions.');
}

if (byId('execution-status')) {
  fetch('./data/execution-summary.json', { cache: 'no-store' })
    .then(response => {
      if (!response.ok) throw new Error('Dashboard data unavailable.');
      return response.json();
    })
    .then(render)
    .catch(() => text('data-note', 'No execution summary could be loaded.'));
}

function safeDownload(path) {
  return typeof path === 'string' &&
    /^(?:runtime|artifacts|playwright\/data|allure\/data\/attachments)\/[a-zA-Z0-9_./-]+$/.test(path) &&
    path.split('/').every(segment => segment && segment !== '.' && segment !== '..');
}

function download(file, caption) {
  const link = document.createElement('a');
  link.href = './' + file.path + '?download=' + encodeURIComponent(file.name);
  link.download = file.name;
  link.textContent = caption;
  return link;
}

let activeArtifactPreview;
let previewText = '';

function renderJsonPreview(source) {
  const content = byId('json-content');
  content.textContent = '';
  const tokens = /"(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/gs;
  let offset = 0;
  for (const match of source.matchAll(tokens)) {
    content.append(source.slice(offset, match.index));
    const token = document.createElement('span');
    token.className = match[0].startsWith('"') ? 'json-string' : 'json-value';
    token.textContent = match[0];
    content.append(token);
    offset = match.index + match[0].length;
  }
  content.append(source.slice(offset));
}

async function openTextArtifact(file, format = 'JSON', runtime = false) {
  const request = {};
  activeArtifactPreview = request;
  const dialog = byId('json-dialog');
  const copy = byId('json-copy');
  copy.disabled = true;
  previewText = '';
  const toggle = byId('json-toggle');
  toggle.hidden = true;
  toggle.onclick = null;
  text('json-title', file.name);
  text('json-content', '');
  exportAction(copy, 'copy', 'Copy ' + format);
  text('json-feedback', `Loading ${format}…`);
  if (!dialog.open) dialog.showModal();
  try {
    const response = await fetch('./' + file.path);
    if (!response.ok) throw new Error();
    const source = await response.text();
    if (activeArtifactPreview !== request || !dialog.open) return;
    previewText = source;
    const envelope = runtime ? JSON.parse(source) : null;
    if (envelope?.schemaVersion === 1 && envelope.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data)) {
      const payload = JSON.stringify(envelope.data, null, 2);
      let showingPayload = true;
      const paint = () => {
        previewText = showingPayload ? payload : source;
        renderJsonPreview(previewText);
        toggle.textContent = showingPayload ? 'Show envelope' : 'Show payload';
        exportAction(copy, 'copy', showingPayload ? 'Copy payload' : 'Copy envelope');
      };
      toggle.onclick = () => { showingPayload = !showingPayload; paint(); };
      toggle.hidden = false;
      paint();
    } else {
      text('json-content', source);
    }
    text('json-feedback', '');
    copy.disabled = false;
  } catch {
    if (activeArtifactPreview === request && dialog.open) text('json-feedback', `${format} is unavailable.`);
  }
}

const exportTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const formatExportTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? exportTime.format(new Date(value)) + ' UTC' : null;

function evidenceIcon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  const shape = document.createElementNS(namespace, 'use');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('class', 'ui-icon');
  shape.setAttribute('href', './assets/icons.svg#' + name);
  icon.append(shape);
  return icon;
}

function exportAction(element, name, description) {
  element.replaceChildren(evidenceIcon(name));
  element.setAttribute('aria-label', description);
  element.setAttribute('title', description);
  element.classList.add('icon-action');
  return element;
}

function evidenceFields(fields) {
  const metadata = document.createElement('dl');
  for (const [key, value, outcome] of fields) {
    if (value === false || value === '') continue;
    const field = document.createElement('div');
    const term = document.createElement('dt');
    term.textContent = key;
    const description = document.createElement('dd');
    const content = value == null || value === '—' ? 'Unavailable' : value;
    if (['passed', 'failed', 'flaky', 'skipped', 'blocked'].includes(outcome)) {
      const badge = document.createElement('span');
      badge.className = 'status';
      badge.setAttribute('data-state', outcome);
      badge.textContent = content;
      description.append(badge);
    } else {
      description.textContent = content;
    }
    field.append(term, description);
    metadata.append(field);
  }
  return metadata;
}

let evidenceDetailSequence = 0;
function evidenceDetails(table, actions, description, title, fields, technicalFields) {
  const row = table.insertRow();
  row.className = 'evidence-detail-row';
  row.hidden = true;
  const cell = row.insertCell();
  cell.colSpan = 4;
  const panel = document.createElement('div');
  panel.className = 'evidence-details';
  panel.id = 'evidence-details-' + ++evidenceDetailSequence;
  const heading = document.createElement('h3');
  heading.textContent = title;
  const technical = document.createElement('details');
  const summary = document.createElement('summary');
  summary.append(evidenceIcon('chevron'), 'Technical metadata');
  technical.append(summary, evidenceFields(technicalFields));
  panel.append(heading, evidenceFields(fields), technical);
  cell.append(panel);
  const toggle = exportAction(document.createElement('button'), 'info', 'Details for ' + description);
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.onclick = () => {
    row.hidden = !row.hidden;
    toggle.setAttribute('aria-expanded', String(!row.hidden));
  };
  actions.append(toggle);
}

function exportDetails(table, actions, description, file, attempt, summary) {
  evidenceDetails(table, actions, description, 'Export details', [
    ['Test ID', file.testId], ['Test title', file.title],
    ['File size', Number.isSafeInteger(file.size) && file.size >= 0 ? displayNumber(file.size) + ' bytes' : null],
    ['Environment', environmentName(file.environment, summary)], ['Execution timestamp', formatExportTime(file.executedAt) ? file.executedAt : '—'],
    ...(summary.mode !== 'public' && file.application && Array.isArray(summary.applications)
      ? [['Application', summary.applications.find(entry => entry.id === file.application)?.name]] : []),
    ['Attempt', attempt],
    ['Browser / project', file.browser && (Object.hasOwn(labels, file.browser) ? label(file.browser) : file.browser)],
    ['Attempt outcome', file.attemptOutcome && label(file.attemptOutcome), file.attemptOutcome],
    ['Final test outcome', file.finalOutcome && label(file.finalOutcome), file.finalOutcome],
    ...(summary.runtimeExecution?.type === 'gate-stage'
      ? [['Parent gate outcome', label(summary.runtimeExecution.gateOutcome), summary.runtimeExecution.gateOutcome]] : []),
  ], [['Full run ID', file.runId], ['Filename', file.name]]);
}

function renderRuntimeIdentity(summary, rows) {
  const container = byId('runtime-identity');
  container.replaceChildren();
  const context = summary.runtimeExecution;
  const ids = [...new Set(rows.map(file => file.runId).filter(Boolean))];
  const runId = summary.executionIdentity?.runId ?? (ids.length === 1 ? ids[0] : null);
  container.hidden = !context && !runId && ids.length < 2;
  if (container.hidden) return;
  const type = document.createElement('span');
  const captions = { independent: 'Independent execution', 'failed-test-rerun': 'Failed-test rerun', 'gate-stage': 'Quality gate stage' };
  type.textContent = Object.hasOwn(captions, context?.type) ? captions[context.type] : 'Execution type unavailable';
  container.append(type);
  const run = gateIdentity(runId, stageRunPattern, 'Execution ID');
  if (run) container.append(run);
  else {
    const hint = document.createElement('span');
    hint.textContent = ids.length > 1 ? 'Mixed executions' : 'Execution ID unavailable';
    container.append(hint);
  }
  const gate = gateIdentity(context?.gateId, gateRunPattern, 'Parent gate ID');
  if (gate) container.append(gate);
}

function runtimeCounts(files) {
  return [files.length, new Set(files.map(file => file.caseKey ?? JSON.stringify([file.testId, file.title]))).size,
    new Set(files.map(file => file.browser).filter(Boolean)).size];
}

function runtimeZip(entries) {
  // Store the original JSON bytes in a ZIP without compression or a second copy on disk.
  const local = [], central = [];
  const encoder = new TextEncoder();
  let offset = 0, directorySize = 0;
  const header = (length, signature) => {
    const data = new DataView(new ArrayBuffer(length));
    data.setUint32(0, signature, true);
    return data;
  };
  for (const { name, bytes } of entries) {
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const filename = encoder.encode(name);
    const record = header(30, 0x04034b50);
    record.setUint16(4, 20, true);
    record.setUint16(12, 33, true); // 1 January 1980 in DOS date format.
    record.setUint32(14, ~crc, true);
    record.setUint32(18, bytes.length, true);
    record.setUint32(22, bytes.length, true);
    record.setUint16(26, filename.length, true);
    local.push(record.buffer, filename, bytes);
    const entry = header(46, 0x02014b50);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer).set(new Uint8Array(record.buffer, 4, 26), 6);
    entry.setUint32(42, offset, true);
    central.push(entry.buffer, filename);
    offset += record.byteLength + filename.length + bytes.length;
    directorySize += entry.byteLength + filename.length;
  }
  const end = header(22, 0x06054b50);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], { type: 'application/zip' });
}

let filteredZipUrl;
let filteredZipRequest = 0;

function clearFilteredZip() {
  filteredZipRequest++;
  if (filteredZipUrl) URL.revokeObjectURL(filteredZipUrl);
  filteredZipUrl = undefined;
  const save = byId('runtime-filtered-save');
  save.hidden = true;
  save.href = '';
  byId('runtime-filtered-zip').disabled = false;
  text('runtime-zip-feedback', '');
}

async function downloadFilteredZip(files) {
  clearFilteredZip();
  const request = filteredZipRequest;
  const button = byId('runtime-filtered-zip');
  const limit = 32 * 1024 * 1024;
  button.disabled = true;
  text('runtime-zip-feedback', 'Preparing ZIP…');
  try {
    const names = new Set(files.map(file => file.path.slice('runtime/'.length)));
    if (names.size !== files.length || files.length >= 65535 || files.reduce((size, file) => size + file.size, 0) > limit) {
      throw new Error('Invalid archive selection.');
    }
    const entries = [];
    let total = 0;
    for (const file of files) {
      const response = await fetch('./' + file.path);
      if (!response.ok) throw new Error('Export is unavailable.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      total += bytes.length;
      if (bytes.length !== file.size || total > limit) throw new Error('Export does not match the selected file.');
      entries.push({ name: file.path.slice('runtime/'.length), bytes });
    }
    if (request !== filteredZipRequest) return;
    filteredZipUrl = URL.createObjectURL(runtimeZip(entries));
    const save = byId('runtime-filtered-save');
    save.href = filteredZipUrl;
    save.hidden = false;
    text('runtime-zip-feedback', 'Filtered ZIP ready.');
    save.click();
  } catch {
    if (request === filteredZipRequest) {
      text('runtime-zip-feedback', 'Could not create the filtered ZIP. Refine the filters or download individual files.');
    }
  } finally {
    if (request === filteredZipRequest) button.disabled = false;
  }
}

function renderDownloads(summary, application) {
  const status = summary.runtimeStatus;
  const exports = (Array.isArray(summary.runtime) ? summary.runtime : []).filter(file => typeof file?.path === 'string' && /^runtime\/[a-z0-9_-]+\.json$/i.test(file.path));
  renderRuntimeIdentity(summary, exports);
  const rows = exports.filter(file => !application || file.application === application);
  text('runtime-status', application && !rows.length ? 'No runtime exports for this application.' :
    [label(status?.state), status?.reason, status?.blocked ? 'Some exports were withheld by policy.' : ''].filter(Boolean).join(' '));
  const zip = byId('runtime-zip');
  zip.hidden = true;
  if (!application && rows.length && summary.runtimeZip === 'runtime/exports.zip') {
    zip.href = './' + summary.runtimeZip + '?download=exports.zip';
    zip.hidden = false;
  }
  byId('json-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      text('json-feedback', 'Copied to clipboard.');
    } catch { text('json-feedback', 'Clipboard unavailable. Use Download instead.'); }
  };
  byId('runtime-controls').hidden = !rows.length;
  byId('runtime-table').hidden = !rows.length;
  byId('runtime-count').hidden = !rows.length;
  byId('runtime-context').hidden = true;
  const filteredZip = byId('runtime-filtered-zip');
  const reset = byId('runtime-reset');
  byId('runtime-kpis').hidden = !exports.length;
  filteredZip.hidden = true;
  text('runtime-zip-feedback', '');
  const overall = runtimeCounts(exports);
  const filters = ['browser', 'testId', 'attempt'];
  const value = (file, key) => key !== 'attempt' ? file[key] :
    Number.isSafeInteger(file.repeatIndex) && Number.isSafeInteger(file.retry)
      ? 'Repeat ' + file.repeatIndex + ' / retry ' + file.retry : 'Unavailable';
  function renderRows() {
    clearFilteredZip();
    const shown = rows.filter(file => filters.every(key => !byId('filter-' + key).value ||
      byId('filter-' + key).value === value(file, key)));
    reset.disabled = !filters.some(key => byId('filter-' + key).value);
    filteredZip.hidden = !shown.length || shown.length === exports.length;
    filteredZip.onclick = () => downloadFilteredZip(shown);
    const selected = runtimeCounts(shown);
    text('runtime-kpis', ['Finalised exports', 'Distinct test cases', 'Distinct browsers'].map((name, index) =>
      name + ' ' + displayNumber(selected[index]) + (shown.length === exports.length ? '' : ' of ' + displayNumber(overall[index]))).join(' · '));
    const common = key => shown.length && shown.every(file => file[key] === shown[0][key]) ? shown[0][key] : null;
    const environment = common('environment');
    const runId = common('runId');
    const sameExecution = runId && environment && environment === summary.environment &&
      (summary.executionIdentity?.runId === runId || exports.every(file => file.runId === runId && file.environment === environment));
    const timestamp = (sameExecution ? formatExportTime(summary.startedAt) : null) ?? formatExportTime(common('executedAt'));
    const context = [
      environment && environmentName(environment, summary),
      sameExecution && summary.suite && selectorLabel(summary.suite) + ' suite',
      timestamp,
    ].filter(Boolean).join(' · ');
    text('runtime-context', context);
    byId('runtime-context').hidden = !context;
    text('runtime-count', shown.length === rows.length
      ? displayNumber(rows.length) + (rows.length === 1 ? ' export' : ' exports')
      : 'Showing ' + displayNumber(shown.length) + ' of ' + displayNumber(rows.length) + ' exports');
    const tbody = byId('runtime-rows');
    tbody.replaceChildren();
    for (const file of shown) {
      const row = tbody.insertRow();
      const testCase = row.insertCell();
      const id = document.createElement('code');
      id.textContent = file.testId ?? 'Unavailable';
      testCase.append(id);
      const title = typeof file.title === 'string' ? file.title.trim() : '';
      const suffix = title.slice(file.testId?.length ?? 0);
      const concise = title.startsWith(file.testId) && /^(?:[\s:–—-]|$)/.test(suffix)
        ? suffix.replace(/^\s*[:–—-]?\s*/, '') : title;
      if (concise) {
        const name = document.createElement('span');
        name.className = 'runtime-test-title';
        name.textContent = concise;
        testCase.append(name);
      }

      const browser = row.insertCell();
      browser.textContent = label(file.browser);
      const rowContext = [
        !environment && environmentName(file.environment, summary),
        !runId && typeof file.runId === 'string' && 'run-…' + file.runId.slice(-12),
        !timestamp && formatExportTime(file.executedAt),
      ].filter(Boolean).join(' · ');
      if (rowContext) {
        const detail = document.createElement('div');
        detail.className = 'hint';
        detail.textContent = rowContext;
        browser.append(detail);
      }
      row.insertCell().textContent = file.type;

      const actionCell = row.insertCell();
      const actions = document.createElement('div');
      actions.className = 'runtime-actions';
      const description = file.testId + ' on ' + label(file.browser) + ', ' + value(file, 'attempt');
      const view = document.createElement('button');
      view.type = 'button';
      view.onclick = () => openTextArtifact(file, 'JSON', true);
      actions.append(exportAction(view, 'eye', 'View JSON for ' + description),
        exportAction(download(file, ''), 'download', 'Download JSON for ' + description));
      actionCell.append(actions);
      exportDetails(tbody, actions, description, file, value(file, 'attempt'), summary);
    }
    if (!shown.length) {
      const empty = tbody.insertRow().insertCell();
      empty.colSpan = 4;
      empty.textContent = 'No exports match the selected filters.';
    }
  }
  for (const key of filters) {
    const select = byId('filter-' + key);
    select.length = 1;
    select.selectedIndex = 0;
    for (const entry of new Set(rows.map(file => value(file, key)))) {
      select.add(new Option(key === 'browser' ? label(entry) : entry, entry));
    }
    select.onchange = renderRows;
  }
  reset.onclick = () => {
    for (const key of filters) byId('filter-' + key).selectedIndex = 0;
    renderRows();
  };
  renderRows();
  if (!rows.length) {
    byId('runtime-rows').replaceChildren();
    const context = [summary.environment && environmentName(summary.environment, summary),
      summary.suite && selectorLabel(summary.suite) + ' suite'].filter(Boolean).join(' · ');
    text('runtime-context', context);
    byId('runtime-context').hidden = !context;
  }

  renderArtifacts(summary);
}

const artifactFormats = {
  pdf: 'PDF', docx: 'DOCX', xlsx: 'XLSX', csv: 'CSV', json: 'JSON', xml: 'XML', md: 'Markdown', zip: 'ZIP', png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', webm: 'WebM',
};
const artifactCategories = {
  PDF: 'Business documents', DOCX: 'Business documents', XLSX: 'Business documents', CSV: 'Business documents', PNG: 'Images', JPEG: 'Images', WebM: 'Videos', ZIP: 'Archives',
  JSON: 'Reports and diagnostics', XML: 'Reports and diagnostics', Markdown: 'Reports and diagnostics',
};
const viewableArtifacts = new Set(['PDF', 'PNG', 'JPEG', 'WebM', 'JSON', 'Markdown']);

function artifactSize(size) {
  if (!Number.isFinite(size) || size < 0) return '—';
  if (size === 0) return '0 KB';
  if (size < 1024) return '<1 KB';
  return size < 1024 ** 2 ? displayNumber(size / 1024) + ' KB' : displayNumber(size / 1024 ** 2) + ' MB';
}

function artifactDetails(table, actions, name, file, summary) {
  const privateMode = summary.mode === 'local' || summary.mode === 'internal';
  const attemptEvidence = /^artifacts\/(?:test-results|evidence)\//.test(file.path);
  const index = value => Number.isSafeInteger(value) && value >= 0 ? displayNumber(value) : 'Unavailable';
  const stored = value => typeof value === 'string' && value.trim() && value !== '—' ? value : 'Unavailable';
  evidenceDetails(table, actions, name, 'Artifact details', [
    ['Exact file size', Number.isSafeInteger(file.size) && file.size >= 0 && displayNumber(file.size) + ' bytes'],
    ...(privateMode && file.type === 'Trace ZIP' ? [['Open trace', 'Download the ZIP, then run npx playwright show-trace <downloaded-file.zip>.']] : []),
    ...(privateMode ? [
      ['Environment', stored(environmentName(summary.environment, summary))],
    ] : []),
    ...(privateMode && attemptEvidence ? [
      ['Consumer case ID', artifactCaseId(file.title)],
      ['Test title', stored(file.title)],
      ['Application', stored(file.application)],
      ['Browser', stored(Object.hasOwn(labels, file.browser) ? label(file.browser) : file.browser)],
      ['Execution timestamp', stored(formatExportTime(file.executedAt))],
      ['Repeat index', index(file.repeatIndex)], ['Retry index', index(file.retry)],
      ['Attempt outcome', stored(label(file.attemptOutcome)), file.attemptOutcome],
      ['Final test outcome', stored(label(file.finalOutcome)), file.finalOutcome],
    ] : []),
  ], [
    ['Original filename', file.name || false],
    ['Relative path', privateMode && (file.sourcePath ?? file.path)],
    ...(privateMode ? [
      ['Execution ID', stored(file.runId ?? summary.executionIdentity?.runId)],
      ...(summary.runtimeExecution?.type === 'gate-stage' ? [['Parent gate ID', stored(summary.runtimeExecution.gateId)]] : []),
      ...(attemptEvidence ? [['Native test ID', stored(file.testId)]] : []),
    ] : []),
  ]);
}

function artifactName(file, summary) {
  const name = file.type || file.name?.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ') || 'Artifact';
  if (!['local', 'internal'].includes(summary.mode)) return name;
  const title = typeof file.title === 'string' ? file.title.trim() : '';
  const caseLabel = artifactCaseId(title) || title || file.testId;
  const context = [
    caseLabel,
    file.repeatIndex > 0 && Number.isSafeInteger(file.repeatIndex) && 'Repeat ' + file.repeatIndex,
    file.retry >= 0 && Number.isSafeInteger(file.retry) && 'Retry ' + file.retry,
  ].filter(Boolean);
  return context.length ? name + ' — ' + context.join(' · ') : name;
}

function artifactActions(file, format, name) {
  const actions = document.createElement('div');
  actions.className = 'artifact-actions';
  const description = name + (file.name && file.name !== name ? ' (' + file.name + ')' : '');
  if (viewableArtifacts.has(format)) {
    const inline = format === 'JSON' || format === 'Markdown';
    const view = document.createElement(inline ? 'button' : 'a');
    if (inline) {
      view.type = 'button';
      view.onclick = () => openTextArtifact(file, format);
    } else {
      view.href = './' + file.path;
      view.target = '_blank';
      view.rel = 'noopener noreferrer';
    }
    const caption = inline ? 'View ' : 'Open ';
    actions.append(exportAction(view, 'eye', caption + description +
      (inline ? '' : ' in a new tab')));
  }
  actions.append(exportAction(download(file, ''), 'download', 'Download ' + description));
  return actions;
}

const artifactValue = value => typeof value === 'string' && value.trim() ? value.trim() : 'Unavailable';
const artifactIndex = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : 'Unavailable';
const artifactCaseId = title => typeof title === 'string' && title.trim().match(/^([a-z][a-z0-9]*[-_]\d+)\b/i)?.[1];

function renderArtifacts(summary) {
  const privateMode = summary.mode === 'local' || summary.mode === 'internal';
  const artifacts = (Array.isArray(summary.artifacts) ? summary.artifacts : [])
    .filter(file => safeDownload(file?.path) && !file.path.startsWith('runtime/') && (privateMode || /\.pdf$/i.test(file.path)));
  const groups = new Map();
  for (const file of artifacts) {
    const extension = file.path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    const format = Object.hasOwn(artifactFormats, extension) ? artifactFormats[extension] : extension?.toUpperCase() ?? 'File';
    const category = Object.hasOwn(artifactCategories, format) ? artifactCategories[format] : 'Other files';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push({ file, format, category, purpose: category === 'Business documents' ? 'Business' : 'Technical',
      test: artifactValue(file.testId ?? file.title), testTitle: artifactValue(file.title ?? file.testId), browser: artifactValue(file.browser),
      repeat: artifactIndex(file.repeatIndex), retry: artifactIndex(file.retry),
      'attempt-outcome': artifactValue(file.attemptOutcome), 'final-outcome': artifactValue(file.finalOutcome) });
  }
  const status = summary.artifactStatus;
  text('artifact-status', artifacts.length ? label(status) : status === 'blocked-policy'
    ? 'No execution artifacts are available under the reporting policy.'
    : summary.runtime?.length ? 'Structured JSON is available in Runtime Data Exports. No other execution artifacts are available.'
      : status === 'not-generated' ? 'No execution artifacts were generated for this execution.' : 'No execution artifacts are available.');
  byId('artifact-controls').hidden = !artifacts.length;
  const list = byId('artifact-groups');
  list.hidden = !artifacts.length;
  const reset = byId('artifact-reset');
  const groupAttempt = byId('artifact-group-attempt');
  byId('artifact-grouping-control').hidden = !privateMode;
  groupAttempt.checked = privateMode && groupAttempt.checked;
  const entries = [...groups.values()].flat();
  const basic = ['category', 'purpose', 'format'];
  const keys = [...basic, 'test', 'browser', 'repeat', 'retry', 'attempt-outcome', 'final-outcome'];
  const filters = new Map(keys.map(key => [key, byId('artifact-' + key)]));
  const testTitles = new Map(entries.map(item => [item.test, item.testTitle]));
  const titleCounts = new Map();
  for (const title of testTitles.values()) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  for (const [key, select] of filters) {
    const counts = new Map();
    if (privateMode || basic.includes(key)) {
      for (const item of entries) counts.set(item[key], (counts.get(item[key]) ?? 0) + 1);
    }
    const previous = select.value;
    select.length = 1;
    if (select.parentElement) select.parentElement.hidden = counts.size === 0;
    for (const [value, count] of counts) {
      const testTitle = testTitles.get(value);
      const caption = key === 'test' ? testTitle + (titleCounts.get(testTitle) > 1 ? ' · ' + value.slice(-12) : '')
        : Object.hasOwn(labels, value) ? label(value) : value;
      select.add(new Option(caption + ' (' + displayNumber(count) + ')', value));
    }
    select.value = counts.has(previous) ? previous : '';
    select.onchange = showGroups;
  }

  function showGroups() {
    const active = [...filters].filter(([, select]) => select.value);
    reset.disabled = !active.length && !groupAttempt.checked;
    list.replaceChildren();
    const shown = entries.filter(item => active.every(([key, select]) => select.value === item[key]));
    byId('artifact-empty').hidden = !entries.length || !!shown.length;
    text('artifact-count', shown.length === artifacts.length
      ? displayNumber(artifacts.length) + (artifacts.length === 1 ? ' artifact' : ' artifacts')
      : 'Showing ' + displayNumber(shown.length) + ' of ' + displayNumber(artifacts.length) + ' artifacts');
    for (const category of groups.keys()) {
      const items = shown.filter(item => item.category === category);
      if (!items.length) continue;
      const group = document.createElement('details');
      group.className = 'artifact-group';
      group.open = list.children.length === 0;
      const toggle = document.createElement('summary');
      toggle.textContent = category + ' (' + displayNumber(items.length) + ')';
      const region = document.createElement('div');
      region.className = 'export-table';
      region.setAttribute('role', 'region');
      region.setAttribute('aria-label', category + ' artifacts');
      region.tabIndex = 0;
      const table = document.createElement('table');
      const heading = table.createTHead().insertRow();
      for (const column of ['Artifact', 'Format', 'Size', 'Actions']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = column;
        heading.append(cell);
      }
      const subgroups = new Map();
      for (const item of items) {
        const heading = groupAttempt.checked ? [item.testTitle, label(item.browser) === '—' ? item.browser : label(item.browser),
          'Repeat ' + item.repeat, 'Retry ' + item.retry].join(' · ') : '';
        const key = heading ? JSON.stringify([item.file.testId, heading]) : '';
        if (!subgroups.has(key)) subgroups.set(key, { caption: heading, members: [] });
        subgroups.get(key).members.push(item);
      }
      for (const { caption, members } of subgroups.values()) {
        const body = table.createTBody();
        if (caption) {
          const header = document.createElement('th');
          header.scope = 'rowgroup';
          header.colSpan = 4;
          header.textContent = caption;
          body.insertRow().append(header);
        }
        for (const { file, format } of members) {
          const row = body.insertRow();
          const name = artifactName(file, summary);
          for (const value of [name, format, artifactSize(file.size)]) row.insertCell().textContent = value;
          const actions = artifactActions(file, format, name);
          row.insertCell().append(actions);
          artifactDetails(body, actions, name, file, summary);
        }
      }
      region.append(table);
      group.append(toggle, region);
      list.append(group);
    }
  }
  reset.onclick = () => {
    for (const select of filters.values()) select.value = '';
    groupAttempt.checked = false;
    showGroups();
  };
  groupAttempt.onchange = showGroups;
  showGroups();
}
