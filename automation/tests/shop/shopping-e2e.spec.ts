import { test } from '../../fixtures/shop/shop.fixture';
import { assertApprovedShopUrl } from '../../pages/shop/shop-url';
import { RegistrationPage } from '../../pages/shop/registration.page';
import registration from '../../test-data/shop/registration.json';
import shoppingData from '../../test-data/shop/shopping.json';
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';
import { runShoppingJourney } from '../../business-flows/shop/shopping.flow';

function requireShopCredentials(email: string | undefined, password: string | undefined, message: string) {
  if (!email?.trim() || !password?.trim()) throw new Error(message);
  return { email, password };
}

test.describe('End-to-End Shopping', () => {
  test('TC-02 – Existing User Shopping End-to-End', { tag: ['@sanity', '@regression'] }, async ({ page, authPage }, testInfo) => {
    const credentials = requireShopCredentials(
      process.env.QA_USERNAME,
      process.env.QA_PASSWORD,
      'Set QA_USERNAME and QA_PASSWORD before running TC-02.',
    );

    await authPage.open();
    const orderData = await runShoppingJourney(page, testInfo, { ...shoppingData.customer, ...credentials }, authPage);
    await stageRuntimeData(testInfo, orderData, 'TC-02');
  });

  test('TC-03 – Newly Registered User Shopping End-to-End', { tag: '@regression' }, async ({ page, authPage }, testInfo) => {
    const credentials = requireShopCredentials(
      process.env.QA_REGISTRATION_EMAIL,
      process.env.QA_REGISTRATION_PASSWORD,
      'Set QA_REGISTRATION_EMAIL and QA_REGISTRATION_PASSWORD before running TC-03.',
    );
    const customer = { ...registration, ...credentials };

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
