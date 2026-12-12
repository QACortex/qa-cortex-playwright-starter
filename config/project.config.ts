import type { ProjectConfig } from '../framework/configuration/project.types';

const repository = 'QACortex/qa-cortex-playwright-starter';
const brand = 'QA Cortex';
const product = 'Playwright Starter';

const environments = {
  qa: {
    baseURL: 'https://qacortex.com/shop/',
    targets: { lab: 'https://qacortex.com/lab-app/' },
  },
  uat: {
    baseURL: 'https://qacortex.com/shop/',
    targets: { lab: 'https://qacortex.com/lab-app/' },
  },
} satisfies ProjectConfig['environments'];

const browsers = ['chromium', 'firefox', 'webkit'] as const;
const quickSuite = { browsers: ['chromium'], workers: 1 } as const;
const fullSuite = { browsers, workers: 2 };

const settings = {
  configurationSchemaVersion: 1,
  name: `${brand} ${product}`,
  brand,
  brandMark: 'QA',
  titleLines: [brand, product],
  description: 'Browser automation results for the QA Cortex Shop and Test Automation Lab.',
  homeUrl: 'https://qacortex.com/',
  repository,
  repositoryUrl: `https://github.com/${repository}`,
  actionsUrl: `https://github.com/${repository}/actions`,
  previewPath: `/${repository.split('/')[1]}/`,
  links: [
    { label: 'QA Cortex Shop', url: environments.qa.baseURL },
    { label: 'Test Automation Lab', url: environments.qa.targets.lab },
  ],

  // Use ENV in .env or the shell to select a configured non-production target.
  defaultEnvironment: 'qa',
  environments,
  applications: {
    shop: { name: 'QA Cortex Shop', testDir: 'automation/tests/shop' },
    lab: { name: 'Test Automation Lab', testDir: 'automation/tests/lab', target: 'lab' },
  },

  // Apps can opt in with their own login and session validation fixture.
  authentication: { enabled: false, reuse: 'worker', maxAgeMinutes: 60 },

  // Optional suite-level checks for the bundled examples.
  suitePreflight: 'automation/fixtures/shop/shop-credentials.cjs',

  // Optional display labels and private attachment selection for the examples.
  reporting: {
    pdfLabel: 'Invoice PDF',
    publicPdfLabel: 'Approved invoice PDF',
    privatePdfName: /^QA-Cortex-Invoice-[A-Z0-9-]+\.pdf$/,
    runtimeLabels: { 'TC-02': 'Order JSON', 'TC-03': 'Order JSON', 'TC-05': 'Invoice JSON' },
  },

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
    defaultSuite: 'all',
    suites: {
      smoke: { ...quickSuite, tag: '@smoke' },
      sanity: { ...quickSuite, tag: '@sanity' },
      regression: { ...fullSuite, tag: '@regression' },
      all: { ...fullSuite, matchAll: true },
    },
    // Timeouts are in milliseconds.
    timeout: 30_000,
    assertionTimeout: 5_000,
    localRetries: 1,
    ciRetries: 2,
  },

  browser: {
    headless: false, // true for headless mode
    testIdAttribute: 'data-testid',
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
  },

  evidence: {
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
  qualityGates: {
    gates: {
      quick: ['smoke', 'sanity'],
      release: ['smoke', 'sanity', 'regression'],
    },
    failOnFlaky: false,
    failOnSkipped: true,
  },
} satisfies ProjectConfig;

module.exports = settings;
