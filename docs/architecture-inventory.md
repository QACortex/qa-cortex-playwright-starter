# QA Cortex Playwright Starter — Architecture inventory

## 1. Scope and baseline

| Item | State |
|---|---|
| Framework release | `1.2.1`, recorded in `framework/version.json` |
| Configuration schema | `1` |
| Node.js | Package range `>=26.13.1 <27`. `.nvmrc` pins `26.13.1`. |
| Playwright | `@playwright/test` `^1.65.1`, locked in `package-lock.json` |
| Supported validation platforms | Windows and Linux. PR Validation runs on Ubuntu 24.04 and Windows 2025. |
| Inventory scope | Tracked source, configuration, workflows, validation code and documentation. Paths are relative to the repository root. Generated artifacts, dependencies, Git internals and local `.env` files are excluded. |

The core architecture is a **native Playwright runner with framework-owned execution, evidence, reporting and developer tooling**. The bundled Shop and Lab are **consumer-layer examples** that can be replaced without changing `framework/`.

## 2. Tracked folder and file structure

Brace groups list individual filenames in the indicated directory. Validation test files (`*.test.mjs`, `*.test.cjs`) sit beside the modules they test and are omitted from the framework listing.

```text
/
├── .env.example
├── .github/workflows/{pr-validation,test-automation}.yml
├── .gitignore
├── .nvmrc
├── LICENSE
├── README.md
├── eslint.config.mjs
├── package.json
├── package-lock.json
├── playwright.config.ts
├── tsconfig.json
├── config/project.config.ts
├── automation/
│   ├── business-flows/shop/{order-runtime-data,shopping.flow}.ts
│   ├── components/{lab/side-navigation,shop/header,shop/order-details}.component.ts
│   ├── fixtures/{lab/lab.fixture.ts,shop/}
│   ├── pages/{lab/,shop/}
│   ├── publication-policy.mjs
│   ├── test-data/{lab/,shop/}
│   ├── tests/{lab/,shop/}
│   └── utilities/shop/shop-price.ts
├── docs/
│   ├── assets/ and examples/
│   ├── architecture-inventory.{md,docx}
│   ├── release-notes-v{1.1.0,1.2.0,1.2.1}.md, migrate-v1.1-to-v1.2.md
│   ├── release-validation-checklist.md
│   └── guides for setup, configuration, automation, reporting, gates, CI and maintenance
└── framework/
    ├── version.json
    ├── configuration/
    │   ├── {cli-errors,credentials,execution-git,execution-owner,gate-policy,independent-run,
    │   │    project,replace-json,run-selection,suite-preflight,test-suite}.cjs
    │   ├── {independent-run,project,suite-preflight}.d.cts
    │   ├── {gate-handoff,gate-results,gate-terminal,hosted-suite,quality-gate}.mjs
    │   └── {defaults,playwright-settings,project.types}.ts
    ├── dashboard/
    │   ├── assets/{dashboard.js,history.css,history.js,icons.svg,styles.css}
    │   ├── {build-dashboard,dashboard-cli,history-preview,preview-dashboard}.mjs
    │   └── {history,index,report-unavailable}.html
    ├── reporting/
    │   ├── {allure-generations,local-reports}.cjs
    │   ├── {ci-diagnostics,dashboard-artifacts,execution-history,flaky-analytics,hosted-report}.mjs
    │   └── {runtime-data.reporter,runtime-data.setup}.ts
    ├── security/
    │   ├── credential-input.ts
    │   └── {public-content-validation,public-reports,publication-policy,validation-fixture}.mjs
    └── utilities/
        ├── {doctor-configuration-probe,version-metadata}.cjs
        ├── {doctor,generate,run-browser-validation,run-validation,setup,upgrade-preview,version}.mjs
        ├── {auth-state,test-data}.ts
        └── data-export.mts
```

## 3. Implemented capability inventory

