import { expect, type Locator, type Page } from '@playwright/test';

export class CheckoutPage {
  private readonly page: Page;

  // Locators
  private readonly checkoutHeading: Locator;
  private readonly firstName: Locator;
  private readonly lastName: Locator;
  private readonly emailAddress: Locator;
  private readonly phoneNumber: Locator;
  private readonly addressLine1: Locator;
  private readonly addressLine2: Locator;
  private readonly city: Locator;
  private readonly postcode: Locator;
  private readonly country: Locator;
  private readonly deliveryOptions: Locator;
  private readonly paymentOptions: Locator;
  private readonly demoPaymentNotice: Locator;
  private readonly cardholderName: Locator;
  private readonly cardNumber: Locator;
  private readonly expiryDate: Locator;
  private readonly cvv: Locator;
  private readonly summaryProducts: Locator;
  private readonly totalItems: Locator;
  private readonly orderSubtotal: Locator;
  private readonly discountLabel: Locator;
  private readonly discount: Locator;
  private readonly deliveryCharge: Locator;
  private readonly grandTotal: Locator;
  private readonly termsAndConditions: Locator;
  private readonly placeOrderButton: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    const main = page.getByRole('main');
    const shipping = main.getByRole('region', { name: 'Shipping Address', exact: true });
    const payment = main.getByRole('region', { name: 'Payment Method', exact: true });
    // Summary controls and amounts belong to this checkout region.
    const summary = main.getByRole('region', { name: 'Order Summary', exact: true });
    this.checkoutHeading = main.getByRole('heading', { name: 'Checkout', exact: true, level: 1 });
    this.firstName = shipping.getByRole('textbox', { name: 'First Name', exact: true });
    this.lastName = shipping.getByRole('textbox', { name: 'Last Name', exact: true });
    this.emailAddress = shipping.getByRole('textbox', { name: 'Email Address', exact: true });
    this.phoneNumber = shipping.getByRole('textbox', { name: 'Phone Number', exact: true });
    this.addressLine1 = shipping.getByRole('textbox', { name: 'Address Line 1', exact: true });
    this.addressLine2 = shipping.getByRole('textbox', { name: 'Address Line 2 (optional)', exact: true });
    this.city = shipping.getByRole('textbox', { name: 'City', exact: true });
    this.postcode = shipping.getByRole('textbox', { name: 'Postcode', exact: true });
    this.country = shipping.getByRole('combobox', { name: 'Country', exact: true });
    this.deliveryOptions = main.getByRole('group', { name: 'Delivery Method', exact: true });
    this.paymentOptions = payment.getByRole('group', { name: 'Payment Method', exact: true });
    this.demoPaymentNotice = payment.getByText('Demo payment only. Do not enter real card details.', { exact: true });
    this.cardholderName = payment.getByRole('textbox', { name: 'Cardholder Name', exact: true });
    this.cardNumber = payment.getByRole('textbox', { name: 'Card Number', exact: true });
    this.expiryDate = payment.getByRole('textbox', { name: 'Expiry Date (MM/YY)', exact: true });
    // The CVV label also contains the example value in the rendered markup.
    this.cvv = payment.locator('#card-cvv');
    this.summaryProducts = summary.getByRole('listitem');
    this.totalItems = summary.locator('#summary-quantity');
    this.orderSubtotal = summary.locator('#summary-subtotal');
    this.discountLabel = summary.locator('#discount-label');
    this.discount = summary.locator('#summary-discount');
    this.deliveryCharge = summary.locator('#summary-delivery');
    this.grandTotal = summary.locator('#grand-total');
    this.termsAndConditions = summary.getByRole('checkbox', { name: 'I agree to the', exact: true });
    this.placeOrderButton = summary.getByRole('button', { name: 'Place Order', exact: true });
  }

  // Dynamic locator methods
  private getOrderSummaryProduct(productName: string): Locator {
    // Checkout can show products in a different order from the cart.
    return this.summaryProducts.filter({ has: this.page.getByText(productName, { exact: true }) });
  }

  private getDeliveryMethodRadioButton(deliveryMethod: string): Locator {
    // The radio name includes the delivery time and a price that can change.
    const label = this.page.getByText(deliveryMethod, { exact: true });
    return this.deliveryOptions.locator('label').filter({ has: label }).getByRole('radio');
  }

  private getPaymentMethodRadioButton(paymentMethod: string): Locator {
    return this.paymentOptions.getByRole('radio', { name: paymentMethod, exact: true });
  }

  // Action methods
  async enterPhoneNumber(phoneNumber: string): Promise<void> {
    await this.phoneNumber.fill(phoneNumber);
  }

  async enterAddressLine1(addressLine1: string): Promise<void> {
    await this.addressLine1.fill(addressLine1);
  }

  async enterAddressLine2(addressLine2: string): Promise<void> {
    await this.addressLine2.fill(addressLine2);
  }

  async enterCity(city: string): Promise<void> {
    await this.city.fill(city);
  }

  async enterPostcode(postcode: string): Promise<void> {
    await this.postcode.fill(postcode);
  }

  async selectCountry(country: string): Promise<void> {
    await this.country.selectOption({ label: country });
  }

  async selectDeliveryMethod(deliveryMethod: string): Promise<void> {
    await this.getDeliveryMethodRadioButton(deliveryMethod).check();
  }

  async selectPaymentMethod(paymentMethod: string): Promise<void> {
    await this.getPaymentMethodRadioButton(paymentMethod).check();
  }

  async enterCardholderName(cardholderName: string): Promise<void> {
    await this.cardholderName.fill(cardholderName);
  }

  async enterCardNumber(cardNumber: string): Promise<void> {
    // The simulator accepts the demo card number as plain digits.
    await this.cardNumber.fill(cardNumber);
  }

  async enterExpiryDate(expiryDate: string): Promise<void> {
    await this.expiryDate.fill(expiryDate);
  }

  async enterCvv(cvv: string): Promise<void> {
    await this.cvv.fill(cvv);
  }

  async setTermsAndConditions(checked: boolean): Promise<void> {
    await this.termsAndConditions.setChecked(checked);
  }

  async clickPlaceOrder(): Promise<void> {
    await this.placeOrderButton.click();
  }

  // Verification methods
  async verifyPageLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/checkout\.html$/);
    await expect(this.checkoutHeading).toBeVisible();
  }

  async verifyDemoPayment(): Promise<void> {
    await expect(this.demoPaymentNotice).toBeVisible();
  }

  async verifyCustomerDetails(firstName: string, lastName: string, emailAddress: string): Promise<void> {
    // Validate the account details that checkout pre-populates before filling the shipping fields.
    await expect(this.firstName).toHaveValue(firstName);
    await expect(this.lastName).toHaveValue(lastName);
    await expect.poll(async () => {
      const values = await this.emailAddress.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
      return values.length === 1 && values[0] === emailAddress;
    }, { message: 'Checkout email matches the signed-in account' }).toBe(true);
  }

  async verifyDeliveryMethodIsSelected(deliveryMethod: string): Promise<void> {
    await expect(this.getDeliveryMethodRadioButton(deliveryMethod)).toBeChecked();
  }

  async verifyPaymentMethodIsSelected(paymentMethod: string): Promise<void> {
    await expect(this.getPaymentMethodRadioButton(paymentMethod)).toBeChecked();
  }

  async verifyProductIsDisplayed(productName: string): Promise<void> {
    await expect(this.getOrderSummaryProduct(productName)).toBeVisible();
  }

  async verifyProductQuantity(productName: string, quantity: number): Promise<void> {
    await expect(this.getOrderSummaryProduct(productName).getByText(`Qty: ${quantity}`, { exact: true })).toBeVisible();
  }

  async verifyProductPrice(productName: string, expectedPence: number): Promise<void> {
    await expect(this.getOrderSummaryProduct(productName).locator(':scope > strong')).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyTotalItems(expectedCount: number): Promise<void> {
    await expect(this.totalItems).toHaveText(String(expectedCount));
  }

  async verifyOrderSubtotal(expectedPence: number): Promise<void> {
    await expect(this.orderSubtotal).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyCouponApplied(couponCode: string): Promise<void> {
    await expect(this.discountLabel).toHaveText(`Discount (${couponCode})`);
  }

  async verifyDiscount(expectedPence: number): Promise<void> {
    await expect(this.discount).toHaveText(this.formatPrice(0 - expectedPence));
  }

  async verifyDeliveryCharge(expectedPence: number): Promise<void> {
    // Standard shows a Free prefix, while Express shows only its amount.
    const expectedAmount = this.formatPrice(expectedPence);
    await expect(this.deliveryCharge).toHaveText(expectedPence === 0 ? `Free · ${expectedAmount}` : expectedAmount);
  }

  async verifyGrandTotal(expectedPence: number): Promise<void> {
    await expect(this.grandTotal).toHaveText(this.formatPrice(expectedPence));
  }

  async verifyTermsAndConditionsIsChecked(): Promise<void> {
    await expect(this.termsAndConditions).toBeChecked();
  }

  private formatPrice(pence: number): string {
    // Keep the expected amount in integer pence until formatting it for the UI.
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
  }
}
