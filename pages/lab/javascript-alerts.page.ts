import type { Dialog, Locator, Page } from '@playwright/test';

export class JavaScriptAlertsPage {
  readonly heading: Locator;
  readonly deletionResult: Locator;
  readonly status: Locator;
  readonly customerName: Locator;
  readonly customerId: Locator;
  private readonly deleteButton: Locator;

  constructor(private readonly page: Page) {
    const main = page.getByRole('main');
    this.heading = main.getByRole('heading', { name: 'JavaScript Alerts', exact: true });
    this.deletionResult = main.locator('.alerts-record').filter({ has: page.locator('#customerStatus') });
    this.status = this.deletionResult.getByRole('status');
    this.customerName = this.deletionResult.locator('strong');
    this.customerId = this.deletionResult.getByText(/^Customer ID:/);
    this.deleteButton = main.getByRole('button', { name: 'Delete Record', exact: true });
  }

  async deleteRecord(): Promise<{ type: string; message: string }> {
    let handle!: (dialog: Dialog) => void;
    const handled = new Promise<{ type: string; message: string }>((resolve, reject) => {
      handle = dialog => {
        const result = { type: dialog.type(), message: dialog.message() };
        dialog.accept().then(() => resolve(result), reject);
      };
    });
    this.page.once('dialog', handle);
    try {
      const [result] = await Promise.all([handled, this.deleteButton.click()]);
      return result;
    } finally {
      this.page.off('dialog', handle);
    }
  }
}
