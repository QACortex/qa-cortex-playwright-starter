import { devices, type ReporterDescription } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import project from './project.cjs';

function validateSuiteCredentials() {
  const { QA_TEST_SUITE: suite, QA_USERNAME: username, QA_REGISTRATION_EMAIL: registrationEmail } = process.env;
  if (process.argv.includes('--list') || (suite !== 'sanity' && suite !== 'regression' && suite !== 'all')) return;

  const keys = ['QA_USERNAME', 'QA_PASSWORD'];
  if (suite !== 'sanity') keys.push('QA_REGISTRATION_EMAIL', 'QA_REGISTRATION_PASSWORD');
  const missing = keys.filter(key => !process.env[key]?.trim());
  if (missing.length) throw new Error('Missing Shop credentials for ' + suite + ': ' + missing.join(', '));
  if (suite !== 'sanity' && username?.trim().toLowerCase() === registrationEmail?.trim().toLowerCase()) {
    throw new Error('Use a distinct registration email for independent shopping scenarios.');
  }
}

export function resolvePlaywrightSettings() {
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
  validateSuiteCredentials();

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
    browser,
    evidence,
    baseURL,
    reporter,
    metadata: { framework: name, environment },
    captureGitInfo: { commit: false, diff: false },
    outputDir: `artifacts/${paths.testResults}`,
    projects: execution.browsers.map(name => ({
      name,
      default: true,
      use: { ...devices[browserDevices[name]] },
    })),
  };
}
