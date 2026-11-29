# QA Cortex Starter

A standalone Playwright and TypeScript automation starter project for web testing.

> Development status: Initial setup and environment configuration. Further framework features will be documented as they are implemented.

## 1. Prerequisites

Development baseline:

| Tool | Version |
|---|---|
| Node.js | 26.13.1 |
| npm | 11.20.0 |
| Playwright | 1.65.1 |
| Editor | Visual Studio Code (recommended) |

Check your installation:

```powershell
node -v
npm -v
```

These are the development versions, not a verified minimum compatibility range.

## 2. Install an existing project

Open a terminal in the project root (where `package.json` is located).

```powershell
npm ci
npx playwright install
Copy-Item .env.example .env
```

Use the copy command only if `.env` does not already exist. Configure local credentials as needed. The lockfile must be present for `npm ci`.

On Linux, browser system dependencies may also be required: `npx playwright install --with-deps`.

## 3. Create the project from scratch (development reference)

These steps are for recreating the initial project, not for installing an existing copy.

```powershell
mkdir qa-cortex-starter
cd qa-cortex-starter
npm init -y
npm init playwright@latest
```

Select TypeScript, `tests` as the test directory, No for GitHub Actions, and Yes for browser installation. The latest initializer may install a different Playwright version from the development baseline. To reproduce the baseline:

```powershell
npm install -D @playwright/test@1.65.1
npm install -D @types/node@26
npx playwright install
```

Node.js type definitions are required for editor support for `process`, `require`, `__dirname`, `NodeJS` and built-in modules such as `node:path`. Keep them in `devDependencies` and retain the updated lockfile.

Verify the setup:

```powershell
npx playwright --version
npx playwright test --list
npx playwright test
```

The shop suite uses one end-to-end specification, `tests/shop/shopping-e2e.spec.ts`. It covers authentication, catalogue, cart, checkout, confirmation, invoice download, and My Orders.

```powershell
npx playwright test tests/shop/shopping-e2e.spec.ts --project=chromium --headed
npx playwright show-report reports/html
```

Invoices are attached to the HTML report and saved under each test attempt’s output directory in `reports/test-results`.

## 4. Project structure

```text
qa-cortex-starter/
├── config/
│   └── environments.json
├── tests/
├── .env                 # Local only
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── playwright.config.ts
└── README.md
```

## 5. Environment configuration

The project uses a hybrid approach: JSON for non-sensitive settings and environment variables for secrets. Native Node.js `process.loadEnvFile()` loads local environment variables; dotenv is not required.

`config/environments.json`:

```json
{
  "dev": { "baseURL": "https://qacortex.com/lab-app/" },
  "qa": { "baseURL": "https://qacortex.com/lab-app/" },
  "uat": { "baseURL": "https://qacortex.com/lab-app/" },
  "staging": { "baseURL": "https://qacortex.com/lab-app/" },
  "prod": { "baseURL": "https://qacortex.com/lab-app/" }
}
```

The current environment entries all point to the same QA Cortex lab app. The production execution guard still applies when `ENV=prod`.

Example local `.env`:

```properties
ENV=qa
QA_USERNAME=
QA_PASSWORD=
```

Supply credentials for the target application in your local environment or CI secret store. Other environments use the prefixes `DEV_`, `UAT_`, `STAGING_` and `PROD_`. Keep `.env.example` free of credentials.

Ensure `.gitignore` includes:

```text
.env
.env.*
!.env.example
```

Expected configuration behaviour: system environment variables override `.env` values; QA is the default; environment names are normalised and validated; URLs must use HTTP or HTTPS; production is blocked unless `ALLOW_PRODUCTION=true`. This guard is not a substitute for production access controls. Do not enable it for routine testing.

## 6. Test Discovery Configuration

Playwright scans `./tests` recursively, using a path relative to `playwright.config.ts`. Name tests like `tests/checkout/cart.spec.ts` or `tests/checkout/payment.test.ts`. A helper such as `tests/checkout/fixtures.ts` can be imported by tests and is excluded from discovery.

`testMatch` includes files and the optional `testIgnore` excludes them. Each accepts a glob string, a regular expression, or an array containing either. Uncomment `testIgnore` in the config to exclude tests under `experimental` and `deprecated` directories. Playwright also applies `.gitignore` rules in the scanned test tree because `respectGitIgnore` is enabled.

```powershell
# List all discovered tests
npx playwright test --list

# List discovered tests under checkout
npx playwright test 'tests/checkout/' --list
```

## 7. Test Execution Configuration

| Property | Recommended value and Playwright default | CLI override |
|---|---|---|
| `repeatEach` | `1`. Use a positive integer to run every selected test that many times. | `--repeat-each=5` |
| `quiet` | `false`. Set to `true` to suppress test stdout and stderr. Reporter output still appears. | `--quiet` |
| `maxFailures` | `0`. Use a positive integer to stop the run after that many failures. Zero leaves the failure limit disabled. | `--max-failures=2` or `-x` for one failure |

```powershell
npx playwright test --project=chromium --repeat-each=5
npx playwright test --quiet --max-failures=2
```

Repetitions run regardless of earlier outcomes. Use retries for reruns triggered by failure. A failure limit applies to the entire run and can leave tests unexecuted.

## 8. Parallel Execution Configuration

Playwright normally runs separate test files concurrently while running tests within each file in order. This project sets `fullyParallel: true` (Playwright default `false`), making tests within the same file eligible for concurrent execution. `workers` caps how many worker processes can run at once. Use a positive integer or a percentage string such as `'50%'`. The project uses one worker on CI and Playwright's default of 50% of logical CPU cores locally.

A project can set its own `workers` limit, for example `workers: 1` on a browser project that shares a constrained resource. The top-level limit still caps all projects combined. A project can also override `fullyParallel` to change its scheduling mode.

