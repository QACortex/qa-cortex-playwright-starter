import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { JavaScriptAlertsPage } from '../../pages/lab/javascript-alerts.page';
import data from '../../test-data/lab/javascript-alerts.json';

test('TC-04 – Handling Alert Popups', { tag: '@regression' }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const alerts = new JavaScriptAlertsPage(page);

  await test.step('Open the Lab and select JavaScript Alerts', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Alerts, Frames & Windows', 'JavaScript Alerts');
    await expect(page).toHaveURL(url => url.hash === '#/alerts-frames-windows/javascript-alerts');
    await expect(alerts.heading).toBeVisible();
    await expect(alerts.customerId).toHaveText('Customer ID: ' + data.customerId);
    await expect(alerts.status).toHaveText('Active');
  });

  await test.step('Accept the deletion confirmation and verify the simulated result', async () => {
    const confirmation = await alerts.deleteRecord();
    expect(confirmation.type).toBe('confirm');
    expect(confirmation.message).toBe(data.confirmation);
    await expect(alerts.deletionResult).toBeVisible();
    await expect.soft(alerts.status).toHaveText(data.deletionStatus);
    await expect.soft(alerts.customerName).toHaveText(data.customerName);
    await expect.soft(alerts.customerId).toHaveText('Customer ID: ' + data.customerId);
  });
});
