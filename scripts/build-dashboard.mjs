import { lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, resolve } from 'node:path';
import { isReportOutputFile, preparePublicReports } from './public-reports.mjs';

const browsers = ['chromium', 'firefox', 'webkit'];
const resultKeys = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' };
const emptyCounts = () => ({ passed: 0, failed: 0, flaky: 0, skipped: 0 });
const total = counts => Object.values(counts).reduce((sum, count) => sum + count, 0);
const milliseconds = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const seconds = value => milliseconds(value) ? Math.round(value / 100) / 10 : null;

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function resultStatus(counts) {
  if (counts.failed) return 'failed';
  if (counts.flaky) return 'flaky';
  if (counts.passed) return 'passed';
  return 'skipped';
}

export function createSummary(report, env = {}, now = new Date()) {
  const browser = ['all', ...browsers].includes(env.SELECTED_BROWSER) ? env.SELECTED_BROWSER : null;
  const selected = browser === 'all' ? browsers : browsers.filter(project => project === browser);
  const projects = Object.fromEntries(browsers.map(project => [
    project, { counts: emptyCounts(), duration: 0, hasDuration: false, invalidDuration: false },
  ]));
  const counts = emptyCounts();
  let incomplete = false;

  function visit(suites) {
    if (suites === undefined) return;
    if (!Array.isArray(suites)) {
      incomplete = true;
      return;
    }
    for (const suite of suites) {
      if (!suite || (suite.specs !== undefined && !Array.isArray(suite.specs))) {
        incomplete = true;
        continue;
      }
      for (const spec of suite.specs ?? []) {
        if (!Array.isArray(spec?.tests)) {
          incomplete = true;
          continue;
        }
        for (const test of spec.tests) {
          const project = test?.projectName;
          const outcome = Object.hasOwn(resultKeys, test?.status) ? resultKeys[test.status] : null;
          if (!selected.includes(project) || !outcome) {
            incomplete = true;
            continue;
          }
          // Playwright provides one outcome per logical test; its results hold individual attempts.
          const entry = projects[project];
          counts[outcome]++;
          entry.counts[outcome]++;
          if (!Array.isArray(test.results)) {
            entry.invalidDuration = true;
            continue;
          }
          for (const attempt of test.results) {
            if (!milliseconds(attempt?.duration)) {
              entry.invalidDuration = true;
              continue;
            }
            entry.duration += attempt.duration;
            entry.hasDuration = true;
          }
        }
      }
      visit(suite.suites);
    }
  }

  visit(report?.suites);
  const reported = total(counts);
  const stats = report?.stats;
  const reconciled = Object.entries(resultKeys).every(([status, key]) => stats?.[status] === counts[key]);
  const startedAt = timestamp(stats?.startTime);
  const durationSeconds = seconds(stats?.duration);
  const complete = reported > 0 && !incomplete && reconciled && startedAt !== null && durationSeconds !== null
    && selected.every(project => total(projects[project].counts) > 0);
  const dataStatus = complete ? 'complete' : reported > 0 ? 'partial' : 'unavailable';
  const status = env.TEST_OUTCOME === 'failure' ? 'failed' : !complete ? dataStatus : resultStatus(counts);
  const executed = counts.passed + counts.failed + counts.flaky;
  const runId = /^\d{1,20}$/.test(env.GITHUB_RUN_ID ?? '') ? env.GITHUB_RUN_ID : null;

  // Build a new object from approved values. Never copy report fields or attachments into the site.
  return {
    schemaVersion: 1,
    dataStatus,
    status,
    environment: env.ENV === 'qa' ? 'qa' : null,
    browser,
    suite: ['all', 'smoke', 'regression', 'e2e', 'multi-user'].includes(env.SELECTED_SUITE) ? env.SELECTED_SUITE : null,
    startedAt,
    durationSeconds,
    runUrl: runId ? `https://github.com/QACortex/qa-cortex-playwright-starter/actions/runs/${runId}` : null,
    commit: /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA.slice(0, 7) : null,
    updatedAt: now.toISOString(),
    statistics: reported ? { ...counts, total: reported, passPercentage: executed ? Math.round(counts.passed / executed * 1000) / 10 : null } : null,
    browsers: browsers.map(project => {
      const entry = projects[project];
      return {
        name: project,
        status: !browser ? 'unavailable' : !selected.includes(project) ? 'not-run'
          : total(entry.counts) ? resultStatus(entry.counts) : 'unavailable',
        durationSeconds: entry.hasDuration && !entry.invalidDuration ? seconds(entry.duration) : null,
      };
    }),
    reports: { playwright: false, allure: false },
  };
}

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(projectRoot, 'dashboard');
const output = resolve(projectRoot, 'site');
const staticFiles = ['index.html', 'assets/styles.css', 'assets/dashboard.js'];

