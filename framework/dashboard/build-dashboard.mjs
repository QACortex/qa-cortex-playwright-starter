import { readGate } from '../configuration/gate-terminal.mjs';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import project from '../configuration/project.cjs';
import runSelection from '../configuration/run-selection.cjs';
import { isRunId } from '../utilities/data-export.mts';
import executionGit from '../configuration/execution-git.cjs';
import { basename, dirname, resolve, sep } from 'node:path';
import { publicationPolicy } from '../security/publication-policy.mjs';
import { isReportOutputFile, preparePublicReports } from '../security/public-reports.mjs';
import { scanJson } from '../security/public-content-validation.mjs';
import { recordedFrameworkVersion } from '../utilities/version.mjs';
import { collectPrivateReports, collectRuntimeData, regularFile } from '../reporting/dashboard-artifacts.mjs';
import { additionalGateViolations, gateAccounting, readTestInstances, stageAccounting } from '../configuration/gate-results.mjs';
import gatePolicy from '../configuration/gate-policy.cjs';
import executionOwner from '../configuration/execution-owner.cjs';
import replaceFiles from '../configuration/replace-json.cjs';
import { assertDashboardEligible, DashboardCliError, generationFailure, parseDashboardArguments, reportCliError } from './dashboard-cli.mjs';

const { renameDirectory, removeTree } = replaceFiles;

const browsers = project.settings.execution.browsers;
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

function statistics(counts) {
  const reported = total(counts);
  const executed = counts.passed + counts.failed + counts.flaky;
  return reported ? { ...counts, total: reported, passPercentage: executed ? Math.round(counts.passed / executed * 1000) / 10 : null } : null;
}

function dashboardVersion(metadata, mode) {
  const version = recordedFrameworkVersion(metadata);
  if (mode === 'public') {
    try { scanJson(version); } catch { return recordedFrameworkVersion(); }
  }
  return version;
}

const reservedStagePaths = new Set(['assets', 'data', 'stages']);
export const stageDashboardPath = suite => reservedStagePaths.has(suite) ? 'stages/' + suite : suite;

function recordedStageBrowsers(stage) {
  const devices = Object.keys(project.defaults.browserDevices);
  return Array.isArray(stage.browsers) && stage.browsers.length &&
    stage.browsers.every(browser => devices.includes(browser)) ? [...new Set(stage.browsers)] : undefined;
}

function dashboardGit(git, execution, mode) {
  return { commit: git?.commit.slice(0, 7) ?? null, workingTreeDirty: git?.dirty ?? null,
    ...(mode !== 'public' && !git && !execution?.hosted && execution?.git?.workspace === 'non-git' && { gitWorkspace: 'non-git' }),
  };
}

function dashboardEnvironmentLabel(value, mode) {
  if (!project.validDisplayLabel(value)) return undefined;
  if (mode === 'public') {
    try { scanJson(value); } catch { return undefined; }
  }
  return value.trim();
}