| Capability | Ownership and activation | Supporting source |
|---|---|---|
| Typed consumer configuration, runtime validation, environment and application resolution | Framework-owned. The consumer supplies identity, profiles, application targets and execution settings. | `config/project.config.ts`, `framework/configuration/{project.cjs,project.types.ts,defaults.ts}` |
| Named and default suites, application selection, browser and worker overrides, native test filtering | Framework-owned. Custom suite names and the default suite are configuration. | `package.json`, `framework/configuration/{project.cjs,test-suite.cjs,playwright-settings.ts}` |
| Direct Playwright, UI mode, Inspector and Codegen | Native Playwright entry points. They use the root config and shared legacy artifact paths. | `package.json`, `playwright.config.ts` |
| Managed runs, fresh runs, failed-test replay, report selection and cleanup | Framework-owned. Each managed invocation has an isolated run folder. | `framework/configuration/{test-suite.cjs,independent-run.cjs,run-selection.cjs}`, `framework/reporting/local-reports.cjs` |
| Execution ownership and unfinalised-execution detection | Framework-owned. Owner markers live outside execution evidence. | `framework/configuration/execution-owner.cjs`, `framework/utilities/doctor.mjs` |
| Configurable Quality Gates | Optional consumer configuration. The starter ships Quick and Release. | `config/project.config.ts`, `framework/configuration/{quality-gate.mjs,gate-results.mjs,gate-policy.cjs,gate-terminal.mjs}` |
| Credential resolution and suite preflight | Generic resolver and optional hook. Credential meanings belong to the consumer. | `framework/configuration/{credentials,suite-preflight}.cjs`, `automation/fixtures/shop/shop-credentials.cjs` |
| Playwright HTML, JSON, JUnit, Allure and failure evidence | Framework-configured native reporters. Allure HTML generation is a separate, validated step. | `framework/configuration/{defaults,playwright-settings}.ts`, `framework/reporting/{local-reports,allure-generations}.cjs` |
| Runtime business-data export and downloads | Framework-owned and artifact-dependent. The consumer supplies business data and any Public approval rules. | `framework/utilities/data-export.mts`, `framework/reporting/{runtime-data.setup.ts,runtime-data.reporter.ts,dashboard-artifacts.mjs}` |
| Dashboards in Local, Internal and Public modes | Framework-owned. Staged builds replace the live dashboard only when complete. | `framework/dashboard/{build-dashboard,preview-dashboard,dashboard-cli}.mjs` |
| Execution History and Flaky Tests | Framework-owned. Available in Local and authorised Internal previews. | `framework/reporting/{execution-history,flaky-analytics}.mjs`, `framework/dashboard/history-preview.mjs` |
| Hosted execution, private diagnostics, Public dashboard and Pages delivery | Implemented with separate controls for execution, artifact upload and publication. | `.github/workflows/test-automation.yml`, `framework/configuration/{hosted-suite,gate-handoff}.mjs`, `framework/reporting/{hosted-report,ci-diagnostics}.mjs`, `framework/security/public-reports.mjs` |
| Authentication state reuse | Optional helper, disabled in the starter. Consumer fixtures must integrate it explicitly. | `framework/utilities/auth-state.ts` |
| Dynamic data generation | Optional application-independent helpers. | `framework/utilities/test-data.ts` |
| Setup, Doctor, version, upgrade preview and scaffolding | Developer tooling. Upgrade preview is read-only. | `framework/utilities/{setup,doctor,version,upgrade-preview,generate}.mjs` |
| Framework validation | Node test runner suite, real-browser dashboard validation and PR checks. | `framework/utilities/{run-validation,run-browser-validation}.mjs`, `framework/**/*.test.*`, `.github/workflows/pr-validation.yml` |

## 4. Consumer configuration and precedence

