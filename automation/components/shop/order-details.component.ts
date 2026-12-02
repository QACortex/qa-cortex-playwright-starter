import { expect, type Locator } from '@playwright/test';
import type { OrderRuntimeData } from '../../business-flows/shop/order-runtime-data';

export class OrderDetailsComponent {
  // Locators
  private readonly orderId: Locator;
  private readonly orderStatus: Locator;
  private readonly orderDate: Locator;
  private readonly shippingAddress: Locator;
  private readonly deliveryMethod: Locator;
  private readonly paymentInformation: Locator;
  private readonly orderSummary: Locator;
  private readonly orderedProductRows: Locator;

  // Constructor
  constructor(root: Locator) {
    const page = root.page();
    this.orderId = root.locator('[data-testid="order-id"]');
    this.orderStatus = root.locator('.order-badge');
    this.orderDate = root.getByText(/^Order date/).locator('strong');
    // Match the section by its heading so address checks stay within the shipping block.
    this.shippingAddress = root.locator('section').filter({ has: page.getByRole('heading', { name: 'Shipping Address', exact: true }) });
    this.deliveryMethod = root.locator('.order-info-section').filter({ has: page.getByRole('heading', { name: 'Delivery Method', exact: true }) });
    this.paymentInformation = root.locator('section').filter({ has: page.getByRole('heading', { name: 'Payment Information', exact: true }) });
    this.orderSummary = root.locator('.order-totals');
    this.orderedProductRows = root.getByRole('region', { name: 'Ordered products', exact: true })
      .getByRole('table').locator('tbody').getByRole('row');
  }

  // Dynamic locator methods
  private getOrderedProductRow(productName: string): Locator {
    // The exact row heading identifies the product even when the sort order changes.
    return this.orderedProductRows.filter({
      has: this.orderedProductRows.page().getByRole('rowheader', { name: productName, exact: true }),
    });
  }

  // Data extraction methods
  async getOrderId(): Promise<string> {
    // The confirmation content can hydrate after the heading appears.
    await expect(this.orderId).toHaveText(/\S/);
    return (await this.orderId.innerText()).trim();
  }

  async getOrderDate(): Promise<string> {
    await this.verifyOrderDateIsDisplayed();
    return (await this.orderDate.innerText()).trim();
  }

  async readOrderAmounts(expectedProductCount: number): Promise<Omit<OrderRuntimeData, 'orderNumber' | 'orderDate'>> {
    await this.verifyOrderedProductCount(expectedProductCount);
    const products: OrderRuntimeData['products'] = [];
    for (let index = 0; index < expectedProductCount; index++) {
      const row = this.orderedProductRows.nth(index);
      const cells = row.getByRole('cell');
      await expect(row).toBeVisible();
      await expect(cells).toHaveCount(3);

      // Read each field in column order without overlapping locator calls on the same page.
      const name = (await row.getByRole('rowheader').innerText()).trim();
      const unitPricePence = this.readGbpPence(await cells.nth(0).innerText());
      const quantity = Number(await cells.nth(1).innerText());
      const subtotalPence = this.readGbpPence(await cells.nth(2).innerText());
      if (!name || !Number.isSafeInteger(quantity) || quantity < 1) throw new Error('Invalid ordered product details.');
      products.push({ name, quantity, unitPricePence, subtotalPence });
    }
    return {
      currency: 'GBP',
      products,
      subtotalPence: this.readGbpPence(await this.summaryValue('Product subtotal').innerText()),
      couponCode: (await this.summaryValue('Applied coupon').innerText()).trim(),
      discountPence: Math.abs(this.readGbpPence(await this.summaryValue('Discount').innerText())),
      deliveryChargePence: this.readGbpPence(await this.summaryValue('Delivery charge').innerText()),
      totalAmountPence: this.readGbpPence(await this.orderSummary.locator('[data-testid="order-grand-total"]').innerText()),
    };
  }

  private summaryValue(label: string): Locator {
    return this.orderSummary.locator('dt:text-is("' + label + '") + dd');
  }

