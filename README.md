<div align="center">
  <h1>QA Cortex Playwright Starter</h1>
  <p>A reusable, configuration-driven test automation framework built on Playwright and TypeScript.</p>
  <p><strong>Framework v1.2.1</strong></p>
  <p>
    <a href="package.json"><img src="https://img.shields.io/badge/Playwright-45ba4b" alt="Built with Playwright"></a>
    <a href="tsconfig.json"><img src="https://img.shields.io/badge/TypeScript-3178c6" alt="Written in TypeScript"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT licence"></a>
    <a href="https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/pr-validation.yml"><img src="https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/pr-validation.yml/badge.svg?branch=main" alt="PR Validation workflow status on main"></a>
  </p>
  <p>
    <a href="https://qacortex.com/">Official Website</a> |
    <a href="docs/">Documentation</a> |
    <a href="https://github.com/QACortex/qa-cortex-playwright-starter/releases/latest">Latest Release</a>
  </p>
</div>

## Overview

Playwright runs the tests. QA Cortex provides the reusable infrastructure around it, including configuration, suite and gate orchestration, isolated evidence, reporting, and developer tooling. Automation engineers, learners, and QA teams can start writing tests with those workflows already in place.

QA Cortex Shop and Automation Lab are replaceable reference implementations. Use them to learn the framework, then bring your own application. Your team owns its configuration and application automation. QA Cortex maintains the reusable framework core.

## Framework at a Glance

<p align="center">
  <a href="docs/assets/qa-cortex-architecture-light.png"><img src="docs/assets/qa-cortex-architecture-light.png" width="100%" alt="QA Cortex framework architecture showing configuration, automation, execution and reporting"></a>
</p>

<table>
  <thead>
    <tr>
      <th align="center" width="50%">Execution Summary</th>
      <th align="center" width="50%">Flaky Test Analytics</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" width="50%"><a href="docs/assets/overview-execution.webp"><img src="docs/assets/overview-execution.webp" width="100%" alt="Execution summary with test outcomes and browser results"></a></td>
      <td align="center" width="50%"><a href="docs/assets/flaky-trends.webp"><img src="docs/assets/flaky-trends.webp" width="100%" alt="Flaky test trends across executions"></a></td>
    </tr>
  </tbody>
</table>

**Contents**

