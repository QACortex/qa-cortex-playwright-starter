# Development roadmap

[Back to the README](../README.md)

## Implemented through Phase 7

| Phase | Delivered |
| --- | --- |
| 1 | Repository foundation, Node.js/TypeScript/Playwright tooling, tracked lockfile and environment template, ignored local files and generated artifacts. |
| 2 | Historical implementation: hybrid environment selection using JSON mappings and local environment variables, validated HTTP(S) base URLs, a QA default, and a production opt-in. Environment configuration and production selection were superseded. |
| 3 | Test discovery, execution, worker limits, retries, failure handling, timeouts, and filter reference options. |
| 4 | Shared browser and context defaults, Chromium/Firefox/WebKit projects, and an annotated 22-section configuration with optional examples. |
| 5 | Authentication, catalogue, cart, checkout, order confirmation, invoice download, order history, order details modal, and logout. Reusable components and external JSON fixtures support the single shopping spec. |
| 6 | HTML, JUnit, JSON, Allure, List, conditional GitHub annotations, failure retention, report scripts, and invoice attachments. |
| 7 | Manual [GitHub Actions workflow](github-actions.md) with browser selection, QA secrets, report artifacts, and a run summary. Hosted cross-browser and intentional failure validation are complete. |

Current environment settings live in the typed [`config/project.config.ts`](../config/project.config.ts), which replaced the historical JSON mappings. QA remains the default, UAT is included, and consumers can define additional non-production environments. The loader rejects reserved production selectors. Production execution is intentionally unsupported.

See [the scenario](e2e-scenario.md) and [reporting validation](reporting.md) for current coverage.

## Stage 2 command improvements

| Task | Delivered |
| --- | --- |
| IMP-04 | `npm test` runs All, and `npm run report:allure` generates and opens the report in sequence. The existing commands remain available. |
| IMP-05 | Suite commands accept native Playwright CLI overrides. Browser and worker overrides take precedence, and test filters narrow the suite. |
| IMP-14 | Explicit action and navigation budgets, configurable local retries, confirmation diagnostics, and bounded local Firefox validation of checkout and Lab synchronization. |
| NEW-13 | Quick and Release gates reuse native suites, apply structured stage policies, isolate stage artifacts, and show progression on the dashboard and in manual CI. |

## Stage 4 developer experience

Improvement backlog totals after Stage 4 implementation are **25 completed, 1 deferred and 18 pending**.

| Improvement | Status | Outcome |
| --- | --- | --- |
| NEW-01 | Completed | `npm run setup` validates Node.js and project configuration, installs locked dependencies and configured browsers, and prepares a missing environment file. |
| NEW-02 | Completed | `npm run doctor` checks readiness, including dependencies, browser executables, suite discovery and optional reporting prerequisites. |
| NEW-09 | Completed | `npm run framework:version` reports the installed framework version and schema compatibility independently of the consumer package version. |
| NEW-10 | Completed | `npm run framework:upgrade:preview -- --help` documents the read-only two-way and three-way preview commands. |
| NEW-12 | Completed | `npm run generate -- --help` lists the seven application-owned scaffold types and preview options. |
| NEW-26 | Deferred | The interactive setup wizard remains an optional future enhancement. |

Stage 4 integration passed ESLint, TypeScript and **121 framework validation tests**. The QA runs passed **27/27** in a fresh cross-browser run and **29/29** in the Release Gate, with zero failures, flaky results or skips. Local and Internal stage dashboards exposed the native reports and eligible downloads. The local Public build check withheld private content when publication approval was absent.

## Stage 5 reporting and analytics

The consolidated backlog contains **45 improvements**. **31 are completed**, **2 are deferred**, and **12 are pending**, for **68.9% completion**.

