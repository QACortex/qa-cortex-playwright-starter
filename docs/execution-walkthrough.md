# From setup to the QA Cortex dashboard

[Back to the README](../README.md)

Follow the first three steps to run Smoke and open its dashboard. Continue with Shop suites, quality gates, and failed-test reruns when you are ready. Run commands from the folder containing `package.json`. The shell variables in the report examples use PowerShell.

## 1. Get the starter and set up your project

Install the Node.js version in [`.nvmrc`](../.nvmrc) with npm. If you have Git, clone the framework and enter its directory.

```sh
git clone https://github.com/QACortex/qa-cortex-playwright-starter.git
cd qa-cortex-playwright-starter
```

You can also choose **Code → Download ZIP** on the repository page, extract it, and open a terminal in the extracted project folder.

```sh
npm run setup
```

Setup installs locked dependencies and the configured Playwright browsers, validates the project configuration, and copies `.env.example` to `.env` if needed. See [setup by operating system](setup.md#windows-macos-and-linux) for prerequisites such as Linux browser libraries.

Open [`config/project.config.ts`](../config/project.config.ts) to review `environments`, `applications`, and `execution`. The bundled Shop uses the profile's `baseURL`, and Lab uses `targets.lab`. You can start with the bundled targets. For your own application, configure the target URLs, application ID, and test directory. See [multiple applications](multi-application.md).

Select `ENV=qa` or `ENV=uat` in the root `.env`. Follow the [credential guide](test-data-management.md#environment-and-credentials) before running Shop scenarios. Smoke and Lab-only runs can start without Shop credentials.

## 2. Run a suite

List the Smoke selection, then execute it.

```sh
npm run test:smoke -- --list
npm run test:smoke
```

The listing runs discovery without launching browsers. The second command launches Chromium and runs the Lab Smoke scenario. Save the ID printed after `Independent run:` to find its outputs later.

| Suite | Command | Bundled browser selection |
| --- | --- | --- |
| Smoke | `npm run test:smoke` | Chromium |
| Sanity | `npm run test:sanity` | Chromium |
| Regression | `npm run test:regression` | Chromium, Firefox, WebKit |
| All | `npm run test:all` | Chromium, Firefox, WebKit |

These commands include all applications with matching tests by default. Use `--app=shop` or `--app=lab` after npm's `--` to select one application. Use `--project` to select a configured browser. Repeat it to select multiple browsers. For example, list the Shop Regression cases in Firefox and WebKit, then run that same selection after configuring [Shop credentials](test-data-management.md#required-credentials-by-run).

```sh
npm run test:regression -- --app=shop --project=firefox --project=webkit --list
npm run test:regression -- --app=shop --project=firefox --project=webkit
```

## 3. Open the reports and dashboard

**Automatic.** A completed independent execution normally writes Playwright HTML, JSON and JUnit, raw Allure results, and available test evidence under `artifacts/runs/<run-id>/`. A run that completes with test failures can still produce reports. An early startup error can leave them unavailable.

**Manual.** Replace `PASTE_RUN_ID_HERE` with the ID from step 2. Open Playwright HTML. If Java is available, generate Allure HTML and open it in a separate command. Use another terminal if a report server is still running. The [Allure setup guide](reporting.md#allure-reporting-setup) covers Java.

```powershell
$run = 'PASTE_RUN_ID_HERE'
npm run report:html -- "--run=$run"
npm run report:allure:generate -- "--run=$run"
npm run report:allure:open -- "--run=$run"
```

Build the dashboard for the same run and start the preview. Set `$run` again if you opened a new terminal. With Java unavailable, skip the Allure commands and build with the available reports. If you generate Allure HTML later, rebuild the dashboard to include it.

```powershell
$env:REPORT_MODE = 'local'
node framework/dashboard/build-dashboard.mjs "--run=$run"
node framework/dashboard/preview-dashboard.mjs "--run=$run"
```

Open the loopback URL printed by the preview command and keep that terminal running while you browse. In **Execution Overview**, use **Reports** to open available Playwright and Allure reports. Stop the preview with Ctrl+C.

## 4. Run and review a quality gate

Configure the active environment's credentials using the [requirements table](test-data-management.md#required-credentials-by-run), then run either gate.

```sh
npm run gate:quick
npm run gate:release
```

Quick runs Smoke then Sanity. Release adds Regression. Gates cover all configured applications and use each stage's configured browsers. The next stage starts only after the current one passes. The gate automatically saves its summary, builds a dashboard, and attempts Allure HTML generation for stages with raw results. Allure generation requires Java.

Copy the execution ID from the path printed at the end, `artifacts/quality-gates/<gate-run-id>/terminal.json`. Preview a gate by passing that ID as a positional argument.

```powershell
$gate = 'PASTE_GATE_RUN_ID_HERE'
$env:REPORT_MODE = 'local'
node framework/dashboard/preview-dashboard.mjs "$gate"
```

Use the stage's **Playwright HTML**, **Allure**, or **Runtime data and evidence** links when available. Check the blocking stage first if the gate stops early. See [gate outputs](quality-gates.md#artifacts-and-dashboard).

## 5. Find historical executions, exports, and evidence

- **Current independent execution.** After building the latest completed run's dashboard, omit `--run` from the preview command to open it. Discovery and interrupted runs leave that selection unchanged. Pass a saved independent ID with `--run` to open a specific execution.
- **History.** In the running Local preview, open **Execution History**. Choose **Independent Runs** or **Quality Gates**, filter the retained executions, and follow a row's dashboard link when available. Build a missing independent dashboard using its saved ID and retained results. See [comparison eligibility and examples](reporting.md#how-execution-comparisons-work).
- **Runtime exports.** Open **Runtime Data Exports** in the dashboard for a run that produced exports. Filter by browser, test case, or attempt, then view or copy JSON, download a file, or download the available exports as a ZIP. Expand **Details** for the full run ID, filename, and attempt metadata. A Smoke run may have no exports. Find the source files in the execution's `runtime-exports/` directory. See the [runtime data export guide](runtime-data-export.md).
- **Test evidence.** In **Execution artifacts**, filter by category, expand a group, and use **View** or **Download** where available. **Details** lists the original filename and available metadata. Playwright HTML also links to attachments from the relevant test attempt. For gates, `runtime-exports/` and `test-results/` are inside each executed stage directory. Keep raw exports and evidence private.

## 6. Rerun a failed independent execution

Use a completed source run with recorded failures and retained Playwright failure state. Keep the source environment's credentials available and run the following command before cleaning its artifacts.

```powershell
$source = 'PASTE_SOURCE_RUN_ID_HERE'
npm run test:failed -- "--run=$source"
```

The rerun uses the recorded suite, environment, application, and browser selection and writes to a new run directory. For a failure in a gate, inspect the stage report and run that suite independently to create a source run for `test:failed`.

Copy the **new** ID printed after `Independent run:`. Use it in the report, build, and preview commands from [step 3](#3-open-the-reports-and-dashboard) to see the rerun's outputs. The original reports remain accessible by their original ID. In history, reruns appear as **Failed-test rerun**. See [run selection and rerun compatibility](reporting.md#select-an-isolated-run) if the source no longer matches the current configuration.
