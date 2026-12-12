# Playwright configuration

[Back to the README](../README.md)

This reference covers the 22 configuration topics from the original Playwright 1.65.1 starter. Edit the supported settings in [project.config.ts](../config/project.config.ts). [playwright.config.ts](../playwright.config.ts) maps those settings into native Playwright options. Optional examples illustrate native options for a separate Playwright config or a test's `test.use()` call where applicable. The Starter validates its own config schema, so add native options only where Playwright accepts them.

## Active runner settings

### Environment Configuration

Set `ENV` to a configured profile in the shell or `.env`. The runner uses `defaultEnvironment` when the selector is unset and rejects an explicit unknown selector. Each profile requires a primary `baseURL`. Use `label` for its display name and `targets` for other application URLs. See the [multi-application guide](multi-application.md) and [credential selection guide](test-data-management.md).

```ts
// Fields in config/project.config.ts
defaultEnvironment: 'sit',
environments: {
  sit: { label: 'SIT', baseURL: 'http://127.0.0.1:3000/', targets: { ledger: 'http://127.0.0.1:3001/' } },
},
```

### Configure execution suites

Set `execution.defaultSuite` to a key in `execution.suites`. Every suite defines `browsers`, a positive integer `workers`, and exactly one of `tag` or `matchAll: true`. Suite IDs use lowercase letters, digits and hyphens, start with a letter, and have at most 40 characters. Tags are case-sensitive literals such as `@critical`. Use `matchAll: true` for a suite without a tag restriction.

```ts
// Fields within execution in config/project.config.ts
defaultSuite: 'complete',
suites: {
  critical: { tag: '@critical', browsers: ['chromium'], workers: 1 },
  complete: { matchAll: true, browsers: ['chromium', 'firefox'], workers: 2 },
},
```

Run `npm run test:suite -- critical --list` to check selection. `npm test` and `npm run test:fresh` use the configured default. Starter aliases select their named suites and report which suites are available if one has been removed. Define ordered sequences of your suite IDs in [`qualityGates.gates`](quality-gates.md).

Configuration schema 1 still accepts the original four-suite map without selector fields or a default suite. It preserves the original tag matching and implicit All. To customize that map, update the framework first, then specify a selector for every suite and set the default explicitly. Earlier framework versions reject the new fields. Doctor lists the configured suites. Update the bundled manual workflow inputs for your own configuration. Some dashboard labels still use starter names.

### Optional suite preflight

For application-specific checks before named suites, set `suitePreflight: 'automation/preflight.cjs'` in the project config. Export a synchronous `validate(suite, env)` function. Return normally to proceed or throw to block the suite. The framework displays a fixed message for the suite, so the exception and its values stay private.

```js
exports.validate = (suite, env) => {
  if (suite !== 'smoke' && !env.TEST_ACCOUNT_TOKEN?.trim()) {
    throw new Error('A test account token is required.');
  }
};
```

Omit the setting if your suites need no preflight. Discovery skips validation. Direct Playwright selections use their own fixtures to check scenario-specific requirements. The optional synchronous `unusedCredentialKeys(suite, env)` hook returns environment-prefixed credential names to blank in Quality Gate child processes. Keep credential values out of integration logs.

For an eligible hosted suite or Quality Gate stage, an approved publication policy can optionally expose `publicSuiteInputs(suite, env)`. Return a map of environment-prefixed synthetic credential variables, or `null`. The runner applies the map before validation and still requires the existing approval and report checks. Local, unapproved and private-diagnostics runs skip this hook.

### Reporting and publication

Local and internal reporting work with the publication setting omitted. The default labels are **PDF attachment**, **Approved PDF attachment** and **Runtime JSON**. Customize them with `reporting.pdfLabel`, `reporting.publicPdfLabel` and `reporting.runtimeLabels` (a map keyed by test ID). Use `reporting.privatePdfName` to optionally restrict which PDF filenames appear in private dashboard downloads.

