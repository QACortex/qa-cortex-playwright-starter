# Page Object Model

[Back to the README](../README.md)

The test owns the shopping journey and expected business data. Page objects own the locators, interactions, and UI assertions for a view. Shared components own interactions or markup that recur across views.

| Source | Responsibility |
| --- | --- |
| [AuthPage](../automation/pages/shop/auth.page.ts) | Open the shop, interact with sign-in and Remember me, verify the return to authentication |
| [ProductCataloguePage](../automation/pages/shop/product-catalogue.page.ts) | Filters, sorting, autocomplete, product cards, details dialog, add-to-cart actions, and price extraction |
| [ShoppingCartPage](../automation/pages/shop/shopping-cart.page.ts) | Cart rows, quantities and prices, coupon, summary, and checkout navigation |
| [CheckoutPage](../automation/pages/shop/checkout.page.ts) | Shipping, delivery, demo payment, terms, summary, and placing the order |
| [OrderConfirmationPage](../automation/pages/shop/order-confirmation.page.ts) | Confirmation navigation, URL checks, invoice download, and View My Orders |
| [OrderHistoryPage](../automation/pages/shop/order-history.page.ts) | Search, result count, exact order-row checks, and modal open and close actions |
| [HeaderComponent](../automation/components/shop/header.component.ts) | Shared cart navigation, badge count, and logout |
| [OrderDetailsComponent](../automation/components/shop/order-details.component.ts) | Shared order ID and date extraction plus status, shipping, payment, summary, and product assertions |

## Composition and locator ownership

Page objects accept Playwright's `Page`. `OrderDetailsComponent` accepts a root `Locator`. Confirmation passes its success region as the root, and History passes its named Order Details dialog. This lets both views verify the same markup while keeping the dialog buttons and invoice interaction with their owning pages.

The static locators are `private readonly` and are initialized in the constructor. Components exposed by a page provide methods while their locators remain private. Classes use named exports and PascalCase. File names use kebab-case with `.page.ts` or `.component.ts`, and method names use camelCase.

### Constructor initialization

Excerpt from [HeaderComponent](../automation/components/shop/header.component.ts):

```ts
const header = page.getByRole('banner');
this.cartButton = header.getByRole('link', { name: /^Shopping cart,/ });
this.cartCount = this.cartButton.locator('#cart-count');
this.logoutButton = header.getByRole('button', { name: 'Logout', exact: true });
```

### Dynamic locators

A private locator builds the correct target from runtime data. For example, [OrderHistoryPage](../automation/pages/shop/order-history.page.ts) matches an exact row header, so it works regardless of sort order:

```ts
private getOrderRow(orderId: string): Locator {
  // Match the newly generated order ID independently of the listing order.
  return this.orders.getByRole('row').filter({ has: this.page.getByRole('rowheader', { name: orderId, exact: true }) });
}
```

The catalogue matches exact product headings and allows for changing counts in filter labels. Cart and order details similarly match rows by product name. The shared order component scopes all searches to its root, including when a listing remains behind the modal.

## Organizing methods and assertions

- **Actions** perform a UI interaction. Examples include `setCategory()`, `clickApplyCoupon()`, and `clickViewDetails(orderId)`.
- **Verification** uses Playwright's retrying assertions for UI state. Examples include `verifyCartCount()`, `verifyPageLoaded()`, and `verifyOrderDate()`.
- **Data extraction** reads values for later checks. The catalogue parses current selling prices, while the order details component captures the generated ID and display date.
- **Business flow** composes actions. [AuthPage](../automation/pages/shop/auth.page.ts) exposes `signIn(email, password, rememberMe)`. The current spec calls the individual sign-in methods so it can assert Remember me before submitting.

The [shopping spec](../automation/tests/shop/shopping-e2e.spec.ts) imports its [external data](test-data-management.md), computes expected totals, owns filesystem assertions, and passes values to the page methods. Pages handle UI assertions such as `toHaveText()`. The spec keeps cross-view expectations and download filename validation. Native `test.step()` groups the nine business stages, and steps return values such as prices or order ID for later stages within the same test.

## Fixture-based page objects

TC-01 requests `labHomePage` and `userInformationPage` from its extended `test`. TC-05 through TC-09 use a hybrid style. They request `labHomePage` and construct scenario-specific page objects directly. TC-04 uses traditional POM. The Shop scenarios request `authPage` and pass it into the shopping flow so each scenario reuses a single authentication object. See the [fixture guide](fixtures.md) for examples and fixture lifecycle details.
