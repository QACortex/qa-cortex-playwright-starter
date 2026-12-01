import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { DynamicTextAttributesPage } from '../../pages/lab/dynamic-text-attributes.page';

test('TC-09 – Handling Dynamic Text', { tag: '@regression' }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const shipment = new DynamicTextAttributesPage(page);

  await test.step('Open the Lab and select Dynamic Text & Attributes', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Dynamic Elements & Waits', 'Dynamic Text & Attributes');
    await expect(page).toHaveURL(url => url.hash === '#/dynamic-elements-waits/dynamic-text-attributes');
    await expect(shipment.heading).toBeVisible();
  });

  await test.step('Verify the shipment starts at Pending', async () => {
    await expect(shipment.shipmentStatus).toBeVisible();
    await expect(shipment.shipmentStatus).toHaveText('Pending');
  });

  await test.step('Start the shipment', async () => {
    await expect(shipment.startShipmentButton).toBeVisible();
    await expect(shipment.startShipmentButton).toBeEnabled();
    await shipment.startShipment();
  });

  await test.step('Verify the Processing status', async () => {
    await expect(shipment.shipmentStatus).toHaveText('Processing');
  });

  await test.step('Verify the Dispatched status', async () => {
    await expect(shipment.shipmentStatus).toHaveText('Dispatched');
  });

  await test.step('Verify the Delivered status', async () => {
    await expect(shipment.shipmentStatus).toHaveText('Delivered');
  });
});