Use `test.describe.configure({ mode: 'default' })` for in-order tests with independent retries, or `mode: 'parallel'` to let a suite's tests run concurrently. Reserve `mode: 'serial'` for dependent tests. A failure skips later tests in the group and retries rerun the group together. One worker limits concurrency but does not give tests serial-group failure semantics. Parallel tests should avoid shared mutable state.

```powershell
npx playwright test --workers=1
npx playwright test --fully-parallel --workers='50%'
```

`--fully-parallel` enables the setting. To disable it, set `fullyParallel: false` in the configuration.

## 9. Retry and Failure Management

| Property | Project setting and supported values | CLI override |
|---|---|---|
| `forbidOnly` | Boolean. Enabled on CI to reject accidental `test.only()` and `test.describe.only()`. Playwright defaults to `false`. | `--forbid-only` |
| `retries` | Non-negative integer. Local runs use the Playwright default of `0` and CI allows `2` retries after the initial attempt. | `--retries=2` |
| `failOnFlakyTests` | Boolean. The project uses the default `false`. Enable it to fail the run if any test is flaky. | `--fail-on-flaky-tests` |
| `retryStrategy` | Optional. `'immediate'` (default) schedules retries as workers become available. `'isolated'` runs retries one at a time after the main run. | Set in the config |

A test that succeeds on its first attempt is **passed**, one that succeeds after an initial failure is **flaky**, and one that exhausts its attempts is **failed**. A test retry reruns the test. A retrying assertion keeps checking its condition within the current test attempt and uses its own timeout. Investigate flaky results even when the run exits successfully.

```powershell
npx playwright test --forbid-only --retries=2 --fail-on-flaky-tests
```

## 10. Timeout Management

All timeout values are in milliseconds. The project uses Playwright's defaults.

| Property | Default | Budget and CLI override |
|---|---:|---|
| `timeout` | `30_000` | Each test attempt. Use `--timeout=45000`. Zero disables the limit. |
| `globalTimeout` | `0` | Entire run, including retries. Use `--global-timeout=300000`. Zero disables the limit. |
| `expect.timeout` | `5_000` | Each retrying assertion. Set in the config or on the matcher call. |
| `use.actionTimeout` | `0` | Individual actions such as clicks. Zero disables the action limit. Set in the config or on the action call. |
| `use.navigationTimeout` | `0` | Individual navigations such as `page.goto()`. Zero disables the navigation limit. Set in the config or on the navigation call. |

```powershell
npx playwright test --project=chromium --timeout=45000 --global-timeout=300000
```

Use `test.setTimeout(45_000)` for one test and `test.describe.configure({ timeout: 45_000 })` for a suite. For one operation, use `expect(locator).toBeVisible({ timeout: 8_000 })`, `locator.click({ timeout: 3_000 })`, or `page.goto('/', { timeout: 10_000 })`. An explicit call timeout overrides that operation's default. The remaining test and global budgets can still cut the operation short. Raising the test timeout alone leaves the assertion and action budgets as configured.

Fixture setup and `beforeEach` normally share the test body's budget. After the test body, `afterEach` and fixture teardown share a separate budget of the same length. `beforeAll` and `afterAll` each have their own budget of that length and can use `test.setTimeout()` inside the hook. A fixture can declare a separate timeout in its options, for example `{ scope: 'worker', timeout: 60_000 }` for slow worker setup.

## 11. Test Filtering Configuration

`grep` includes matches and `grepInvert` excludes matches. Both are optional and disabled in the starter config. Each takes a regular expression or an array of regular expressions. Arrays match any entry. Playwright searches the project name, file name, suite titles, test title and tags together. Use `--grep` (`-g`) and `--grep-invert` (`-G`) for a single run.

```powershell
npx playwright test --grep '@smoke\b' --list --reporter=list
npx playwright test --grep '@smoke\b|@sanity\b'
npx playwright test --grep '^(?=.*@smoke\b)(?=.*@e2e\b)'
npx playwright test --grep-invert '@wip\b'
npx playwright test --grep '@regression\b' --grep-invert '@wip\b'
```

Quote regexes in PowerShell so pipes and other metacharacters reach Playwright. A regex array is OR. Use lookaheads when both tags must match. The word boundary keeps these examples from matching tags such as `@smoketest`.

## 12. Test Tagging Standards

Use lowercase tags beginning with `@`. Use `@smoke` for critical paths, `@sanity` for targeted checks, `@regression` for broader coverage, `@e2e` for complete workflows, `@negative` for rejection and error handling, and `@wip` for work in progress. A test can have several tags and inherits its suite's tags.

```typescript
test.describe('Checkout', { tag: '@e2e' }, () => {
  test('accepts valid payment', { tag: ['@smoke', '@sanity'] }, async () => {
    // Exercise the critical checkout path.
  });
  test('rejects an expired card', { tag: ['@regression', '@negative', '@wip'] }, async () => {
    // Exercise the payment error path.
  });
});
```

Playwright 1.65.1 supports top-level `tag` for the entire run. It has no per-project `tag` property. Set `grep: /@smoke\b/` on a browser project to limit it to smoke tests, or use its `grepInvert` to exclude tags. Use `--project=chromium` to select the project itself.

## 13. Reporting Configuration

List and HTML are enabled. The HTML report stays closed until opened explicitly. Use an alternative terminal reporter in place of List to avoid duplicate progress output. Use `--reporter=line` to replace the configured reporters for a run or `--add-reporter=failures` to append a reporter where duplicate output is acceptable. Use `--list --reporter=list` to inspect discovery without regenerating the HTML report. Enable file reporters through the config to retain the paths below.

