# Multiple applications

A one-application project can keep using the selected environment's `baseURL` and put specs anywhere under `automation/tests/`. The `applications` section is optional.

## Add another application

Give each application an ID, a display name and an existing directory below `automation/tests/`. Directories must be distinct, cannot contain one another, and cannot use symbolic links. Keep page objects, fixtures and test data under the existing `automation/` subdirectories.

```ts
const environments = {
  qa: {
    baseURL: 'https://primary.example.invalid/',
    targets: { records: 'https://records.example.invalid/' },
  },
  uat: {
    baseURL: 'https://uat-primary.example.invalid/',
    targets: { records: 'https://uat-records.example.invalid/' },
  },
};

const applications = {
  primary: { name: 'Primary app', testDir: 'automation/tests/primary' },
  records: { name: 'Records', testDir: 'automation/tests/records', target: 'records' },
};
```

Include these objects in your existing project config. Omit `target` to use the primary URL. If you set a target, define it under every environment. Filtered runs use the selected application's URL as Playwright's `baseURL`. Combined runs retain the primary URL. Tests for a named target should resolve their URL explicitly so they also work in combined runs and direct Playwright execution. For relative navigation, set the URL in an application fixture or spec:

```ts
import { test } from '@playwright/test';
import project from '../../../framework/configuration/project.cjs';

test.use({ baseURL: project.applicationBaseURL('records') });
```

To remove an application, remove its definition and its specs or move them to their new owner. Combined execution still discovers specs outside configured application directories. Remove environment targets or consumer credentials once their last caller is gone.

## Execute one application

```sh
npm run test:all -- --app=shop
npm run test:all -- --app=lab
npm run test:regression -- --app=shop --project=chromium
npm run test:regression -- --app=lab --project=firefox
npm run test:regression -- --app=lab --project=chromium --grep TC-05 --list
```

Omit `--app` or use `--app=all` for combined execution. Application, suite, file and title filters intersect. Empty selections fail and browser project names and worker defaults stay the same. Direct `npx playwright test` still accepts native file and title filters.

## Credentials, authentication and CI

The optional consumer preflight receives `validate(suite, env, application)`. The third argument is the selected application ID or `undefined` for a combined run. Validate the requirements for that suite and application. Discovery skips credential validation. The bundled Lab does not need Shop credentials. Shop Sanity needs its existing account, and Shop Regression and All also need a distinct registration account.

If your app opts in to [authentication state reuse](authentication.md), pass its application ID as the cache alias. Continue using a separate account alias, browser project and run ID. Keep login and session validation in the consumer layer.

The manual workflow accepts a configured ID or `all` in its **Application ID** input. Select **Independent** for a filtered run. Quick and Release Gates always run all applications so mandatory stages remain mandatory. Filtered runs do not replace the full public Pages dashboard. The existing publication policy and credential restrictions continue to apply to combined runs.

## Dashboard

When applications are configured, the **Application** selector filters statistics, browser results and individual runtime JSON downloads by the owning spec directory. **All applications** includes unassigned tests and shows the full runtime ZIP. Native Playwright and Allure reports, full-run status and other evidence still describe the original execution.
