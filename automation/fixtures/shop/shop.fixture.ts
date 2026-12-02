import { test as base } from '@playwright/test';
import { AuthPage } from '../../pages/shop/auth.page';
import { requireShopCredentials, type ShopAccount, type ShopCredentials } from './shop-credentials.cjs';

type ShopFixtures = {
  authPage: AuthPage;
  shopAccount: ShopAccount;
  shopCredentials: ShopCredentials;
};

export const test = base.extend<ShopFixtures>({
  shopAccount: ['existing', { option: true }],
  shopCredentials: [async ({ shopAccount }, use) => {
    await use(requireShopCredentials(shopAccount));
  }, { auto: true }],
  authPage: async ({ page }, use) => {
    await use(new AuthPage(page));
  },
});

export const registrationTest = test.extend<ShopFixtures>({ shopAccount: 'registration' });

export { expect } from '@playwright/test';