| Built-in reporter | Purpose and optional settings |
|---|---|
| `list` | One line per test. Supports `printSteps`, `printFailuresInline` and `omitTags`. |
| `line` | Updates progress on a single terminal line. |
| `dot` | Prints one character per outcome. |
| `failures` | Prints failures, successful retries and a summary. |
| `github` | Emits GitHub Actions workflow annotations. |
| `null` | No-op reporter. Playwright 1.65.1 adds fallback terminal progress when no configured reporter prints to the terminal. `quiet` suppresses worker stdio. |
| `html` | Browsable report. Supports `outputFolder`, `open` (`never`, `on-failure`, `always`), `title`, `onlyFailures` and `noSnippets`. |
| `json` | Machine-readable JSON. Use `outputFile` and optionally `onlyFailures`. |
| `junit` | CI-friendly XML. Use `outputFile` and optionally `includeRetries`, `includeProjectInTestName`, `stripANSIControlSequences` or `onlyFailures`. |
| `blob` | Mergeable ZIP. Use `outputDir` and optionally `fileName`. Collect each shard's ZIP in a separate staging directory before merging. |
| `perfetto` | Test and worker timeline. Set `outputFile` under `reports/perfetto`. A `.gz` suffix enables compression. |
| `coverage` | Installed runtime supports it even though 1.65.1 omits it from the typed built-in list. It aggregates Istanbul data from retained coverage-enabled traces and writes to the configured `outputDir`. Plain test runs collect no coverage. |

```powershell
npx playwright test --project=chromium --reporter=line
npx playwright show-report reports/html
# Collect shard ZIPs in reports/blob and enable HTML in the config before merging.
npx playwright merge-reports --config=playwright.config.ts reports/blob
```

A custom reporter can be supplied as a module name or a relative path in the reporter tuple, with an optional options object. Top-level `metadata` adds report context such as a component name. `captureGitInfo.commit` and `captureGitInfo.diff` control commit and diff capture independently and are both disabled here. Only enable capture if the report audience may see that repository information.

## 14. Allure Reporting Setup

The optional reporter uses `allure-playwright` 3.15.0. The `allure-commandline` 2.46.2 CLI requires Java 8 or newer and a correctly configured Java installation (`JAVA_HOME` and `PATH`). Check with `java -version` and `npx allure --version`.

Uncomment the Allure tuple in `playwright.config.ts` before running the commands below. Allure appends raw results to its directory. Use the fresh-run script to clear that directory before each independent run. The cleanup script removes only `reports/allure-results` when explicitly invoked, and generation replaces only `reports/allure-report`. A failing test run can still produce raw results for report generation.

```powershell
npm run allure:test:fresh -- --project=chromium
npm run allure:generate
npm run allure:open
# Clear only raw results on demand
npm run allure:clean
```

`resultsDir` sets the raw output path. `detail` includes Playwright calls and hooks, `reportMatchers` controls assertion steps, `reportAnnotations` controls unmapped annotations, and `suiteTitle` groups by file. Optional `links`, `globalLabels`, `environmentInfo` and `categories` add report context. Store only shareable values in those fields. Keep the reporter entry in the config so its configured output path is used.

## 15. Artifact Management

`outputDir` points to `reports/test-results`. Playwright clears it at the start of a run and creates separate directories for test attempts as needed. `preserveOutput` is `always` by default here. Use `failures-only` to keep failed-attempt directories or `never` to discard them. Use `--output reports/another-run` to select a different directory.

| Artifact | Supported modes and behavior |
|---|---|
| Screenshot | `off` disables it, `on` saves one for every attempt, `only-on-failure` saves one for each failed attempt, and `on-first-failure` saves only when the initial attempt fails. Project setting is `only-on-failure`. |
| Video and trace | `off` disables recording, `on` records and keeps all attempts, and `retain-on-failure` records all attempts and keeps failed ones. |
| Video and trace with retries | `on-first-retry` keeps the first retry even if it passes, `on-all-retries` keeps every retry, `retain-on-first-failure` keeps only a failed initial attempt, and `retain-on-failure-and-retries` keeps failed attempts and all retries. |

Video is `off`. A video object can set `size` with width and height, and `fps`. For screenshots, `fullPage` captures the entire scrollable page and `omitBackground` allows a transparent PNG background. For traces, `snapshots` can be a boolean or an object with `dom`, `aria` and `screen` switches. The `screenshots`, `sources` and `attachments` switches control additional recorded content. The trace default in this project is `retain-on-failure`, so a failed initial attempt leaves a trace even with zero retries. With `on-first-retry`, a run with zero retries leaves no trace. The installed version still accepts the deprecated `retry-with-trace` and `retry-with-video` aliases. Use `on-first-retry` in new configuration.

```powershell
npx playwright test --project=chromium --retries=1 --trace=on-first-retry
$trace = Get-ChildItem reports/test-results -Filter trace.zip -Recurse | Select-Object -First 1
if ($trace) { npx playwright show-trace $trace.FullName }
```

Screenshots and videos can reveal entered credentials or personal data. Traces and reports can also contain DOM snapshots, network details, source snippets, logs and attachments. Use test data, keep access restricted, review artifacts before sharing, and delete expired copies according to your retention policy. Ignoring `reports/` keeps generated output out of normal source control workflows.

## 16. Report Directory Structure

```text
reports/
├── html/
├── json/
├── junit/
├── blob/
├── allure-results/
├── allure-report/
├── test-results/
├── perfetto/       # optional
└── coverage/      # optional
```

Directories are created when their output is generated. Keep report destinations separate from `test-results` so Playwright's artifact cleanup cannot remove them.

## 17. Browser Configuration

`headless: true` runs browsers without a visible window. Use `false` to watch a run or pass `--headed` for one run. `browserName` selects the engine (`chromium`, `firefox`, or `webkit`). The configured device descriptor selects the engine for each desktop project.

`channel` selects a Chromium distribution. Leave it unset for Playwright's bundled Chromium, which uses its headless shell by default. Set `channel: 'chromium'` for full Chromium in headless mode. Branded channels are `chrome`, `chrome-beta`, `chrome-dev`, `chrome-canary`, `msedge`, `msedge-beta`, `msedge-dev`, and `msedge-canary`. A branded channel requires the matching browser installed on a supported OS. Enterprise policies can affect launch. Playwright uses its own Firefox and WebKit builds. Desktop Safari is a WebKit emulation preset.

```powershell
npx playwright install chromium firefox webkit
npx playwright test --project=chromium --headed
npx playwright test --project=firefox --debug
```

