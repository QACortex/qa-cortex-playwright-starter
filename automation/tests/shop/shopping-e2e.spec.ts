import { registrationTest, test } from '../../fixtures/shop/shop.fixture';
import { assertApprovedShopUrl } from '../../pages/shop/shop-url';
import { RegistrationPage } from '../../pages/shop/registration.page';
import registration from '../../test-data/shop/registration.json';
import shoppingData from '../../test-data/shop/shopping.json';
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';
import { runShoppingJourney } from '../../business-flows/shop/shopping.flow';

test.describe('End-to-End Shopping', () => {
  test('TC-02 – Existing User Shopping End-to-End', { tag: ['@sanity', '@regression'] }, async ({ page, authPage, shopCredentials }, testInfo) => {
    await authPage.open();
    const orderData = await runShoppingJourney(page, testInfo, { ...shoppingData.customer, ...shopCredentials }, authPage);
    await stageRuntimeData(testInfo, orderData, 'TC-02');
  });

  registrationTest('TC-03 – Newly Registered User Shopping End-to-End', { tag: '@regression' }, async ({ page, shopCredentials, authPage }, testInfo) => {
    const customer = { ...registration, ...shopCredentials };

    await test.step('Registration', async () => {
      await page.goto('index.html');
      assertApprovedShopUrl(page.url(), '/shop/index.html');
      await new RegistrationPage(page).registerUser(customer);
    });

    // Keep the browser-local account in this test's native context.
    const orderData = await runShoppingJourney(page, testInfo, customer, authPage);
    await stageRuntimeData(testInfo, orderData, 'TC-03');
  });
});
