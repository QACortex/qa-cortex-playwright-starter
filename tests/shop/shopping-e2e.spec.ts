import { test } from '@playwright/test';
import { assertApprovedShopUrl } from '../../config/shop-url';
import { AuthPage } from '../../pages/shop/auth.page';
import { RegistrationPage } from '../../pages/shop/registration.page';
import registration from '../../test-data/shop/registration.json';
import shoppingData from '../../test-data/shop/shopping.json';
import { stageRuntimeData } from '../../utils/runtime-data.utils.mjs';
import { runShoppingJourney } from '../../workflows/shop/shopping.workflow';

test.describe('End-to-End Shopping', () => {
  test('E2E-001 – Existing User Shopping Journey', { tag: ['@sanity', '@e2e'] }, async ({ page }, testInfo) => {
    const { QA_USERNAME: email, QA_PASSWORD: password } = process.env;
    if (!email || !password) throw new Error('Set QA_USERNAME and QA_PASSWORD before running E2E-001.');

    await new AuthPage(page).open();
    const orderData = await runShoppingJourney(page, testInfo, { ...shoppingData.customer, email, password });
    await stageRuntimeData(testInfo, orderData, 'E2E-001');
  });

  test('E2E-002 – Newly Registered User Shopping Journey', { tag: ['@e2e', '@registration'] }, async ({ page }, testInfo) => {
    const { QA_REGISTRATION_EMAIL: email, QA_REGISTRATION_PASSWORD: password } = process.env;
    if (!email?.trim() || !password?.trim()) {
      test.skip(true, 'E2E-002 requires QA_REGISTRATION_EMAIL and QA_REGISTRATION_PASSWORD in the local environment.');
      return;
    }
    const customer = { ...registration, email, password };
    await test.step('Registration', async () => {
      await page.goto('index.html');
      assertApprovedShopUrl(page.url(), '/shop/index.html');
      await new RegistrationPage(page).registerUser(customer);
    });

    // Keep the browser-local account in this test's native context.
    const orderData = await runShoppingJourney(page, testInfo, customer);
    await stageRuntimeData(testInfo, orderData, 'E2E-002');
  });
});