Use `--project` with this config. The `--browser` selector applies to configs without explicit projects. The test runner exposes no channel or launch-options CLI override. Headed runs require a desktop session or a display server. Install the browsers for the current Playwright version after upgrading it.

| Option | Supported settings and guidance |
|---|---|
| `launchOptions` | For debugging, try `{ slowMo: 100, timeout: 30_000, args: [] }`. `slowMo` and launch `timeout` use milliseconds. Defaults are 0 and 180,000 respectively. A zero launch timeout disables that limit. |
| Other launch options | The installed types expose `headless`, `channel`, `args`, `ignoreDefaultArgs`, `chromiumSandbox`, `executablePath`, `firefoxUserPrefs`, `env`, `proxy`, `artifactsDir`, `downloadsPath`, and `handleSIGHUP` / `handleSIGINT` / `handleSIGTERM`. Prefer top-level `use.headless` and project `use.channel`. Keep default arguments, let the test runner manage traces, and prefer tracing to the deprecated `logger`. The runner excludes `tracesDir` from `launchOptions`. |
| `connectOptions` | Leave unset for local launches. Playwright Test takes a required WebSocket `wsEndpoint` and optional `timeout`, `headers`, and `exposeNetwork`. The connection timeout defaults to zero. Use a trusted endpoint and matching Playwright major/minor versions. Keep headers with credentials out of source. The runtime `BrowserType.connect()` accepts `slowMo` separately. |

## 18. Device Emulation

Keep the desktop descriptors as the default. A descriptor sets a group of browser properties, including the engine and emulated dimensions. Project `use` values take precedence over shared `use` values. Within a project, spread the descriptor first and put explicit overrides after it.

| Project | Descriptor | Engine or channel |
|---|---|---|
| `chromium` | Desktop Chrome | Chromium |
| `firefox` | Desktop Firefox | Firefox |
| `webkit` | Desktop Safari | WebKit |
| `Mobile Chrome` (optional) | Pixel 5 | Chromium |
| `Mobile Safari` (optional) | iPhone 12 | WebKit |
| `Tablet Safari` (optional) | iPad Pro 11 | WebKit |
| `Google Chrome` (optional) | Desktop Chrome | Chromium, `chrome` channel |
| `Microsoft Edge` (optional) | Desktop Edge | Chromium, `msedge` channel |

`viewport` sets the page layout area in CSS pixels. `screen` changes the values exposed via `window.screen` when a fixed viewport is used. `deviceScaleFactor` controls the ratio of device pixels to CSS pixels. `isMobile` enables mobile layout and meta viewport handling. Firefox does not support it. `hasTouch` enables touch input, while `userAgent` changes the reported user agent. Changing the user agent alone leaves the browser engine and touch behavior as configured. Validate touch interactions with a tap and a touch event. In the Windows WebKit run, the iPhone and iPad presets dispatched touch events with `navigator.maxTouchPoints` reporting zero.

`viewport: null` uses the browser window's actual size and can vary by host. When using it, omit inherited `deviceScaleFactor` and enabled `isMobile`. Custom `screen` requires a fixed viewport. Prefer a fixed viewport for repeatable layout tests. Device emulation does not reproduce physical device hardware.

```ts
use: { ...devices['Pixel 5'], viewport: { width: 400, height: 740 } }
```

```powershell
# After uncommenting the project
npx playwright test --project='Mobile Chrome'
```

Playwright Test has no viewport or device CLI override. Select an enabled project with `--project`, or use `test.use()` to override settings for a file or suite.

## 19. Regional Configuration

Leave regional settings unset for the default projects. Set `locale` to a BCP 47 language tag and `timezoneId` to an IANA time zone for a regional project or suite.

| Region | `locale` | `timezoneId` example |
|---|---|---|
| UK | `en-GB` | `Europe/London` |
| US | `en-US` | `America/New_York` |
| India | `en-IN` | `Asia/Kolkata` |
| Germany | `de-DE` | `Europe/Berlin` |
| France | `fr-FR` | `Europe/Paris` |
| Japan | `ja-JP` | `Asia/Tokyo` |

Locale affects `navigator.language`, the `Accept-Language` request header, and browser-side date and number formatting. Currency formatting follows locale conventions for a currency the application explicitly selects. Timezone determines browser-side local time. Geolocation independently supplies synthetic latitude and longitude in degrees and optional non-negative accuracy in metres. The browser needs geolocation permission and a secure origin. These settings affect the browser context while Node.js keeps its own locale and timezone.

Use `permissions: ['geolocation']` for controlled contexts, or `context.grantPermissions(['geolocation'], { origin })` to scope the grant. Names such as `camera`, `microphone`, `notifications`, `clipboard-read`, and `clipboard-write` may be available depending on browser and version. For example, Chromium supports clipboard permission overrides that Firefox may reject. A permission grant does not create a camera or microphone device. Grant only the access the scenario requires.

```ts
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
```

```powershell
npx playwright test --project=chromium
```

Playwright Test has no regional CLI flags. Set regional values in project `use` or `test.use()`.

## 20. Browser Appearance

Leave overrides unset for standard runs. Set them in project `use` or `test.use()` to exercise visual styles and accessibility preferences. The supported values are the same in the Playwright API across engines. Rendering and system palettes can vary by browser and host.

| Property | Supported values | CSS media feature |
|---|---|---|
| `colorScheme` | `light`, `dark`, `no-preference`, or `null` | `prefers-color-scheme` |
| `contrast` | `more`, `no-preference`, or `null` | `prefers-contrast` |
| `reducedMotion` | `reduce`, `no-preference`, or `null` | `prefers-reduced-motion` |
| `forcedColors` | `active`, `none`, or `null` | `forced-colors` |

`null` resets emulation to the system default. Contrast requests stronger contrast. Forced colours let the browser apply a limited system palette. Reduced motion communicates a preference that the application can use to reduce animations. Check rendered behavior alongside the media query for each preference.

