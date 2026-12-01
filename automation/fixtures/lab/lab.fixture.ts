import { test as base } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { UserInformationPage } from '../../pages/lab/user-information.page';

type LabFixtures = {
  lab: LabHomePage;
  form: UserInformationPage;
};

export const test = base.extend<LabFixtures>({
  lab: async ({ page }, use) => {
    await use(new LabHomePage(page));
  },
  form: async ({ page }, use) => {
    await use(new UserInformationPage(page));
  },
});

export { expect } from '@playwright/test';
