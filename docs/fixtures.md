# Playwright fixtures

[Back to the README](../README.md) · [Page Object Model](page-object-model.md)

A Playwright fixture supplies a value or resource to a test. Playwright's built-in fixtures include `page` for browser interaction and `context` for the isolated browser session. A custom fixture can wrap the built-in page in a typed page object. JSON test fixtures under `automation/test-data/` are static data files.

## Traditional and fixture-based POM

In the [alert test](../automation/tests/lab/javascript-alerts.spec.ts), the test imports Playwright's base `test` and constructs its own page objects:

```typescript
const lab = new LabHomePage(page);
const alerts = new JavaScriptAlertsPage(page);
```

The [user information test](../automation/tests/lab/user-information.spec.ts) imports `test` and `expect` from the [Lab fixture module](../automation/fixtures/lab/lab.fixture.ts). Its callback requests the built-in `page` and two typed page objects:

```typescript
test('TC-01 – User Information Form', { tag: ['@smoke', '@regression'] }, async ({ page, labHomePage, userInformationPage }) => {
  // Use labHomePage to navigate, page to verify the URL, and userInformationPage to complete the form.
});
```

Both styles use the same page object classes and native assertions. A hybrid test can request a reusable object and construct another directly. For example, [TC-06](../automation/tests/lab/frames-iframes.spec.ts) requests `labHomePage` and constructs `new FramesIframesPage(page)`.

## Define a typed fixture

This excerpt from the [Lab fixture](../automation/fixtures/lab/lab.fixture.ts) shows how to wrap the built-in `page`:

```typescript
import { test as base } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';

type LabFixtures = {
  labHomePage: LabHomePage;
};

export const test = base.extend<LabFixtures>({
  labHomePage: async ({ page }, use) => {
    await use(new LabHomePage(page));
  },
});

export { expect } from '@playwright/test';
```

The type describes what the test receives. These page-object fixtures use Playwright's default test scope and initialise only when requested by a test or another fixture. Each attempt gets its own object wrapping that attempt's built-in page. Playwright closes the native browser context. Navigation, business actions and assertions stay in the test or its flow.

## Use fixtures where they remove repeated setup

Both [Shop scenarios](../automation/tests/shop/shopping-e2e.spec.ts) request `authPage` and pass it to the [shopping flow](../automation/business-flows/shop/shopping.flow.ts). TC-02 uses that same instance to open the sign-in page. TC-03 registers in its own context before passing the instance to the flow. The fixture constructs a page object and leaves navigation, sign-in, and registration in the existing scenario.

The shopping flow constructs its own scenario pages, and the Shop spec constructs its registration page where it is used. TC-05 requests `labHomePage` for parent-page navigation and constructs `InvoicePage` from the actual popup. TC-04 remains a runnable traditional POM example.

For a new application, create a module under `automation/fixtures/<app>/`, define a type for the objects it provides, and use `test.extend()` with native fixtures such as `page`. Export `test` and `expect`, then import them in the specs that need the new fixtures. Leave shared framework code unchanged. Use direct construction for one-off objects, or for objects already created by a business flow or bound to a popup.