```ts
test.use({ colorScheme: 'dark', reducedMotion: 'reduce' });
// For a single page, use await page.emulateMedia({ forcedColors: 'active' }).
```

```powershell
npx playwright test --project=webkit --headed
```

Playwright Test has no CLI flags for appearance overrides. Select a project with the settings you want or set them at test scope.

## 21. Network and Proxy Configuration

Keep the network overrides unset for ordinary runs. The browser starts online, validates server certificates, and allows service worker registration.

| Property | Use and supported values |
|---|---|
| `proxy` | Route browser traffic through a `server` URL. Playwright supports HTTP, HTTPS and SOCKS proxy URLs where the engine supports them. A bare host and port imply HTTP. Use a comma-separated `bypass` list for direct connections, such as `localhost,127.0.0.1`. Use `username` and `password` for HTTP proxy authentication. The installed browser runtime rejects SOCKS4/5 proxy credentials. |
| `offline` | Set `true` to exercise offline behavior. Cached or service-worker responses can remain available. |
| `extraHTTPHeaders` | A map of string header names and values sent with requests from every page in the context. Use an origin-scoped approach for sensitive headers. |
| `ignoreHTTPSErrors` | Leave `false` to verify HTTPS server certificates. Use a trusted test CA for internal services. |
| `clientCertificates` | TLS client authentication by exact origin. Use PEM `certPath` and `keyPath`, or PKCS#12 `pfxPath`. In-memory equivalents are `cert` and `key`, or `pfx`. An encrypted key or bundle can use `passphrase`. On macOS WebKit, use `local.playwright` in place of `localhost` for local client certificates. |
| `serviceWorkers` | `'allow'` is the default. Use `'block'` for interception tests where supported. A service worker can fulfill requests before page routing or HAR replay sees them. Playwright's worker inspection and routing support is Chromium-specific. |

Load proxy credentials, tokens and certificate passphrases from validated environment values supplied by the shell or CI secret store. Keep private keys outside the repo or in an explicitly ignored location. Avoid global authorization headers where pages can request third-party resources. Scope scenarios using `test.use({ offline: true, serviceWorkers: 'block' })` in a dedicated suite, then select the suite's project with `npx playwright test --project=chromium`.

## 22. Authentication and Session Management

Application login establishes app-level state. HTTP Basic Authentication answers a server's HTTP authentication challenge. Both options are disabled in the starter. Verify the application login in a clean context so a previously signed-in session cannot hide a broken login.

- `storageState` accepts a JSON file path relative to the working directory or a state object such as `{ cookies: [], origins: [] }` for an empty session. `context.storageState()` captures cookies and local storage. Pass `indexedDB: true` when tokens are stored in IndexedDB. Session storage is outside the standard snapshot. The installed version also offers opt-in OPFS and virtual WebAuthn credential snapshots. OPFS is unsupported in ephemeral WebKit contexts.
- Each fresh context gets its own copy of the state. Account data on the server can still be shared. Use separate accounts for parallel tests that mutate server-side state, and refresh expired snapshots. Organize snapshots by environment and role, for example `playwright/.auth/qa-viewer.json`.
- A future setup project can save state and run before dependent projects using Playwright's `dependencies` setting. The starter has no authentication setup project.
- `httpCredentials` accepts `username`, `password`, optional exact `origin`, and optional `send`. The installed version accepts an array for multiple origins and uses the first matching entry. Use HTTPS and specify the origin. `send: 'unauthorized'` sends credentials after a challenge and is the default. `'always'` sends them preemptively. This setting controls API request contexts only. Browser page requests follow browser challenge behavior.

Validate that both credentials are non-empty before enabling the HTTP Basic example. A TypeScript non-null assertion supplies no runtime check. For example, after injecting the optional credentials through your shell or CI secret store, verify their presence in PowerShell without printing them.

```powershell
if ([string]::IsNullOrWhiteSpace($env:HTTP_AUTH_USERNAME) -or
    [string]::IsNullOrWhiteSpace($env:HTTP_AUTH_PASSWORD)) {
  throw 'Both HTTP Basic credentials must be set.'
}
```

`playwright/.auth/` is ignored. Treat snapshots as credentials because they can let another person impersonate the test user. Exclude them from shared reports and CI uploads. Screenshots, videos, traces, HARs and report attachments can expose credentials, session tokens or signed-in user data. Review access and retention before sharing.

## 23. Browser Context Configuration

A browser runs the engine. A context is an isolated session inside that browser, and a page is a tab inside a context. Pages in the same context share session state. Playwright Test normally gives each test a fresh context.

| Property | Defaults and usage |
|---|---|
| `acceptDownloads` | Defaults to `true`. Wait for the download event before clicking, then use `download.saveAs(testInfo.outputPath(...))` to retain the file. Context-owned temporary downloads are removed on close. |
| `javaScriptEnabled` | Defaults to `true`. Disable it in a separate suite to verify static fallbacks and progressive enhancement. |
| `bypassCSP` | Defaults to `false`, so the app's Content Security Policy stays in effect. Bypassing it can hide broken policies and allow content that a production browser would block. |
| `contextOptions` | Takes native `BrowserContextOptions`. Prefer dedicated `use` properties, which the runner applies over overlapping context options. Use `strictSelectors` for legacy single-target selector calls. Locators already enforce strict matching for single-target actions. |
| `contextOptions.recordHar` | Set `path`, optional `mode` (`full` or `minimal`), `content` (`omit`, `embed`, or `attach`), and a string or regex `urlFilter`. The recording is saved when the context closes. |

The native context type also accepts the earlier device, region, appearance, network, storage and URL settings. Use the runner's `video` property for managed video rather than overlapping it with low-level `recordVideo`. The context type's `logger` is deprecated. Keep HAR recording off by default across browsers. If you enable the commented example, run one test or assign unique output paths to avoid collisions between contexts. HAR metadata can still be sensitive when bodies are omitted. For a single-test recording, enable the example and use a command such as `npx playwright test --project=chromium --grep 'has title'`.

