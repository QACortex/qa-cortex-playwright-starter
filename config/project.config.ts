import type { ProjectConfig } from '../framework/configuration/project.types';

const repository = 'QACortex/qa-cortex-playwright-starter';
const brand = 'QA Cortex';
const product = 'Playwright Starter';

const environments = {
  qa: {
    baseURL: 'https://qacortex.com/shop/',
    labBaseURL: 'https://qacortex.com/lab-app/',
  },
  uat: {
    baseURL: 'https://qacortex.com/shop/',
    labBaseURL: 'https://qacortex.com/lab-app/',
  },
} satisfies ProjectConfig['environments'];

const browsers = ['chromium', 'firefox', 'webkit'] as const;
const quickSuite = { browsers: ['chromium'], workers: 1 } as const;
const fullSuite = { browsers, workers: 2 };

const settings = {
  name: `${brand} ${product}`,
  brand,
  brandMark: 'QA',
  titleLines: [brand, product],
  description: 'Browser automation results for the QA Cortex Shop and Test Automation Lab.',
  homeUrl: 'https://qacortex.com/',
  repository,
  previewPath: `/${repository.split('/')[1]}/`,
  links: [
    { label: 'QA Cortex Shop', url: environments.qa.baseURL },
    { label: 'Test Automation Lab', url: environments.qa.labBaseURL },
  ],

  // Use ENV in .env or the shell to select a configured non-production target.
  defaultEnvironment: 'qa',
  environments,

  // Public reports require a separately approved repository, environment and policy.
  publication: {
    repository: 'QACortex/qa-cortex-playwright-starter',
    environment: 'qa',
    policy: 'automation/publication-policy.mjs',
  },

  execution: {
    fullyParallel: true,
    browsers,
    workers: fullSuite.workers,
    suites: {
      smoke: quickSuite,
      sanity: quickSuite,
      regression: fullSuite,
      all: fullSuite,
    },
    // Timeouts are in milliseconds.
    timeout: 30_000,
    assertionTimeout: 5_000,
    ciRetries: 2,
  },

  browser: {
    headless: true,
    testIdAttribute: 'data-test',
    // Zero leaves actions and navigations subject to the test timeout.
    actionTimeout: 0,
    navigationTimeout: 0,
  },

  evidence: {
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
} satisfies ProjectConfig;

module.exports = settings;