An approved publication policy may omit `pdfProfile`. Playwright and Allure withhold PDF files and their download links in that case. For a reviewed PDF, provide `pdfProfile: { attachmentName, fingerprint, text }`. The fingerprint identifies the normalized document structure. The text array specifies the expected PDF text in order, with strings or regular expressions. The framework still checks the file shape, rejects active content and verifies that every PDF belongs to its report.

The policy may also omit `diagnostics`. To enable a diagnostic row, map an exact test title to its report-relative spec file and a safe test ID. CI emits fixed diagnostic categories for matching attempts.

### Test Discovery Configuration

Playwright scans `./automation/tests` recursively, using a path relative to `playwright.config.ts`. The tree contains the Lab specs and the [Shop spec](../automation/tests/shop/shopping-e2e.spec.ts). New specs can use either `.spec.ts` or `.test.ts`. A helper without either suffix can be imported by tests and stays outside discovery.

`testMatch` includes files and the optional `testIgnore` excludes them. Each accepts a glob string, a regular expression, or an array containing either. For example, a separate native config could use `testIgnore: ['**/experimental/**', '**/deprecated/**']`. Playwright also applies `.gitignore` rules in the scanned test tree because `respectGitIgnore` is enabled.

```powershell
# List all discovered tests
npx playwright test --list

# List discovered shop tests
npx playwright test 'automation/tests/shop/' --list
```

### Test Execution Configuration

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

### Parallel Execution Configuration

Playwright normally runs separate test files concurrently while running tests within each file in order. This project sets `fullyParallel: true` (Playwright default `false`), making tests within the same file eligible for concurrent execution. `workers` caps how many worker processes can run at once. Use a positive integer or a percentage string such as `'50%'`. Direct runs use two workers. The suite defaults are one for Smoke and Sanity and two for Regression and All. Pass `--workers` or `-j` to override the limit.

A project can set its own `workers` limit, for example `workers: 1` on a browser project that shares a constrained resource. The top-level limit still caps all projects combined. A project can also override `fullyParallel` to change its scheduling mode.

Use `test.describe.configure({ mode: 'default' })` for in-order tests with independent retries, or `mode: 'parallel'` to let a suite's tests run concurrently. Reserve `mode: 'serial'` for dependent tests. A failure skips later tests in the group and retries rerun the group together. One worker limits concurrency but does not give tests serial-group failure semantics. Parallel tests should avoid shared mutable state.

```powershell
npx playwright test --workers=1
npx playwright test --fully-parallel --workers='50%'
```

`--fully-parallel` enables the setting. To disable it for normal Starter runs, set `execution.fullyParallel: false` in the consumer config.

### Retry and Failure Management

| Property | Project setting and supported values | CLI override |
|---|---|---|
| `forbidOnly` | Boolean. Enabled on CI to reject accidental `test.only()` and `test.describe.only()`. Playwright defaults to `false`. | `--forbid-only` |
| `retries` | Non-negative integer. The project config sets `execution.localRetries` to `0` and `execution.ciRetries` to `2` retries after the initial attempt. | `--retries=2` |
| `failOnFlakyTests` | Boolean. The project uses the default `false`. Enable it to fail the native invocation if any test is flaky. The separate QA Cortex gate option `qualityGates.failOnFlaky` controls gate approval. | `--fail-on-flaky-tests` |
| `retryStrategy` | Optional. `'immediate'` (default) schedules retries as workers become available. `'isolated'` runs retries one at a time after the main run. | Set in the config |

A test that succeeds on its first attempt is **passed**, one that succeeds after an initial failure is **flaky**, and one that exhausts its attempts is **failed**. A test retry reruns the test. A retrying assertion keeps checking its condition within the current test attempt and uses its own timeout. Investigate flaky results even when the run exits successfully.

```powershell
npx playwright test --forbid-only --retries=2 --fail-on-flaky-tests
```

### Timeout Management

All timeout values are in milliseconds. Edit the test and assertion budgets under `execution` and the action and navigation budgets under `browser` in the project config.