`config/project.config.ts` is the consumer-owned source of truth. It uses `satisfies ProjectConfig` and exports through CommonJS. `framework/configuration/project.cjs` loads and validates it: schema version, supported keys and types, non-production environment profiles, URLs, application directories, suites, gates and optional integration paths. `defaults.ts` owns device mappings, reporter defaults and standard artifact paths. The root `playwright.config.ts` stays a native `defineConfig()` entry point.

| Decision | Effective precedence |
|---|---|
| Environment | Shell or CI `ENV` → `.env` `ENV` → configured `defaultEnvironment`. Blank, unknown and reserved production selectors fail validation. |
| Credentials | Shell or CI → `.env`, within the selected environment prefix. There is no cross-environment fallback. |
| Browser projects and workers | Valid explicit CLI override → selected suite → project execution defaults. Browser projects must be in the configured set. |
| Test membership | Suite tag or match-all, intersected with the optional application directory and native CLI filters. |
| Retries and timeouts | Supported native CLI overrides → configuration. Local and CI retry defaults are separate. |
| Managed rerun | The recorded environment, suite, application, browsers, repeat count and selection fingerprint take precedence over new selection requests. |
| Reporting | Framework paths and reporters, then validated consumer labels and policy hooks. Managed commands reject conflicting artifact and reporter overrides. |

QA and UAT are the shipped profiles. A single-application consumer can omit `applications` and named targets. A multi-application consumer maps test directories to the primary URL or named targets.

## 5. Framework core modules and responsibilities

| Module | Responsibility |
|---|---|
| `framework/configuration/project.cjs`, `project.types.ts`, `project.d.cts`, `defaults.ts` | Configuration contract, runtime validation, selectors, artifact containment and defaults. |
| `framework/configuration/credentials.cjs`, `suite-preflight.cjs` | Environment-scoped credential keys and the optional consumer preflight hook. |
| `framework/configuration/playwright-settings.ts` | Native Playwright projects, discovery filters, base URL, workers, reporters and metadata. |
| `framework/configuration/test-suite.cjs` | Suite command parsing, CLI validation, run selection, managed child process lifecycle and exit codes. |
| `framework/configuration/independent-run.cjs`, `run-selection.cjs` | Run allocation and finalisation, rerun selection, the latest-run pointer, report locks and hosted identity checks. |
| `framework/configuration/execution-owner.cjs` | Owner markers, owned locks, owner inspection and unfinalised-execution classification. |
| `framework/configuration/replace-json.cjs` | Atomic JSON replacement and bounded Windows retries for directory replacement. |
| `framework/configuration/cli-errors.cjs` | Concise reporting of expected command-line refusals while keeping diagnostics for programming errors. |
| `framework/configuration/quality-gate.mjs`, `gate-results.mjs`, `gate-policy.cjs`, `gate-terminal.mjs` | Ordered stage orchestration, result reconciliation, policy evaluation and the write-once gate decision. |
| `framework/configuration/hosted-suite.mjs`, `gate-handoff.mjs`, `execution-git.cjs` | Hosted entry point, hosted gate handoff and recorded source revision. |
| `framework/reporting/local-reports.cjs`, `allure-generations.cjs` | Local report commands and validated Allure report generations. |
| `framework/reporting/hosted-report.mjs`, `ci-diagnostics.mjs` | Hosted report resolution, workflow summaries and allowlisted diagnostics. |
| `framework/reporting/dashboard-artifacts.mjs` | Safe report and download collection, application attribution and runtime ZIP creation. |
| `framework/reporting/execution-history.mjs`, `flaky-analytics.mjs` | History selection, comparable series and flaky rankings. |
| `framework/reporting/runtime-data.setup.ts`, `runtime-data.reporter.ts`, `framework/utilities/data-export.mts` | Runtime export scope, staging and finalisation. |
| `framework/dashboard/build-dashboard.mjs` | Dashboard assembly, staged replacement, rollback and staging recovery. |
| `framework/dashboard/dashboard-cli.mjs` | Shared argument parsing, eligibility checks and recovery guidance for dashboard commands. |
| `framework/dashboard/preview-dashboard.mjs`, `history-preview.mjs` | Loopback preview server and scoped read-only history queries. |
| `framework/security/{publication-policy,public-content-validation,public-reports}.mjs`, `credential-input.ts` | Consumer policy loading, content scanning, fail-closed Public report preparation and credential input. |
| `framework/utilities/` | Setup, Doctor, version, upgrade preview, scaffolding, validation runners, data helpers and optional auth state. |
| `framework/security/validation-fixture.mjs` | Synthetic projects and isolated environments for validation only. |