## 24. Application and Locator Configuration

The active `baseURL` comes from the selected environment. Use `page.goto('/')` to visit the origin root or `page.goto('./')` to open the configured lab app under `/lab-app/`. Playwright resolves relative URLs with the standard URL constructor. With a base of `https://example.com/app/`, `./checkout` resolves to `/app/checkout`. Without the trailing slash on `/app`, it resolves to `/checkout`. A leading slash always starts at the origin root.

Sauce Demo uses `data-test`, so the starter sets `testIdAttribute: 'data-test'`. Playwright normally uses `data-testid`. For another application, set `testIdAttribute` in its project or suite to match its markup. Playwright 1.65.1 also accepts a comma-separated string of attributes during migrations. Prefer one attribute when the app has a single convention.

For a Sauce Demo login page using this attribute convention:

```ts
await page.goto('/');
await expect(page.getByTestId('username')).toBeVisible();
```

`getByRole`, `getByLabel`, `getByText` and other native locators remain available. Pass the test ID value to `getByTestId`, for example `'username'`. To inspect the QA project's discovery without navigating, run `npx playwright test --project=chromium --list --reporter=list`.

## 25. Global Setup and Teardown

`globalSetup` and `globalTeardown` are off by default. Each accepts a module path or an array of module paths resolved from the config directory. Each module exports a function that can receive the resolved Playwright config. Setup runs once before tests in the listed order. A setup function can return a cleanup callback, which runs during teardown in reverse setup order. Standalone teardown modules run afterward in their listed order.

Use this lifecycle for a run-wide availability check, test data or database preparation, external resource initialization, or cleanup. Throw on readiness failures and clean up partially created resources within setup if it fails before returning a callback. Teardown normally runs after failing tests. A forcibly terminated process may leave resources behind, so make cleanup safe to retry.

Prefer project dependencies when setup needs fixtures, retries, traces or report entries. Use test hooks for work tied to a file or suite, and fixtures for resources with a test or worker lifetime. There is no CLI flag to selectively disable global hooks. Use another config, for example `npx playwright test --config=playwright.local.config.ts`, if you have created one for a different lifecycle.

## 26. Project Configuration and Dependencies

Projects inherit shared defaults and can override them. The three desktop projects are enabled. Optional mobile, tablet, branded, setup, authenticated and cleanup examples stay commented out.

| Project property | Purpose |
|---|---|
| `name`, `default` | Select projects by name. Projects normally run without an explicit filter. Set `default: false` to require explicit selection or a dependency relationship. |
| `testDir`, `testMatch`, `testIgnore`, `respectGitIgnore` | Set discovery per project. A setup project can match `*.setup.ts` while browser projects keep matching specs and tests. |
| `grep`, `grepInvert` | Include or exclude tagged suites such as smoke or regression. |
| `dependencies`, `teardown` | List the names of prerequisite projects and optionally name a cleanup project on the setup project. Independent prerequisites can run concurrently. A failed prerequisite blocks its dependents. Cleanup runs after dependents finish or are skipped. |
| `use`, `expect`, `retries`, `timeout`, `workers`, `fullyParallel`, `repeatEach` | Override browser, assertion, retry or scheduling settings. The overall worker cap still applies. |
| `outputDir`, `snapshotDir`, `snapshotPathTemplate`, `ignoreSnapshots`, `metadata` | Set per-project artifacts, baseline paths, snapshot behavior and report metadata. Keep metadata free of secrets. |

Projects can separate UI and API discovery, browsers and devices, roles with distinct session files, or smoke and regression runs. Authenticated projects should exclude login validation tests such as `@login`, which should start with empty state. Keep setup and cleanup separate from ordinary spec discovery.

```powershell
npx playwright test --project=chromium
# After implementing and enabling the example chain
npx playwright test --project=authenticated-chromium
npx playwright test --project=authenticated-chromium --no-deps
```

`--no-deps` skips dependencies and their teardown projects. Use it only when the required state is already prepared.

## 27. Web Server Configuration

`webServer` is off by default. It accepts one server object or an array. Playwright starts the commands, waits for readiness, then stops the processes it started. Existing servers reused by the runner keep running. The example `npm run start` illustrates a command an application could provide. This starter has no `start` script.

| Option | Purpose and defaults |
|---|---|
| `command`, `cwd`, `env`, `name` | Shell command, working directory (config directory by default), child environment overrides, and log prefix. Avoid printing secrets in server logs. |
| `url`, `port`, `wait` | Prefer an HTTP readiness URL that succeeds only when the application is ready. Accepted responses are 2xx, 3xx, 400, 401, 402 and 403. Use either `url` or `port`. The port check only tests whether a connection is accepted. Optional `wait.stdout` and `wait.stderr` regexes match startup output. If both a network check and output matching are configured, the first readiness signal wins. |
| `timeout`, `reuseExistingServer` | Readiness deadline defaults to 60 seconds. Reuse defaults to false. `!process.env.CI` is useful for local development and keeps CI startup reproducible. |
| `stdout`, `stderr`, `ignoreHTTPSErrors` | Output modes are `pipe` and `ignore`. Defaults are `ignore` for stdout and `pipe` for stderr. TLS verification is on by default for the readiness probe. |
| `gracefulShutdown` | Optional `SIGINT` or `SIGTERM` with a grace period in milliseconds before a forced stop. A zero timeout disables the forced-stop fallback. Windows ignores this option. |

```ts
// Illustrative commands for an app that provides these scripts.
webServer: [
  { name: 'Frontend', command: 'npm run start:frontend', url: 'http://localhost:3000/ready' },
  { name: 'Backend', command: 'npm run start:backend', url: 'http://localhost:4000/health' },
],
use: { baseURL: 'http://localhost:3000' },
```

Set `use.baseURL` explicitly for navigation. A readiness URL identifies the process to wait for and may contain a health-check path. Playwright Test has no server-start CLI override. Run with the config that defines the server, for example `npx playwright test --config=playwright.local.config.ts` after creating that config.

