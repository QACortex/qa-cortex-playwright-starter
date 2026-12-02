# End-to-end shopping scenario

[Back to the README](../README.md)

[shopping-e2e.spec.ts](../automation/tests/shop/shopping-e2e.spec.ts) contains TC-02 for the existing user and TC-03 for a newly registered user. Both call the shared shopping workflow in separate Playwright contexts. All nine shopping stages share only test-local values. Batch 1 runs both cases on Chromium.

| Stage | Actions and checks |
| --- | --- |
| 1. Authentication | Opens the shop, checks the Sign In tab and Remember me, signs in, verifies the catalogue, and confirms an empty cart. |
| 2. Product Catalogue | Finds Dell Inspiron 15 by category, brand, and price sorting, captures its modal selling price, and adds it. Clears filters and restores default sorting, finds Apple iPhone 15 through autocomplete, captures its selling price, and adds it. Checks cart counts after both additions. |
| 3. Shopping Cart | Verifies exact product rows, quantities, unit prices, subtotals, delivery, and total. Applies `QA10` and verifies the 10% discount and recalculated total. |
| 4. Checkout | Checks the carried-over summary and prefilled first and last names, enters demo shipping data, verifies Express and Standard totals, returns to Standard, enters demo card details and a generated future expiry, accepts the terms, and submits the simulated order. |
| 5. Order Confirmation | Checks success, captures the order ID and date, compares the ID with the URL query, verifies payment, delivery, products and totals, and confirms the cart is empty. |
| 6. Invoice Download | Waits for the download event, checks the ID-based PDF filename, saves the nonempty file per attempt, and attaches it to the report. |
| 7. Order History | Searches My Orders by the captured ID, verifies exactly one result and its date, quantity, payment method, total, and status. |
| 8. Order Details Modal | Opens View Details on the matching row, checks the shared order details, closes with the header X, and verifies that My Orders remains visible. |
| 9. Logout | Uses the header Logout action and verifies the redirect to the sign-in form with the Sign In tab selected. |

The test derives totals in integer pence from catalogue prices and fixture quantities, discount rate, and delivery charges. Confirmation and My Orders both use `orders.html`. Confirmation has an `order` query parameter, and the listing has a My Orders heading without that parameter. Each run finds its own order and saves its own invoice. No storage or inventory resets are part of the suite.

```powershell
npx playwright test automation/tests/shop/shopping-e2e.spec.ts
npx playwright test automation/tests/shop/shopping-e2e.spec.ts --project=chromium --headed
```