## 6. Application automation architecture

| Layer | Lab example | Shop example |
|---|---|---|
| Tests | Seven scenario specs under `automation/tests/lab/`. | `automation/tests/shop/shopping-e2e.spec.ts` covers existing-user and registration journeys. |
| Fixtures | `automation/fixtures/lab/lab.fixture.ts` builds page objects on the native test-scoped `page`. | `automation/fixtures/shop/shop.fixture.ts` provides accounts, credentials and page objects. |
| Pages and components | Lab pages plus a shared side navigation component. | Shop pages plus header and order-details components. |
| Flows | Specs orchestrate the Lab interactions. | `shopping.flow.ts` orchestrates the shopping journey. `order-runtime-data.ts` defines the exported business record. |
| Test data and utilities | JSON for forms, appointments, feedback and alerts. | Registration and shopping JSON, and `shop-price.ts`. |
| Publication | Reviewed through the consumer publication policy. | Approved demo inputs, evidence rules and diagnostic mappings in `automation/publication-policy.mjs`. |

The examples show traditional page objects, fixture-based page objects and a hybrid of both. No shared base page or mandatory custom fixture is required.

## 7. Application independence and dependency boundaries

- **Consumer-owned:** `config/project.config.ts`, all of `automation/`, application secrets, and application-specific workflow inputs and secret wiring.
- **Framework-owned:** `framework/`, command implementation, configuration validation, artifact layout, execution ownership, security and policy enforcement, dashboards and analytics.
- **Native Playwright:** browser and context lifecycle, discovery, locators, assertions, scheduling, retries, outcomes, reporters and debugging.
- **Extension points:** configured application directories and targets, optional suite preflight, optional publication policy and reporting labels, optional auth-state and data helpers.
- **Allowed direction:** consumer code may call public framework utilities. The framework reaches consumer hooks only through validated configuration paths and never imports Shop or Lab code.
- **Replacement boundary:** removing the examples means replacing configured directories, targets, credentials, preflight, policy and workflow wiring. No framework source change is needed. Hosted workflow choices are explicit YAML inputs, so new hosted suites or gates need consumer workflow changes.
- **Remaining locale and branding assumptions:** Public phone scanning recognises UK formats only, and the hosted workflow summary heading is fixed. Neither depends on the bundled applications. See §16.

## 8. Local execution lifecycle

1. An npm suite command runs `test-suite.cjs`. It validates the selection and refuses invalid input with one message before anything starts. `--list` discovers tests without allocating a run or requiring credentials.
2. A managed execution allocates `artifacts/runs/<run-id>/summary.json` and records its owner process under `artifacts/.owners/runs/<run-id>/`.
3. Native Playwright runs the consumer specs and owns browser lifecycle, retries and outcomes. Runtime setup establishes the evidence scope.
4. Reporters write native HTML, JSON, JUnit and Allure raw results. `independent-run.cjs` finalises the summary, advances `artifacts/runs/latest.json` under the owned `.latest-lock`, and removes the owner marker.
5. The user selects a run for reporting. `report:html` opens existing HTML. `report:allure` generates and opens Allure. The generate and open steps are also available separately.
6. `npm run dashboard` rebuilds and opens the selected run's local dashboard. `build-dashboard.mjs` and `preview-dashboard.mjs` build and serve dashboards separately.
7. `test:fresh` starts a new run of the default suite. `test:failed` replays the failures of a completed run in a new run. `reports:clean` removes a completed run's reports and evidence while keeping its summary and runtime exports.

