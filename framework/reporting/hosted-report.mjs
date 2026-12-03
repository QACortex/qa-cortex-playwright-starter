import { appendFileSync, readdirSync } from 'node:fs';
import project from '../configuration/project.cjs';
import selection from '../configuration/run-selection.cjs';
import { readHostedDiagnostics, renderAttemptDiagnostics } from './ci-diagnostics.mjs';

const { paths } = project.defaults.reporting;
const { artifact, assertArtifactTree, readHostedReport, selectHostedRun } = selection;

function inspect(env) {
  if (!env.HOSTED_RUN_ID) return;
  const run = selectHostedRun(env.HOSTED_RUN_ID, env);
  const report = readHostedReport(run);
  readHostedReport(run, 'runtimeDiagnostics');
  for (const path of [paths.reports, paths.testResults, paths.allureResults, paths.runtimeExports, 'dashboard']) {
    assertArtifactTree(artifact(run, path));
  }
  const entries = readdirSync(artifact(run, paths.allureResults), { withFileTypes: true, throwIfNoEntry: false });
  const hasAllure = Boolean(entries?.some(entry => entry.isFile() && entry.name.endsWith('-result.json')));
  appendFileSync(env.GITHUB_OUTPUT, `run_root=artifacts/runs/${run.runId}\n` +
    `allure_available=${hasAllure}\njson_available=${Boolean(report)}\n`);
}

const choice = (value, options, fallback = 'Unavailable') => options.includes(value) ? value : fallback;

function artifactUrl(value, env) {
  try {
    const url = new URL(value);
    const path = `/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/artifacts/`;
    if (url.origin === 'https://github.com' && !url.username && !url.password &&
        url.pathname.startsWith(path) && /^\d+$/.test(url.pathname.slice(path.length)) && !url.search && !url.hash) {
      return url.href;
    }
  } catch { /* Missing or invalid link. */ }
  return null;
}

function summarize(env) {
  let run, report, runtime;
  try {
    if (env.HOSTED_RUN_ID) {
      run = selectHostedRun(env.HOSTED_RUN_ID, env);
      report = readHostedReport(run);
      runtime = readHostedDiagnostics(run);
    }
  } catch {
    run = undefined;
    report = undefined;
    runtime = undefined;
  }
  const counts = ['expected', 'unexpected', 'flaky', 'skipped'];
  const stats = counts.every(key => Number.isSafeInteger(report?.stats?.[key]) && report.stats[key] >= 0) ? report.stats : null;
  const duration = Number.isFinite(stats?.duration) && stats.duration >= 0
    ? `${(stats.duration / 1000).toFixed(1)} s (Playwright)`
    : /^\d{1,6}$/.test(env.TEST_DURATION_SECONDS ?? '') ? `${env.TEST_DURATION_SECONDS} s (test step)` : 'Unavailable';
  const browser = run?.browsers?.length ? run.browsers.join(', ') : 'Unavailable';
  const lines = [
    '## QA Cortex Test Automation', '', '| Selection or result | Value |', '| --- | --- |',
    `| Environment | ${run?.environment ?? 'Unavailable'} |`, `| Browser | ${browser} |`,
    `| Test suite | ${run?.suite ?? 'Unavailable'} |`,
    `| Job status | ${choice(env.JOB_STATUS, ['success', 'failure', 'cancelled'])} |`,
    `| Test execution | ${choice(env.TEST_OUTCOME, ['success', 'failure', 'cancelled', 'skipped'], 'not run')} |`,
    `| Execution duration | ${duration} |`,
    ...['Passed', 'Failed', 'Flaky', 'Skipped'].map((label, index) => `| ${label} | ${stats?.[counts[index]] ?? 'Unavailable'} |`),
    '', '### Available report artifacts', '',
  ];
  if (run && env.PRIVATE_DIAGNOSTICS === 'true') {
    for (const [label, value] of [
      ['Playwright HTML report', env.PLAYWRIGHT_HTML_URL], ['Allure HTML report', env.ALLURE_HTML_URL],
      ['Allure raw results', env.ALLURE_RAW_URL], ['JUnit and JSON reports', env.MACHINE_REPORTS_URL],
      ['Test execution artifacts', env.TEST_ARTIFACTS_URL], ['Internal dashboard', env.INTERNAL_DASHBOARD_URL],
    ]) {
      const url = artifactUrl(value, env);
      if (url) lines.push(`- [${label}](${url})`);
    }
  }
  lines.push(lines.at(-1) === '' ? 'No raw diagnostic artifacts are available.' : 'Artifact retention is 14 days.', '');
  appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n' + renderAttemptDiagnostics(report, runtime));
}

try {
  if (process.argv[2] === 'inspect') inspect(process.env);
  else if (process.argv[2] === 'summary') summarize(process.env);
  else throw new Error('Unknown hosted report operation.');
} catch {
  console.error('Hosted reporting could not validate the current execution artifacts.');
  process.exitCode = 1;
}
