import type { Locator, Page } from '@playwright/test';

export class BrowserWindowsPage {
  readonly heading: Locator;
  private readonly details: Locator;
  private readonly viewInvoiceButton: Locator;

  constructor(private readonly page: Page) {
    const main = page.getByRole('main');
    this.heading = main.getByRole('heading', { name: 'Browser Windows & Tabs', exact: true });
    this.details = main.locator('.windows-details').filter({
      has: page.getByRole('heading', { name: 'Invoice Details', exact: true }),
    });
    this.viewInvoiceButton = main.getByRole('button', { name: 'View Invoice (New Tab)', exact: true });
  }

  invoiceField(label: string): Locator {
    return this.details.locator('dl > div').filter({
      has: this.page.getByText(label, { exact: true }),
    }).locator('dd');
  }

  async openInvoice(): Promise<Page> {
    const [child] = await Promise.all([this.page.waitForEvent('popup'), this.viewInvoiceButton.click()]);
    return child;
  }
}