export function resolveDashboardReportInputs(jsonPath = resolve(projectRoot, 'reports/json/results.json')) {
  const reportPath = resolve(jsonPath);
  const jsonDirectory = dirname(reportPath);
  // Pair a report only with siblings from the same standard report layout.
  const reportRoot = basename(reportPath) === 'results.json' && basename(jsonDirectory) === 'json'
    ? dirname(jsonDirectory) : null;
  return { reportPath, reportRoot };
}

async function generate() {
  const { reportPath, reportRoot } = resolveDashboardReportInputs(process.argv[2]);
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    console.warn('Playwright results are missing or unreadable.');
  }

  const env = process.env.GITHUB_ACTIONS === 'true' ? process.env : {
    ENV: 'qa', SELECTED_BROWSER: 'all', SELECTED_SUITE: 'all', ...process.env,
  };
  const summary = createSummary(report, env);
  if (process.env.GITHUB_ACTIONS === 'true' && (
    !['success', 'failure'].includes(env.TEST_OUTCOME) || summary.dataStatus === 'unavailable'
    || !summary.runUrl || !summary.commit || !summary.environment || !summary.browser || !summary.suite
  )) {
    throw new Error('No publishable dashboard summary. The existing Pages site is preserved.');
  }

  const reports = reportRoot ? await preparePublicReports(reportRoot, summary, env) : new Map();
  if (!reportRoot) console.warn('A standalone Playwright JSON file can provide dashboard statistics only.');
  const files = new Map(staticFiles.map(file => [file, readFileSync(resolve(source, file))]));
  const unavailable = readFileSync(resolve(source, 'report-unavailable.html'), 'utf8');
  for (const [name, title] of [['playwright', 'Playwright HTML Report'], ['allure', 'Allure Report']]) {
    const report = reports.get(name);
    summary.reports[name] = Boolean(report);
    if (report) {
      for (const [file, contents] of report) files.set(name + '/' + file, contents);
    } else {
      files.set(name + '/index.html', unavailable.replaceAll('{{REPORT}}', title));
    }
  }
  files.set('data/execution-summary.json', JSON.stringify(summary, null, 2) + '\n');

  const reportDirectories = new Set([
    'allure/assets', 'allure/data', 'allure/data/attachments', 'allure/data/test-cases',
    'allure/history', 'allure/widgets', 'playwright/data',
  ]);
  const directories = new Set(['assets', 'data', 'playwright', 'allure', ...reportDirectories]);
  const staleFiles = [];
  const priorDirectories = [];
  function inspect(directory, prefix = '', final = false) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory() && directories.has(relative)) {
        inspect(path, relative + '/', final);
        if (!final && reportDirectories.has(relative)) priorDirectories.push(path);
      } else if (!entry.isFile() || lstatSync(path).nlink !== 1
        || !(files.has(relative) || !final && isReportOutputFile(relative))) {
        throw new Error('The site output contains an unexpected entry. Use a clean site directory.');
      } else if (!files.has(relative)) {
        staleFiles.push(path);
      }
    }
  }

  mkdirSync(output, { recursive: true });
  if (!lstatSync(output).isDirectory()) throw new Error('The site output must be a real directory.');
  inspect(output);
  // Remove only recognized generated files so an unavailable report cannot leave stale public data.
  for (const file of staleFiles) unlinkSync(file);
  for (const directory of priorDirectories) {
    if (readdirSync(directory).length === 0) rmdirSync(directory);
  }
  for (const [name, contents] of files) {
    const destination = resolve(output, name);
    mkdirSync(resolve(destination, '..'), { recursive: true });
    writeFileSync(destination, contents);
  }
  inspect(output, '', true);
  console.log(`Generated dashboard (${summary.dataStatus}); public reports: ${[...reports.keys()].join(', ') || 'none'}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await generate();
