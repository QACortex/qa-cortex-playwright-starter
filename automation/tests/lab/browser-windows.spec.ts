import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { BrowserWindowsPage } from '../../pages/lab/browser-windows.page';
import { InvoicePage, isInvoiceData } from '../../pages/lab/invoice.page';
import { readStagedRuntimeData, stageRuntimeData } from '../../../framework/utilities/data-export.mjs';

test('TC-05 – Handling Multiple Windows', { tag: '@regression' }, async ({ page }, testInfo) => {
  const lab = new LabHomePage(page);
  const windows = new BrowserWindowsPage(page);

  await test.step('Open the Lab and select Browser Windows & Tabs', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Alerts, Frames & Windows', 'Browser Windows & Tabs');
    await expect(page).toHaveURL(url => url.hash === '#/alerts-frames-windows/browser-windows-tabs');
    await expect(windows.heading).toBeVisible();
  });

  const output = await test.step('Read the child invoice and close its tab', async () => {
    const child = await windows.openInvoice();
    expect(child).not.toBe(page);
    try {
      const invoice = new InvoicePage(child);
      await expect(invoice.heading).toBeVisible();
      const data = await invoice.readInvoice();
      expect(isInvoiceData(data), 'The child invoice contains valid business data').toBe(true);
      const stagedPath = await stageRuntimeData(testInfo, data, 'TC-05');
      await invoice.close();
      expect(child.isClosed()).toBe(true);
      return stagedPath;
    } finally {
      // eslint-disable-next-line playwright/no-conditional-in-test -- Close the child on failure if it is still open.
      if (!child.isClosed()) await child.close();
    }
  });

  await test.step('Read the exported JSON and compare it with the parent invoice', async () => {
    const invoice = await readStagedRuntimeData(output, 'TC-05', isInvoiceData);
    const amount = new Intl.NumberFormat('en-GB', { style: 'currency', currency: invoice.amount.currency })
      .format(invoice.amount.minorUnits / 100);
    await expect(windows.heading).toBeVisible();
    await expect.soft(windows.invoiceField('Invoice Number')).toHaveText(invoice.invoiceNumber);
    await expect.soft(windows.invoiceField('Customer')).toHaveText(invoice.customer);
    await expect.soft(windows.invoiceField('Amount')).toHaveText(amount);
    await expect.soft(windows.invoiceField('Status')).toHaveText(invoice.status);
  });
});
