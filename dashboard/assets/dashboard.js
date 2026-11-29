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
    const preference = localStorage.getItem('qa-cortex-theme');
    if (knownThemes.includes(preference)) setTheme(preference);
  } catch {
    // The default theme still works when browser storage is unavailable.
  }
  themeButton.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(theme);
    try { localStorage.setItem('qa-cortex-theme', theme); } catch { /* Theme remains usable for this page. */ }
  });
}

const labels = {
  passed: 'Passed', failed: 'Failed', flaky: 'Flaky', skipped: 'Skipped',
  'not-run': 'Not Run', unavailable: 'Unavailable', partial: 'Partial',
  all: 'All', chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit',
  smoke: 'Smoke', regression: 'Regression', e2e: 'End-to-end', qa: 'QA',
};
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const displayNumber = value => Number.isFinite(value) && value >= 0 ? number.format(value) : '—';
const displayDuration = value => Number.isFinite(value) && value >= 0 ? `${displayNumber(value)} s` : '—';
const label = value => Object.hasOwn(labels, value) ? labels[value] : '—';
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

function render(summary) {
  if (!summary || summary.schemaVersion !== 1) throw new Error('Unexpected dashboard format.');
  setStatus('execution-status', summary.status);
  text('environment', label(summary.environment));
  text('browser', label(summary.browser));
  text('suite', label(summary.suite));
  text('duration', displayDuration(summary.durationSeconds));
  if (/^[a-f0-9]{7}$/.test(summary.commit ?? '')) text('commit', summary.commit);
  displayDate('started-at', summary.startedAt);
  displayDate('updated-at', summary.updatedAt, ' UTC');

  const notes = {
    partial: 'Partial results. Counts reflect only reported tests.',
    unavailable: 'Execution results are unavailable.',
    complete: 'Counts represent logical tests across the selected browser projects.',
  };
  text('data-note', Object.hasOwn(notes, summary.dataStatus) ? notes[summary.dataStatus] : notes.unavailable);
  if (/^https:\/\/github\.com\/QACortex\/qa-cortex-playwright-starter\/actions\/runs\/\d{1,20}$/.test(summary.runUrl ?? '')) {
    const runLink = byId('run-link');
    runLink.href = summary.runUrl;
    runLink.hidden = false;
  }
  for (const key of ['total', 'passed', 'failed', 'flaky', 'skipped']) text(key, displayNumber(summary.statistics?.[key]));
  const rate = summary.statistics?.passPercentage;
  text('pass-percentage', Number.isFinite(rate) && rate >= 0 && rate <= 100 ? `${displayNumber(rate)}%` : '—');

  for (const name of ['chromium', 'firefox', 'webkit']) {
    const result = Array.isArray(summary.browsers) ? summary.browsers.find(browser => browser?.name === name) : null;
    setStatus(`${name}-status`, result?.status);
    text(`${name}-duration`, displayDuration(result?.durationSeconds));
  }
  for (const report of ['playwright', 'allure']) {
    const available = summary.reports?.[report] === true;
    byId(`${report}-report`).hidden = !available;
    byId(`${report}-unavailable`).hidden = available;
  }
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
