# Reporting and artifact management

[Back to the README](../README.md)

## Reporting Configuration

List, Playwright HTML, JUnit, JSON and Allure are enabled. When `GITHUB_ACTIONS=true`, the GitHub reporter also emits workflow annotations. The Playwright HTML report opens only on request. Use `--list --reporter=list` to inspect discovery. A `--reporter` override replaces the entire configured list, so `--reporter=line` omits Playwright HTML, JSON, Allure, and the runtime data reporter. Keep the configured reporters when running tests that stage runtime data.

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
| `perfetto` | Test and worker timeline. Set `outputFile` under `artifacts/reports/perfetto`. A `.gz` suffix enables compression. |
| `coverage` | Installed runtime supports it even though 1.65.1 omits it from the typed built-in list. It aggregates Istanbul data from retained coverage-enabled traces and writes to the configured `outputDir`. Plain test runs collect no coverage. |

```powershell
npx playwright test --list --project=chromium --reporter=list
npx playwright show-report artifacts/reports/playwright
# Collect shard ZIPs in artifacts/reports/blob and enable HTML in the config before merging.
npx playwright merge-reports --config=playwright.config.ts artifacts/reports/blob
```

A custom reporter can be supplied as a module name or a relative path in the reporter tuple, with an optional options object. Top-level `metadata` records the framework name and selected environment. Keep credentials and tokens out of metadata. `captureGitInfo.commit` and `captureGitInfo.diff` control commit and diff capture independently and are both disabled here. Only enable capture if the report audience may see that repository information.

Managed runs and quality gates separately save the execution's commit and whether the working tree had uncommitted changes. The dashboard shows the abbreviated commit from that saved metadata, including in a gate's stage dashboards. A local checkout needs Git, a valid `HEAD`, and a repository root matching the project folder. Hosted runs use the validated GitHub Actions SHA. ZIP downloads, repositories without commits, and older local executions without saved commit data show **Unavailable**. Rebuilding a dashboard preserves the original metadata.

## Allure Reporting Setup

Allure is enabled with `allure-playwright` 3.15.0. The `allure-commandline` 2.46.2 CLI requires Java 8 or later for generating and opening reports. Set `JAVA_HOME` to the Java installation or make `java` available on `PATH`. Verify with `java -version` and `npx allure --version`.

`npm run test:fresh` runs `execution.defaultSuite` in a new isolated directory and preserves earlier managed reports, evidence, and runtime exports. The bundled starter defaults to All. Consumers can configure a different default suite. Other npm suite commands also isolate each execution by default. Direct Playwright, UI mode, and Inspector can update shared native reports and append raw Allure results.

```powershell
npm run test:fresh
npm run report:html
npm run report:allure:generate
npm run report:allure:open
# Discover All without running browser tests.
npm run test:all -- --list --reporter=list
```

Allure generation reads raw results from the selected execution. The combined `report:allure` command opens its HTML only after successful generation and keeps the same selection throughout.

Allure generates a unique report under the selected execution or gate stage's `reports/allure-generations/` directory. After the CLI exits successfully, QA Cortex validates the report and writes a completion record bound to that execution and report contents. Publication does not rename or replace the report directory. Opening Allure or building a dashboard selects the latest valid completed generation, with support for older `reports/allure/` reports. A failed or interrupted attempt leaves earlier completed reports available.

If generation fails, check the diagnostic for the operation and location. Verify Java, free space and read/write access to the selected execution. To recover an archived run without rerunning tests, run `npm run report:allure:generate -- --run=<run-id>`, then `npm run dashboard -- --run=<run-id>`. The command reads that run's raw results. Retained staging directories from earlier versions are preserved and are not adopted automatically.

Completed and incomplete generations are retained on disk. QA Cortex does not prune them automatically. Archive the execution and its reports before removing evidence you need to keep. Use the existing explicit `npm run reports:clean -- --run=<run-id>` only when you intend to remove that execution's reports and other cleanable artifacts. An already built dashboard can still be previewed while its report writer is active. Reopen it when the writer finishes to include the latest completed generation.

In CI, run tests and Allure generation as separate steps. Run generation after a test failure when raw result files exist and preserve the test step's failure status. A cancelled run or an early startup error may leave no report to generate. Allure uses `detail: false` to omit automatic Playwright action and hook detail while preserving native `test.step()` stages. With `suiteTitle: true`, it includes the spec file in the suite hierarchy.

## Artifact Management

Run `npm run test:failed` before cleaning its source if you want to rerun failures. Cleanup removes the selected run's `test-results/.last-run.json` with its evidence.