| Property | Default | Budget and CLI override |
|---|---:|---|
| `timeout` | `30_000` | Each test attempt. Use `--timeout=45000`. Zero disables the limit. |
| `globalTimeout` | `0` | Entire run, including retries. Use `--global-timeout=300000`. Zero disables the limit. |
| `expect.timeout` | `5_000` | Each retrying assertion. Set in the config or on the matcher call. |
| `use.actionTimeout` | `10_000` | Individual actions such as clicks. Set in the config or on the action call. Zero disables the per-action limit. |
| `use.navigationTimeout` | `30_000` | Individual navigations such as `page.goto()`. Set in the config or on the navigation call. Zero disables the per-navigation limit. |

```powershell
npx playwright test --project=chromium --timeout=45000 --global-timeout=300000
npm run test:regression -- --project=firefox --timeout=45000 --retries=0
```

Use `test.setTimeout(45_000)` for one test and `test.describe.configure({ timeout: 45_000 })` for a suite. For one operation, use `expect(locator).toBeVisible({ timeout: 8_000 })`, `locator.click({ timeout: 3_000 })`, or `page.goto('/', { timeout: 10_000 })`. An explicit call timeout overrides that operation's default. The remaining test and global budgets can still cut the operation short. Raising the test timeout alone leaves the assertion and action budgets as configured.

Fixture setup and `beforeEach` normally share the test body's budget. After the test body, `afterEach` and fixture teardown share a separate budget of the same length. `beforeAll` and `afterAll` each have their own budget of that length and can use `test.setTimeout()` inside the hook. A fixture can declare a separate timeout in its options, for example `{ scope: 'worker', timeout: 60_000 }` for slow worker setup.

Use locator actionability, retrying assertions, and events armed before their triggering action. TC-08 gives its delayed-visibility assertion 10 seconds because the Lab reveals the confirmation after five seconds. Its text assertion uses the normal budget. TC-09 checks each shipment status with native retrying assertions. Shop order confirmation keeps its five-second assertion and submits the order once.

### Test Filtering Configuration

`grep` includes matches and `grepInvert` excludes matches. Named Smoke, Sanity, and Regression runs use a configuration filter for their suite tag. CLI file and title filters apply in addition to that restriction. All and direct Playwright runs have no suite tag restriction. Playwright searches the project name, file name, suite titles, test title and tags together. Use `--grep` (`-g`) and `--grep-invert` (`-G`) for a single run.

```powershell
npx playwright test --grep '@smoke\b' --list --reporter=list
npx playwright test --grep '@smoke\b|@sanity\b'
npx playwright test --grep '^(?=.*@smoke\b)(?=.*@regression\b)'
npx playwright test --grep-invert '@wip\b'
npx playwright test --grep '@regression\b' --grep-invert '@wip\b'
```

Quote regexes in PowerShell so pipes and other metacharacters reach Playwright. A regex array is OR. Use lookaheads when both tags must match. The word boundary keeps these examples from matching tags such as `@smoketest`.

```powershell
npm test -- --grep TC-01 --list
npm run test:regression -- automation/tests/lab --project=chromium --project=webkit --grep-invert TC-09 --list
```

Explicit CLI options take precedence over suite settings, then project defaults. Use repeated `--project=<name>` options to select multiple browsers and place file paths before a space-separated `--project` list. Suite commands retain their credential checks on execution. Use direct Playwright for a separate `--config`.

