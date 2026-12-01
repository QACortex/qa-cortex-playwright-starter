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
