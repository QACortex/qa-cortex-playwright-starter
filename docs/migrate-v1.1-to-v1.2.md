# Migrate from QA Cortex v1.1.0 to v1.2.0

The v1.2.0 starter uses Node.js 26.13.1 as pinned in [`.nvmrc`](../.nvmrc), npm and the bundled dependency lockfile. Java is required for generating Allure HTML. The framework version comes from [`framework/version.json`](../framework/version.json). Your consumer package can keep its own name and version.

## Prepare the upgrade

Extract a trusted v1.2.0 ZIP into a separate directory. An extracted starter works without Git. For a clean adoption check, use fresh dependencies, a new local environment file and empty report and artifact directories.

For an existing project, use the [upgrade preview](upgrade-preview.md) to compare your installed files with the candidate. Use a pristine v1.1.0 copy as a baseline if available. Review shared integration files, including Playwright configuration, package scripts, dependency lockfile and workflows, before applying the upgrade manually. Preserve your own `automation/`, project configuration, secrets, authentication state and archived evidence. Keep a known-good copy of your current workspace.

## Review configuration and gates

The starter now defaults to Tolerant Quality Gates. Tests that pass on retry contribute to overall passed and retain their flaky classification and attempt evidence. To block on flaky tests, set `qualityGates.failOnFlaky: true`. Existing explicit strict settings retain their behaviour. Gate approval and historical clean pass rates remain separate from overall functional pass rates.

Configuration schema 1 is retained. The release introduces optional settings and does not require changing the schema declaration. Keep your consumer-owned tests, fixtures and environment profiles. Recheck application IDs, endpoints, browser selections, credentials and suite discovery after applying the shared changes. Set credentials in a local environment file or via your CI secret store and follow the [configuration guide](playwright-configuration.md).

Existing `failOnSkipped: true` maps to `unexpected-only` and `false` maps to `none`. To opt into the stricter `skipPolicy: 'all'`, remove a conflicting legacy setting. The supported policies are `none`, `unexpected-only` and `all`. Zero executed instances, interruptions and incomplete results still block gate progression. [Quality Gate configuration](quality-gates.md)

No breaking changes were identified for the supported schema 1 upgrade path. Validate local configuration, custom reporter integrations and CI entry points in your own workspace before replacing a known-good installation.

## Validate in the consumer workspace

```powershell
npm run setup
npm run framework:version
npm run doctor
npm run test:smoke -- --list
npm run test:regression -- --list --forbid-only
```

Confirm that the framework reports v1.2.0, the schema is compatible and discovery matches your intended test and browser selection. Run a configured Smoke suite, then validate your Regression suite and applicable gates. Adjust the suite and gate names if your project uses custom definitions.

```powershell
npm run test:smoke
npm run test:regression -- --forbid-only
npm run gate:quick
npm run gate:release
npm run dashboard
```

## Verify reports and retained evidence

- Review Execution Overview, Execution History and Quality Gates separately. Check stage links, artifact downloads, and Playwright and Allure availability for the selected execution.
- Review any consumer runtime JSON exports for names, payloads and attempt attribution. Check individual, filtered and complete ZIP downloads where permitted. The report builder leaves archived exports in place. [Runtime data exports](runtime-data-export.md)
- Saved executions retain their recorded framework version. Older records may lack native attempt evidence, required coverage proof or original files. Those fields or views can be unavailable even when the summary is still readable. Mixed framework versions or otherwise incompatible runs can form separate comparison series. [Reporting and comparison eligibility](reporting.md#eligibility-and-coverage)
- Verify report access under the intended reporting mode. Public publication requires authorised hosted execution and approved evidence. Keep private artifacts and credentials out of publishable bundles. [Public report policy](reporting.md#public-report-policy)

For interrupted executions, use normal Ctrl+C where possible. An uncatchable forced termination can prevent final summaries, report generation and cleanup. [Quality Gates](quality-gates.md)
