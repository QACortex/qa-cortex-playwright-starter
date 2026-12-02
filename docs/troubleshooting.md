# Troubleshooting

[Back to the README](../README.md)

## Start with a small check

```powershell
node --version
npm --version
npx tsc --noEmit
npx playwright test --list --reporter=list
```

A successful discovery run means the configuration loaded. It does not test the shop's availability, credentials, or browser installation.

## Sign-in or configuration errors

Use the credential keys for the selected profile. For example, `ENV=uat` uses the `UAT_` keys. Existing shell values override `.env`, including blank shell values. Clear stale overrides or run in a clean terminal. Keep the trailing slash in the base URL. A failing checkout origin or demo-payment check means the test reached an unexpected target or the simulator has changed. See [test data and environments](test-data-management.md).

Inspect a failing run in headed mode, open the [report](reporting.md), or use `--debug` to step through the interaction. If a locator fails, inspect the current DOM and verify the URL before adjusting the selector. For invoices, use the attempt-specific path shown in the report; a subsequent test or cleanup can replace or remove local artifacts.

## Allure generation fails or results look stale

Check `java -version` and `npx allure --version`. Ensure the Java executable is on `PATH` or that `JAVA_HOME` names its installation directory. Verify raw results exist under `artifacts/allure-results` before running `npm run report:allure:generate`. Use a fresh run for a clean set of results. See [reporting commands and retention](reporting.md).

## GitHub Actions run or artifacts are missing

Confirm the manual workflow exists on the default branch and that you have write access. Open the run summary to distinguish a setup failure from a failed test and check which artifacts were uploaded. See [GitHub Actions troubleshooting](github-actions.md#troubleshooting).

## GitHub Pages dashboard is missing or stale

Check the selected branch, run attempt, and Pages environment approval. A missing or unreadable Playwright result preserves the existing public dashboard. A report card shows unavailable when the export is missing, belongs to another run, or fails the safety checks. Read the Build public dashboard warning for the reason. See [Pages settings and troubleshooting](github-pages.md#settings-and-troubleshooting).

## VS Code shows errors for Node.js modules or globals

Typical affected symbols: `node:path`, `process`, `require`, `__dirname`, `NodeJS.ErrnoException`.

1. Run `npm ls @types/node` to check whether Node.js types are installed.
2. If missing in a checkout of this project, run `npm ci` from the repository root to restore the locked dependencies.
3. In VS Code, press Ctrl+Shift+P and select **TypeScript: Restart TS Server**.
4. Run `npx playwright test --list`.
5. If errors remain, inspect the Problems panel (Ctrl+Shift+M). Check the TypeScript configuration, including any restrictive `types` settings and module-system compatibility.

Playwright transpiles TypeScript. Run the installed TypeScript compiler with `npx tsc --noEmit -p tsconfig.json` for static checking.

## Browser executable not found

```powershell
npx playwright install
```

## Unsupported environment

Check `ENV`, the environment keys in [`config/project.config.ts`](../config/project.config.ts), and any existing shell environment overrides. Reset the PowerShell override using `Remove-Item Env:ENV -ErrorAction SilentlyContinue`. QA is the default when neither the shell nor `.env` sets a value.
