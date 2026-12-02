import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { DynamicElementStatesPage } from '../../pages/lab/dynamic-element-states.page';

test('TC-08 – Handling Dynamic Element States', { tag: '@regression' }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const states = new DynamicElementStatesPage(page);

  await test.step('Open the Lab and select Dynamic Element States', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Dynamic Elements & Waits', 'Dynamic Element States');
    await expect(page).toHaveURL(url => url.hash === '#/dynamic-elements-waits/dynamic-element-states');
    await expect(states.heading).toBeVisible();
  });

  await test.step('Request access and wait for the confirmation', async () => {
    await expect(states.requestAccess).toBeVisible();
    await expect(states.requestAccess).toBeEnabled();
    await states.requestAccess.click();
    // The Lab reveals the pre-rendered message after five seconds.
    await expect(states.successMessage, 'Access request confirmation should appear after the Lab delay')
      .toBeVisible({ timeout: 10_000 });
    await expect(states.successMessage).toHaveText('Employee access request submitted successfully.');
  });
});