  private readGbpPence(text: string): number {
    const match = text.trim().match(/^(-?)£(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/);
    if (!match) throw new Error('Expected a GBP amount in the order details.');
    const pence = Number(match[1] + match[2].replaceAll(',', '') + match[3]);
    if (!Number.isSafeInteger(pence)) throw new Error('Order amount is outside the supported pence range.');
    return pence;
  }

  // Verification methods
  async verifyDetails(expected: {
    orderId: string;
    orderDate: string;
    orderStatus: string;
    shippingAddress: readonly string[];
    deliveryMethod: string;
    paymentMethod: string;
    paymentStatus: string;
    summary: Parameters<OrderDetailsComponent['verifyOrderSummary']>[0];
    products: readonly { name: string; unitPence: number; quantity: number; subtotalPence: number }[];
  }, softDetails = false): Promise<void> {
    await expect(this.orderId).toHaveText(expected.orderId);
    await this.verifyOrderStatus(expected.orderStatus);
    await expect(this.orderDate).toHaveText(expected.orderDate);
    await this.verifyShippingAddress(expected.shippingAddress, softDetails);
    await this.verifyDeliveryMethod(expected.deliveryMethod);
    await this.verifyPayment(expected.paymentMethod, expected.paymentStatus);
    await this.verifyOrderSummary(expected.summary, softDetails);
    await this.verifyOrderedProductCount(expected.products.length);
    for (const product of expected.products) {
      await this.verifyOrderedProduct(product.name, product.unitPence, product.quantity, product.subtotalPence, softDetails);
    }
  }

  async verifyOrderStatus(expectedStatus: string): Promise<void> {
    await expect(this.orderStatus).toHaveText(expectedStatus);
  }

  async verifyOrderDateIsDisplayed(): Promise<void> {
    await expect(this.orderDate).toBeVisible();
    await expect(this.orderDate).toHaveText(/\S/);
  }

  async verifyShippingAddress(expectedLines: readonly string[], soft = false): Promise<void> {
    // Compare in memory so the account email never appears in assertion output.
    const normalize = (text: string) => text.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ');
    const expected = normalize(['Shipping Address', ...expectedLines].join(' '));
    await expect.configure({ soft }).poll(async () => {
      const addresses = await this.shippingAddress.evaluateAll(elements => elements.map(element => (element as HTMLElement).innerText));
      return addresses.length === 1 && normalize(addresses[0]).includes(expected);
    }, { message: 'Shipping address matches checkout' }).toBe(true);
  }

  async verifyDeliveryMethod(expectedMethod: string): Promise<void> {
    await expect(this.deliveryMethod.getByText(expectedMethod, { exact: true })).toBeVisible();
  }

  async verifyPayment(expectedMethod: string, expectedStatus: string): Promise<void> {
    await expect(this.paymentInformation.getByText(expectedMethod, { exact: true })).toBeVisible();
    await expect(this.paymentInformation.locator('.payment-status')).toHaveText(expectedStatus);
  }

  async verifyOrderSummary(expected: {
    totalItems: number;
    subtotalPence: number;
    couponCode: string;
    discountPence: number;
    deliveryPence: number;
    totalPaidPence: number;
  }, soft = false): Promise<void> {
    const assertFinalAmount = soft ? expect.soft : expect;
    // Each definition follows its label in the summary markup.
    await expect(this.summaryValue('Total items')).toHaveText(String(expected.totalItems));
    await expect(this.summaryValue('Product subtotal')).toHaveText(this.formatPrice(expected.subtotalPence));
    await expect(this.summaryValue('Applied coupon')).toHaveText(expected.couponCode);
    await assertFinalAmount(this.summaryValue('Discount')).toHaveText(this.formatPrice(0 - expected.discountPence));
    await assertFinalAmount(this.summaryValue('Delivery charge')).toHaveText(this.formatPrice(expected.deliveryPence));
    await assertFinalAmount(this.orderSummary.locator('[data-testid="order-grand-total"]')).toHaveText(this.formatPrice(expected.totalPaidPence));
  }

  async verifyOrderedProductCount(expectedCount: number): Promise<void> {
    await expect(this.orderedProductRows).toHaveCount(expectedCount);
  }

  async verifyOrderedProduct(productName: string, unitPence: number, quantity: number, subtotalPence: number, soft = false): Promise<void> {
    const assertProduct = soft ? expect.soft : expect;
    const cells = this.getOrderedProductRow(productName).filter({ visible: true }).getByRole('cell');
    // The cells have no distinct attributes. Assert the full sequence in published column order.
    await assertProduct(cells, 'Visible product row with expected unit price, quantity, and subtotal for ' + productName).toHaveText([
      this.formatPrice(unitPence),
      String(quantity),
      this.formatPrice(subtotalPence),
    ]);
  }

  private formatPrice(pence: number): string {
    // Convert integer pence only for the UI comparison.
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
  }
}
