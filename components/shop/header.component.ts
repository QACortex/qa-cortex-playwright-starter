import { expect, type Locator, type Page } from '@playwright/test';

export class HeaderComponent {
  // Locators
  private readonly cartButton: Locator;
  private readonly cartCount: Locator;
  private readonly logoutButton: Locator;

  // Constructor
  constructor(page: Page) {
    // Scope to the shared header and match the link name as its count changes.
    const header = page.getByRole('banner');
    this.cartButton = header.getByRole('link', { name: /^Shopping cart,/ });
    this.cartCount = this.cartButton.locator('#cart-count');
    this.logoutButton = header.getByRole('button', { name: 'Logout', exact: true });
  }

  // Action methods
  async clickCart(): Promise<void> {
    await this.cartButton.click();
  }

  async clickLogout(): Promise<void> {
    await this.logoutButton.click();
  }

  // Verification methods
  async verifyCartCount(expectedCount: number): Promise<void> {
    // The badge stays visible and displays a literal zero when the cart is empty.
    await expect(this.cartCount).toHaveText(String(expectedCount));
  }
}