export function createSummary(report, env = {}, now = new Date(), recordedBrowsers, applicationMappings = project.settings.applications, configuredBrowsers) {
  const browsers = recordedBrowsers && env.REPORT_MODE !== 'public'
    ? Object.keys(project.defaults.browserDevices) : project.settings.execution.browsers;
  const browser = ['all', ...browsers].includes(env.SELECTED_BROWSER) ? env.SELECTED_BROWSER : null;
  const selected = recordedBrowsers?.length ? browsers.filter(browser => recordedBrowsers.includes(browser))
    : browser === 'all' ? browsers : browsers.filter(project => project === browser);
  const newProjects = () => Object.fromEntries(browsers.map(project => [
    project, { counts: emptyCounts(), duration: 0, hasDuration: false, invalidDuration: false },
  ]));
  const projects = newProjects();
  const counts = emptyCounts();
  const applications = new Map(Object.entries(applicationMappings ?? {}).map(([id, { name }]) =>
    [id, { id, name, counts: emptyCounts(), projects: newProjects() }]));
  let incomplete = false;

  function recordAttempt(entry, test, outcome) {
    entry.counts[outcome]++;
    if (!Array.isArray(test.results)) {
      entry.invalidDuration = true;
      return;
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
        const application = applications.get(project.applicationForTestFile(spec.file, applicationMappings));
        for (const test of spec.tests) {
          const project = test?.projectName;
          const outcome = Object.hasOwn(resultKeys, test?.status) ? resultKeys[test.status] : null;
          if (!selected.includes(project) || !outcome) {
            incomplete = true;
            continue;
          }
          // Playwright provides one outcome per logical test; its results hold individual attempts.
          counts[outcome]++;
          recordAttempt(projects[project], test, outcome);
          if (application) {
            application.counts[outcome]++;
            recordAttempt(application.projects[project], test, outcome);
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
  const outcome = resultStatus(counts);
  const status = ['cancelled', 'interrupted'].includes(env.TEST_OUTCOME) ? 'interrupted' : env.TEST_OUTCOME === 'failure' ? 'failed'
    : !complete ? dataStatus : outcome === 'flaky' ? 'passed' : outcome;
  const runId = /^\d{1,20}$/.test(env.GITHUB_RUN_ID ?? '') ? env.GITHUB_RUN_ID : null;
  const recordedApplication = report?.config?.metadata?.application;
  const visibleBrowsers = Array.isArray(configuredBrowsers)
    ? browsers.filter(name => configuredBrowsers.includes(name) || recordedBrowsers?.includes(name) ||
      browser === name || total(projects[name].counts)) : browsers;
  const browserResults = entries => visibleBrowsers.map(project => {
    const entry = entries[project];
    return {
      name: project,
      counts: entry.counts,
      status: !browser ? 'unavailable' : !selected.includes(project) ? 'not-run'
        : total(entry.counts) ? resultStatus(entry.counts) : 'unavailable',
      durationSeconds: entry.hasDuration && !entry.invalidDuration ? seconds(entry.duration) : null,
    };
  });

  // Build a new object from approved values. Never copy report fields or attachments into the site.
  return {
    schemaVersion: 1,
    ...dashboardVersion(report?.config?.metadata, env.REPORT_MODE),
    dataStatus,
    reportIntegrity: reported > 0 && !incomplete && reconciled && startedAt !== null && durationSeconds !== null,
    status,
    environment: (env.REPORT_MODE === 'public' ? project.isSupportedEnvironment(env.ENV) : project.allowedEnvironmentName(env.ENV)) ? env.ENV : null,
    browser,
    suite: /^[a-z][a-z0-9-]{0,39}$/.test(env.SELECTED_SUITE ?? '') ? env.SELECTED_SUITE : null,
    startedAt,
    durationSeconds,
    runUrl: runId && project.repositoryUrl ? `${project.repositoryUrl}/actions/runs/${runId}` : null,
    updatedAt: now.toISOString(),
    statistics: statistics(counts),
    browsers: browserResults(projects),
    ...((applications.has(recordedApplication) || (env.REPORT_MODE !== 'public' &&
      runSelection.isRecordedApplication(recordedApplication))) && { executionApplication: recordedApplication }),
    ...(applicationMappings === null && { applicationOwnership: 'unavailable' }),
    ...(applications.size && { applications: [...applications.values()].map(({ id, name, counts, projects }) => ({
      id, name, statistics: statistics(counts) ?? (complete ? { ...emptyCounts(), total: 0, passPercentage: null } : null),
      browsers: browserResults(projects),
    })) }),
    reports: { playwright: false, allure: false },
  };
}

const source = fileURLToPath(new URL('./', import.meta.url));
function validateDashboardMode(mode) {
  if (!['local', 'internal', 'public'].includes(mode)) throw new Error('REPORT_MODE must be local, internal or public.');
}

export function dashboardDestination(mode) {
  validateDashboardMode(mode);
  return project.artifactPath('dashboard', mode);
}

export function gateDashboardDestination(mode, runId) {
  validateDashboardMode(mode);
  return project.gatePath(runId, 'dashboard', mode);
}

export function independentDashboardDestination(mode, run) {
  validateDashboardMode(mode);
  return runSelection.artifact(run, 'dashboard', mode);
}

const stagingPrefix = '.build-';
// "in-place" marks a first build written directly to its served location; see buildInPlace.
const stagingEntries = new Set(['.owner', 'next', 'prior', 'rejected', 'in-place']);

// A complete dashboard is a real directory of regular files with a non-empty index and readable summary data.
function validDashboard(path) {
  try {
    if (!lstatSync(path).isDirectory()) return false;
    runSelection.assertArtifactTree(path);
    if (!runSelection.assertArtifactFile(resolve(path, 'index.html')).size) return false;
    JSON.parse(readFileSync(resolve(path, 'data/execution-summary.json'), 'utf8'));
    return true;
  } catch {
    return false;
  }
}

// Runs under the selected execution's report lock. A staging folder is recovered only when its recorded builder on
// this host has exited and it holds nothing but staging directories. A previous dashboard left after a failed
// rollback is restored when the live dashboard is missing, and is removed only once a valid live dashboard exists.
// Active, foreign, ambiguous and earlier-version folders, links and unexpected content are never changed.
async function recoverStaging(parent, output) {
  const kept = [];
  for (const entry of readdirSync(parent, { withFileTypes: true })) {
    if (!entry.name.startsWith(stagingPrefix)) continue;
    const work = resolve(parent, entry.name);
    const owner = entry.isDirectory() ? executionOwner.inspectOwner(resolve(work, '.owner')) : { state: 'ambiguous' };
    if (owner.state === 'active') continue;
    let entries = null;
    try { entries = readdirSync(work, { withFileTypes: true }); } catch { /* Kept below. */ }
    if (owner.state !== 'dead' || !entries?.every(item => item.isDirectory() && stagingEntries.has(item.name))) {
      kept.push(work);
      continue;
    }
    const prior = resolve(work, 'prior');
    try {
      // An interrupted first build leaves its dashboard without an index, so readers report it as not generated.
      if (existsSync(resolve(work, 'in-place')) && existsSync(output) && !validDashboard(output)) {
        discardIncomplete(output);
        console.warn('Removed an incomplete dashboard left by an interrupted build in ' + output + '.');
      }
      if (!existsSync(output) && validDashboard(prior)) {
        await renameDirectory(prior, output);
        console.warn('Restored the previous dashboard from ' + work + '.');
      }
      if (existsSync(prior) && !validDashboard(output)) {
        kept.push(work);
        continue;
      }
      runSelection.assertArtifactTree(work);
      for (const name of ['next', 'rejected', 'prior', 'in-place']) removeTree(resolve(work, name));
      removeTree(work);
    } catch {
      kept.push(work);
    }
  }
  if (kept.length) {
    console.warn('Kept dashboard staging folders that may be in use or hold the only copy of a dashboard: ' +
      kept.join(', ') + '. When no dashboard build is running, move a "prior" folder back to ' + output +
      ' if that dashboard is missing, then delete the staging folder.');
  }
}

// Private readers keep the current tree while the replacement is being built. The previous tree is discarded only
// after the new one is live and valid. A failed handoff restores the previous tree, or keeps it for recovery.
async function assemblePrivate(output, build) {
  const parent = dirname(output);
  project.assertArtifactPath(parent);
  mkdirSync(parent, { recursive: true });
  runSelection.assertArtifactTree(output);
  await recoverStaging(parent, output);
  const work = mkdtempSync(resolve(parent, stagingPrefix));
  const disown = executionOwner.claimDirectory(resolve(work, '.owner'));
  if (!existsSync(output)) return buildInPlace(output, work, build, disown);
  const next = resolve(work, 'next');
  const prior = resolve(work, 'prior');
  let preserve = false;
  try {
    mkdirSync(next);
    await build(next);
    runSelection.assertArtifactTree(next);
    if (!runSelection.assertArtifactFile(resolve(next, 'index.html')).size) throw new Error('Empty dashboard index.');
    JSON.parse(readFileSync(resolve(next, 'data/execution-summary.json'), 'utf8'));
    if (existsSync(output)) {
      runSelection.assertArtifactTree(output);
      await renameDirectory(output, prior);
      preserve = true;
    }
    try {
      await renameDirectory(next, output);
      if (!validDashboard(output)) {
        await renameDirectory(output, resolve(work, 'rejected'));
        throw new Error('The replaced dashboard failed validation.');
      }
      preserve = false;
    } catch (error) {
      if (preserve) {
        try {
          await renameDirectory(prior, output);
          preserve = false;
        } catch {
          console.warn('Dashboard replacement and rollback both failed. The previous dashboard is kept in ' + prior +
            '. Close programs using files in ' + output + ' and rebuild: the next build restores it automatically.' +
            ' To restore it manually, move that folder to ' + output + '.');
        }
      }
      throw error;
    }
  } finally {
    disown();
    if (!preserve) {
      try {
        for (const name of ['next', 'rejected', 'prior']) removeTree(resolve(work, name));
        removeTree(work);
      } catch {
        console.warn('Could not remove dashboard staging files in ' + work + '. The next dashboard build removes them.');
      }
    }
  }
}

// A first build has no previous dashboard to keep visible, so it is written where it is served and is never renamed:
// on Windows, any program holding any file in a folder, such as a virus scanner, indexer or editor, blocks renaming
// that folder. The writers save index.html last, so readers report the dashboard as not generated until it is
// complete. The in-place marker in the owned staging folder lets the next build remove what an interrupted build left.
async function buildInPlace(output, work, build, disown) {
  let complete = false;
  try {
    mkdirSync(resolve(work, 'in-place'));
    mkdirSync(output);
    await build(output);
    if (!validDashboard(output)) throw new Error('The generated dashboard failed validation.');
    complete = true;
  } finally {
    disown();
    let discarded = complete;
    if (!complete) {
      try {
        discardIncomplete(output);
        discarded = true;
      } catch {
        console.warn('Could not remove the incomplete dashboard in ' + output +
          '. It is reported as not generated, and the next dashboard build removes it.');
      }
    }
    if (discarded) {
      try {
        removeTree(resolve(work, 'in-place'));
        removeTree(work);
      } catch {
        console.warn('Could not remove dashboard staging files in ' + work + '. The next dashboard build removes them.');
      }
    }
  }
}

// Removes the index first, so a tree that cannot be removed completely is still never served.
function discardIncomplete(output) {
  if (!existsSync(output)) return;
  runSelection.assertArtifactTree(output);
  const index = resolve(output, 'index.html');
  if (existsSync(index)) unlinkSync(index);
  removeTree(output);
}

function selectBrowser(report, selection, supported = browsers) {
  if (selection) return selection;
  const names = new Set();
  function walk(suites) {
    if (!Array.isArray(suites)) return;
    for (const suite of suites) {
      for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
        for (const test of Array.isArray(spec?.tests) ? spec.tests : []) {
          if (supported.includes(test?.projectName)) names.add(test.projectName);
        }
      }
      walk(suite?.suites);
    }
  }
  walk(report?.suites);
  return names.size === 1 ? [...names][0] : 'all';
}

export function independentOutcomes(report, summary, run, applications) {
  if (run.status !== 'completed' || !summary.reportIntegrity || report?.errors?.length !== 0) return null;
  try {
    const instances = [...readTestInstances(report).values()];
    const nativeIds = new Map();
    const rows = instances.map(test => {
      const { nativeId, title, file, repeat, projectName, results, status, reportLink } = test;
      if (!/^[a-z0-9_-]{1,128}$/i.test(nativeId) || !title.trim() || title.length > 1024 || /\p{Cc}/u.test(title) ||
          results.some(attempt => attempt.status === 'interrupted') ||
          (!results.length && (status !== 'skipped' || test.expectedStatus !== 'skipped'))) {
        throw new Error('Unverified native test instance.');
      }
      nativeIds.set(nativeId, (nativeIds.get(nativeId) ?? 0) + 1);
      return { nativeId, title, browser: projectName, repeat, outcome: resultKeys[status], reportLink,
        caseId: title.match(/^([a-z][a-z0-9]*[-_]\d+)\b/i)?.[1],
        application: run.application ?? project.applicationForTestFile(file, applications),
        attempts: results.map(({ retry, status, duration }) => ({ retry, status, durationMs: milliseconds(duration) ? duration : null })),
      };
    });
    return rows.map(row => ({ ...row, reportLink: row.reportLink && nativeIds.get(row.nativeId) === 1 }));
  } catch {
    return null;
  }
}
const staticFiles = ['index.html', 'assets/styles.css', 'assets/dashboard.js', 'assets/icons.svg'];
const historyFiles = ['assets/history.css', 'assets/history.js'];
const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function publicDashboardLink(label, url) {
  if (!url || !publicationPolicy?.approvedHosts.has(new URL(url).hostname)) return false;
  const urls = profile => [profile.baseURL, ...Object.values(profile.targets ?? {})].map(value => new URL(value).href);
  const publicEnvironment = project.settings.publication.environment;
  const approvedUrls = urls(project.settings.environments[publicEnvironment]);
  const origin = new URL(url).origin;
  const sharedWithPrivate = Object.entries(project.settings.environments).some(([id, profile]) =>
    id !== publicEnvironment && urls(profile).some(value => !approvedUrls.includes(value) && new URL(value).origin === origin));
  if (sharedWithPrivate && !approvedUrls.includes(url)) return false;
  try { scanJson([label, url]); return true; } catch { return false; }
}

function dashboardHtml(template, publicMode = false) {
  const { name, brand, brandMark, homeUrl, repositoryUrl, actionsUrl, titleLines, description, links = [] } = project.settings;
  if (publicMode) scanJson([name, brand, brandMark, description, ...titleLines]);
  const destination = (label, value) => {
    const url = project.dashboardUrl(value);
    return !publicMode || publicDashboardLink(label, url) ? url : null;
  };
  const home = destination(brand, homeUrl);
  const repository = destination('Repository', repositoryUrl);
  const link = ({ label, url }) => '<li><a href="' + escapeHtml(url) + '">' + escapeHtml(label)
    + ' <span aria-hidden="true">↗</span></a></li>';
  const quickLinks = [
    { label: 'Repository', url: repository },
    { label: 'GitHub Actions', url: destination('GitHub Actions', actionsUrl) },
    { label: brand, url: home },
    ...links.map(({ label, url }) => ({ label, url: destination(label, url) })),
  ].filter(item => item.url);
  const sections = {
    QUICK_LINKS: quickLinks.length
      ? '<section class="section quick-links" aria-labelledby="links-title"><h2 id="links-title">Quick links</h2><ul>\n' +
        quickLinks.map(link).join('\n') + '\n</ul></section>'
      : '',
    LICENCE: repository && repository.replace(/\/$/, '') === project.repositoryUrl
      ? '<a href="' + escapeHtml(project.repositoryUrl) + '/blob/main/LICENSE">MIT licence</a>' : 'MIT licence',
  };
  const values = { NAME: name, BRAND: brand, MARK: brandMark, HOME: home ?? './index.html', DESCRIPTION: description,
    TITLE_FIRST: titleLines[0], TITLE_SECOND: titleLines[1], REPOSITORY: destination('Repository', project.repositoryUrl) ?? '' };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => Object.hasOwn(sections, key) ? sections[key]
    : Object.hasOwn(values, key) ? escapeHtml(values[key]) : match);
}

export function historyDocument({ interactive }) {
  const template = readFileSync(resolve(source, 'history.html'), 'utf8');
  return dashboardHtml(template.replace('{{HISTORY_SCRIPT}}',
    interactive ? '<script src="./assets/history.js" defer></script>' : ''));
}

export function dashboardFiles(showHistory, publicMode = false) {
  const names = showHistory ? [...staticFiles, ...historyFiles] : staticFiles;
  const files = new Map(names.map(name => [name, readFileSync(resolve(source, name))]));
  let overview = dashboardHtml(files.get('index.html').toString('utf8'), publicMode);
  if (showHistory) {
    overview = overview.replace('<main class="shell" id="main">', '<main class="shell" id="main">\n' +
      '    <div class="history-tabs" role="navigation" aria-label="Execution views">' +
      '<a aria-current="page" href="./index.html">Execution Overview</a>' +
      '<a href="./history.html">Execution History</a></div>');
    overview = overview.replace('</head>', '  <link rel="stylesheet" href="./assets/history.css">\n</head>');
    files.set('history.html', historyDocument({ interactive: true }));
  }
  files.set('index.html', overview);
  return files;
}

export function resolveDashboardReportInputs(jsonPath = project.artifactPath(project.defaults.reporting.paths.json)) {
  const reportPath = resolve(jsonPath);
  const jsonDirectory = dirname(reportPath);
  // Pair a report only with siblings from the same standard report layout.
  const reportRoot = basename(reportPath) === 'results.json' && basename(jsonDirectory) === 'json'
    ? dirname(jsonDirectory) : null;
  return { reportPath, reportRoot };
}

export function generate(options = {}) {
  return generateDashboard(options);
}

async function generateDashboard({ variables = process.env, jsonPath, gate = null, run = null }, stageOutput) {
  const mode = variables.REPORT_MODE ?? 'local';
  validateDashboardMode(mode);
  const output = stageOutput ?? (gate ? project.gatePath(gate.run, gate.stage, 'dashboard', mode) : independentDashboardDestination(mode, run));
  if (run && mode === 'public' && (!run.hosted || run.status !== 'completed' ||
      !['passed', 'failed'].includes(run.outcome) || run.application || variables.PRIVATE_DIAGNOSTICS === 'true' ||
      variables.TEST_OUTCOME !== (run.outcome === 'passed' ? 'success' : 'failure') ||
      !project.isHostedPublication(variables))) {
    throw new Error('Public publication requires a matching authorized hosted execution.');
  }
  project.assertArtifactPath(output);
  const paths = project.defaults.reporting.paths;
  const { reportPath, reportRoot } = resolveDashboardReportInputs(run ? runSelection.artifact(run, paths.json) : jsonPath);
  if (run || gate) {
    try {
      runSelection.assertArtifactFile(reportPath);
    } catch (error) {
      if (error.code !== 'ENOENT' || mode === 'public' || run?.hosted) throw error;
    }
    for (const dir of [paths.reports, paths.testResults, paths.runtimeExports]) {
      project.assertArtifactPath(gate ? project.gatePath(gate.run, gate.stage, dir) : runSelection.artifact(run, dir));
    }
  }
  let report;
  if (run?.hosted) {
    report = runSelection.readHostedReport(run);
  } else {
    try {
      if (regularFile(reportPath)) report = JSON.parse(readFileSync(reportPath, 'utf8'));
    } catch {
      console.warn('Playwright results are missing or unreadable.');
    }
  }

  const reportedEnvironment = report?.config?.metadata?.environment;
  const reportedRunId = report?.config?.metadata?.independentRunId;
  const reportedStart = timestamp(report?.stats?.startTime);
  if (run && report && (reportedEnvironment !== run.environment ||
      (reportedRunId === undefined ? !reportedStart || reportedStart < run.startedAt || reportedStart > run.completedAt
        : reportedRunId !== run.runId) ||
      (report?.config?.metadata?.application ?? null) !== run.application)) {
    throw new Error('Playwright JSON does not match the selected run metadata.');
  }
  if (gate && report && (reportedEnvironment !== gate.execution.environment || reportedRunId !== undefined ||
      report.config?.metadata?.application != null || (gate.startedAt && (!reportedStart || reportedStart < gate.startedAt)) ||
      (gate.endedAt && (!reportedStart || reportedStart > gate.endedAt)))) {
    throw new Error('Playwright JSON does not match the selected gate stage.');
  }
  const filteredApplication = Object.hasOwn(report?.config?.metadata ?? {}, 'application');
  const env = { ENV: reportedEnvironment ?? project.settings.defaultEnvironment, SELECTED_SUITE: project.defaultSuite, ...variables,
    REPORT_MODE: mode };
  if (run) {
    env.ENV = run.environment;
    env.SELECTED_SUITE = run.suite;
    env.TEST_OUTCOME = { interrupted: 'interrupted', failed: 'failure', timedout: 'failure', passed: 'success' }[run.outcome];
    if (mode === 'public') env.PUBLIC_DEMO_APPROVED = String(run.hosted.demoApproved && variables.PUBLIC_DEMO_APPROVED === 'true');
  }
  const publicationEnvironmentMatches = env.ENV === project.settings.publication?.environment &&
    (reportedEnvironment === undefined || reportedEnvironment === env.ENV);
  if (mode === 'public' && (!publicationEnvironmentMatches || filteredApplication)) env.PUBLIC_DEMO_APPROVED = 'false';
  const privateExecution = mode !== 'public' && (run || gate);
  const recordedBrowsers = privateExecution ? run?.browsers ?? gate?.browsers ?? [] : run?.browsers;
  const browserSelection = mode !== 'public' && recordedBrowsers?.length
    ? recordedBrowsers.length === 1 ? recordedBrowsers[0] : 'all'
    : run || privateExecution ? undefined : variables.SELECTED_BROWSER;
  env.SELECTED_BROWSER = selectBrowser(report, browserSelection,
    recordedBrowsers ? Object.keys(project.defaults.browserDevices) : undefined);
  const execution = run ?? gate?.execution;
  const applicationMappings = execution && mode !== 'public' ? execution.applicationSnapshot ?? null : project.settings.applications;
  const configuredBrowsers = privateExecution
    ? execution.configuredBrowsers ?? [] : project.settings.execution.browsers;
  const summary = createSummary(report, env, new Date(), recordedBrowsers, applicationMappings, configuredBrowsers);
  const environmentLabel = dashboardEnvironmentLabel(execution ? execution.environmentLabel
    : project.settings.environments[summary.environment]?.label, mode);
  if (environmentLabel) summary.environmentLabel = environmentLabel;
  const git = executionGit.recordedExecutionGit(execution);
  Object.assign(summary, dashboardGit(git, execution, mode));
  if (run && (mode === 'local' || mode === 'internal')) {
    const rerun = run.executionType === 'failed-test-rerun';
    summary.executionIdentity = {
      runId: run.runId,
      ...(rerun && { rerun: true, ...(run.sourceRunId && { sourceRunId: run.sourceRunId }) }),
    };
    if (run.executionType === 'independent') summary.independentOutcomes = independentOutcomes(report, summary, run, applicationMappings);
  }
  if (gate) {
    summary.gateParent = reservedStagePaths.has(gate.stage) ? '../../' : '../';
    if (mode !== 'public') {
      summary.runtimeExecution = { type: 'gate-stage', gateId: gate.run, gateOutcome: gate.execution.status };
      if (isRunId(gate.runId)) summary.executionIdentity = { runId: gate.runId };
    }
  }
  if (run && mode !== 'public') summary.runtimeExecution = { type: run.executionType };
  if (mode === 'public') scanJson(summary.suite);
  if (run) Object.assign(summary, dashboardVersion(run, mode));
  if (mode === 'public' && variables.GITHUB_ACTIONS === 'true' && (
    !['success', 'failure', 'cancelled', 'interrupted'].includes(env.TEST_OUTCOME) || summary.dataStatus === 'unavailable' || !publicationPolicy || !project.isHostedPublication(env)
    || !publicationEnvironmentMatches || filteredApplication
    || !summary.runUrl || !git || git.commit !== variables.GITHUB_SHA || !summary.environment || !summary.browser || !summary.suite
  )) {
    throw new Error('No publishable dashboard summary. The existing Pages site is preserved.');
  }
  if (run && mode === 'public' && (summary.dataStatus !== 'complete' || !summary.reportIntegrity ||
      project.settings.execution.suites[run.suite].browsers.some(browser => !run.browsers?.includes(browser)))) {
    throw new Error('The hosted execution is incomplete. The existing Pages site is preserved.');
  }

  summary.mode = mode;
  summary.runtime = [];
  summary.artifacts = [];
  summary.runtimeStatus = { state: 'not-generated', reason: 'No finalized runtime exports matched this execution.' };
  summary.reportStatus = Object.fromEntries(['playwright', 'allure'].map(name => [
    name, { state: reportRoot ? 'not-generated' : 'not-applicable', reason: reportRoot
      ? 'No report index was found.' : 'A standalone JSON report supplies statistics only.' },
  ]));
  const files = dashboardFiles(mode !== 'public' && !gate, mode === 'public');
  if (mode === 'public') {
    const reports = reportRoot ? await preparePublicReports(reportRoot, summary, env, report,
      (name, state, reason) => { summary.reportStatus[name] = { state, reason }; }) : new Map();
    for (const [name, reportFiles] of reports) {
      summary.reports[name] = true;
      summary.reportStatus[name] = { state: 'available' };
      for (const [file, bytes] of reportFiles) {
        const path = name + '/' + file;
        files.set(path, bytes);
        if (file.endsWith('.pdf')) {
          summary.artifacts.push({ path, name: basename(file), type: project.settings.reporting?.publicPdfLabel ?? 'Approved PDF attachment', size: bytes.length });
        }
      }
    }
    const unavailable = readFileSync(resolve(source, 'report-unavailable.html'), 'utf8');
    for (const [name, title] of [['playwright', 'Playwright HTML Report'], ['allure', 'Allure Report']]) {
      if (!summary.reports[name]) files.set(name + '/index.html', dashboardHtml(unavailable.replaceAll('{{REPORT}}', title), true));
    }
  } else {
    collectPrivateReports(reportRoot, files, summary, { runtimeDiagnostics: Boolean(run), report, output,
      managed: Boolean(run || gate), startedAt: run?.startedAt ?? gate?.startedAt ?? summary.startedAt,
      runId: run?.runId ?? gate?.runId, applicationMappings });
  }
  const runtimePath = gate ? project.gatePath(gate.run, gate.stage, project.defaults.reporting.paths.runtimeExports)
    : runSelection.artifact(run, paths.runtimeExports);
  await collectRuntimeData(runtimePath, report, mode,
    env.PUBLIC_DEMO_APPROVED === 'true' && project.isHostedPublication(env) &&
      env.PRIVATE_DIAGNOSTICS !== 'true' && summary.reportIntegrity, files, summary, run?.runId ?? gate?.runId, applicationMappings);
  summary.artifactStatus = summary.artifacts.length ? 'available' : mode === 'public' ? 'blocked-policy' : 'not-generated';
  files.set('data/execution-summary.json', JSON.stringify(summary, null, 2) + '\n');

  if (mode !== 'public' && !gate) await assemblePrivate(output, next => writeDashboardFiles(next, files, true));
  else writeDashboardFiles(output, files, mode !== 'public');
  if (!stageOutput) console.log(`Generated ${mode} dashboard (${summary.dataStatus}) at ${output}.`);
  gate?.capture?.(files, report);
  return summary;
}

function writeDashboardFiles(output, files, verifyPrivate) {
  const reportDirectories = new Set([
    'allure/assets', 'allure/data', 'allure/data/attachments', 'allure/data/test-cases',
    'allure/history', 'allure/widgets', 'playwright/data',
  ]);
  const directories = new Set(['assets', 'data', 'playwright', 'allure', 'runtime', ...reportDirectories]);
  for (const name of files.keys()) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'));
  }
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
        || !(files.has(relative) || !final && (isReportOutputFile(relative) || /^runtime\/(?:exports\.zip|[A-Za-z0-9_-]{1,80}-(?:chromium|firefox|webkit)-repeat\d+-retry\d+-[a-f0-9]{24}\.json)$/.test(relative)))) {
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
  // The index is written last: readers treat a dashboard without one as not generated.
  for (const [name, contents] of [...files].sort(([a], [b]) => Number(a === 'index.html') - Number(b === 'index.html'))) {
    const destination = resolve(output, name);
    mkdirSync(resolve(destination, '..'), { recursive: true });
    writeFileSync(destination, contents);
  }
  inspect(output, '', true);
  if (verifyPrivate) {
    for (const [name, contents] of files) {
      const path = resolve(output, name);
      if (lstatSync(path).size !== Buffer.byteLength(contents) ||
          (name === 'data/execution-summary.json' && readFileSync(path, 'utf8') !== contents)) {
        throw new Error('Private dashboard output is incomplete.');
      }
    }
  }
}

export async function buildGateDashboard({ runId }, mode, decisions, context) {
  const gate = readGate(runId, context);
  if (mode === 'public' && !project.isHostedPublication({ ...process.env, ENV: gate.environment })) {
    throw new Error('Public quality gate dashboard requires approved hosted publication.');
  }
  const output = gateDashboardDestination(mode, gate.runId);
  if (!project.isSuiteId(gate.strategy) || !project.allowedEnvironmentName(gate.environment) ||
      (gate.applicationSnapshot !== undefined && !runSelection.validApplicationSnapshot(gate.applicationSnapshot)) ||
      !gate.stages.every(stage => project.isSuiteId(stage.suite)) ||
      new Set(gate.stages.map(stage => stage.suite)).size !== gate.stages.length) {
    throw new Error('Invalid gate dashboard selection.');
  }
  if (mode === 'public') scanJson([gate.strategy, ...gate.stages.map(stage => stage.suite)]);
  project.assertArtifactPath(output);
  if (mode !== 'public') {
    const release = runSelection.lockGateArtifacts(gate.runId);
    try {
      await assemblePrivate(output, next => writeGateDashboard(gate, mode, decisions, next, context?.manifest));
    } finally {
      release();
    }
  } else {
    mkdirSync(dirname(output), { recursive: true });
    mkdirSync(output);
    await writeGateDashboard(gate, mode, decisions, output, context?.manifest);
  }
  return output;
}

async function writeGateDashboard(gate, mode, decisions, output, manifest) {
  const stages = [];
  for (const stage of gate.stages) {
    const { suite, status, reason, durationMs, planned, executed, counts, retries } = stage;
    const browsers = recordedStageBrowsers(stage);
    const stageRunId = status !== 'not-executed' && isRunId(stage.runId) ? stage.runId : undefined;
    const view = { suite, status, reason, durationMs, planned, executed, counts, retries, browsers,
      ...(mode !== 'public' && stageRunId && { runId: stageRunId }),
      ...(mode !== 'public' && { accounting: stageAccounting(stage) }),
      additionalViolations: additionalGateViolations(stage, gate.policy), reports: {} };
    stages.push(view);
    if (status === 'not-executed' || stage.exitCode === null) continue;
    const stagePath = stageDashboardPath(suite);
    const destination = resolve(output, stagePath);
    const privateStage = mode !== 'public';
    try {
      const result = await generateDashboard({
        variables: {
          ...process.env, ENV: gate.environment, REPORT_MODE: mode, SELECTED_SUITE: suite,
          ...(mode === 'public' && { SELECTED_BROWSER: project.settings.execution.suites[suite].browsers.length === 1
            ? project.settings.execution.suites[suite].browsers[0] : 'all' }),
          TEST_OUTCOME: stage.status === 'interrupted' ? 'interrupted' : stage.exitCode === 0 ? 'success' : 'failure',
          PUBLIC_DEMO_APPROVED: decisions.get(suite)?.approved === true ? 'true' : 'false',
        },
        jsonPath: project.gatePath(gate.runId, suite, project.defaults.reporting.paths.json),
        gate: { capture: manifest && ((files, report) => {
          const decision = decisions.get(suite);
          if (decision?.runId !== stageRunId || !report ||
              decision.digest !== runSelection.reportDigest(JSON.stringify(report))) {
            throw new Error('Stage evidence changed.');
          }
          for (const [name, bytes] of files) manifest.set(stagePath + '/' + name, runSelection.reportDigest(bytes));
        }), run: gate.runId, stage: suite, execution: gate, browsers, runId: stageRunId,
          startedAt: stage.startedAt, endedAt: stage.endedAt },
      }, privateStage ? destination : undefined);
      if (!privateStage) {
        project.assertArtifactPath(destination);
        mkdirSync(dirname(destination), { recursive: true });
        await renameDirectory(project.gatePath(gate.runId, suite, 'dashboard', mode), destination);
      }
      for (const name of ['playwright', 'allure']) if (result.reports[name]) view.reports[name] = `./${stagePath}/${name}/`;
      view.dashboard = `./${stagePath}/`;
      view.reportStatus = result.reportStatus;
      view.reportedBrowsers = result.browsers.filter(browser => total(browser.counts) > 0).map(browser => browser.name);
      if (result.artifacts.length) view.evidence = `./${stagePath}/#artifacts`;
      if (result.runtime.length) view.runtime = `./${stagePath}/#runtime`;
      if (result.runtime.length || result.artifacts.length) view.downloads = `./${stagePath}/#runtime`;
    } catch {
      if (privateStage && existsSync(destination)) {
        runSelection.assertArtifactTree(destination);
        removeTree(destination);
      }
      console.warn('Stage dashboard unavailable for ' + suite + '.');
    }
  }
  const pages = dashboardFiles(mode !== 'public', mode === 'public');
  for (const [name, bytes] of pages) {
    const to = resolve(output, name);
    mkdirSync(dirname(to), { recursive: true });
    // The index is written after the summary below: readers treat a dashboard without one as not generated.
    if (name !== 'index.html') writeFileSync(to, bytes);
    manifest?.set(name, runSelection.reportDigest(bytes));
  }
  mkdirSync(resolve(output, 'data'), { recursive: true });
  const { strategy, environment, status, startedAt, endedAt, durationMs, planned, executed, counts, retries, blockingStage, reason } = gate;
  const overview = JSON.stringify({
    schemaVersion: 1, mode, ...dashboardVersion(gate, mode), ...dashboardGit(executionGit.recordedExecutionGit(gate), gate, mode),
    qualityGate: { ...(mode !== 'public' && { runId: gate.runId, accounting: gateAccounting(gate.stages),
      policy: gatePolicy.recordedGatePolicy(gate.policy) }), strategy, environment, environmentLabel: dashboardEnvironmentLabel(gate.environmentLabel, mode), status, startedAt, endedAt, durationMs,
      planned, executed, counts, retries, blockingStage, reason, stages },
  }, null, 2) + '\n';
  writeFileSync(resolve(output, 'data/execution-summary.json'), overview);
  manifest?.set('data/execution-summary.json', runSelection.reportDigest(overview));
  writeFileSync(resolve(output, 'index.html'), pages.get('index.html'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const selection = parseDashboardArguments(process.argv.slice(2), { reports: true });
    if (selection.gate) {
      if (process.env.GITHUB_ACTIONS === 'true' || process.env.QA_CORTEX_HOSTED_REPORT === '1' ||
          (process.env.REPORT_MODE ?? 'local') !== 'local') throw new DashboardCliError('Gate recovery requires a local dashboard.');
      assertDashboardEligible('gate', selection.gate);
      let output;
      try {
        output = await buildGateDashboard({ runId: selection.gate }, 'local', new Map());
      } catch (error) {
        throw generationFailure('gate', selection.gate, error);
      }
      console.log('Recovered local gate dashboard at ' + output);
      console.log('Open it with: npm run dashboard -- --gate=' + selection.gate);
    } else await buildFromReport(selection);
  } catch (error) {
    reportCliError(error);
  }
}

async function buildFromReport({ run: id, report: jsonPath }) {
  if (jsonPath && jsonPath.startsWith(project.artifactPath('runs') + sep)) {
    throw new DashboardCliError('Use --run=<run-id> to build from an isolated execution.');
  }
  const hosted = process.env.QA_CORTEX_HOSTED_REPORT === '1' ||
    (process.env.GITHUB_ACTIONS === 'true' && process.env.REPORT_MODE === 'public');
  if (hosted && jsonPath) throw new DashboardCliError('Hosted dashboards require an explicit run ID.');
  if (!hosted && id !== undefined) assertDashboardEligible('run', id);
  const run = hosted ? runSelection.selectHostedRun(id) : jsonPath ? null : runSelection.selectRun(id);
  const release = runSelection.lockArtifacts(run);
  try {
    await generate({ jsonPath, run });
  } catch (error) {
    throw run && !hosted && !(error instanceof SyntaxError) ? generationFailure('run', run.runId, error) : error;
  } finally {
    release();
  }
}
