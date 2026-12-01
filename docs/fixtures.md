# Playwright fixtures

[Back to the README](../README.md) · [Page Object Model](page-object-model.md)

A Playwright fixture supplies a value or resource to a test. Playwright's built-in fixtures include `page` for browser interaction and `context` for the isolated browser session. A custom fixture can wrap the built-in page in a typed page object. JSON test fixtures under `automation/test-data/` are static data files.

## Traditional and fixture-based POM

In the [alert test](../automation/tests/lab/javascript-alerts.spec.ts), the test imports Playwright's base `test` and constructs its own page objects:

```typescript
const lab = new LabHomePage(page);
const alerts = new JavaScriptAlertsPage(page);
```

The [user information test](../automation/tests/lab/user-information.spec.ts) imports `test` and `expect` from the [Lab fixture module](../automation/fixtures/lab/lab.fixture.ts). Its callback requests the built-in `page` and the custom `lab` and `form` objects:

```typescript
test('TC-01 – User Information Form', { tag: ['@smoke', '@regression'] }, async ({ page, lab, form }) => {
  // The test uses lab to navigate, page to verify the URL, and form to interact with the fields.
});
```

Both styles use the same page object classes and native assertions. The choice determines where the objects are constructed.

## Define a typed fixture

The [Shop fixture](../automation/fixtures/shop/shop.fixture.ts) extends the built-in test with one page object:

```typescript
import { test as base } from '@playwright/test';
import { AuthPage } from '../../pages/shop/auth.page';

type ShopFixtures = {
  authPage: AuthPage;
};

export const test = base.extend<ShopFixtures>({
  authPage: async ({ page }, use) => {
    await use(new AuthPage(page));
  },
});

export { expect } from '@playwright/test';
```

The type describes what the test receives. The callback does setup before `await use(...)` and can clean up resources after it. These page objects need no extra teardown because Playwright closes the browser context. A test-scoped fixture runs only for tests or dependencies that request it, and each attempt gets its own value. A worker-scoped fixture lives across tests in one worker and suits resources that can safely be shared. Browser-bound page objects in this project stay test-scoped.

## Use fixtures where they remove repeated setup

Both [Shop scenarios](../automation/tests/shop/shopping-e2e.spec.ts) request `authPage` and pass it to the [shopping flow](../automation/business-flows/shop/shopping.flow.ts). TC-02 uses that same instance to open the sign-in page. TC-03 registers in its own context before passing the instance to the flow. The fixture constructs a page object and leaves navigation, sign-in, and registration in the existing scenario.

The remaining shopping pages are used only in the shopping flow, so the flow constructs them. Registration has one caller, and the invoice popup uses a different page at runtime. Direct construction keeps ownership clear in both places. Other Lab tests give examples of traditional POM.

For a new application, create a module under `automation/fixtures/<app>/`, define a type for the objects it provides, and use `test.extend()` with native fixtures such as `page`. Export `test` and `expect`, then import them in the specs that need the new fixtures. Leave shared framework code unchanged. Use direct construction for one-off objects, or for objects already created by a business flow or bound to a popup.