Direct Playwright, UI mode and Inspector use shared legacy artifact paths and do not take part in the managed lifecycle.

## 9. Execution ownership and lock recovery

| Element | Behaviour |
|---|---|
| Owner markers | Empty marker directories named after the host identity and process ID, under `artifacts/.owners/{runs,quality-gates}/<id>/`. They are outside execution folders, so dashboards, History and hosted packages never include them. |
| Execution states | A summary still `running`, or a gate without `complete.json`, is unfinalised. It is **active** when its owner process runs on this host, **orphaned** when that owner has exited, and **unverified** when the owner cannot be checked: no marker, as with v1.2.0 executions, another host or container, or an unreadable marker. |
| Refusals | Report, rebuild, cleanup, failed-test and dashboard commands refuse unfinalised executions with a state-specific message. Doctor lists them. Nothing completes, repairs or deletes them, and no outcome or gate decision is inferred. |
| Latest-run lock | `artifacts/runs/.latest-lock` records its owner. A lock whose owner on the same host has exited is recovered automatically. Active, foreign-host and ownerless locks are never removed automatically, regardless of age. |
| Report locks | Per-execution `.report-lock` directories serialise report and dashboard writes. A lock whose recorded owner has exited on the same host is recovered automatically. |

## 10. Quality gate orchestration and exit codes

| Gate | Ordered stages | Planned default instances |
|---|---|---:|
| Quick | Smoke → Sanity | 2 |
| Release | Smoke → Sanity → Regression | 29 |

The orchestrator binds the execution identity and policy in `allocation.json`, discovers planned cases, then runs each reached stage in its own directory. It reconciles native results with the discovered population and blocks on failures, invalid evidence, zero executed tests, skip-policy violations and, under Strict policy, flaky outcomes. Later stages stay `not-executed`. The write-once `terminal.json` and `complete.json` hold the authoritative decision.

| Outcome | Exit code |
|---|---:|
| Passed, dashboard generated | `0` |
| Blocked | `1` |
| Passed, dashboard not generated | `1`. The saved decision is unchanged and the launcher prints the exact recovery commands. |
| Interrupted | `130` |
| Selection refused, or decision could not be saved | `1` |
| Hosted upload withheld | `1`, or `2` when the gate was blocked |

## 11. Dashboard build, replacement and command line

- **First build in place:** a private dashboard that does not exist yet is written directly to `dashboard/<mode>`, with `index.html` last, while an owned `.build-*` folder records the builder. A failed build is removed; an interrupted one is removed by the next build. No populated folder is renamed, because on Windows any open file inside a folder blocks renaming it.
- **Staged replacement:** a rebuild is assembled in a `.build-*` staging folder beside `dashboard/<mode>`. The live dashboard is swapped in only when complete and validated again once live. Windows sharing failures during the swap are retried for up to about four seconds.
- **Rollback:** if the swap fails, the previous dashboard is restored. If the rollback also fails, the error names the `prior` folder that holds it, and the next build restores it. Staging folders are removed only when their builder has exited and a valid dashboard is live.
- **Command line:** `dashboard-cli.mjs` parses both commands. Supported forms are `npm run dashboard`, `npm run dashboard -- --run=<run-id>`, `npm run dashboard -- <gate-id>`, `npm run dashboard -- --gate=<gate-id>`, and `build-dashboard.mjs` with `--run=<run-id>`, `--gate=<gate-id>`, `<gate-id>`, a legacy JSON report path or no argument.
- **Validation:** malformed IDs, missing values, duplicate or conflicting options, unsupported options and missing JSON paths are refused before anything is written. A gate ID is never treated as a report path.
- **Recovery guidance:** unknown, active, orphaned and unverified executions each get their own message. Only finalised executions are offered the exact rebuild and open commands. Gate dashboards are never regenerated automatically.