`outputDir` points to `artifacts/test-results`. Playwright clears it at the start of a run and creates separate directories for test attempts as needed. `preserveOutput` is `always` by default here. Use `failures-only` to keep failed-attempt directories or `never` to discard them. Use `--output artifacts/another-run` to select a different directory.

| Artifact | Supported modes and behavior |
|---|---|
| Screenshot | `off` disables it, `on` saves one for every attempt, `only-on-failure` saves one for each failed attempt, and `on-first-failure` saves only when the initial attempt fails. Project setting is `only-on-failure`. |
| Video and trace | `off` disables recording, `on` records and keeps all attempts, and `retain-on-failure` records all attempts and keeps failed ones. |
| Video and trace with retries | `on-first-retry` keeps the first retry even if it passes, `on-all-retries` keeps every retry, `retain-on-first-failure` keeps only a failed initial attempt, and `retain-on-failure-and-retries` keeps failed attempts and all retries. |

Video and trace both use `retain-on-failure`. A video object can set `size` with width and height, and `fps`. For screenshots, `fullPage` captures the entire scrollable page and `omitBackground` allows a transparent PNG background. For traces, `snapshots` can be a boolean or an object with `dom`, `aria` and `screen` switches. The `screenshots`, `sources` and `attachments` switches control additional recorded content. The trace default in this project is `retain-on-failure`, so a failed initial attempt leaves a trace even with zero retries. With `on-first-retry`, a run with zero retries leaves no trace. The installed version still accepts the deprecated `retry-with-trace` and `retry-with-video` aliases. Use `on-first-retry` in new configuration.

```powershell
npx playwright test --project=chromium --retries=1 --trace=on-first-retry
$trace = Get-ChildItem artifacts/test-results -Filter trace.zip -Recurse | Select-Object -First 1
if ($trace) { npx playwright show-trace $trace.FullName }
```

Screenshots and videos can reveal entered credentials or personal data. Traces and reports can also contain DOM snapshots, network details, source snippets, logs and attachments. Use test data, keep access restricted, review artifacts before sharing, and delete expired copies according to your retention policy. Ignoring `artifacts/` keeps generated output out of normal source control workflows.

## Report Directory Structure

```text
artifacts/
├── reports/
│   ├── playwright/
│   ├── allure/
│   ├── junit/results.xml
│   ├── json/results.json
│   └── runtime-diagnostics.json     # CI diagnostic status, when requested
├── test-results/                    # Per-attempt invoices and failure evidence
├── allure-results/
├── runtime-exports/                 # Historical business outputs
└── dashboard/{local,internal,public}/
```

Directories are created when their output is generated. Keep report destinations separate from `test-results` so Playwright's artifact cleanup cannot remove them.

## GitHub Actions artifacts

The [manual CI workflow](github-actions.md) generates Playwright and Allure reports. It uploads raw HTML, Allure results, JUnit, JSON, and per-test artifacts for 14 days only when private diagnostics are enabled in a private repository. Public runs use the aggregate summary and the separate Pages validation policy. Eligible hosted executions can include interactive Pages reports when their inputs are approved and each report passes content validation. Raw artifacts remain restricted.

## Public report policy

QA Cortex Shop is a public automation practice application that uses demo accounts, simulated payments, and sample order data. Publicly accessible reports must contain only approved demo information. The fact that the target application is public does not make captured login values, sessions, or order and network details suitable for publication.

The [Pages dashboard](github-pages.md) publishes a separate summary containing approved fields such as browser, outcome, counts, and duration. Hosted authorization applies before approval of specific evidence. A local run, selection of QA, or a manually supplied `PUBLIC_DEMO_APPROVED` flag does not authorize Public publication. Validated demo copies of the interactive Playwright and Allure reports can accompany the summary. Keep original reports, raw JUnit and JSON, logs, traces, screenshots, videos, error-context Markdown, and unapproved attachments in restricted storage. Local and Internal previews can expose private evidence to their viewers. Public bundles exclude private history and flaky analytics. Approved simulator invoices can appear inside the reviewed report copies. Review the complete publishable bundle, including embedded data and linked files. GitHub Actions log masking does not sanitize generated artifacts, and signed-in users with read access to a public repository can download its Actions artifacts.

### Public content scanning limits

Public content checks are a heuristic safety net, not comprehensive detection of personal information. Phone-number scanning currently recognizes UK formats only, such as `+44` and `07` numbers. Phone numbers in other national formats, names, postal addresses and other personal data may not be detected.

Consumer publication policies, input approval and per-report approval remain the authoritative controls. Review native Playwright and Allure reports before approving their publication, especially when tests handle data from outside the UK. Do not rely on the scanner to remove personal information from published output.

### Public Allure identifier limitation

