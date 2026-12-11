import { devices, type ReporterDescription } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import project from './project.cjs';
import { loadSuitePreflight } from './suite-preflight.cjs';

export function resolvePlaywrightSettings() {
  project.loadLocalEnvironment();

  const { execution, browser, evidence, name } = project.settings;
  const ci = Boolean(process.env.CI);
  const { browserDevices, reporting } = project.defaults;
  const { paths } = reporting;
  for (const output of [paths.html, dirname(paths.json), dirname(paths.junit), paths.testResults, paths.allureResults, paths.runtimeExports]) {
    project.assertArtifactPath(project.executionArtifactPath(output));
  }

  const { name: environment, baseURL } = project.resolveEnvironment();
  const application = project.resolveApplication(process.env.QA_TEST_APPLICATION);
  const suite = process.env.QA_TEST_SUITE;
  const gate = project.gateStage();
  if (gate && (gate.stage !== suite || application)) throw new Error('Quality gate stages require the selected suite and all applications.');
  const output = (path: string) => gate || process.env.QA_CORTEX_RUN_ID
    ? project.executionArtifactPath(path) : `artifacts/${path}`;
  const suiteSettings = project.resolveSuite(suite);
  const options = process.argv.slice(2);
  const separator = options.indexOf('--');
  const flags = separator === -1 ? options : options.slice(0, separator);
  const listing = flags.includes('--list');
  if (ci && (process.env.PWDEBUG === '1' ||
      flags.some(flag => /^--(?:headed|ui|ui-host|ui-port)(?:=|$)/.test(flag)))) {
    throw new Error('CI requires headless browsers. Use headed mode, Playwright UI, or the Inspector locally.');
  }
  const preflight = loadSuitePreflight();
  if (!listing) {
    preflight?.validate(suite, process.env, application?.id);
  }

  const testMatch = application
    ? new RegExp('^' + resolve(project.root, application.testDir).split(/[\\/]/)
      .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[/\\\\]') + '[/\\\\].*\\.(spec|test)\\.ts$')
    : ['**/*.spec.ts', '**/*.test.ts'];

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
    ci,
    workers: suiteSettings?.workers ?? execution.workers,
    // Native CLI grep further narrows this configuration filter.
    grep: suiteSettings?.grep,
    browser: { ...browser, testIdAttribute: browser.testIdAttribute ?? 'data-testid', headless: ci || browser.headless },
    evidence,
    baseURL: application ? project.applicationBaseURL(application.id) : baseURL,
    testMatch,
    reporter: listing ? [['list']] satisfies ReporterDescription[] : reporter,
    metadata: { framework: name, environment, frameworkVersion: project.frameworkVersion.version,
      configurationSchemaVersion: project.configurationSchemaVersion, ...(application && { application: application.id }),
      ...(!gate && process.env.QA_CORTEX_HOSTED_SUITE !== '1' && process.env.QA_CORTEX_RUN_ID &&
        { independentRunId: process.env.QA_CORTEX_RUN_ID }) },
    captureGitInfo: { commit: false, diff: false },
    outputDir: output(paths.testResults),
    projects: execution.browsers.map(name => ({
      name,
      default: suiteSettings?.browsers.includes(name) ?? true,
      use: { ...devices[browserDevices[name]] },
    })),
  };
}