Stage 5 functional implementation is complete. Local integration passed all 27 independent QA All instances and all 29 local Release Gate instances. [PR #23](https://github.com/QACortex/qa-cortex-playwright-starter/pull/23) was merged at `3fc5cdc` after the PR validation fixture correction.

**Verified hosted evidence at `3fc5cdc`:**

- [Independent QA All, run 47392481686](https://github.com/QACortex/qa-cortex-playwright-starter/actions/runs/47392481686) passed 27/27 instances. The Public dashboard deployed, and its approved Playwright HTML and Allure links were verified.
- [QA Release Gate, run 47379730154](https://github.com/QACortex/qa-cortex-playwright-starter/actions/runs/47379730154) passed Smoke and blocked at Sanity. Regression did not execute. The Public dashboard for the blocked gate deployed, while both Sanity native reports were withheld. This evidence establishes gate blocking and Public delivery for that run. A passing hosted Release Gate has not been verified here.

| Improvement | Status | Outcome |
| --- | --- | --- |
| IMP-10 – Reporting configuration and run isolation | Completed | Managed executions isolate artifacts by default. Local and hosted reporting select the intended execution, and Public reporting verifies the hosted workflow run and attempt. |
| IMP-09 – Runtime export simplification | Completed | Verified the existing two-argument staging call and clarified optional case IDs, finalization, run paths and Public approval in the [runtime export guide](runtime-data-export.md). |
| IMP-11 – Public reporting security modularisation | Completed | Extracted shared Public content validation into [`public-content-validation.mjs`](../framework/security/public-content-validation.mjs). Publication rules, eligibility and artifact contracts remain unchanged. |
| NEW-16 – Failure categorisation | Deferred | Failure categorisation remains deferred as agreed. |
| IMP-17 – Generic Execution Configuration | Completed | Consumers define their own suites, default suite and Quality Gates. Doctor discovers configured suites, and setup recommends `npm test -- --list` to discover the configured default. Dashboards and history use recorded selectors so saved executions remain readable after configuration changes. |
| NEW-14 – Historical Execution Analytics | Completed | The analytics engine powers a separate Execution History tab with comparable execution trends and run-specific report navigation. |
| NEW-15 – Flaky Test Analytics | Completed | The [Flaky Tests view](reporting.md#flaky-tests) shows retry-confirmed counts and comparable trends from native Playwright outcomes, with browser breakdowns, ranked logical tests, and links to earlier executions. |

IMP-10 validation passed **129 framework tests** and **58 QA application test instances**. The independent Smoke, Sanity and Regression runs accounted for 29 passing instances, and the Release Gate accounted for another 29. SHA-256 comparison confirmed that all **85 independent-run artifact files** were preserved through the Release Gate.

Manual dashboard verification passed for Local, Internal and Quality Gate views, including run selection, application and browser filters, native reports, and runtime JSON, PDF and ZIP downloads. At the IMP-10 checkpoint, live GitHub Actions and GitHub Pages validation was still pending.

IMP-11 validation passed **130 framework tests** and **35 targeted security and reporting tests**. The before-and-after comparison matched **38 Public bundle entries** after excluding ZIP container timestamps. At the IMP-11 checkpoint, live hosted validation was still pending.

IMP-17 acceptance included Chromium and Firefox execution in the independent Banking Automation consumer, custom Quality Gates, failed-test replay, and manual dashboard verification. The corrected validation fixtures use their own synthetic settings. The starter passed **150/150** tests, and the consumer passed **141/141** under both its original custom configuration and its renamed configuration without Quality Gates. SHA-256 checks matched **71/71 framework files** and confirmed **700/700 retained historical artifact files** were unchanged.

NEW-14 provides separate Independent Run and Quality Gate history, with dynamic suite, environment, application, and browser filters for independent runs. Last 5, Last 10, Last 30, and All ranges apply after filtering. Comparable runs are grouped into trend series for pass rate and wall-clock duration. Failed-test reruns are classified separately, and earlier dashboards remain accessible after configuration changes, with links to each run's Playwright HTML and Allure reports. History is available in Local previews and explicitly authorized Internal previews. Public reports exclude history. See the [Execution History guide](reporting.md#execution-history).

Three comparable Smoke executions passed. The latest and average pass rates were both **100%**, and the average wall-clock duration was **11.097 seconds**. Framework validation passed **150/150**, and targeted analytics and security validation passed **23/23**. SHA-256 checks confirmed **2,794/2,794 existing execution and gate artifact files** were unchanged. All **six native report links** were verified, and final manual dashboard verification passed.

NEW-15 passed all **13 manual dashboard acceptance checks**. Three controlled Chromium and Firefox executions in an independent consumer confirmed **2 unique flaky tests**, **12 flaky occurrences across 24 eligible instances**, and a **50% flaky rate**. The starter passed **160/160** framework tests, the consumer passed **151/151**, and all **six native report links** were verified. Independent runs and Quality Gates remain separate, with shared history filters and explicit coverage for missing or partial evidence. The deterministic Public Allure validation fixture was corrected. The [production limitation](reporting.md#public-allure-identifier-limitation) remains open, with trusted generation and provenance verification deferred for separate design and approval.

## Optional reference configurations

The [configuration reference](playwright-configuration.md) explains optional Playwright examples for mobile emulation, stored authentication, setup and teardown dependencies, local web servers, visual snapshots, and advanced runner settings.

## Future work

These consumer compatibility enhancements are deferred. See the [compatibility policy](compatibility-policy.md#deferred-enhancements).

| Enhancement | Status |
| --- | --- |
| Declared public framework API boundary | Deferred |
| Documentation ownership manifest | Deferred |
| Automated upgrade and migration tooling | Deferred |
| Automated backup and rollback | Deferred |
| Archived consumer compatibility regression fixtures | Deferred |

Automatic triggers remain future work. Any public report must follow the [public report policy](reporting.md#public-report-policy). The manual workflow preserves the conditional GitHub reporter for workflow annotations. See the [Pages workflow guide](github-pages.md).

Regression and All cover TC-01 through TC-09 across Chromium, Firefox, and WebKit. TC-09 validates the shipment lifecycle using sequential Playwright locator assertions. Additional scenarios and environment-specific targets can be added when required. No standalone authentication or catalogue spec is part of the current suite.

## Recreating the initial scaffold

These steps are for recreating the initial project, not for installing an existing copy.

```powershell
mkdir qa-cortex-playwright-starter
cd qa-cortex-playwright-starter
npm init -y
npm init playwright@latest
```

Select TypeScript, `tests` as the test directory, No for GitHub Actions, and Yes for browser installation. The latest initializer may install a different Playwright version from the development baseline. To reproduce the baseline:

```powershell
npm install -D @playwright/test@1.65.1
npm install -D @types/node@26.6.11 typescript@7.0.2 allure-playwright@3.15.0 allure-commandline@2.46.2
npx playwright install
```

Node.js type definitions are required for editor support for `process`, `require`, `__dirname`, `NodeJS` and built-in modules such as `node:path`. Keep them in `devDependencies` and retain the updated lockfile.

Verify the setup:

```powershell
npx playwright --version
npx tsc --noEmit
```

The initializer does not create the shop scenario or the starter configuration. Use the checked-in source as the reference for those files.