### Execution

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
npm run report:html
```

Select another environment for configuration inspection:

```powershell
$env:ENV = 'uat'
npx playwright test --list
Remove-Item Env:ENV -ErrorAction SilentlyContinue
```

The shipped QA and UAT keys resolve to the same demo applications. Discovery checks configuration loading and test selection.

### Reporting Configuration

The Starter uses List, runtime export, HTML, JUnit, JSON, and Allure reporters. GitHub Actions adds its annotation reporter. Metadata contains the framework name and resolved environment. Git commit and diff capture are disabled. See the [reporting guide](reporting.md) for paths and dashboard modes.

Native reporter examples include `['list', { printSteps: true }]` for detailed terminal output and `['blob', { outputDir: 'artifacts/reports/blob' }]` for merging shard results. Choose optional reporters in a separate native config. Replacing the Starter reporter list removes runtime export support unless that reporter is included.

Managed npm suite executions use a new directory under `artifacts/runs/` and reserve reporter and output paths. Use direct Playwright for custom `--reporter` and `--output` values. Discovery with `--list` uses the list reporter by default and creates no managed history. See [run selection and reporting](reporting.md#select-an-isolated-run).

### Artifact Management

The Starter retains attempt output under `artifacts/test-results`. Set the string modes in `evidence` to control screenshots, videos and traces. The defaults capture screenshots on failure and retain failed-attempt videos and traces. Native Playwright also supports richer option objects in a separate config, for example:

```ts
use: {
  screenshot: { mode: 'only-on-failure', fullPage: true },
  video: { mode: 'on-first-retry', size: { width: 1280, height: 720 } },
  trace: { mode: 'retain-on-failure', sources: false, attachments: false },
},
```

## Browser and application settings

### Browser Configuration

Local runs use `browser.headless` from `config/project.config.ts`. The starter sets it to `false` so you can watch the run. CI always uses headless mode. Use headed mode, Playwright UI, and the Inspector locally. `browserName` selects the engine (`chromium`, `firefox`, or `webkit`). The configured device descriptor selects the engine for each desktop project.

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

### Device Emulation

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
# After defining the optional project in a native config
npx playwright test --project='Mobile Chrome'
```

Playwright Test has no viewport or device CLI override. Select an enabled project with `--project`, or use `test.use()` to override settings for a file or suite.

### Regional Configuration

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

### Browser Appearance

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

### Network and Proxy Configuration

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

### Authentication and Session Management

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

### Browser Context Configuration

A browser runs the engine. A context is an isolated session inside that browser, and a page is a tab inside a context. Pages in the same context share session state. Playwright Test normally gives each test a fresh context.

| Property | Defaults and usage |
|---|---|
| `acceptDownloads` | Defaults to `true`. Wait for the download event before clicking, then use `download.saveAs(testInfo.outputPath(...))` to retain the file. Context-owned temporary downloads are removed on close. |
| `javaScriptEnabled` | Defaults to `true`. Disable it in a separate suite to verify static fallbacks and progressive enhancement. |
| `bypassCSP` | Defaults to `false`, so the app's Content Security Policy stays in effect. Bypassing it can hide broken policies and allow content that a production browser would block. |
| `contextOptions` | Takes native `BrowserContextOptions`. Prefer dedicated `use` properties, which the runner applies over overlapping context options. Use `strictSelectors` for legacy single-target selector calls. Locators already enforce strict matching for single-target actions. |
| `contextOptions.recordHar` | Set `path`, optional `mode` (`full` or `minimal`), `content` (`omit`, `embed`, or `attach`), and a string or regex `urlFilter`. The recording is saved when the context closes. |

The native context type also accepts the earlier device, region, appearance, network, storage and URL settings. Use the runner's `video` property for managed video. For an illustrative single-test HAR recording, set `contextOptions: { recordHar: { path: 'artifacts/reports/har/network.har', mode: 'minimal', content: 'omit' } }`. Assign unique output paths if recording across contexts. HAR metadata can still be sensitive when bodies are omitted.

### Application and Locator Configuration

The active `baseURL` comes from the selected environment. Use `page.goto('/')` to visit the origin root or `page.goto('./')` to open the configured QA Cortex Shop under `/shop/`. Playwright resolves relative URLs with the standard URL constructor. With a base of `https://example.com/app/`, `./checkout` resolves to `/app/checkout`. Without the trailing slash on `/app`, it resolves to `/checkout`. A leading slash always starts at the origin root.

Set `browser.testIdAttribute` in `config/project.config.ts` to match the attributes in your application. It defaults to `data-testid` when omitted. Existing explicit settings such as `data-test` still work. The supported Playwright version accepts a comma-separated list of attribute names for migrations.

```ts
// Add testIdAttribute: 'data-qa' to the existing browser settings.
await page.getByTestId('order-id').textContent(); // Matches data-qa="order-id".
```