## 28. Snapshot and Visual Testing Configuration

Visual assertions compare against reviewed baselines. Screenshot artifacts in section 09 capture failures for diagnosis. Use `await expect(page).toHaveScreenshot('page.png')` for a page or call it on a locator for a component. Use `expect(text).toMatchSnapshot('output.txt')` for text or buffers, and `await expect(locator).toMatchAriaSnapshot(...)` for an accessibility-tree assertion.

The optional template stores baselines by platform, project and test file. Use distinct project names and snapshot names. Fonts, browser versions, rendering engines, scale factors and operating systems can change visual results. Generate and review baselines on the same platform and browser setup used for comparison.

| Template tokens | Meaning |
|---|---|
| `{testDir}`, `{snapshotDir}` | Absolute test and snapshot directories. The snapshot directory defaults to the project test directory. |
| `{testFileDir}`, `{testFilePath}` | Test directory and full file path relative to `testDir`. |
| `{testFileName}`, `{testFileBaseName}`, `{testName}` | File name with or without its final extension, and sanitized test title including its suites. |
| `{projectName}`, `{platform}` | Sanitized project name and Node platform such as `win32`. |
| `{arg}`, `{ext}` | Snapshot name or relative path without extension, and extension with its leading dot. |

A character before a token is emitted only when the token has a value, for example `{/projectName}`. The runner also recognizes legacy `{snapshotSuffix}`. Use `{platform}` for platform isolation. `expect.toHaveScreenshot.pathTemplate` and `expect.toMatchAriaSnapshot.pathTemplate` can override the common template for those assertions. The installed type exposes no `expect.toMatchSnapshot.pathTemplate`.

| `updateSnapshots` mode | Behavior |
|---|---|
| `default` | Creates missing file baselines and fails the run for review. |
| `missing` | Creates missing baselines and permits the run to pass if comparisons otherwise succeed. |
| `changed` | Creates missing baselines and replaces mismatches. |
| `all` | Updates all applicable snapshots. |
| `none` | Compares without writing baselines. |

`ignoreSnapshots` skips snapshot comparisons when enabled. `updateSourceMethod` controls source-inline updates where supported. `patch` (default) emits a reviewable patch, `3way` writes conflict markers, and `overwrite` writes the new inline value.

Set screenshot `animations` to `disabled` or `allow`, `caret` to `hide` or `initial`, and `scale` to `css` or `device`. Screenshot assertions default to disabled animations, a hidden caret and CSS-pixel scaling. `threshold` measures the allowed perceptual difference per pixel (0–1, default 0.2). `maxDiffPixels` and `maxDiffPixelRatio` set limits on the number or fraction of differing pixels. The optional examples show both limits. Keep broad tolerances off and narrow overrides to a known source of variance. Other screenshot defaults can include `stylePath` and `type` (`png` or `webp`). ARIA defaults can set `children` to `contain`, `equal` or `deep-equal`.

```powershell
npx playwright test --project=chromium --update-snapshots=missing
npx playwright test --project=chromium --update-snapshots=none
npx playwright test --project=chromium --update-snapshots=changed --update-source-method=patch
npx playwright test --project=chromium --ignore-snapshots
```

Review expected, actual and diff attachments in the HTML report. Keep approved baselines with the tests. Review baseline changes before committing or sharing them because screenshots and text can contain private data.

## 29. Advanced Runner Configuration

| Option | Purpose and defaults |
|---|---|
| `shard` | Select a 1-based slice with `current` and `total`. Defaults to no sharding. Shards split selection across separate runs. Workers control concurrency within each shard. Full parallelism allows test-level distribution, while files typically stay together when it is off. Dependencies may run in each shard. |
| `reportSlowTests` | Reports slow files. Playwright defaults to five files and a 300,000 ms threshold. `max: 0` removes the count limit and `null` disables the feature. The terminal reporter only includes files whose tests ran in a single worker. |
| `build.external` | Glob array for files Playwright should skip transpiling, such as prebuilt vendor bundles. Unset by default. |
| `tsconfig` | Select one TS config for test imports. By default Playwright resolves the nearest config for each imported file. This option does not control loading the Playwright config itself and does not enable static type checking. |
| `name`, `tag` | Root `name` supplies a fallback for unnamed projects. Project names take precedence. Root `tag` accepts one `@` tag or an array for run labels. See section 12. |
| `metadata`, `captureGitInfo` | See section 13 for reporter metadata and commit/diff capture. Keep capture off unless the report audience can see repository data. |

```powershell
npx playwright test --shard=1/4 --tsconfig=tsconfig.json
# Merge ZIPs previously collected from isolated Blob reporter runs.
npx playwright merge-reports --config=playwright.config.ts reports/blob
```

Use a separate Blob output location per shard, then collect the ZIPs before merging. A new Blob run can clear its output directory. Slow reporting measures files and does not change execution timeouts.

## 30. Configuration Index and Coverage

All rows describe the installed Playwright 1.65.1 public configuration. Properties grouped in one row share a level and usage.

