import { test } from '@playwright/test';
import { assertApprovedShopUrl } from '../../pages/shop/shop-url';
import { AuthPage } from '../../pages/shop/auth.page';
import { RegistrationPage } from '../../pages/shop/registration.page';
import registration from '../../test-data/shop/registration.json';
import shoppingData from '../../test-data/shop/shopping.json';
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';
import { runShoppingJourney } from '../../business-flows/shop/shopping.flow';

test.describe('End-to-End Shopping', () => {
  test('TC-02 – Existing User Shopping End-to-End', { tag: ['@sanity', '@regression'] }, async ({ page }, testInfo) => {
    const { QA_USERNAME: email, QA_PASSWORD: password } = process.env;
    if (!email?.trim() || !password?.trim()) throw new Error('Set QA_USERNAME and QA_PASSWORD before running TC-02.');

    await new AuthPage(page).open();
    const orderData = await runShoppingJourney(page, testInfo, { ...shoppingData.customer, email, password });
    await stageRuntimeData(testInfo, orderData, 'TC-02');
  });

  test('TC-03 – Newly Registered User Shopping End-to-End', { tag: '@regression' }, async ({ page }, testInfo) => {
    const { QA_REGISTRATION_EMAIL: email, QA_REGISTRATION_PASSWORD: password } = process.env;
    if (!email?.trim() || !password?.trim()) {
      throw new Error('Set QA_REGISTRATION_EMAIL and QA_REGISTRATION_PASSWORD before running TC-03.');
    }
    const customer = { ...registration, email, password };
    await test.step('Registration', async () => {
      await page.goto('index.html');
      assertApprovedShopUrl(page.url(), '/shop/index.html');
      await new RegistrationPage(page).registerUser(customer);
    });

    // Keep the browser-local account in this test's native context.
    const orderData = await runShoppingJourney(page, testInfo, customer);
    await stageRuntimeData(testInfo, orderData, 'TC-03');
  });
});