Legitimate hexadecimal identifiers generated by Allure can occasionally match the existing phone-pattern detector. If that happens, the fail-closed Public exporter may withhold the Allure report. This Public security check does not affect Local or Internal reports.

The validation fixture now uses deterministic identifiers. The production false-positive risk remains unresolved, and production scanning still applies in full to identifiers. Trusted generation and identifier provenance verification are deferred for separate design and approval.

## Select an isolated run

Run a suite such as `npm run test:smoke`. The command prints a run ID. Find its `summary.json`, `reports/`, `allure-results/`, `test-results/`, `runtime-exports/`, and generated `dashboard/` under `artifacts/runs/<run-id>/` as each becomes available. `artifacts/runs/latest.json` points to the latest completed managed run, including runs with test failures. Interrupted executions and discovery do not advance it.

Replace the example value below with the printed ID. Omit `--run` to use the latest completed managed run. When no managed run exists, the commands use legacy artifacts. An invalid explicit ID, a missing pointer with managed history, or a cleaned report produces an error.

If an outcome or terminal summary cannot be saved, the command fails and leaves the previous latest selection alone. Keep the run directory for investigation. Temporary siblings are never evidence of completion.

If the terminal summary was saved but the pointer update failed, the command prints the exact `--run` argument for that completed run. Use it to open the reports below. A previous valid pointer can still select an older run. A lock release error can also occur after the new pointer was written. Check the selected ID before relying on the default.

For an unreadable or mismatched pointer, first stop all suite writers and verify the intended run by explicit ID. Preserve the invalid `artifacts/runs/latest.json` outside the runs directory for investigation. Once the invalid pointer has been set aside and no writer holds the lock, the next completed managed execution can establish a new default. Never copy a temporary summary or infer hosted approval from local history.

```powershell
$run = 'run-20261203T143000123Z-0123456789abcdef0123456789abcdef'
npm run report:html -- "--run=$run"
npm run report:allure -- "--run=$run"
npm run report:allure:generate -- "--run=$run"
npm run report:allure:open -- "--run=$run"
node framework/dashboard/build-dashboard.mjs "--run=$run"
node framework/dashboard/preview-dashboard.mjs "--run=$run"
npm run dashboard -- "--run=$run"
npm run test:failed -- "--run=$run"
npm run reports:clean -- "--run=$run"
```

`npm run dashboard -- "--run=$run"` rebuilds and opens that run's local dashboard. `node framework/dashboard/preview-dashboard.mjs` serves an existing dashboard without rebuilding it or opening a browser. For a gate, use `--gate=<gate-id>` or the gate ID on its own with either command. Run and gate selections cannot be combined, and each option can be given once. Unknown, malformed, running and unfinalised executions are refused with one message and exit code `1`. See [dashboard troubleshooting](troubleshooting.md#a-dashboard-is-missing-or-was-not-generated).

A legacy JSON report path, such as `node framework/dashboard/build-dashboard.mjs artifacts/reports/json/results.json`, still builds the shared legacy dashboard. The file must exist. A gate ID is never treated as a report path.

Environment profiles can define an optional `label` alongside `baseURL`, for example `sit: { label: 'System Integration (SIT)', baseURL: 'https://sit.example.invalid/' }`. Dashboard labels use the value saved with the execution. The `ENV` selector still uses the profile key. Older runs display their recorded selector when no label was saved.

Managed reruns pass the selected run's validated Playwright failure IDs to native `--last-failed` in a new directory. The recorded suite, environment, application, browser selection, and repeat count apply. The launcher checks that the suite filter and application mappings still match the source metadata. If the source predates this check, the configuration is incompatible, or test identities changed, run the intended suite again to create fresh failure state.

When no managed run is selected and only the legacy shared failure state is available, `npm run test:failed` uses `execution.defaultSuite` and the current environment. If that scope excludes the recorded failures, select the original scope with native Playwright or create a managed run for the intended suite. For runs created directly with a custom output or failure-state path, use native Playwright and specify that path again.

Cleanup removes the selected completed run's reports, raw Allure results, evidence, and dashboards. Its summary, runtime exports, and other runs remain available. The latest pointer still identifies the cleaned run, so select another run explicitly to open older reports. Active and interrupted runs are excluded from cleanup.

### Private dashboard recovery

If a local build fails, close open files in the affected dashboard and retry using the saved execution ID. Replace the example ID with the one printed by the launcher. These commands use existing reports without rerunning browser tests.

```powershell
$run = 'run-20261203T143000123Z-0123456789abcdef0123456789abcdef'
node framework/dashboard/build-dashboard.mjs "--run=$run"
node framework/dashboard/preview-dashboard.mjs "--run=$run"
```

