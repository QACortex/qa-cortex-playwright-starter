import { expect, test } from '../../fixtures/lab/lab.fixture';
import data from '../../test-data/lab/user-information.json';

test('TC-01 – User Information Form', { tag: ['@smoke', '@regression'] }, async ({ page, labHomePage, userInformationPage }) => {
  await test.step('Open the Lab and select Elements → Text Box', async () => {
    await labHomePage.open();
    await expect(labHomePage.heading).toBeVisible();
    await labHomePage.sideNavigation.selectMenuItem('Elements', 'Text Box');
    await expect(page).toHaveURL(url => url.hash === '#/elements/text-box');
    await expect(userInformationPage.heading).toBeVisible();
  });

  await test.step('Complete the form and verify the read-only employee ID', async () => {
    await userInformationPage.fillDetails(data);
    await expect(userInformationPage.fullName).toHaveValue(data.fullName);
    await expect(userInformationPage.email).toHaveValue(data.email);
    await expect(userInformationPage.currentAddress).toHaveValue(data.currentAddress);
    await expect(userInformationPage.employeeId).toHaveValue(data.employeeId);
    await expect(userInformationPage.employeeId).toHaveJSProperty('readOnly', true);
  });

  await test.step('Submit and verify the displayed details', async () => {
    await userInformationPage.submit();
    await expect(userInformationPage.submittedDetails).toBeVisible();
    await expect.soft(userInformationPage.submittedName).toHaveText(data.fullName);
    await expect.soft(userInformationPage.submittedEmail).toHaveText(data.email);
    await expect.soft(userInformationPage.submittedAddress).toHaveText(data.currentAddress);
    await expect.soft(userInformationPage.submittedEmployeeId).toHaveText(data.employeeId);
  });
});