### Global Setup and Teardown

The Starter registers `framework/reporting/runtime-data.setup.ts` as global setup. Native `globalSetup` and `globalTeardown` each accept a module path or an array of module paths resolved from the config directory. Each module exports a function that can receive the resolved Playwright config. Setup runs once before tests in the listed order. A setup function can return a cleanup callback, which runs during teardown in reverse setup order. Standalone teardown modules run afterward in their listed order.

Use this lifecycle for a run-wide availability check, test data or database preparation, external resource initialization, or cleanup. Throw on readiness failures and clean up partially created resources within setup if it fails before returning a callback. Teardown normally runs after failing tests. A forcibly terminated process may leave resources behind, so make cleanup safe to retry.

Prefer project dependencies when setup needs fixtures, retries, traces or report entries. Use test hooks for work tied to a file or suite, and fixtures for resources with a test or worker lifetime. There is no CLI flag to selectively disable global hooks. Use another config, for example `npx playwright test --config=playwright.local.config.ts`, if you have created one for a different lifecycle.

### Project Configuration and Dependencies

Projects inherit shared defaults and can override them. The Starter enables the three desktop projects. Mobile, tablet, branded, setup, authenticated and cleanup projects are native examples for a separate config.

| Project property | Purpose |
|---|---|
| `name`, `default` | Select projects by name. Projects normally run without an explicit filter. Set `default: false` to require explicit selection or a dependency relationship. |
| `testDir`, `testMatch`, `testIgnore`, `respectGitIgnore` | Set discovery per project. A setup project can match `*.setup.ts` while browser projects keep matching specs and tests. |
| `grep`, `grepInvert` | Include or exclude tagged suites such as smoke or regression. |
| `dependencies`, `teardown` | List the names of prerequisite projects and optionally name a cleanup project on the setup project. Independent prerequisites can run concurrently. A failed prerequisite blocks its dependents. Cleanup runs after dependents finish or are skipped. |
| `use`, `expect`, `retries`, `timeout`, `workers`, `fullyParallel`, `repeatEach` | Override browser, assertion, retry or scheduling settings. The overall worker cap still applies. |
| `outputDir`, `snapshotDir`, `snapshotPathTemplate`, `ignoreSnapshots`, `metadata` | Set per-project artifacts, baseline paths, snapshot behavior and report metadata. Keep metadata free of secrets. |

Projects can separate UI and API discovery, browsers and devices, roles with distinct session files, or smoke and regression runs. Authenticated projects should exclude login validation tests such as `@login`, which should start with empty state. Keep setup and cleanup separate from ordinary spec discovery.

```ts
projects: [
  { name: 'setup', testMatch: '**/*.setup.ts', teardown: 'cleanup' },
  {
    name: 'authenticated-chromium',
    dependencies: ['setup'],
    grepInvert: /@login\b/,
    use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/user.json' },
  },
  { name: 'cleanup', testMatch: '**/*.teardown.ts' },
],
```

```powershell
npx playwright test --project=chromium
# After implementing and enabling the example chain
npx playwright test --project=authenticated-chromium
npx playwright test --project=authenticated-chromium --no-deps
```

`--no-deps` skips dependencies and their teardown projects. Use it only when the required state is already prepared.

### Web Server Configuration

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

### Snapshot and Visual Testing Configuration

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

### Advanced Runner Configuration

