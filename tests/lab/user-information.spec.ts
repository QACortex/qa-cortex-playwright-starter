import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { UserInformationPage } from '../../pages/lab/user-information.page';
import data from '../../test-data/lab/user-information.json';

test('TC-01 – User Information Form', { tag: ['@smoke', '@regression'] }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const form = new UserInformationPage(page);
  await test.step('Open the Lab and select Elements → Text Box', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Elements', 'Text Box');
    await expect(page).toHaveURL(url => url.hash === '#/elements/text-box');
    await expect(form.heading).toBeVisible();
  });

  await test.step('Complete the form and verify the read-only employee ID', async () => {
    await form.fillDetails(data);
    await expect(form.fullName).toHaveValue(data.fullName);
    await expect(form.email).toHaveValue(data.email);
    await expect(form.currentAddress).toHaveValue(data.currentAddress);
    await expect(form.employeeId).toHaveValue(data.employeeId);
    await expect(form.employeeId).toHaveJSProperty('readOnly', true);
  });

  await test.step('Submit and verify the displayed details', async () => {
    await form.submit();
    await expect(form.submittedDetails).toBeVisible();
    await expect.soft(form.submittedName).toHaveText(data.fullName);
    await expect.soft(form.submittedEmail).toHaveText(data.email);
    await expect.soft(form.submittedAddress).toHaveText(data.currentAddress);
    await expect.soft(form.submittedEmployeeId).toHaveText(data.employeeId);
  });
});
