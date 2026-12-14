# Framework Doctor

Run `npm run doctor` from the project root to diagnose readiness. [Setup](setup.md) installs dependencies and browsers and prepares a missing `.env`. Doctor checks the existing checkout and removes its temporary write and discovery probes.

## What it checks

| Group | Checks |
| --- | --- |
| System and Dependencies | Node.js engine range and `.nvmrc`, npm version, required packages, Playwright version, and Git working-tree status when available |
| Project Configuration | The existing project validator, selected environment, configured application directories, `.env` availability and optional consumer preflight by suite |
| Browser Availability | Executables for configured browsers, including the Chromium headless shell when configured for headless execution |
| Test Discovery | Credential-free Playwright listing for each suite in `execution.suites`. Counts are test instances across that suite's selected browser projects |
| Reporting and Storage | Optional Allure CLI and Java, a temporary write probe for artifact storage, and active, orphaned or unverified executions that never saved a final record. See [Unfinalised executions](troubleshooting.md#unfinalised-executions) |

## Read the result

| Status | Meaning |
| --- | --- |
| PASS | The check succeeded |
| WARN | An optional prerequisite or scenario-specific requirement needs attention |
| FAIL | A mandatory framework check failed |
| SKIP | The check did not apply or a prerequisite was unavailable |

Exit code `1` means one or more checks failed. Exit code `0` covers successful checks, warnings and skips. A suite with no discovered tests warns. A listing error or timeout fails. Credential preflight failures warn by suite because other suites may still be runnable. A configured preflight module that cannot load is a configuration failure.

## Resolve common failures

- **Unsupported Node.js:** Switch to the version in `.nvmrc`.
- **Missing packages:** Run `npm ci` or `npm run setup`.
- **Invalid configuration or environment:** Review `config/project.config.ts`, paths it references, and the `ENV` value in your shell or local `.env`.
- **Missing browser:** Run the reported command, such as `npx --no-install playwright install chromium`. On Linux, install missing system libraries separately with `npx playwright install-deps chromium` or ask your administrator.
- **Discovery failure:** Run the affected suite with `--list` to investigate locally. Doctor uses a bounded timeout for each listing.
- **Reporting or storage:** Install Java for Allure generation if needed. Check that `artifacts/` or its parent is writable.

Doctor runs on Windows, macOS and Linux. A checkout without Git metadata, named applications, a publication policy or an authentication requirement can still be ready.

## Privacy and limits

Doctor uses the consumer preflight contract and reports its status without showing credential names, values or exceptions. Discovery skips credential validation. The utility suppresses raw subprocess diagnostics and does not print configuration values or read authentication state. Keep consumer spec modules free of side effects at import time, as Playwright loads them during listing.

Browser checks confirm that executable files are available. They cannot verify Linux system libraries, server reachability, successful login or browser execution. Only a targeted test run verifies those behaviours.
