import { devices, type ReporterDescription } from '@playwright/test';
import { dirname } from 'node:path';
import project from './project.cjs';
import { loadSuitePreflight } from './suite-preflight.cjs';

export function resolvePlaywrightSettings() {
  project.loadLocalEnvironment();

  const { execution, browser, evidence, name } = project.settings;
  const { browserDevices, reporting } = project.defaults;
  const { paths } = reporting;
  for (const output of [paths.html, dirname(paths.json), dirname(paths.junit), paths.testResults, paths.allureResults, paths.runtimeExports]) {
    project.assertArtifactPath(project.executionArtifactPath(output));
  }

  const { name: environment, baseURL } = project.resolveEnvironment();
  const suite = process.env.QA_TEST_SUITE;
  const gate = project.gateStage();
  if (gate && gate.stage !== suite) throw new Error('Quality gate stage does not match the selected suite.');
  const output = (path: string) => gate ? project.executionArtifactPath(path) : `artifacts/${path}`;
  const suiteSettings = suite && Object.hasOwn(execution.suites, suite)
    ? execution.suites[suite as keyof typeof execution.suites]
    : undefined;
  const options = process.argv.slice(2);
  const separator = options.indexOf('--');
  const preflight = loadSuitePreflight();
  if (!(separator === -1 ? options : options.slice(0, separator)).includes('--list')) preflight?.validate(suite);

  const reporter: ReporterDescription[] = [
    ['list'],
    ['./framework/reporting/runtime-data.reporter.ts', { environment }],
    ['html', { outputFolder: output(paths.html), ...reporting.html, title: name }],
    ['junit', { outputFile: output(paths.junit) }],
    ['json', { outputFile: output(paths.json) }],
    ['allure-playwright', { resultsDir: output(paths.allureResults), ...reporting.allure }],
  ];
  if (process.env.GITHUB_ACTIONS === 'true') reporter.push(['github']);

  return {
    execution,
    workers: suiteSettings?.workers ?? execution.workers,
    // Native CLI grep further narrows this configuration filter.
    grep: suiteSettings && suite !== 'all' ? new RegExp('@' + suite + '\\b') : undefined,
    browser,
    evidence,
    baseURL,
    reporter,
    metadata: { framework: name, environment },
    captureGitInfo: { commit: false, diff: false },
    outputDir: output(paths.testResults),
    projects: execution.browsers.map(name => ({
      name,
      default: suiteSettings?.browsers.includes(name) ?? true,
      use: { ...devices[browserDevices[name]] },
    })),
  };
}
