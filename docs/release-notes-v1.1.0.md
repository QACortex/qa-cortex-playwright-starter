# QA Cortex Playwright Starter v1.1.0

Changes since the `v1.0.0` tag.

## Setup and execution

- Use `npm run dashboard` to build and open the latest local execution, or pass `-- --run=<run-id>` to select a saved run. The command generates Allure HTML when it is needed and raw results are available. Generation requires Java. Other available reports remain accessible if generation fails.
- The bundled project defaults to headed browsers and one retry locally. CI enforces headless mode and retains two retries.
- The Quick Start now covers ZIP setup, credential-free Smoke, and Shop credential setup for Sanity, Regression, and All.

## Reporting and dashboard

- Execution overviews show the selected run ID and identify failed-test reruns and their source runs. Independent runs and gates use saved execution-time Git metadata. Dashboards show when metadata is unavailable, including for ZIP installations.
- Report generation can recover locks whose owners are confirmed to have stopped. Preview reports port conflicts and exits with an error so an active server can continue serving its selected execution.
- Historical analytics verify saved gate test populations, reject contradictory evidence, and separate comparison series when project timeouts change. Combined history shows application counts from saved mappings, and gate-stage flaky analytics use execution-time ownership where recorded.
- The dashboard has more compact navigation and tables, grouped execution artifacts, streamlined runtime export actions, and clearer explanations for unavailable evidence, confirmed zero values, and first-time use.

## Compatibility and upgrades

Configuration schema **1** is retained. Existing schema 1 configurations require no schema migration. The headed and retry defaults above describe the bundled project configuration. Review those settings before adopting the sample configuration in an existing project.

Older execution summaries remain readable. Historical coverage and application attribution depend on the evidence each execution recorded.

Use the [read-only upgrade preview](upgrade-preview.md) to compare your installation with the candidate. Keep your application code and configuration, and review the shared integration files before applying any changes. Check the installed version and schema with `npm run framework:version`. [Version management](version-management.md)
