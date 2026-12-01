import { expect, type Locator, type Page } from '@playwright/test';

export class SideNavigationComponent {
  readonly sidebar: Locator;

  constructor(page: Page) {
    this.sidebar = page.getByRole('complementary', { name: 'Scenarios' });
  }

  async expandCategory(category: string): Promise<void> {
    const toggle = this.sidebar.locator('button[aria-expanded]').filter({
      has: this.sidebar.page().getByText(category, { exact: true }),
    });
    await expect(toggle).toBeVisible();
    if (await toggle.getAttribute('aria-expanded') === 'false') {
      await toggle.click();
    }
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }

  async selectMenuItem(category: string, menuItem: string): Promise<void> {
    await this.expandCategory(category);
    await this.sidebar.getByRole('link', { name: menuItem, exact: true }).click();
  }
}
