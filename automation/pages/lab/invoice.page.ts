import { expect, type Locator, type Page } from '@playwright/test';

export type InvoiceData = {
  invoiceNumber: string;
  customer: string;
  amount: { minorUnits: number; currency: 'GBP' };
  status: string;
};

export function isInvoiceData(value: unknown): value is InvoiceData {
  if (typeof value !== 'object' || value === null) return false;
  const { invoiceNumber, customer, amount, status } = value as Partial<InvoiceData>;
  return typeof invoiceNumber === 'string' && /^INV-\d+$/.test(invoiceNumber)
    && typeof customer === 'string' && customer.trim().length > 0
    && amount?.currency === 'GBP' && Number.isSafeInteger(amount.minorUnits) && amount.minorUnits > 0
    && typeof status === 'string' && status.trim().length > 0;
}

export class InvoicePage {
  readonly heading: Locator;
  private readonly details: Locator;
  private readonly closeButton: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole('heading', { name: 'Invoice Details', exact: true });
    this.details = page.getByRole('region', { name: 'Invoice Details details' });
    this.closeButton = page.getByRole('button', { name: 'Close Tab', exact: true });
  }

  async readInvoice(): Promise<InvoiceData> {
    const getField = async (label: string): Promise<string> => {
      const value = this.details.locator('dl > div')
        .filter({ has: this.page.getByText(label, { exact: true }) }).locator('dd');
      await expect(value).toHaveText(/\S/);
      return (await value.innerText()).trim();
    };

    const invoiceNumber = await getField('Invoice Number');
    const customer = await getField('Customer');
    const displayedAmount = await getField('Amount');
    const status = await getField('Status');
    const amount = /^£(\d+|\d{1,3}(?:,\d{3})+)\.(\d{2})$/.exec(displayedAmount);
    if (!amount) throw new Error('Invoice amount is not a valid GBP currency value.');
    return { invoiceNumber, customer, amount: { minorUnits: Number(amount[1].replaceAll(',', '') + amount[2]), currency: 'GBP' }, status };
  }

  async close(): Promise<void> {
    // Confirm the button is actionable before accepting a close during the real click.
    await this.closeButton.click({ trial: true });

    await Promise.all([
      this.page.waitForEvent('close'),
      this.closeButton.click().catch((error: unknown) => {
        const expectedClosure =
          error instanceof Error &&
          error.message.includes(
            'Target page, context or browser has been closed'
          ) &&
          this.page.isClosed();

        if (!expectedClosure) {
          throw error;
        }
      }),
    ]);
  }
}
