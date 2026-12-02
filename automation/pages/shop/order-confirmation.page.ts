import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { OrderDetailsComponent } from '../../components/shop/order-details.component';

export class OrderConfirmationPage {
  private readonly page: Page;
  readonly orderDetails: OrderDetailsComponent;

  // Locators
  private readonly heading: Locator;
  private readonly downloadInvoiceButton: Locator;
  private readonly viewMyOrdersLink: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    const confirmation = page.getByRole('region', { name: 'Order Placed Successfully!', exact: true });
    this.heading = confirmation.getByRole('heading', { name: 'Order Placed Successfully!', level: 1, exact: true });
    this.orderDetails = new OrderDetailsComponent(confirmation);
    this.downloadInvoiceButton = confirmation.getByRole('button', { name: 'Download Invoice', exact: true });
    this.viewMyOrdersLink = confirmation.getByRole('link', { name: 'View My Orders', exact: true });
  }

  // Action methods
  async downloadInvoice(): Promise<Download> {
    // Register before clicking so the browser event cannot be missed.
    const [download] = await Promise.all([this.page.waitForEvent('download'), this.downloadInvoiceButton.click()]);
    return download;
  }

  async clickViewMyOrders(): Promise<void> {
    await this.viewMyOrdersLink.click();
  }

  // Verification methods
  async verifyPageLoaded(): Promise<void> {
    await expect(this.page, 'Checkout should navigate to the order confirmation after submission')
      .toHaveURL(url => url.pathname.endsWith('/orders.html') && Boolean(url.searchParams.get('order')));
    await expect(this.heading, 'Order confirmation should show the success heading').toBeVisible();
  }

  async verifyOrderIdInUrl(expectedOrderId: string): Promise<void> {
    // Parse the query value to compare the full ID regardless of parameter order.
    await expect(this.page).toHaveURL(url => url.searchParams.get('order') === expectedOrderId);
  }
}
