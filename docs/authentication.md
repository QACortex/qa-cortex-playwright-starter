# Authentication state reuse

[Back to the README](../README.md) · [Fixtures](fixtures.md) · [Credentials](test-data-management.md)

Playwright can initialise a fresh browser context from saved cookies and local storage. Each test still gets its own context and page. Use a fresh login when the login or registration itself is under test. Unauthenticated specs can continue using the native `test` from `@playwright/test`.

## Enable caching for a consumer fixture

Configure `authentication: { enabled: true, reuse: 'shared', maxAgeMinutes: 60 }` in your project config. Use `reuse: 'worker'` for separate worker accounts. The setting is optional and the starter ships with `enabled: false`. Only tests that import your authentication fixture consume the cache.

Set one fresh UUID v4 in the shell before Playwright starts. Workers and retries must inherit the same ID. For PowerShell:

```powershell
$env:AUTH_RUN_ID = node -p "require('node:crypto').randomUUID()"
```

For a POSIX shell:

```sh
export AUTH_RUN_ID="$(node -p "require('node:crypto').randomUUID()")"
```

The following example assumes a consumer app with `POST /login` (sets a session cookie) and `GET /session` (returns the authenticated account ID). Save it as `automation/authentication/session.fixture.ts` and adapt the endpoints to your app. Use an authenticated project or separate config with `use: { trace: 'off', screenshot: 'off', video: 'off' }` so login and session probes create no browser evidence. Use a local or approved test target and keep its credentials in the shell or CI secret store.

```ts
import { test as base } from '@playwright/test';
import project from '../../framework/configuration/project.cjs';
import { getAuthState } from '../../framework/utilities/auth-state';

export const test = base.extend({
  storageState: async ({ browser }, use, info) => {
    const baseURL = project.resolveEnvironment().baseURL;
    const account = 'reader';
    const state = await getAuthState({
      runId: process.env.AUTH_RUN_ID ?? '',
      application: 'records',
      account,
      browserProject: info.project.name || browser.browserType().name(),
      parallelIndex: info.parallelIndex,
    }, {
      async login() {
        const context = await browser.newContext({ baseURL });
        try {
          const password = process.env.RECORDS_TEST_PASSWORD;
          if (!password) throw new Error('Set RECORDS_TEST_PASSWORD.');
          const response = await context.request.post('/login', { data: { account, password } });
          if (!response.ok()) throw new Error('Test login failed.');
          return await context.storageState();
        } finally {
          await context.close();
        }
      },
      async isAuthenticated(saved) {
        const context = await browser.newContext({ baseURL, storageState: saved });
        try {
          const response = await context.request.get('/session');
          if (response.status() === 401 || response.status() === 403) return false;
          if (!response.ok()) throw new Error('Session check failed.');
          return (await response.json()).account === account;
        } finally {
          await context.close();
        }
      },
    });
    await use(state);
  },
});

export { expect } from '@playwright/test';
```

Import that fixture in an authenticated spec. For example, when the consumer app serves a Records heading after login:

```ts
import { test, expect } from '../authentication/session.fixture';

test('opens the authenticated records area', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible();
});
```

Run that spec with `npx playwright test path/to/records.spec.ts --project=chromium` using your authenticated project's config. To disable reuse, remove the authentication section or set `enabled: false`. The helper returns `undefined` without creating a cache or calling login. Tests that require fresh authentication should then perform their own login in the test context.

## Shared and worker accounts

- **Shared** works for compatible tests that can use one account concurrently. A single-use session, logout or server-side mutations can make sharing unsuitable. For suites that prepare one state per run, a native Playwright setup project and project dependency can also provision state before dependent tests. Keep setup evidence off and the state file in the private run directory.
- **Worker** requires a distinct real test account per worker when tests modify server-side data. Provision the pool in your app, map each `info.parallelIndex` to a unique account, and fail when the pool is too small or maps multiple slots to the same account. The cache can isolate aliases but cannot verify that aliases represent different server accounts. Use a separate account pool per concurrent run or browser project if they could interfere.
- For retries and worker restarts, `parallelIndex` refers to the same worker slot even when the worker process is replaced. A worker-scoped fixture may select an account. Keep state loading and validation test-scoped when a session can expire during the run.

For a two-worker consumer project, replace the shared account with a selection like this inside the fixture. Here the username identifies the server account. `account` remains a separate, non-sensitive cache alias. Pass the selected username to the login endpoint and have the session probe verify the same server account.

```ts
const usernames = [process.env.RECORDS_USER_0?.trim(), process.env.RECORDS_USER_1?.trim()];
const passwords = [process.env.RECORDS_PASSWORD_0, process.env.RECORDS_PASSWORD_1];
const username = usernames[info.parallelIndex];
const password = passwords[info.parallelIndex];
if (usernames.some(name => !name) ||
    new Set(usernames.map(name => name?.toLowerCase())).size !== usernames.length ||
    !username || !password) {
  throw new Error('Configure a distinct test account and password for each worker.');
}
const account = `slot-${info.parallelIndex}`;
```

## Cache lifecycle and security

The state is stored as plaintext Playwright JSON under `artifacts/auth/<run-id>/`. Filenames hash the selected environment, application alias, account alias, browser project and worker slot when applicable. Give targets distinct, non-sensitive aliases. Cache files stay outside the framework's reports, runtime exports and upload directories. Keep custom uploads equally narrow. Never attach the state to a test or print its contents.

Age limits govern cache reuse. The consumer probe must verify that the server recognises the expected account. Missing, expired, malformed or rejected state triggers login with the same scope and account. Probe errors fail safely. A lock serialises writes for one scope and the new state is promoted after it has been validated. A process that dies while holding a lock can leave it behind. Use a fresh run ID and clean up the abandoned private run only after confirming its processes stopped.

After all workers have exited, call `cleanAuthRun(runId)` from your consumer teardown if you want to discard the run's cache. It removes only the selected run's recognised state files and refuses unexpected entries or active locks. Use restrictive OS access controls on machines without POSIX file modes.

Playwright storage state covers cookies and local storage. If the app stores authentication in IndexedDB, request it with `context.storageState({ indexedDB: true })` and validate it in the consumer. Apps using sessionStorage, device binding, custom headers, SSO or authentication outside browser storage need consumer-specific handling.