## 12. Reporting, isolation and retention

| Execution or evidence | Layout and ownership |
|---|---|
| Managed independent run | `artifacts/runs/<run-id>/` with `summary.json`, native reports, raw Allure, test evidence, runtime exports and mode-specific dashboards. |
| Quality Gate | `artifacts/quality-gates/<gate-id>/` with `allocation.json`, `summary.json`, `terminal.json`, `complete.json`, a folder per reached stage and `dashboard/<mode>/`. |
| Direct Playwright | Shared legacy locations directly under `artifacts/`. |
| Native reporting | `reports/playwright/`, `reports/json/results.json`, `reports/junit/results.xml`, `allure-results/` and `reports/allure-generations/`. |
| Failure evidence | `test-results/`. Starter defaults keep screenshots, video and traces on failure. |
| Retention | Local summaries and evidence persist until removed explicitly. Hosted uploads depend on mode and workflow conditions. |

## 13. Runtime data export

Consumer tests call `stageRuntimeData` to stage a business record for the current attempt. The runtime reporter finalises records only for attempts expected to pass that actually passed. `dashboard-artifacts.mjs` reconciles finalised records with the selected results and offers eligible JSON, PDF and ZIP downloads. Public collection requires separate approval and policy validation. The framework envelope contains no Shop or Lab business schema.

## 14. Execution history and flaky-test analytics

`execution-history.mjs` reads retained summaries and eligible native results, separates independent runs from gates, and groups comparable executions. `flaky-analytics.mjs` measures unique flaky tests, occurrences, rates and rankings without counting retries as extra instances. Unfinalised executions are omitted. The read-only preview API serves analytics to Local and explicitly authorised Internal contexts. Public bundles exclude both.

## 15. Dashboard views and modes

| Mode | Evidence and history | Delivery |
|---|---|---|
| **Local** | Selected execution's native reports and evidence, with Local history in the loopback preview. | Local output. |
| **Internal** | Selected private reports and evidence. History requires explicit authorisation. | Hosted upload only under the workflow's private diagnostic conditions. |
| **Public** | Sanitised overview with only approved native reports and evidence. No history, flaky analytics or raw diagnostics. | Approved hosted output can be deployed to Pages after authorisation and freshness checks. |

The overview, gate view, history, flaky insights, runtime exports and artifact views render from the static bundle and `data/execution-summary.json`. Dashboard mode is separate from test outcome.

## 16. Security, credentials and publication controls

| Control | Implementation |
|---|---|
| Environment safety | Unknown profiles and reserved production selectors fail before browser work. |
| Credential isolation | Environment-prefixed variables with shell and CI precedence. Values are never printed. |
| Run and path integrity | Validated IDs, contained paths, link and hard-link checks, digests for gate decisions and hosted evidence, and loopback-only preview with Host header checks. |
| Public eligibility | Explicit policy and repository approval, an approved environment, hosted `workflow_dispatch` on `main`, and validated execution evidence. |
| Public content review | Credential and sensitive-content scanning, metadata allowlists, report reconciliation and fail-closed preparation. Optional consumer rules and reviewed PDF profiles control export approval. |
| Scanner limits | Content scanning is heuristic. Phone scanning recognises UK formats only. Non-UK phone numbers, names and addresses may not be detected. Consumer policy and report approval remain the authoritative controls. |

## 17. Validation and continuous integration