| Property | Configuration level | Supported | Enabled or optional | Existing section | Remarks |
|---|---|---|---|---|---|
| Environment URL and production guard | Node config loader | Project logic | Enabled | 01 Environment | Resolves the JSON map and assigns `use.baseURL` in section 17. |
| `testDir`, `testMatch`, `respectGitIgnore`; `testIgnore` | Root/project | Yes | First three enabled; ignore optional | 02 Discovery | Project overrides support dedicated suites. |
| `repeatEach`, `quiet`, `maxFailures` | Root; `repeatEach` also project | Yes | Enabled | 03 Execution | Repeat once, normal stdio, unlimited failures. |
| `fullyParallel`, `workers` | Root/project | Yes | Enabled | 04 Parallel Execution | One worker on CI, default count locally. |
| `forbidOnly`, `retries`, `failOnFlakyTests`, `retryStrategy` | Root; `retries` also project | Yes | Configured; strategy optional | 05 Retry and Failure | Immediate strategy remains the default. |
| `timeout`, `globalTimeout`, `expect.timeout`, `actionTimeout`, `navigationTimeout` | Root/project test and expect; root global; use action and navigation | Yes | Configured | 06 Timeout Management | Separate budgets. |
| `grep`, `grepInvert` | Root/project | Yes | Optional | 07 Filtering | Regex or regex arrays. |
| `reporter`, `metadata`, `captureGitInfo` | Root; metadata also project | Yes | List and HTML active; other reporters and metadata optional; capture off | 08 Reporting | Reporter tuples take reporter-specific options. |
| `outputDir`, `preserveOutput`, `screenshot`, `video`, `trace` | Root/project output; root retention; use recording | Yes | Configured | 09 Artifact Management | Scope and retention are independent. |
| `headless`, `browserName`, `channel`, `launchOptions`, `connectOptions` | Use | Yes | Headless and project engine selection active; other options optional | 10 Browser Configuration | Runner connection type differs from runtime connection options. |
| `viewport`, `screen`, `deviceScaleFactor`, `isMobile`, `hasTouch`, `userAgent` | Use | Yes | Descriptor defaults active; explicit overrides optional | 11 Device Emulation | Firefox does not support enabled `isMobile`. |
| `locale`, `timezoneId`, `geolocation`, `permissions` | Use | Yes | Optional | 12 Regional Configuration | Grant only required permissions. |
| `colorScheme`, `contrast`, `reducedMotion`, `forcedColors` | Use | Yes | Optional | 13 Browser Appearance | Browser media preferences. |
| `proxy`, `offline`, `extraHTTPHeaders`, `ignoreHTTPSErrors`, `clientCertificates`, `serviceWorkers` | Use | Yes | Optional | 14 Network and Proxy | TLS validation remains on. |
| `storageState`, `httpCredentials` | Use | Yes | Optional | 15 Authentication and Session | Saved state can contain credentials. |
| `acceptDownloads`, `javaScriptEnabled`, `bypassCSP`, `contextOptions` | Use | Yes | Optional | 16 Browser Context | Dedicated runner properties take precedence. |
| `baseURL`, `testIdAttribute` | Use | Yes | Enabled | 17 Application and Locator | Lab app URL and `data-test` selector convention. |
| `globalSetup`, `globalTeardown` | Root | Yes | Optional | 18 Global Setup and Teardown | Single module or array. |
| `projects`, `use`, `name`, `default`, `dependencies`, `teardown` | Root projects; root/project use and name; other keys project | Yes | Three desktop projects active; optional dependencies | 19 Project Configuration and Dependencies | Project override inventory is in README section 26. |
| `webServer` | Root | Yes | Optional | 20 Web Server | One server or array in 1.65.1. |
| `snapshotDir`, `snapshotPathTemplate`, `ignoreSnapshots`, `updateSnapshots`, `updateSourceMethod`, visual `expect` options | Root/project paths, ignore and expect; root update controls | Yes | Optional | 21 Snapshot and Visual Testing | Assertion examples are in section 06. |
| `shard`, `reportSlowTests`, `tsconfig`, `build.external`, root `name`, root `tag` | Root | Yes | Optional | 22 Advanced Runner | Use Blob reports for merging shards. |

The audit found no duplicate active keys or unsupported active options. Public knobs intentionally left without config entries include project `default`, root `tag`, `snapshotDir`, `updateSourceMethod`, assertion-specific paths, and `expect.toPass` options. The installed worker type also exposes `defaultBrowserType` and `reuseContext`. Prefer `browserName` or device descriptors and keep the default context isolation. The deprecated video and trace retry aliases and nested `logger` remain unused. Runtime-only options such as `BrowserType.connect().slowMo`, per-call assertion options, and browser launch `tracesDir` belong at their respective API levels.

## 31. Execution

```powershell
# Default environment (QA when no override is set)
npx playwright test

# Chromium only
npx playwright test --project=chromium

# Headed execution
npx playwright test --headed

# Discover tests without running them
npx playwright test --list

# Open HTML report
npx playwright show-report reports/html
```

Select another environment for configuration inspection:

```powershell
$env:ENV = 'uat'
npx playwright test --list
Remove-Item Env:ENV -ErrorAction SilentlyContinue
```

Do not run application tests against placeholder environments. Test discovery checks configuration loading but does not prove that the target application is reachable or that tests pass.

## 32. Troubleshooting

### VS Code shows errors for Node.js modules or globals

Typical affected symbols: `node:path`, `process`, `require`, `__dirname`, `NodeJS.ErrnoException`.

1. Run `npm ls @types/node` to check whether Node.js types are installed.
2. If missing, run `npm install -D @types/node@26` for the current Node 26 baseline.
3. In VS Code, press Ctrl+Shift+P and select **TypeScript: Restart TS Server**.
4. Run `npx playwright test --list`.
5. If errors remain, inspect the Problems panel (Ctrl+Shift+M). Check the TypeScript configuration, including any restrictive `types` settings and module-system compatibility.

Playwright transpiles TypeScript. Run the installed TypeScript compiler with `npx tsc --noEmit -p tsconfig.json` for static checking.

### Browser executable not found

```powershell
npx playwright install
```

### Unsupported environment or production blocked

Check `ENV`, the keys in `config/environments.json`, and any existing shell environment overrides. Reset the PowerShell override using `Remove-Item Env:ENV -ErrorAction SilentlyContinue`. Production is intentionally blocked by default.

## 33. Development progress

- Initial Node.js and Playwright setup
- Hybrid environment configuration implemented (reported by developer; acceptance results pending review)
- Node.js type definitions: installation and editor validation to be confirmed
- Test discovery configuration implemented
- Test execution, parallelism, retries and timeouts configured
- Test filtering, reporting and artifact management configured
- Browser, device, regional and appearance configuration documented and verified
- Network, authentication, browser context and application locator configuration documented
- Global lifecycle, projects, web server, snapshots and advanced runner configuration completed

This README will be updated as each milestone is completed.