| Option | Purpose and defaults |
|---|---|
| `shard` | Select a 1-based slice with `current` and `total`. Defaults to no sharding. Shards split selection across separate runs. Workers control concurrency within each shard. Full parallelism allows test-level distribution, while files typically stay together when it is off. Dependencies may run in each shard. |
| `reportSlowTests` | Reports slow files. Playwright defaults to five files and a 300,000 ms threshold. `max: 0` removes the count limit and `null` disables the feature. The terminal reporter only includes files whose tests ran in a single worker. |
| `build.external` | Glob array for files Playwright should skip transpiling, such as prebuilt vendor bundles. Unset by default. |
| `tsconfig` | Select one TS config for test imports. By default Playwright resolves the nearest config for each imported file. This option does not control loading the Playwright config itself and does not enable static type checking. |
| `name`, `tag` | Root `name` supplies a fallback for unnamed projects. Project names take precedence. Root `tag` accepts one `@` tag or an array for run labels. See [optional test tagging](coding-standards.md#optional-test-tagging). |
| `metadata`, `captureGitInfo` | See the [reporting guide](reporting.md) for reporter metadata and commit and diff capture. Keep capture off unless the report audience can see repository data. |

```powershell
npx playwright test --shard=1/4 --tsconfig=tsconfig.json
# Merge ZIPs previously collected from isolated Blob reporter runs.
npx playwright merge-reports --config=playwright.config.ts artifacts/reports/blob
```

Use a separate Blob output location per shard, then collect the ZIPs before merging. A new Blob run can clear its output directory. Slow reporting measures files and does not change execution timeouts.

### Configuration Index and Coverage

All rows describe the installed Playwright 1.65.1 public configuration. Properties grouped in one row share a level and usage.

| Property | Configuration level | Native support | Starter behaviour | Original topic | Remarks |
|---|---|---|---|---|---|
| Environment selection | Node config loader | Project logic | Enabled | 01 Environment | Resolves a configured non-production target and supplies `use.baseURL`. |
| `testDir`, `testMatch`, `respectGitIgnore`; `testIgnore` | Root/project | Yes | First three enabled; ignore optional | 02 Discovery | Project overrides support dedicated suites. |
| `repeatEach`, `quiet`, `maxFailures` | Root; `repeatEach` also project | Yes | Native defaults | 03 Execution | Repeat once, normal stdio, unlimited failures. |
| `fullyParallel`, `workers` | Root/project | Yes | Enabled | 04 Parallel Execution | Two for direct runs. Suite commands select one or two. |
| `forbidOnly`, `retries`, `failOnFlakyTests`, `retryStrategy` | Root; `retries` also project | Yes | Retries and focused-test checks configured; other settings use defaults | 05 Retry and Failure | Immediate strategy remains the default. |
| `timeout`, `globalTimeout`, `expect.timeout`, `actionTimeout`, `navigationTimeout` | Root/project test and expect; root global; use action and navigation | Yes | Global budget uses the native default | 06 Timeout Management | Separate budgets. |
| `grep`, `grepInvert` | Root/project | Yes | Suite tag filter active for Smoke, Sanity and Regression | 07 Filtering | CLI filters narrow the configured suite. |
| `reporter`, `metadata`, `captureGitInfo` | Root; metadata also project | Yes | List, runtime export, HTML, JUnit, JSON and Allure active; GitHub conditional; metadata enabled; Git capture off | 08 Reporting | Reporter tuples take reporter-specific options. |
| `outputDir`, `preserveOutput`, `screenshot`, `video`, `trace` | Root/project output; root retention; use recording | Yes | Configured | 09 Artifact Management | Scope and retention are independent. |
| `headless`, `browserName`, `channel`, `launchOptions`, `connectOptions` | Use | Yes | Headless and project engine selection active; other options optional | 10 Browser Configuration | Runner connection type differs from runtime connection options. |
| `viewport`, `screen`, `deviceScaleFactor`, `isMobile`, `hasTouch`, `userAgent` | Use | Yes | Descriptor defaults active; explicit overrides optional | 11 Device Emulation | Firefox does not support enabled `isMobile`. |
| `locale`, `timezoneId`, `geolocation`, `permissions` | Use | Yes | Optional | 12 Regional Configuration | Grant only required permissions. |
| `colorScheme`, `contrast`, `reducedMotion`, `forcedColors` | Use | Yes | Optional | 13 Browser Appearance | Browser media preferences. |
| `proxy`, `offline`, `extraHTTPHeaders`, `ignoreHTTPSErrors`, `clientCertificates`, `serviceWorkers` | Use | Yes | Optional | 14 Network and Proxy | TLS validation remains on. |
| `storageState`, `httpCredentials` | Use | Yes | Optional | 15 Authentication and Session | Saved state can contain credentials. |
| `acceptDownloads`, `javaScriptEnabled`, `bypassCSP`, `contextOptions` | Use | Yes | Optional | 16 Browser Context | Dedicated runner properties take precedence. |
| `baseURL`, `testIdAttribute` | Use | Yes | Enabled | 17 Application and Locator | Configured environment URL and `data-testid` default. |
| `globalSetup`, `globalTeardown` | Root | Yes | Runtime export setup active; standalone teardown optional | 18 Global Setup and Teardown | Single module or array. |
| `projects`, `use`, `name`, `default`, `dependencies`, `teardown` | Root projects; root/project use and name; other keys project | Yes | Three desktop projects active; optional dependencies | 19 Project Configuration and Dependencies | See Project Configuration and Dependencies above. |
| `webServer` | Root | Yes | Optional | 20 Web Server | One server or array in 1.65.1. |
| `snapshotDir`, `snapshotPathTemplate`, `ignoreSnapshots`, `updateSnapshots`, `updateSourceMethod`, visual `expect` options | Root/project paths, ignore and expect; root update controls | Yes | Optional | 21 Snapshot and Visual Testing | See the visual testing examples. |
| `shard`, `reportSlowTests`, `tsconfig`, `build.external`, root `name`, root `tag` | Root | Yes | Optional | 22 Advanced Runner | Use Blob reports for merging shards. |

Native options such as root `tag`, `snapshotDir`, assertion-specific paths, and `expect.toPass` options belong in a native Playwright config. Runtime-only options such as `BrowserType.connect().slowMo`, per-call assertion options, and browser launch `tracesDir` belong at their respective API levels.

## Project settings

Edit [`config/project.config.ts`](../config/project.config.ts) to adapt the dashboard and target URLs to another project. Keep credentials and runtime overrides such as `ENV` in the shell or `.env`.

| Setting | Purpose |
| --- | --- |
| `name` | Project name used in report and dashboard titles |
| `brand`, `brandMark` | Dashboard brand label and short mark |
| `titleLines`, `description` | Dashboard heading and introduction |
| `homeUrl`, `repositoryUrl`, `actionsUrl`, `links` | Optional HTTPS dashboard destinations without embedded credentials, query strings, or fragments. Missing or invalid destinations are omitted. |
| `repository` | Optional GitHub owner/repository slug used for hosted provenance and run links |
| `previewPath` | Project-relative loopback prefix, such as `/my-project/` |
| `defaultEnvironment`, `environments` | Default selector and target URLs for both applications |
| `publication` | Optional, explicit repository and environment binding and reviewed policy module path under `automation/` |
| `execution` | Browser selection, full parallelism, suite workers, default workers, timeouts, and local and CI retries |
| `browser` | Headless mode, test ID attribute, action timeout, and navigation timeout |
| `evidence` | Native string modes for screenshots, videos, and traces |

Browser device mappings, artifact paths, and reporter defaults live in [framework defaults](../framework/configuration/defaults.ts). A new application can use local and internal reports with no publication policy. Update the project repository identity separately from the trusted publication repository. Enable public publishing only after supplying and reviewing a policy for that repository. The framework validates path containment and hosted provenance and retains its mandatory content checks. Node loads the typed config directly under the version pinned in `.nvmrc`.

Set `repositoryUrl` and `actionsUrl` explicitly to show those Quick Links. The separate optional `repository` owner/repository slug is used for hosted provenance and must match the approved publication repository when publishing. Local workspaces can omit the slug and all dashboard destinations. Keep fixture-only application URLs in the environment profile. The dashboard validates link syntax without checking endpoint reachability.

Suite commands and direct Playwright runs validate the configuration before test discovery. Fix the reported properties in `config/project.config.ts` and run your command again. Environment profiles are numbered in file order in error messages. The validator reports expected types and allowed keys while withholding supplied values and unknown key names. Application URLs must use HTTP or HTTPS without embedded credentials. If you set `publication`, point it at an existing policy file under `automation/`.
