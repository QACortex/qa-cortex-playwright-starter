# Framework version management

Run `npm run framework:version` to see the installed framework version, supported configuration schema, consumer package version and configuration compatibility. The command reads local files and works without Git metadata or GitHub authentication.

## Which version belongs to whom

| Field | Source | Owner |
| --- | --- | --- |
| Framework name, release version and upstream repository | [Framework manifest](../framework/version.json) | QA Cortex maintainers |
| Supported configuration schema | Framework manifest | QA Cortex maintainers |
| Requested configuration schema | `configurationSchemaVersion` in `config/project.config.ts` | Consumer |
| Consumer package name and version | `package.json` | Consumer |
| Consumer display name | `config/project.config.ts` | Consumer |

The manifest is authoritative for the installed framework. Published starter package and lockfile versions match the framework version. Consumers can rename or version their own package without changing the framework manifest.

## Version and schema rules

The framework uses SemVer `MAJOR.MINOR.PATCH`. Increase PATCH for compatible fixes, MINOR for compatible features and MAJOR for breaking changes. A version may carry prerelease identifiers and build metadata, for example `1.2.0-rc.1+build.7`. Build metadata identifies a build and does not affect SemVer precedence.

The configuration schema uses a positive integer and changes independently of the framework version. A configuration that omits the field is interpreted as baseline schema `1`. The current framework supports one schema at a time and rejects incompatible declarations. Adding compatible optional settings can keep the same schema. When introducing a breaking schema, maintainers should update the validator, bump the schema and publish a migration guide. Consumers should update their settings according to that guide before declaring the new schema number.

## Framework distribution and future upgrades

The starter continues to use the GitHub template model. For each release, maintainers keep `framework/version.json` consistent with the framework code and publish release notes identifying version, schema and any migration steps. Consumers own their application code and settings. When reviewing a future framework upgrade, also review the root integration files that connect the framework to the project, including `playwright.config.ts`, npm scripts and lockfile, GitHub workflows, Node prerequisites and the project configuration. Version management reports the local state. Upgrade preview, remote release checks and automatic upgrade operations are outside this command.

v1.2.1 is the first consumer compatibility baseline. The [compatibility policy](compatibility-policy.md) defines file ownership, supported interfaces and what patch, minor and major releases can change. Apply an upgrade with the [manual upgrade guide](manual-upgrade.md).

## Read historical dashboards

New Playwright runs and Quality Gates record their framework and configuration schema versions. Local, Internal and Public dashboards display the framework version recorded by that execution. Regenerating a historical dashboard preserves its recorded version. Older reports without version metadata display **Unavailable**. Setup displays the installed version. Doctor checks it and reports configuration schema compatibility.
