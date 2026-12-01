import { expect, type Locator, type Page } from '@playwright/test';
import { OrderDetailsComponent } from '../../components/shop/order-details.component';

export class OrderHistoryPage {
  private readonly page: Page;
  readonly orderDetails: OrderDetailsComponent;

  // Locators
  private readonly heading: Locator;
  private readonly orders: Locator;
  private readonly searchInput: Locator;
  private readonly orderDetailsModal: Locator;
  private readonly orderDetailsHeading: Locator;
  private readonly orderDetailsCloseButton: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    const history = page.getByRole('region', { name: 'My Orders', exact: true });
    this.heading = history.getByRole('heading', { name: 'My Orders', level: 1, exact: true });
    this.searchInput = history.getByRole('searchbox', { name: 'Search Orders', exact: true });
    this.orderDetailsModal = page.getByRole('dialog', { name: 'Order Details', exact: true });
    this.orderDetailsHeading = this.orderDetailsModal.getByRole('heading', { name: 'Order Details', exact: true });
    this.orderDetailsCloseButton = this.orderDetailsModal.getByRole('button', { name: 'Close order details', exact: true });
    this.orderDetails = new OrderDetailsComponent(this.orderDetailsModal);
    this.orders = history.getByRole('region', { name: 'Order history table', exact: true }).getByRole('table');
  }

  // Dynamic locator methods
  private getOrderRow(orderId: string): Locator {
    // Match the newly generated order ID independently of the listing order.
    return this.orders.getByRole('row').filter({ has: this.page.getByRole('rowheader', { name: orderId, exact: true }) });
  }

  // Action methods
  async searchOrder(orderId: string): Promise<void> {
    await this.searchInput.fill(orderId);
  }

  async clickViewDetails(orderId: string): Promise<void> {
    await this.getOrderRow(orderId).getByRole('button', { name: 'View Details', exact: true }).click();
  }

  async closeOrderDetailsModal(): Promise<void> {
    // This is the X in the dialog header, separate from the footer Close button.
    await this.orderDetailsCloseButton.click();
  }

  // Verification methods
  async verifySearchResultCount(expectedCount: number): Promise<void> {
    await expect(this.orders.locator('tbody').getByRole('row')).toHaveCount(expectedCount);
  }

  async verifyOrderDate(orderId: string, expectedDate: string): Promise<void> {
    await expect(this.getOrderRow(orderId).getByRole('cell', { name: expectedDate, exact: true })).toBeVisible();
  }

  async verifyOrderPaymentMethod(orderId: string, expectedMethod: string): Promise<void> {
    await expect(this.getOrderRow(orderId).getByRole('cell', { name: expectedMethod, exact: true })).toBeVisible();
  }

  async verifyOrderDetailsModalIsVisible(): Promise<void> {
    await expect(this.orderDetailsModal).toBeVisible();
    await expect(this.orderDetailsHeading).toBeVisible();
  }

  async verifyOrderDetailsModalIsClosed(): Promise<void> {
    await expect(this.orderDetailsModal).toBeHidden();
  }

  async verifyPageLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(url => url.pathname.endsWith('/orders.html') && !url.searchParams.has('order'));
    await expect(this.heading).toBeVisible();
  }

  async verifyOrder(orderId: string, status: string, totalPence: number, itemCount: number): Promise<void> {
    const row = this.getOrderRow(orderId);
    const total = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(totalPence / 100);

    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name: status, exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: total, exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: String(itemCount), exact: true })).toBeVisible();
  }
}
