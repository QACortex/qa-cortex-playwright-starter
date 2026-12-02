import { devices, type ReporterDescription } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import project from './project.cjs';

export function resolvePlaywrightSettings(validateSuiteCredentials: (suite?: string) => void) {
  try {
    process.loadEnvFile(resolve(project.root, '.env'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const { execution, browser, evidence, name } = project.settings;
  const { browserDevices, reporting } = project.defaults;
  const { paths } = reporting;
  for (const output of [paths.html, dirname(paths.json), dirname(paths.junit), paths.testResults, paths.allureResults, paths.runtimeExports]) {
    project.assertArtifactPath(project.artifactPath(output));
  }

  const { name: environment, baseURL } = project.resolveEnvironment();
  const suite = process.env.QA_TEST_SUITE;
  const suiteSettings = suite && Object.hasOwn(execution.suites, suite)
    ? execution.suites[suite as keyof typeof execution.suites]
    : undefined;
  const options = process.argv.slice(2);
  const separator = options.indexOf('--');
  if (!(separator === -1 ? options : options.slice(0, separator)).includes('--list')) validateSuiteCredentials(suite);

  const reporter: ReporterDescription[] = [
    ['list'],
    ['./framework/reporting/runtime-data.reporter.ts', { environment }],
    ['html', { outputFolder: `artifacts/${paths.html}`, ...reporting.html, title: name }],
    ['junit', { outputFile: `artifacts/${paths.junit}` }],
    ['json', { outputFile: `artifacts/${paths.json}` }],
    ['allure-playwright', { resultsDir: `artifacts/${paths.allureResults}`, ...reporting.allure }],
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
    outputDir: `artifacts/${paths.testResults}`,
    projects: execution.browsers.map(name => ({
      name,
      default: suiteSettings?.browsers.includes(name) ?? true,
      use: { ...devices[browserDevices[name]] },
    })),
  };
}