- [Overview](#overview)
- [Framework at a Glance](#framework-at-a-glance)
- [Why QA Cortex?](#why-qa-cortex)
- [Key framework features](#key-framework-features)
- [Quick start](#quick-start)
- [Framework architecture](#framework-architecture)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Test execution](#test-execution)
- [Quality gates](#quality-gates)
- [Reporting and dashboards](#reporting-and-dashboards)
- [CI/CD integration](#cicd-integration)
- [Developer tools](#developer-tools)
- [Bring your own application](#bring-your-own-application)
- [Documentation](#documentation)
- [Version, roadmap and licence](#version-roadmap-and-licence)

## Why QA Cortex?

The comparison starts with a [newly initialized Playwright project](https://playwright.dev/docs/intro#installing-playwright). Playwright already provides locators, assertions, browser isolation, retries, and debugging. Its initializer can also install browsers and add a GitHub Actions workflow.

| Capability | Standard Playwright starter | QA Cortex Playwright Starter |
| --- | --- | --- |
| Reusable framework architecture | Custom implementation around the runner | Included with separate core and application code |
| Centralized typed configuration | Native typed runner config | Included typed project settings with runtime validation |
| Environments and applications | Native projects and options. Profiles and application selection require setup. | Included profile and application resolution |
| Managed execution and custom suites | Native projects, tags, and filters. Custom suite orchestration. | Included named suites and managed runs |
| Configurable quality gates | Native exit codes and failure controls. Custom stage orchestration. | Included ordered gates with stop-on-block handling |
| Independent execution artifacts | Native per-test output. Run-level retention requires setup. | Included run IDs and isolated artifact directories |
| Interactive automation dashboard | Native HTML report. Custom execution dashboard. | Included execution and gate dashboards |
| Historical execution analytics | Custom cross-run tracking | Included comparable trends and history filters |
| Flaky test analytics | Native flaky outcomes. Custom cross-run aggregation. | Included flaky rates, breakdowns, and rankings |
| Runtime business data exports | Native attachments. Custom structured export lifecycle. | Included retry-aware JSON staging and finalization |
| Integrated reporting | Native HTML, JSON, and JUnit. Allure and report workflows require setup. | Preconfigured reporters and run-specific report commands |
| Controlled Public publication | Custom authorization and artifact review | Included policy and validation for eligible hosted publication |
| Developer productivity | Native UI, Inspector, and Codegen | Native tools plus framework setup, Doctor, and scaffolding |
| Framework version and upgrade management | Custom framework lifecycle tooling | Included version checks and read-only upgrade preview |

## Key framework features

1. **Reusable framework architecture.** Use the application-independent core with your own specs, fixtures, page objects, and flows. Shop and Lab are replaceable examples. Your team owns its application automation and configuration, and QA Cortex maintains the core. [Page Object Model](docs/page-object-model.md)
2. **Centralized configuration management.** Define project settings in one typed file that validates settings before execution. Use QA, UAT, or custom non-production profiles for one or more applications, with environment-specific credentials and optional suite preflight. [Configuration](docs/playwright-configuration.md) · [Credentials](docs/test-data-management.md#environment-and-credentials)
3. **Managed test execution.** Choose a configured suite or application, then run through native Playwright. Managed runs get execution IDs and isolated artifacts. Start a fresh default-suite run or replay failures from a compatible recorded execution. [Run selection and reruns](docs/reporting.md#select-an-isolated-run)
4. **Configurable quality gates.** Run Quick, Release, or your own ordered suite sequence. A blocked stage stops later stages. By default, failed tests and unexpected skips block progression. Tests that pass on retry remain visible as flaky. Opt into strict flaky-test blocking with `failOnFlaky: true`. [Quality gates](docs/quality-gates.md)
5. **Interactive automation dashboard.** Review execution and gate summaries, application and browser breakdowns, available native reports, and eligible data and artifact downloads. Configure project branding and use Local, Internal, or eligible Public reporting. [Dashboard modes](docs/reporting.md#dashboard-modes)
6. **Historical execution and flaky test analytics.** Group comparable runs, inspect trends and flaky-test rankings, and filter independent results by suite, application, and browser. Quality Gates have a separate history. Analytics are available in Local and explicitly authorized Internal previews. Public dashboards exclude both views. [Execution History](docs/reporting.md#execution-history) · [Flaky Tests](docs/reporting.md#flaky-tests)
7. **Runtime business data management.** Stage structured JSON for business results such as orders or transactions. Exports are isolated by execution and test attempt, including parallel and retried attempts. The runtime reporter finalizes eligible passing attempts, and the read API validates saved envelopes. [Runtime data exports](docs/runtime-data-export.md)
8. **Integrated reporting and evidence.** Use Playwright HTML, JSON, JUnit, and Allure with configured failure screenshots, videos, and traces. Keep available evidence and attached documents tied to the execution, including when only partial results are available. Clean managed reports and test evidence while retaining the run summary and finalized runtime exports. [Reporting and cleanup](docs/reporting.md#select-an-isolated-run)
9. **Security and controlled publication.** Separate private evidence from eligible Public output. Publication requires hosted authorization, execution identity checks, sensitive-data validation, and a consumer policy. Native reports and runtime exports have separate approvals, and Public PDFs require review. Optional authentication-state reuse is disabled in the starter. [Public report policy](docs/reporting.md#public-report-policy) · [Authentication state](docs/authentication.md)
10. **CI/CD integration.** Validate pull requests without running application browsers. Manually dispatch hosted suites or gates, collect permitted artifacts, and deploy approved dashboard bundles through a separate GitHub Pages job. [GitHub Actions](docs/github-actions.md) · [GitHub Pages](docs/github-pages.md)
11. **Developer productivity toolkit.** Use automated setup, Framework Doctor, scaffolding, and dynamic data generators. Run ESLint, TypeScript, and framework tests through `npm run check`, and keep native Playwright UI, Inspector, and Codegen available. [Setup](docs/setup.md) · [Scaffolding](docs/code-generation.md) · [Dynamic data](docs/test-data.md)
12. **Framework lifecycle and upgrade management.** Track framework and configuration schema versions independently of your package version. Compare local directories in a read-only preview. An original baseline enables three-way comparison of consumer edits and potential conflicts. Review Node compatibility and schema migration before applying changes yourself. [Version management](docs/version-management.md) · [Upgrade preview](docs/upgrade-preview.md)

## Quick start

1. Download and extract the starter ZIP, or use a checkout. Open a terminal in the directory containing `package.json`. Install Node.js with npm using the version in [`.nvmrc`](.nvmrc). Git is optional.
2. Run `npm run setup` to install dependencies and browsers, validate the project, and create a local `.env` if needed.
3. Run `npm run framework:version` and `npm run doctor`, then use `npm run test:smoke -- --list` to check the configured Smoke selection.
4. Run `npm run test:smoke` to try the bundled Lab example. It uses Chromium and needs no credentials. If you are adopting QA Cortex for your own application, configure your endpoints and suite before running it.
5. Run `npm run dashboard` to open the execution results. Java is optional for Playwright reporting and required to generate Allure HTML.

[Setup](docs/setup.md) · [Bundled application walkthrough](docs/execution-walkthrough.md) · [Bring your own application](#bring-your-own-application) · [Framework Doctor](docs/doctor.md) · [Troubleshooting](docs/troubleshooting.md)

## Framework architecture

Consumer configuration and automation feed Playwright through the framework execution layer. Suite and gate orchestration record per-run or per-stage evidence. Reporting builds dashboards and analytics from available evidence, while publication policies govern what can leave the private workspace. Setup, diagnostics and version checks support these layers.

## Project structure

```text
config/              Consumer-owned project settings and environment profiles
automation/          Consumer-owned application automation
  tests/             Scenario specifications
  fixtures/          Playwright fixtures
  pages/             Page objects
  components/        Reusable application UI sections
  business-flows/    Multi-page workflows
  test-data/         Scenario inputs
  utilities/         Application helpers
framework/           QA Cortex-maintained framework core
  configuration/     Configuration, suite and gate orchestration
  reporting/         Report, evidence and analytics processing
  dashboard/         Dashboard build and preview
  security/          Publication validation and content controls
  utilities/         Framework utilities and developer commands
artifacts/           Generated runs, gate stages, reports and evidence
docs/                Guides and architecture assets
.github/workflows/   Consumer-configurable CI/CD integration
```

## Configuration

[**`config/project.config.ts`**](config/project.config.ts) is the consumer configuration entry point.

| Configure | Settings |
| --- | --- |
| Project and targets | Identity, branding, QA and UAT profiles, custom non-production environments, and one or more applications |
| Execution | Browser selection, custom suites and gates, workers, retries, timeouts, and parallelism |
| Evidence and integrations | Evidence retention, reporting labels, optional application preflight and publication policies, and optional authentication-state reuse |

QA is the shipped default. Shell or CI environment variables take precedence over local `.env` values. Authentication-state reuse is disabled in the shipped starter. Production environments are intentionally unsupported.

[Playwright configuration](docs/playwright-configuration.md) · [Multiple applications](docs/multi-application.md) · [Authentication state](docs/authentication.md)

## Test execution

The bundled starter includes **nine unique example scenarios** across Shop and Lab. These are the default suite selections.

| Suite | Command | Browsers | Planned instances |
| --- | --- | --- | ---: |
| Smoke | `npm run test:smoke` | Chromium | 1 |
| Sanity | `npm run test:sanity` | Chromium | 1 |
| Regression | `npm run test:regression` | Chromium, Firefox, WebKit | 27 |
| All | `npm run test:all` | Chromium, Firefox, WebKit | 27 |

```bash
npm test
npm run test:suite -- regression
npm run test:regression -- --project=firefox
npm run test:all -- --app=lab
npm run test:smoke -- --headed
```

`npm test` and `npm run test:fresh` use the configured default suite, which ships as All. Add `--list` after npm’s `--` to preview a selection. Managed executions each receive a new run directory and print `Independent run: <run-id>`.

Run Regression or All, then build and open its dashboard. `npm run dashboard` selects the latest completed independent run.

```bash
npm run test:regression -- --forbid-only
npm run dashboard
```

```bash
npm run test:all -- --forbid-only
npm run dashboard
```

`--forbid-only` is a native Playwright option. It stops the run with an error if any spec contains `test.only()` or `test.describe.only()`, so a forgotten focus marker cannot silently run part of a suite. CI enables it automatically whenever the `CI` variable is set. Locally, pass it to every run you want to compare in [historical analytics](#historical-analytics). It does not change which tests run.

Check the credential requirements for your application and suite before running tests. [Environment and credential setup](docs/test-data-management.md#environment-and-credentials)

## Quality gates

| Bundled gate | Ordered suites | Planned instances |
| --- | --- | ---: |
| Quick | Smoke → Sanity | 2 |
| Release | Smoke → Sanity → Regression | 29 |

```bash
npm run gate:quick
npm run gate:release
npm run gate -- release
```

A gate builds its dashboard when it finishes and prints `Gate <status>: artifacts/quality-gates/<gate-id>/terminal.json`. Open that dashboard with the gate ID from the printed path. In Bash, assign the ID with `gate='…'` instead.

```powershell
npm run gate:release
$gate = 'gate-0123456789abcdef0123456789abcdef'  # Replace with the printed gate ID
npm run dashboard -- "--gate=$gate"
```

Gates accept no extra arguments, including `--forbid-only`. Each stage is checked against the tests it discovered before running. Without an ID, `npm run dashboard` opens the latest independent run; select **Quality Gates** in the preview to see the latest gate.

Each gate stage writes isolated evidence. When a stage is blocked, subsequent stages remain **not executed**. Consumers can configure custom ordered gates and choose whether to block on no skips, unexpected skips, or all skips. A stage with zero executed instances remains blocked. A graceful interruption stops further stages and preserves evidence already recorded. [Quality gate configuration and reports](docs/quality-gates.md)

## Reporting and dashboards

Managed runs preserve Playwright HTML, JSON and JUnit results, Allure raw results, and configured failure screenshots, videos, and traces. A dashboard can include matching runtime JSON and eligible PDF evidence.

Run `npm run dashboard` to build and open the local dashboard for the latest independent execution. Use `npm run dashboard -- --run=<run-id>` for a saved independent run. Use `npm run dashboard -- --gate=<gate-id>`, or `npm run dashboard -- <gate-id>`, to open a saved gate's dashboard. Gate dashboards are built when the gate finishes and are never rebuilt by this command. If one is missing, the command prints the exact rebuild command, `node framework/dashboard/build-dashboard.mjs --gate=<gate-id>`. See [dashboard troubleshooting](docs/troubleshooting.md#a-dashboard-is-missing-or-was-not-generated). For independent runs, the command generates Allure HTML when the selected execution has raw results and needs a report. Install Java for Allure generation. If generation fails or raw results are unavailable, the dashboard can still show other available reports. If your browser does not open automatically, use the URL printed in the terminal.

- **Execution Overview** shows the selected independent execution, browser and application results, retry counts, individual attempts and their available evidence.
- **Execution History** shows independent runs, comparable trends and flaky-test insights.
- **Quality Gates** shows the selected gate, ordered stages with direct evidence links, and separate gate history and flaky insights. Gate approval rate measures eligible gate decisions, while clean pass rate measures test outcomes.

[View the live dashboard](https://qacortex.github.io/qa-cortex-playwright-starter/)

| Command | Purpose |
| --- | --- |
| `npm run report:html` | Open the selected Playwright HTML report |
| `npm run report:allure` | Generate and open the selected Allure report |
| `npm run report:allure:generate` | Generate Allure HTML for dashboard use |
| `npm run report:allure:open` | Open existing Allure HTML |

The [report and dashboard walkthrough](docs/execution-walkthrough.md#3-open-the-reports-and-dashboard) also covers the individual commands.

| Execution path | Artifact location |
| --- | --- |
| Managed independent run | `artifacts/runs/<run-id>/` |
| Quality Gate | `artifacts/quality-gates/<gate-id>/`, with a directory per reached stage |
| Direct Playwright, UI, or Inspector | Shared output paths under `artifacts/` |

- **Local:** Preview the selected run, its evidence, and available execution history and flaky analytics.
- **Internal:** Preview private evidence. Historical access is limited to explicitly authorized executions.
- **Public:** Publication requires authorized hosted execution, validated evidence, and applicable policy approval. Test outcome, native report approval, and deployment are separate decisions. Public output excludes execution history and flaky analytics.

### Historical analytics

**Execution History** and **Flaky Tests** are served by the Local preview that `npm run dashboard` starts. They read the summaries and Playwright results retained under `artifacts/`. A dashboard folder opened on its own, a downloaded bundle and Public output do not include them.

An independent run is plotted in a comparison series only when it:

- was started with `npm test`, `npm run test:<suite>` or `npm run test:suite -- <suite>`, and completed as passed or failed;
- ran the whole suite. `--grep`, `--grep-invert`, `--shard`, `--last-failed`, `--only-changed`, `--test-list`, file or line arguments, `-x` and `--max-failures` filter it, and `npm run test:failed` reruns are excluded. `--app`, `--project`, `--workers`, `--retries`, `--repeat-each` and `--headed` keep it eligible;
- recorded Playwright's `--forbid-only` guard, which CI sets automatically and local runs must pass;
- still has its summary and Playwright JSON. `npm run reports:clean` removes the JSON.

Runs are grouped by suite, environment, application selection and browser set. Within a group, a change in the discovered tests, workers, retries, timeouts, repeat count, framework version or configuration schema version starts a new series. A line needs at least two eligible runs in the same series. Gates are compared separately, by strategy, environment, ordered stages and recorded skip and flaky policy. A gate qualifies when its stages have complete results that match the tests each stage discovered. A gate blocked before its last stage adds no comparison point.

Charts can stay empty after successful runs when:

- the runs were local and did not pass `--forbid-only`. The execution table names the command to rerun;
- there is only one eligible run in the series, which gives a single point without a line;
- runs differ in environment, `--app`, `--project` or another setting above, so each starts its own group or series. Local runs use `localRetries` and CI runs use `ciRetries`, so they never share a series;
- runs were filtered, interrupted, cleaned, or started with direct `npx playwright test`, UI mode or the Inspector. Direct runs are not managed and create no history;
- the **Independent Runs** filters or the **Last 5 / 10 / 30** range exclude the runs.

To create comparable history, run the same suite at least twice with the same environment, selection and settings, then open the preview. Select **Execution History**, then filter by that suite, environment, application and browser set.

```bash
npm run test:regression -- --forbid-only
npm run test:regression -- --forbid-only
npm run dashboard
```

For gate history, run the same gate at least twice in the same environment, then select **Quality Gates → Gate History**.

```bash
npm run gate:release
npm run gate:release
npm run dashboard
```

[Eligibility, series breaks and worked examples](docs/reporting.md#how-execution-comparisons-work)

[Reporting, artifact retention, and analytics](docs/reporting.md)

## CI/CD integration

| Workflow | What it runs |
| --- | --- |
| [PR Validation](.github/workflows/pr-validation.yml) | On pull requests targeting `main`, runs on Ubuntu 24.04 and Windows 2025. Installs locked dependencies and runs ESLint, TypeScript checking, framework tests, real-browser dashboard validation in Chromium, and Playwright discovery. Application browser tests do not run. |
| [QA Cortex Test Automation](.github/workflows/test-automation.yml) | Manual hosted QA or UAT execution. Runs an independent suite, Quick Gate, or Release Gate. Installs browsers for the selected execution, retains run evidence, and supports conditional private Internal artifacts and eligible Public publication. |

[GitHub Actions setup and secrets](docs/github-actions.md) · [GitHub Pages publication](docs/github-pages.md)

## Developer tools

| Command | Purpose |
| --- | --- |
| `npm run setup` | Install dependencies and browsers, validate configuration, and prepare a missing `.env` |
| `npm run doctor` | Diagnose project readiness and common setup issues |
| `npm run generate -- --help` | List application scaffolds and dry-run options |
| `npm run framework:version` | Show the framework version and configuration schema compatibility |
| `npm run framework:upgrade:preview -- --help` | Show how to compare local directories without applying changes |
| `npm run test:failed` | Replay failures from a compatible completed execution with native failed-test state |
| `npm run test:ui` | Open native Playwright UI mode |
| `npm run test:debug` | Step through tests in Playwright Inspector |
| `npm run codegen` | Record browser interactions and generate starter code |
| `npm run check` | Run ESLint, TypeScript checking, and framework validation tests |
| `npm run test:validation:browser` | Run the real-browser dashboard validation tests in Chromium. Install it first with `npx playwright install chromium` |

[Code generation](docs/code-generation.md) · [Upgrade preview](docs/upgrade-preview.md) · [Run selection and report commands](docs/reporting.md#select-an-isolated-run)

## Bring your own application

1. Clone or download the starter.
2. Complete setup from the project root.
3. Set your project identity and environment URLs in `config/project.config.ts`. A single application can use a primary `baseURL` within its environment profile.
4. Add your specs, fixtures, page objects, and data under `automation/`.
5. Remove the bundled examples after migrating their configuration references. Update or remove their credential keys, preflight hook, reporting settings, and publication policy as appropriate.
6. Discover a configured suite and run a representative test against your application.
7. Review the selected execution’s reports and evidence.
8. Update your workflow choices and environment secret mappings for hosted execution. Configure publication approval separately if needed.

**Banking example** — one possible consumer folder layout:

```text
automation/
  tests/banking/account-summary.spec.ts
  fixtures/banking/banking.fixture.ts
  pages/banking/account-summary.page.ts
  test-data/banking/accounts.json
```

Keep your application changes in consumer-owned configuration, automation, and workflow integration. The reusable implementation stays in `framework/`. [Configure one or more applications](docs/multi-application.md) · [Workflow customization](docs/github-actions.md#consumer-workflow-inputs)

## Documentation

| Topic | Guides |
| --- | --- |
| Getting started | [Setup](docs/setup.md) · [Doctor](docs/doctor.md) · [Troubleshooting](docs/troubleshooting.md) |
| Configuration | [Playwright configuration](docs/playwright-configuration.md) · [Multiple applications](docs/multi-application.md) · [Authentication state](docs/authentication.md) |
| Automation development | [Coding standards](docs/coding-standards.md) · [Page Object Model](docs/page-object-model.md) · [Fixtures](docs/fixtures.md) · [End-to-end example](docs/e2e-scenario.md) |
| Test data | [Environment and test data](docs/test-data-management.md) · [Static and dynamic data](docs/test-data.md) · [Runtime exports](docs/runtime-data-export.md) |
| Execution and reporting | [Quality gates](docs/quality-gates.md) · [Reporting and analytics](docs/reporting.md) |
| CI/CD and publication | [GitHub Actions](docs/github-actions.md) · [GitHub Pages](docs/github-pages.md) |
| Developer tools and maintenance | [Code scaffolding](docs/code-generation.md) · [Version management](docs/version-management.md) · [Compatibility policy](docs/compatibility-policy.md) · [Manual upgrade](docs/manual-upgrade.md) · [Upgrade preview](docs/upgrade-preview.md) · [Architecture inventory](docs/architecture-inventory.md) · [Release validation checklist](docs/release-validation-checklist.md) · [Historical development roadmap](docs/development-roadmap.md) |

## Version, roadmap and licence

**v1.2.1** is the version recorded in the [framework manifest](framework/version.json). Run `npm run framework:version` to check the installed version and configuration schema compatibility. v1.2.1 is the first consumer compatibility baseline. See the [compatibility policy](docs/compatibility-policy.md).

[v1.2.1 release notes and upgrade from v1.2.0](docs/release-notes-v1.2.1.md) · [Manual upgrade](docs/manual-upgrade.md) · [v1.2.0 release notes](docs/release-notes-v1.2.0.md) · [Migrate from v1.1.0](docs/migrate-v1.1-to-v1.2.md) · [v1.1.0 release notes](docs/release-notes-v1.1.0.md) · [Development roadmap](docs/development-roadmap.md) · [MIT licence](LICENSE)
