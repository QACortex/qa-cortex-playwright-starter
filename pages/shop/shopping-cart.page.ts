import { expect, type Locator, type Page } from '@playwright/test';

export class ShoppingCartPage {
  private readonly page: Page;

  // Locators
  private readonly cartHeading: Locator;
  private readonly cartTable: Locator;
  private readonly couponInput: Locator;
  private readonly applyCouponButton: Locator;
  private readonly appliedCoupon: Locator;
  private readonly totalItems: Locator;
  private readonly orderSubtotal: Locator;
  private readonly discount: Locator;
  private readonly deliveryCharge: Locator;
  private readonly grandTotal: Locator;
  private readonly proceedToCheckoutButton: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    const main = page.getByRole('main');
    const summary = main.getByRole('region', { name: 'Order Summary', exact: true });
    this.cartHeading = main.getByRole('heading', { name: 'Shopping Cart', level: 1, exact: true });
    this.cartTable = main.getByRole('table', { name: 'Cart Items', exact: true });
    this.couponInput = summary.getByRole('textbox', { name: 'Coupon Code', exact: true });
    this.applyCouponButton = summary.getByRole('button', { name: 'Apply Coupon', exact: true });
    this.appliedCoupon = summary.locator('#applied-coupon');
    this.totalItems = summary.locator('#summary-quantity');
    this.orderSubtotal = summary.locator('#summary-subtotal');
    this.discount = summary.locator('#summary-discount');
    this.deliveryCharge = summary.locator('#summary-delivery');
    this.grandTotal = summary.locator('#grand-total');
    this.proceedToCheckoutButton = summary.getByRole('button', { name: 'Proceed to Checkout', exact: true });
  }

  // Dynamic locator methods
  private getProductRow(productName: string): Locator {
    // The row header also includes stock information, so match the exact product text inside it.
    const product = this.page.getByRole('rowheader').getByText(productName, { exact: true });
    return this.cartTable.getByRole('row').filter({ has: product });
  }

  // Action methods
  async enterCouponCode(couponCode: string): Promise<void> {
    await this.couponInput.fill(couponCode);
  }

  async clickApplyCoupon(): Promise<void> {
    await this.applyCouponButton.click();
  }

  async clickProceedToCheckout(): Promise<void> {
    await this.proceedToCheckoutButton.click();
  }

  // Verification methods
  async verifyPageLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/cart\.html$/);
    await expect(this.cartHeading).toBeVisible();
  }

  async verifyProductIsDisplayed(productName: string): Promise<void> {
    await expect(this.getProductRow(productName)).toBeVisible();
  }

  async verifyProductUnitPrice(productName: string, expectedPence: number): Promise<void> {
    await expect(this.getProductRow(productName).locator('[data-column="Unit price"]')).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyProductQuantity(productName: string, expectedQuantity: number): Promise<void> {
    const quantity = this.getProductRow(productName).getByRole('textbox', { name: `Quantity for ${productName}`, exact: true });
    await expect(quantity).toHaveValue(String(expectedQuantity));
  }

  async verifyProductSubtotal(productName: string, expectedPence: number): Promise<void> {
    await expect(this.getProductRow(productName).locator('[data-column="Subtotal"]')).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyTotalItems(expectedCount: number): Promise<void> {
    await expect(this.totalItems).toHaveText(String(expectedCount));
  }

  async verifyOrderSubtotal(expectedPence: number): Promise<void> {
    await expect(this.orderSubtotal).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyCouponApplied(couponCode: string): Promise<void> {
    await expect(this.appliedCoupon.getByText(couponCode, { exact: true })).toBeVisible();
    await expect(this.appliedCoupon).toContainText('applied.');
  }

  async verifyDiscount(expectedPence: number): Promise<void> {
    // The summary displays a deduction with a minus sign, but zero without one.
    await expect(this.discount).toHaveText(this.formatPrice(0 - expectedPence));
  }

  async verifyDeliveryCharge(expectedPence: number): Promise<void> {
    await expect(this.deliveryCharge).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyGrandTotal(expectedPence: number): Promise<void> {
    await expect(this.grandTotal).toHaveText(this.formatPrice(expectedPence));
  }

  private formatPrice(pence: number): string {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
  }
}