- `npm run check` runs ESLint, `tsc --noEmit` and the Node test runner across framework and consumer validation files, with up to four test files at once.
- `npm run test:validation:browser` runs the real-browser dashboard tests in Chromium on Windows or Linux. It uses Playwright's Chromium or `QA_DASHBOARD_TEST_BROWSER`, fails with the installation command when Chromium is missing, and fails if any selected test is skipped.
- PR Validation runs on pull requests to `main` in a two-entry matrix: Ubuntu 24.04, keeping the check name **Lint, typecheck, and validate**, and Windows 2025, as **Lint, typecheck, and validate (Windows)**. Each job uses `.nvmrc`, `npm ci`, SHA-pinned actions, read-only contents permission and no secrets. It runs `npm run check`, installs Chromium, runs browser validation and lists Playwright tests without executing application scenarios.

## 18. Status: implemented, optional, deferred and known risks

| Status | Capability or boundary |
|---|---|
| **Implemented and active** | Configuration, suites and gates, managed execution with ownership, reporting modes, runtime exports, history and flaky analytics, developer tooling, PR validation on two operating systems and the manual hosted workflow. |
| **Implemented and optional** | Consumer preflight, named targets, application mappings, custom gates, auth-state reuse, runtime staging, publication policy, synthetic Public inputs, reviewed PDF profiles and diagnostic mappings. |
| **Deferred** | NEW-16 failure categorisation and NEW-26 interactive setup wizard, as recorded in `docs/development-roadmap.md`. |
| **Not included in v1.2.1** | Configurable phone patterns, automatic gate dashboard regeneration, history retention tooling and a Playwright upgrade. |
| **Known risks** | An intermittent Playwright Firefox context-teardown timeout on Windows, unresolved and absorbed by retries under Tolerant policy. Public Allure identifiers can match the phone detector and be withheld. See `docs/troubleshooting.md` and `docs/reporting.md`. |
| **Outside the shipped setup** | Automatic application workflow triggers, production execution, and illustrative Playwright options such as visual snapshots or a local `webServer`. |

## 19. Component relationships

| From → To | Relationship |
|---|---|
| `package.json` → `test-suite.cjs`, `quality-gate.mjs`, `local-reports.cjs`, dashboard commands, utilities or native CLI | Separate command entry points. |
| `project.cjs` → `config/project.config.ts`, `defaults.ts`, `version-metadata.cjs` | Loads and validates consumer configuration. |
| `playwright.config.ts` → `playwright-settings.ts` → `project.cjs`, `suite-preflight.cjs` | Resolves the native Playwright configuration. |
| `test-suite.cjs` → `independent-run.cjs`, `run-selection.cjs`, `execution-owner.cjs` | Allocates, owns, selects and finalises managed runs. |
| `quality-gate.mjs` → `test-suite.cjs` → native Playwright | Discovers and runs each stage. `gate-results.mjs` and `gate-policy.cjs` reconcile and decide. `gate-terminal.mjs` saves the decision. |
| `hosted-suite.mjs` → `test-suite.cjs` → native Playwright | Hosted independent execution. |
| Native Playwright → consumer specs → fixtures, flows, pages, components | Test execution through consumer composition. |
| Consumer spec → `data-export.mts` → runtime reporter | Optional business evidence staged and finalised per attempt. |
| `local-reports.cjs`, `hosted-report.mjs` → `run-selection.cjs` → artifact tree | Selected report operations and hosted validation. |
| `build-dashboard.mjs`, `preview-dashboard.mjs` → `dashboard-cli.mjs` → `execution-owner.cjs` | Shared selection, eligibility and recovery guidance. |
| `build-dashboard.mjs` → `dashboard-artifacts.mjs`, `public-reports.mjs`, `replace-json.cjs` | Evidence collection, Public preparation and staged replacement. |
| `preview-dashboard.mjs` → `history-preview.mjs` → `execution-history.mjs`, `flaky-analytics.mjs` | Read-only analytics for Local and authorised Internal views. |
| `doctor.mjs` → `execution-owner.cjs` | Lists unfinalised executions without changing them. |
| GitHub workflow → approved Public bundle → Pages deployment | Publication follows evidence validation and a separate freshness check. |
