import { defineConfig, devices } from '@playwright/test';
import project from './framework/configuration/project.cjs';
import { resolve } from 'node:path';
import { resolveEnvironment } from './framework/configuration/environment';

// ==================================================
// 01. ENVIRONMENT CONFIGURATION
// ==================================================
try {
  process.loadEnvFile(resolve(__dirname, '.env'));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error;
  }
}

for (const output of ['reports/playwright', 'reports/json', 'reports/junit', 'test-results', 'allure-results', 'runtime-exports']) {
  project.assertArtifactPath(project.artifactPath(output));
}

const suite = process.env.QA_TEST_SUITE;
if (!process.argv.includes('--list') && (suite === 'sanity' || suite === 'regression' || suite === 'all')) {
  const keys = ['QA_USERNAME', 'QA_PASSWORD'];
  if (suite !== 'sanity') keys.push('QA_REGISTRATION_EMAIL', 'QA_REGISTRATION_PASSWORD');
  const missing = keys.filter(key => !process.env[key]?.trim());
  if (missing.length) throw new Error('Missing Shop credentials for ' + suite + ': ' + missing.join(', '));
  if (suite !== 'sanity' && process.env.QA_USERNAME?.trim().toLowerCase() ===
      process.env.QA_REGISTRATION_EMAIL?.trim().toLowerCase()) {
    throw new Error('Use a distinct registration email for independent shopping scenarios.');
  }
}
const { name: environment, baseURL } = resolveEnvironment();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  // ==================================================
  // 02. TEST DISCOVERY CONFIGURATION
  // ==================================================
  // Recursively scan this directory. Accepts an absolute or config-relative path.
  testDir: './automation/tests',
  // Include files by path. Accepts a glob string, RegExp, or array of either.
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  // Optionally exclude files by path using a glob string, RegExp, or array of either.
  // testIgnore: ['**/experimental/**', '**/deprecated/**'],
  // Set to true to honor .gitignore during discovery, or false to bypass its rules.
  respectGitIgnore: true,

  // ==================================================
  // 03. TEST EXECUTION CONFIGURATION
  // ==================================================
  // Run each test N times (positive integer, default 1). Override with --repeat-each=N.
  repeatEach: 1,
  // Hide test stdout and stderr when true (default false). Enable with --quiet.
  quiet: false,
  // Stop after N failures. Zero (default) disables the limit. Use --max-failures=N or -x.
  maxFailures: 0,

  // ==================================================
  // 04. PARALLEL EXECUTION CONFIGURATION
  // ==================================================
  // Files can run concurrently by default. True also lets tests within a file run concurrently.
  fullyParallel: true,
  // Cap total concurrency: use 1 on CI and Playwright's default (50% of logical CPUs) locally.
  // Use a worker count or percentage, such as --workers=2 or --workers='50%'.
  workers: 2,

  // ==================================================
  // 05. RETRY AND FAILURE MANAGEMENT
  // ==================================================
  // Reject focused tests on CI. Use --forbid-only to catch them locally.
  forbidOnly: !!process.env.CI,
  // Rerun a failed test up to twice on CI. Override the retry count with --retries=N.
  retries: process.env.CI ? 2 : 0,
  // Allow tests that pass on retry. Enable --fail-on-flaky-tests to fail the run instead.
  failOnFlakyTests: false,
  // 'immediate' (default) uses the next available worker. 'isolated' retries one at a time at the end.
  // retryStrategy: 'isolated',

  // ==================================================
  // 06. TIMEOUT MANAGEMENT
  // ==================================================
  // Budget for each test in milliseconds. Override with --timeout or test.setTimeout().
  timeout: 30_000,
  // Budget for the whole run in milliseconds. Zero disables it. Override with --global-timeout.
  globalTimeout: 0,
  expect: {
    // Budget for a retrying assertion in milliseconds. Override on the matcher call.
    timeout: 5_000,
    // Optional visual comparison defaults. See section 21.
    // toHaveScreenshot: {
    //   animations: 'disabled',
    //   caret: 'hide',
    //   scale: 'css',
    //   maxDiffPixels: 100,
    //   maxDiffPixelRatio: 0.01,
    //   threshold: 0.2,
    // },
    // toMatchSnapshot: { maxDiffPixels: 100, maxDiffPixelRatio: 0.01, threshold: 0.2 },
  },

  // ==================================================
  // 07. TEST FILTERING CONFIGURATION
  // ==================================================
  // Include or exclude tests by their searchable name and tags. Each accepts a RegExp
  // or an array of RegExp values. Any match in the respective array is sufficient.
  // grep: /@smoke/,
  // grepInvert: /@wip/,

  // ==================================================
  // 08. REPORTING CONFIGURATION
  // ==================================================
  reporter: [
    // Print one terminal line per completed test. Replace List with an alternative terminal reporter if desired.
    ['list'],
    ['./framework/reporting/runtime-data.reporter.ts', { environment }],
    // ['list', { printSteps: true, printFailuresInline: true }],

    // Generate a browsable report without opening it automatically.
    ['html', {
      outputFolder: 'artifacts/reports/playwright',
      open: 'never',
      title: project.settings.name,
      // onlyFailures: true,
      // noSnippets: true,
    }],

    ['junit', { outputFile: 'artifacts/reports/junit/results.xml' }],
    ['json', { outputFile: 'artifacts/reports/json/results.json' }],

    ['allure-playwright', {
      resultsDir: 'artifacts/allure-results',
      detail: false,
      suiteTitle: true,
    }],

    // GitHub Actions uses the workflow annotation reporter alongside the file reporters.
    ...(process.env.GITHUB_ACTIONS === 'true' ? [['github'] as ['github']] : []),

    // ['line'], // Update terminal progress on one line.
    // ['dot'], // Print one character per outcome.
    // ['failures', { omitTags: true }], // Print failures, successful retries and a summary.
    // ['json', { outputFile: 'artifacts/reports/json/results.json', onlyFailures: true }], // Machine-readable results.
    // ['junit', { outputFile: 'artifacts/reports/junit/results.xml', includeRetries: true }], // XML for CI tooling.
    // ['blob', { outputDir: 'artifacts/reports/blob' }], // Mergeable ZIP for sharded runs.
    // ['github'], // Emit GitHub Actions workflow annotations.
    // ['null'], // No-op reporter. Playwright can still add fallback terminal progress.
    // ['perfetto', { outputFile: 'artifacts/reports/perfetto/timeline.json.gz' }], // Worker and test timeline.
    // ['coverage', { outputDir: 'artifacts/reports/coverage' }], // Istanbul data from retained coverage-enabled traces.

    // Reference configuration for verbose Allure reporting. Edit the active tuple instead of adding a second reporter.
    // ['allure-playwright', {
    //   resultsDir: 'artifacts/allure-results',
    //   detail: true,
    //   suiteTitle: true,
    // }],
  ],
  // Report labels contain only the framework name and the validated environment selector.
  metadata: { framework: project.settings.name, environment },
  // metadata: { component: 'web' },
  // To include commit details, change commit to true. Diff capture is independently configurable.
  captureGitInfo: { commit: false, diff: false },

  // ==================================================
  // 09. ARTIFACT MANAGEMENT
  // ==================================================
  // Each attempt has its own directory. Playwright clears the output directory before a run.
  outputDir: 'artifacts/test-results',
  // Keep attempt outputs with 'always', only failed attempts with 'failures-only', or none with 'never'.
  preserveOutput: 'always',

  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    // Per-action and per-navigation budgets in milliseconds. Zero disables the respective limit.
    actionTimeout: 0,
    navigationTimeout: 0,

    // Keep screenshots, videos, and traces for failed attempts.
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    // Replace the corresponding setting above to customize recording.
    // screenshot: { mode: 'only-on-failure', fullPage: true, omitBackground: true },
    // video: { mode: 'on-first-retry', size: { width: 1280, height: 720 }, fps: 15 },
    // trace: { mode: 'retain-on-failure', snapshots: true, screenshots: true, sources: false, attachments: false },

    // ==================================================
    // 10. BROWSER CONFIGURATION
    // ==================================================
    // Run without a visible window. Use --headed to display the browser.
    headless: true,
    // Engine fallback: 'chromium', 'firefox', or 'webkit'. Project descriptors select their engine.
    // browserName: 'chromium',
    // Set channel on a Chromium project only, for example channel: 'chrome'.
    // launchOptions: {
    //   slowMo: 100, // Delay Playwright operations in milliseconds for debugging.
    //   timeout: 30_000, // Time allowed for the browser to launch.
    //   args: [], // Keep the standard browser arguments unless a test requires a change.
    // },
    // Optional connection to a Playwright server over WebSocket.
    // connectOptions: {
    //   wsEndpoint: 'ws://localhost:3000/',
    //   timeout: 30_000, // Time allowed to establish the connection.
    // },

    // ==================================================
    // 11. DEVICE EMULATION
    // ==================================================
    // Dimensions are CSS pixels. Project descriptors can override these shared values.
    // viewport: { width: 1920, height: 1080 }, // Layout area. Null uses the browser window.
    // screen: { width: 1920, height: 1080 }, // Simulated window.screen, with a fixed viewport.
    // deviceScaleFactor: 1, // Device pixels per CSS pixel.
    // isMobile: false, // Enables mobile layout and meta viewport behavior when true. Unsupported in Firefox.
    // hasTouch: false, // Enable touch input independently of mobile layout.
    // userAgent: 'Custom User Agent', // Override the browser-reported user agent.

    // ==================================================
    // 12. REGIONAL CONFIGURATION
    // ==================================================
    // Locale, timezone and simulated coordinates are independent browser-context settings.
    // locale: 'en-GB', // Browser language and default formatting locale.
    // timezoneId: 'Europe/London', // IANA timezone for browser-side date and time.
    // geolocation: { latitude: 51.5074, longitude: -0.1278, accuracy: 100 }, // Accuracy in metres.
    // permissions: ['geolocation'], // Grant only permissions required by the test.

    // ==================================================
    // 13. BROWSER APPEARANCE
    // ==================================================
    // Override browser media preferences to exercise alternative styles.
    // colorScheme: 'light', // 'light', 'dark', or 'no-preference'.
    // contrast: 'no-preference', // 'more' or 'no-preference'.
    // reducedMotion: 'no-preference', // 'reduce' or 'no-preference'.
    // forcedColors: 'none', // 'active' or 'none'.

    // ==================================================
    // 14. NETWORK AND PROXY CONFIGURATION
    // ==================================================
    // Optional context-wide proxy. Supply authentication through validated environment values.
    // proxy: {
    //   server: 'http://proxy.example.com:8080',
    //   bypass: 'localhost,127.0.0.1',
    // },
    // offline: false, // Set true to test loss of network access.
    // extraHTTPHeaders: { 'X-Custom-Header': 'example-value' }, // Sent across the context.
    // ignoreHTTPSErrors: false, // Keep server certificate validation enabled.
    // clientCertificates: [{
    //   origin: 'https://example.com', // Exact origin for TLS client authentication.
    //   certPath: './certificates/client.pem',
    //   keyPath: './certificates/client-key.pem',
    // }],
    // serviceWorkers: 'allow', // Use 'block' when service workers interfere with network interception.

    // ==================================================
    // 15. AUTHENTICATION AND SESSION MANAGEMENT
    // ==================================================
    // Seed each isolated context with saved cookies and origin storage.
    // storageState: 'playwright/.auth/user.json',
    // HTTP Basic authentication is for a server challenge. Validate both variables before enabling.
    // httpCredentials: {
    //   username: process.env.HTTP_AUTH_USERNAME!,
    //   password: process.env.HTTP_AUTH_PASSWORD!,
    //   origin: 'https://example.com', // Restrict credentials to the intended origin.
    // },

    // ==================================================
    // 16. BROWSER CONTEXT CONFIGURATION
    // ==================================================
    // acceptDownloads: true, // Allow attachment downloads within the test context.
    // javaScriptEnabled: true, // Disable for a dedicated no-JavaScript scenario.
    // bypassCSP: false, // Enforce the application's Content Security Policy.
    // Use contextOptions for settings without a dedicated use property.
    // contextOptions: {
    //   strictSelectors: true, // Require a single match for legacy single-target selector APIs.
    //   recordHar: { path: 'artifacts/reports/har/network.har', mode: 'minimal', content: 'omit' }, // Single-test example.
    // },

    // ==================================================
    // 17. APPLICATION AND LOCATOR CONFIGURATION
    // ==================================================
    // Relative URLs resolve against the URL selected by ENV.
    baseURL,
    // Sauce Demo exposes test IDs through data-test. Playwright defaults to data-testid.
    testIdAttribute: 'data-test',
  },

  // ==================================================
  // 18. GLOBAL SETUP AND TEARDOWN
  // ==================================================
  // Each accepts a module path or an array of paths. Setup can return a cleanup function.
  globalSetup: './framework/reporting/runtime-data.setup.ts',
  // globalSetup: './setup/global-setup.ts',
  // globalTeardown: './setup/global-teardown.ts',

  // ==================================================
  // 19. PROJECT CONFIGURATION AND DEPENDENCIES
  // ==================================================
  // Projects inherit shared settings and can override discovery, use options, and execution.
  projects: [
    {
      name: 'chromium',
      default: true,
      use: { ...devices['Desktop Chrome'] },
    },

    {
      name: 'firefox',
      default: true,
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      default: true,
      use: { ...devices['Desktop Safari'] },
    },

    /* Optional mobile and tablet projects. Place overrides after the device spread. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },
    // {
    //   name: 'Tablet Safari',
    //   use: { ...devices['iPad Pro 11'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },

    // Example dependency chain. Tag login validation tests @login and run them without saved state.
    // {
    //   name: 'setup',
    //   testMatch: '**/*.setup.ts',
    //   teardown: 'cleanup',
    // },
    // {
    //   name: 'authenticated-chromium',
    //   dependencies: ['setup'],
    //   grepInvert: /@login\b/,
    //   use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/user.json' },
    // },
    // {
    //   name: 'cleanup',
    //   testMatch: '**/*.teardown.ts',
    // },
  ],

  // ==================================================
  // 20. WEB SERVER CONFIGURATION
  // ==================================================
  // Optional managed local server. Set use.baseURL separately to navigate to it.
  // webServer: {
  //   command: 'npm run start', // Illustrative. This repository has no start script.
  //   url: 'http://localhost:3000',
  //   reuseExistingServer: !process.env.CI,
  //   timeout: 60_000,
  //   stdout: 'ignore',
  //   stderr: 'pipe',
  // },

  // ==================================================
  // 21. SNAPSHOT AND VISUAL TESTING CONFIGURATION
  // ==================================================
  // Separate baselines by OS, project and test file. Use unique project and snapshot names.
  // snapshotPathTemplate: '{testDir}/__snapshots__/{platform}/{projectName}/{testFilePath}/{arg}{ext}',
  // updateSnapshots: 'missing', // Create missing baselines. Leave existing baselines intact.
  // ignoreSnapshots: false, // Set true to skip snapshot comparisons.
  // Per-assertion options live in the existing expect object in section 06.

  // ==================================================
  // 22. ADVANCED RUNNER CONFIGURATION
  // ==================================================
  // shard: { current: 1, total: 4 }, // Run a 1-based slice of the selected suite.
  // reportSlowTests: { max: 5, threshold: 15_000 }, // Report slow files in milliseconds.
  // tsconfig: './tsconfig.json', // Use one TS config for test imports.
  // build: { external: ['**/vendor/*.js'] }, // Skip Playwright transpilation for matching files.
  // name: 'default-project', // Fallback name for projects without an explicit name.
});