For Quick and Release use [local gate recovery](quality-gates.md#recover-a-local-quick-or-release-dashboard). The builder prepares a separate private tree before replacing the previous dashboard. An interrupted swap or a cleanup failure can leave a `.build-*` directory under the execution's `dashboard/` folder. Keep it private. Rebuild from the execution's original reports. No archive deletion or manual promotion is required.

Report commands wait for no lock. If an active PID is reported, let the command finish or stop it, then retry. A report lock with a recognized owner on the same host is recovered automatically when the OS confirms that PID no longer exists. Use the same local workspace and process environment for concurrent commands.

If ownership cannot be verified, confirm that every report process using the workspace has exited, including any Playwright and Allure children on any host sharing it. Only after confirming the lock is abandoned, remove the affected `.report-lock` directory under `artifacts/runs/<run-id>/` for a managed run, `artifacts/quality-gates/<gate-id>/` for a gate or `artifacts/` for legacy reports. This also covers older, empty locks. Leave the lock in place if ownership is uncertain. An interrupted Allure generator can leave an incomplete generation or, in earlier versions, a sibling `.allure-staging-*` directory. Keep the partial evidence for diagnosis. A directory without a valid completion record is ignored by readers.

Runtime JSON is listed in Runtime Data Exports. Execution artifacts groups technical evidence separately from business documents, with category counts and a reset control. PDF documents support View and Download. CSV, DOCX and XLSX business documents are download-only. Private attachment Details use saved Playwright attachment paths and attempt metadata, including both attempt and final logical outcomes when confirmed. A file a test saved and then attached by path, such as a downloaded invoice, uses the attempt of its recorded attachment copy only when that copy is in the same attempt folder and has identical content. Ambiguous attribution is unavailable.

In Local and Internal dashboards, Playwright `error-context.md` attachments appear as **Error context** under **Reports and diagnostics**. View displays the Markdown as text, and Download preserves the original filename and content. Details show the original path and saved test or retry information when available. Generated evidence links may use shorter paths on Windows. Public dashboards omit this private evidence.

A private dashboard built for the first time is written directly to `dashboard/<mode>`. Its `index.html` is written last, and until it exists the dashboard is reported as not generated. A failed first build removes its partial folder, and the next build removes one left by an interrupted build. No folder is renamed, so a program holding one of the new files open cannot block it. A rebuild keeps the existing dashboard visible: it is built in a `.build-*` staging folder beside `dashboard/<mode>` and replaces the live dashboard only when complete. On Windows, a replacement briefly blocked by an open file, an indexer or antivirus scanning is retried for up to about four seconds. If the replacement and its rollback both fail, the previous dashboard is kept in the staging folder's `prior` directory and the next build restores it. Later builds remove staging folders only when the builder that created them has exited and a valid dashboard is live. Folders that may be in use, that come from an earlier version or that contain anything unexpected are kept and reported. When no build is running, move a kept `prior` folder back to `dashboard/<mode>` if the dashboard is missing, then delete the staging folder.

Dashboard preview holds no report lock. By default it binds to the first available loopback port from 8000 through 8010 and prints the URL it serves. When `DASHBOARD_PORT` is set, the preview uses that port exclusively. If the permitted ports are occupied, set `DASHBOARD_PORT` to a free port and rerun the preview. The generated dashboard stays on disk. For filesystem permission errors, check access to the selected artifact path. The separate `artifacts/runs/.latest-lock` pointer lock waits for approximately five seconds. The lock records its owner process. A lock whose owner on the same host has exited is recovered automatically. A lock held by a running process, by a process on another host or container, or with no recorded owner, as left by version 1.2.0 or earlier, is never removed automatically. The error names which applies. Before removing such a lock manually, confirm that every suite process using the workspace, on any host, has stopped. Then remove the `.latest-lock` directory and its contents. An explicitly selected completed run remains readable while pointer updates are blocked.

Direct Playwright, `npm run test:ui`, and `npm run test:debug` retain native behavior and legacy artifact paths. Native `--output` and reporter overrides are available on those paths. Managed runs use the framework's output paths and reporters and reject conflicting overrides. Direct and managed `--list` use the list reporter by default. Explicit native reporter overrides can write their own output. Stop direct native executions before cleaning legacy artifacts because they run outside the framework's lock.

## Execution History

In **Execution Overview**, Passed includes clean passes and tests that passed on retry. The distribution counts clean passed, flaky, failed and skipped exactly once per logical instance. Overall pass rate divides clean passed plus flaky by clean passed plus flaky plus failed. Clean pass rate, flaky rate and failure rate use that same denominator. Skips are excluded, and rates are unavailable when the denominator is zero or evidence is incomplete. Flaky rate is analytical information. **Additional retries** counts attempts beyond the initial attempt. Expand Passed to inspect clean passes and flaky tests, or use Flaky for retry-only results. Attempt attribution and exact native Playwright links depend on the retained source evidence.

The private loopback preview provides three primary areas. **Execution Overview** opens the latest completed independent dashboard. **Execution History** opens independent trends and flaky tests. **Quality Gates** opens the latest validated gate by its recorded completion time and offers **Gate Overview**, **Gate History**, and **Flaky Insights**. Use a Gate History row to open an earlier saved gate. A stage dashboard’s **Gate Overview** and **Back to gate overview** links return to the originating gate.

Explicit run and gate preview commands still open the selected saved dashboard. An Internal preview exposes only the explicitly authorised execution. Other primary areas show an unavailable state or an empty dataset when their executions are outside that scope. Public reports do not include this navigation.

Start the loopback preview from the project root and open the URL it prints. **Execution Overview** opens first. Select **Execution History** to query retained execution summaries and results. Set `$run` to a completed independent run ID or `$gate` to a Quality Gate run ID with a saved dashboard.

```powershell
$env:REPORT_MODE = 'local'
node framework/dashboard/preview-dashboard.mjs "--run=$run"
# Or preview a saved gate in a separate invocation
node framework/dashboard/preview-dashboard.mjs "$gate"
```

### How execution comparisons work

Open **Execution Trends**. One eligible execution can supply a single chart point and series totals. A connected trend needs at least two eligible executions in the same uninterrupted series within the selected range. The execution table can show rows even when no execution qualifies for a series.

- **Independent Runs** group by suite, environment, application selection, and exact browser set. QA and UAT form separate groups, even when their URLs match. A Shop-only run and a combined run form separate groups. Chromium alone and Chromium plus Firefox form separate groups. Browser order is immaterial.
- **Quality Gates** group by strategy, environment, ordered suite sequence, and the recorded flaky and skipped-test policy. Quick and Release are separate groups. Changing a gate's stages or their order makes a separate group even if the strategy name stays the same.
- **Filters and ranges.** Independent filters match the recorded suite, environment, application, and exact browser set. **All applications** selects combined runs. Gate filters match strategy and environment. Options come from retained summaries visible to the preview. **Last 5**, **Last 10**, **Last 30**, and **All executions** apply to matching records by newest completion before series are built, so recent rows with unavailable metrics or excluded scope can leave fewer comparable points in view. Charts display time from left to right.

#### Eligibility and coverage

An independent execution needs a retained summary that records a completed managed suite run with a passed or failed outcome. It also needs matching, reconciled Playwright JSON with verified suite coverage, a known browser set and test population, known worker, retry and repetition settings, and recorded framework and configuration schema versions. For local runs, pass Playwright's `--forbid-only` guard so the report can verify that focused tests could not narrow the suite. Coverage also depends on the reported project selection and consistency with recorded browsers and repeats. When an otherwise eligible run lacks proof of the guard, History explains that Playwright did not verify that focused tests were forbidden and names the command for that run's suite and application, such as `npm run test:suite -- regression --forbid-only`. Keep the same environment, application and browser selection across runs. Existing unguarded runs retain their outcomes and remain outside the comparison series.

A narrowed execution, such as one run with `--grep`, can have valid counts and saved reports while remaining outside the full-suite comparison. The same applies to unknown execution scope and **Failed-test rerun** rows. Discovery creates no history row. A missing or invalid summary can keep an execution out of history entirely.

The execution table shows each row's eligibility and the reason available in its recorded metadata. An eligible point can appear on its own when the selected range contains too little compatible history for a line. A gap indicates unavailable evidence or an ineligible execution in the selected group. Flaky Tests also reports when the current filter has incomplete or unavailable flaky evidence for an otherwise eligible execution.

Gate coverage reconciles each stage's outcomes against both its planned count and its saved discovery fingerprint. A report with the same count and different test identities is rejected as comparison evidence. Saved counts remain visible in the stage details. Legacy stages without a discovery fingerprint can still show counts and other available metrics. They cannot verify population coverage or contribute to a gate comparison series. A blocked gate can retain metrics for stages it reached. It can qualify for comparison if all stages have complete, verified evidence and the other eligibility checks pass. Saved counts can still appear when native JSON is removed, while population verification and comparison remain unavailable.

Within a group, a change in recorded test population, runner settings, repeat count, framework version, schema version, or selection fingerprint starts a new series. Runner settings include each selected project's timeout. Older reports without a recorded timeout can still compare with otherwise compatible reports that also lack it. A known timeout starts a separate series from missing timeout metadata. A grouped execution with unavailable comparison evidence creates a break. Rows excluded from the group, such as failed-test reruns, do not break the suite's series.

Execution Trends and Flaky Tests apply the same check for contradictions between a saved independent outcome and native results. An execution can legitimately fail after its tests pass, for example during runtime export. When there is recorded evidence of that post-test failure, the native test outcomes remain usable and the overall execution still shows as failed.

#### Try a comparison

From the repository root, run the following command twice with the same `ENV`, project configuration, and test files. Build and open a Local preview using the [walkthrough](execution-walkthrough.md#3-open-the-reports-and-dashboard), then open **Execution History → Independent Runs** and select Smoke, the environment you used, Lab, and Chromium.

```sh
npm run test:smoke -- --app=lab --project=chromium --forbid-only
```

| Example | What appears in history |
| --- | --- |
| Two complete runs of the example with matching recorded settings and population | Two points in one series, connected in the trend chart. |
| One QA run and one UAT run, or the same suite run with different browser sets | Separate comparison groups. |
| The same suite and selection before and after a test is added or renamed | Separate series within the group. |
| The same run narrowed with `--grep TC-01`, even if that matches every current Smoke test | A filtered row outside the comparable series. |
| A run whose Playwright JSON was cleaned, followed by a compatible run | The retained row can show its execution metadata. Missing comparison evidence separates the series. |
| A Release Gate blocked in Sanity before Regression runs | Available stage metrics remain visible. The gate does not contribute a complete comparison point. |

#### Read unavailable metrics and application breakdowns

History shows overall and clean pass-rate trends on the same scale. Each series average is the arithmetic mean of its per-execution rates. Latest rates refer to the selected eligible series. When a newer matching execution lacks comparison metrics, History calls that out separately. If the chart reports no eligible executions for the metric, widen the range or check the table for excluded scope, unverified coverage, missing results, or incomplete stages. Confirmed zero values have a mark at the baseline. Unavailable values appear as gaps.

Independent duration is wall-clock time from managed run start to completion. Gates use their recorded wall-clock duration and show separate timings for executed stages. A row can retain its duration and outcome while test counts, pass rate, or a saved dashboard link are unavailable. The dashboard link requires the saved dashboard files. Test metrics require validated evidence and can be partial, unavailable, or invalid if reports are incomplete, cleaned, missing, or do not match the execution.

In the **Execution Trends** table, expand **Application breakdown** on a combined independent run to see counts by application and any unassigned outcomes. The breakdown uses the saved mapping and reconciled outcomes for that execution. A named application filter in this table still matches runs recorded with that application selected. In **Flaky Tests**, a named application filter can also include matching tests within combined runs. Older runs without a saved mapping, or runs without complete result evidence, can retain overall results while their combined breakdown stays unavailable. Gate history continues to filter by strategy and environment.

Saved reports and same-mode dashboard links remain accessible after suites, environments, applications or gates are renamed or removed. Following a link opens the saved files. The preview does not regenerate them. When an older managed run has no recorded application mapping, the overview shows application ownership as **Unavailable**. A historical dashboard grants no rerun eligibility. Reruns still require the recorded selectors and compatible selection in current configuration.

The Local loopback preview can query retained runs and gates and open saved Local dashboards. A static Local or downloaded Internal bundle can display its saved overview and included files. History and flaky analytics require the Node preview and the underlying private summaries and native results in their expected run or gate directories. The dashboard bundle alone does not provide those inputs.

An Internal preview also requires explicit selection of the authorized execution. Set `REPORT_MODE=internal` and start `node framework/dashboard/preview-dashboard.mjs "--run=$run"` for an independent run, or `node framework/dashboard/preview-dashboard.mjs "$gate"` for a gate, using the saved IDs. Internal history and flaky analytics are scoped to that selection. An independent preview running in GitHub Actions must additionally match the hosted execution and attempt. Public dashboards and Public previews exclude both analytics views. Hosted runners have separate workspaces, so Local cross-workflow trends require separately retaining and restoring the relevant private artifacts. Historical gate records remain available even when the current project defines no gates.

Historical results show average wall-clock duration for the selected eligible series and the number of valid recorded durations used. Missing or invalid durations are omitted. In **Quality Gates → Gate History**, use Recorded policy to filter by Tolerant, Strict or unavailable evidence. Approval rate divides passed gates by eligible passed plus blocked gates in the selected series. Interrupted and comparison-unavailable gates are reported separately. An empty denominator shows Unavailable. The approval chart shows each eligible gate at 100% for Passed or 0% for Blocked. A strict gate can block at 100% overall test pass rate. Different recorded flaky-test or skip policies remain in separate comparison groups.

Click a chart marker, or focus it and press Enter or Space, to open the recorded chart details. **Open dashboard** leads to that execution or parent gate when its saved dashboard is available in the current reporting context. The Flaky Insights comparison selector defaults to the newest series with a finite eligible point. An explicit selection is retained while the filtered series still contains eligible executions from that selection. The evidence totals continue to describe the filtered population.

### Flaky Tests

Open **Execution History → Flaky Tests** in the loopback preview. **Execution Trends** opens by default. Both views share selections, so you can switch views without losing the current suite, environment, application, browser, or range. Execution Trends matches exact execution selections. Flaky Tests can narrow individual browser or application instances within a combined run. Gate history uses its own strategy and environment filters. Rebuild a saved Local or Internal dashboard to include the new view. Static copies can display the saved overview, while the history views require the live preview. Public dashboards and the Public preview exclude flaky analytics.

Summary cards show unique flaky tests, flaky occurrences, eligible instances, and overall rate. The ranking shows each listed test's own eligible instances and flaky rate across the selected evidence, including runs where that test passed or failed. The browser breakdown uses the corresponding browser's eligible instances. The comparison charts show chronological rates and confirmed occurrences within one compatible group, with breaks for unavailable evidence. The browser breakdown and ranked table use the same filtered results. The ranked table links to saved dashboards when available. A cleaned or missing native report reduces coverage, and an unavailable value differs from a confirmed zero. Gate stages keep their recorded names and statuses. Failed-test reruns appear separately from comparable runs.

The framework's `collectFlakyAnalytics({ mode, filters, limit, authorizedExecutions })` function in [flaky-analytics.mjs](../framework/reporting/flaky-analytics.mjs) reads the same authorized history as the overview engine. The History endpoint uses it only for Local and explicitly authorized Internal previews.

Playwright's final native outcome determines whether an instance passed, failed, was flaky, or was skipped. A retry contributes only through that final outcome. Repetitions and browsers count as separate instances. The flaky rate is `flaky / (passed + failed + flaky) × 100`, calculated after adding eligible counts across the selected records within each execution category. Confirmed zero flaky occurrences and missing data are reported separately. Zero denominators return an unavailable rate.

An expected nonzero exit from a completed managed run still leaves native Playwright JSON and HTML available. Generate Allure with `npm run report:allure:generate -- --run=<run-id>`, then build the dashboard for that same ID. Allure's summary can count tests that recover on retry as passed. The Flaky Tests view uses Playwright's final flaky classification, and both native reports retain retry details.

Native Playwright outcomes are authoritative for QA Cortex flaky analytics. The same analytics apply to consumer-defined suites, environments, and applications. Comparison groups and saved dashboard navigation use recorded execution metadata.

A logical test uses the normalized report-relative file path and full suite and test title hierarchy. The same test across projects contributes to one logical identity. Renaming or moving a test starts a different identity. Ambiguous duplicate identities are withheld. Independent application attribution uses the recorded selector or application snapshot. New gates save one execution-time mapping for their private stage overviews and flaky analytics. Older gates without that mapping can still show flaky results from usable stage reports, with application ownership unavailable. Renaming applications in the current configuration does not change historical ownership. The last confirmed occurrence uses the recorded completion time of the run or stage.

Suite, environment, and strategy filters select executions. Browser and named application filters also scope the test instances contributing to rates and rankings. The Quality Gates view offers a browser filter in Flaky Tests when stage browser selections were recorded. This filter scopes evidence without changing which complete gate populations can be compared. Where scope cannot be verified, coverage indicates the missing data. The same four history ranges apply after filtering. Existing comparison groups and breaks remain in force. Gate stages count once each, including a test intentionally repeated in separate stages. Failed-test reruns have their own totals and stay outside full-suite trends.

Flaky counts and rankings can use available matching test-level results from a single execution, including a filtered independent run outside the full-suite trends. Complete coverage has usable outcomes for the selected scope. Partial coverage means some outcomes are usable while other evidence or ownership is missing. Unavailable coverage means no usable outcomes were verified. A partial measurement can contribute to the aggregate cards, while a flaky-rate trend point requires complete coverage and execution-series eligibility. **No confirmed flaky tests** describes the available evidence. Check the coverage counts before interpreting zero as a result for the entire history.

## Verified execution and failure artifacts

The fresh QA run passed the shopping scenario in Chromium, Firefox, and WebKit. Playwright HTML and Allure showed all nine named stages and an invoice attachment for each browser. The generated JUnit and JSON reports each recorded three passing tests, and Allure HTML generation completed with Java 21.

On GitHub Actions, the manual workflow passed on Chromium, Firefox, and WebKit. A separate intentional hosted failure kept the workflow failed and uploaded its available reports, screenshots, videos, and traces.

Separately, a local Chromium run deliberately failed sign-in using synthetic invalid credentials. It produced a nonempty `test-failed-1.png`, `video.webm`, and `trace.zip` under `artifacts/docs-artifact-check/`. The command used the Line reporter and a separate per-run output folder to preserve the successful reports. This check deliberately fails before runtime staging. Keep the configured reporter list for a successful shopping run or to produce matching HTML, JSON, and Allure reports.

To reproduce it, use a dedicated PowerShell session. Expect a nonzero exit code, then close the session to discard its temporary environment overrides.

```powershell
$env:ENV = 'qa'
$env:QA_USERNAME = 'artifact-check@example.invalid'
$env:QA_PASSWORD = 'intentional-failure'
npx playwright test automation/tests/shop/shopping-e2e.spec.ts --project=chromium --reporter=line --output artifacts/docs-artifact-check
Get-ChildItem artifacts/docs-artifact-check -Recurse -File
```

For a normal successful run, the invoice PDF is saved with the order ID in its filename using Playwright's per-attempt output path. It is attached as `Order Invoice` to both HTML reports. The successful test verifies the file exists and has a nonzero size.

## Dashboard modes

Build after a fresh execution and after generating Allure HTML. Managed dashboards use the selected run's JSON, companion reports, evidence and runtime exports. A standalone JSON path remains supported. The legacy default is `artifacts/reports/json/results.json`.

| `REPORT_MODE` | Output | Access |
| --- | --- | --- |
| `local` (default) | `<execution-root>/dashboard/local/` | Shows available private reports and evidence. Use the loopback preview for history and flaky analytics from retained artifacts. |
| `internal` | `<execution-root>/dashboard/internal/` | Keep the downloaded overview and evidence in trusted storage or serve behind authenticated hosting. Analytics require an explicitly selected Internal preview with the underlying artifacts. |
| `public` | `<execution-root>/dashboard/public/` for eligible hosted runs or gates | Authorized QA dispatches on `main` can publish a validated summary and approved evidence. History and flaky analytics are excluded. |

Build and preview with the same mode and run ID. Open the loopback URL printed by the preview command. Set a mode in PowerShell with `$env:REPORT_MODE = 'internal'`. Managed dashboards use the recorded suite and environment. For a legacy individual suite build, set `SELECTED_SUITE`. The server binds to loopback. Keep raw reports and dashboard copies in trusted storage. The mode selects a reporting policy and grants no access.

Under **Runtime Data Exports**, filter by browser, test case, or repeat and retry. The count reflects the visible rows. Shared execution information appears above the table, and **Details** shows each export's full run ID, filename, size, environment, timestamp, repeat, and retry. View and copy JSON or download one export or all permitted exports as a ZIP. Files match one Playwright execution by test, browser, start time and retry. The builder leaves historical exports untouched. Other automation can use the downloaded schema through the [runtime data guide](runtime-data-export.md). Order amounts remain integer pence.

Open the dashboard's loopback preview in your browser to download execution artifacts. The preview serves download links as attachments. If your browser does not start the filtered ZIP download automatically, select **Save filtered exports (ZIP)** when it appears.

In **Execution artifacts**, combine category, purpose and format filters. Local and Internal dashboards also offer test case, browser, repeat, retry, attempt outcome and final test outcome filters, plus optional grouping by test and attempt. Use **Unavailable** to find artifacts lacking a recorded attribute and **Reset artifact filters** to restore all permitted artifacts. Structured runtime exports are listed in **Runtime Data Exports**.

Public runtime downloads include validated synthetic Shop order exports for TC-02 and TC-03 and the reviewed QA Lab invoice from TC-05. The public copy replaces the Lab invoice customer with a fixed synthetic name after validating the exact source fixture. Local and internal copies preserve the original data. Public invoices must pass the native report's PDF and reference checks. Raw traces, screenshots, video, JUnit, Playwright JSON and staging files stay outside the Pages bundle.

When a report is missing, check the dashboard status and regenerate it from the same execution. Failed or partial runs can expose whichever reports were generated and reconcile with the available execution evidence. A hard-cancelled Actions job can stop before report generation or upload. Only legacy Allure raw results can accumulate across executions.

Each report is validated independently. Playwright records exact form entries, so the reviewed Lab fixtures use synthetic identities and reserved email addresses. Additional public fixture values require explicit approval. The dashboard overview displays the active reporting mode.

Run `npm run test:validation` to check diagnostics, report security, artifact matching, runtime persistence, and the reviewed application publication policy. The framework validation suites use a temporary synthetic project. The application policy regression lives in `automation/publication-policy.test.mjs`.
