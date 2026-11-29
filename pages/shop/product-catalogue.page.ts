import { expect, type Locator, type Page } from '@playwright/test';

export class ProductCataloguePage {
  private readonly page: Page;

  // Locators
  private readonly catalogueHeading: Locator;
  private readonly productCards: Locator;
  private readonly categoryOptions: Locator;
  private readonly brandOptions: Locator;
  private readonly sortByDropdown: Locator;
  private readonly clearAllButton: Locator;
  private readonly searchInput: Locator;
  private readonly searchSuggestions: Locator;
  private readonly productDetails: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    // The same catalogue region is renamed after a suggestion is selected.
    const catalogue = page.getByRole('region', { name: /^(All Products|Search Results)$/ });
    const filters = page.getByRole('complementary', { name: 'Filter Products', exact: true });
    this.catalogueHeading = catalogue.getByRole('heading', { name: 'All Products', level: 1, exact: true });
    this.productCards = catalogue.getByRole('article');
    this.categoryOptions = filters.locator('#category-options');
    this.brandOptions = filters.locator('#brand-options');
    this.sortByDropdown = catalogue.getByRole('combobox', { name: 'Sort By', exact: true });
    this.clearAllButton = filters.getByRole('button', { name: /Clear All$/ });
    this.searchInput = catalogue.getByRole('combobox', { name: 'Search for products, brands or categories', exact: true });
    this.searchSuggestions = catalogue.getByRole('listbox', { name: 'Product suggestions', exact: true });
    this.productDetails = page.getByRole('dialog');
  }

  // Dynamic locator methods
  private getProductCard(productName: string): Locator {
    // Identical cart buttons belong to different cards, so match the exact product heading first.
    return this.productCards.filter({ has: this.page.getByRole('heading', { name: productName, exact: true }) });
  }

  private getFilterCheckbox(options: Locator, name: string): Locator {
    // Filter labels append a dynamic result count to the category or brand name.
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return options.getByRole('checkbox', { name: new RegExp(`^${escapedName} \\(\\d+\\)$`) });
  }

  private getSearchSuggestion(productName: string): Locator {
    // Each option's accessible name starts with the product name followed by its category.
    const escapedName = productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.searchSuggestions.getByRole('option', { name: new RegExp(`^${escapedName} `) });
  }

  // Action methods
  async enterSearchText(searchText: string): Promise<void> {
    await this.searchInput.fill(searchText);
  }

  async selectSearchSuggestion(productName: string): Promise<void> {
    await this.getSearchSuggestion(productName).click();
  }

  async setCategory(category: string, checked: boolean): Promise<void> {
    await this.getFilterCheckbox(this.categoryOptions, category).setChecked(checked);
  }

  async setBrand(brand: string, checked: boolean): Promise<void> {
    await this.getFilterCheckbox(this.brandOptions, brand).setChecked(checked);
  }

  async selectSortBy(sortOption: string): Promise<void> {
    await this.sortByDropdown.selectOption({ label: sortOption });
  }

  async clearFilters(): Promise<void> {
    await this.clearAllButton.click();
    // Clear All resets the checkboxes but preserves the selected sort order.
    await this.selectSortBy('Default');
  }

  async openProductDetails(productName: string): Promise<void> {
    await this.getProductCard(productName).getByRole('button', { name: `View details for ${productName}`, exact: true }).click();
  }

  async closeProductDetails(): Promise<void> {
    await this.productDetails.getByRole('button', { name: 'Close product details', exact: true }).click();
  }

  async addProductToCart(productName: string): Promise<void> {
    await this.getProductCard(productName).getByRole('button', { name: 'Add to Cart', exact: true }).click();
  }

  async addProductToCartFromDetails(): Promise<void> {
    // Scope to the dialog because the catalogue also has Add to Cart buttons.
    await this.productDetails.getByRole('button', { name: 'Add to Cart', exact: true }).click();
  }

  // Data extraction methods
  async getProductPrice(productName: string): Promise<number> {
    return this.readSellingPrice(this.getProductCard(productName));
  }

  async getProductDetailsPrice(): Promise<number> {
    return this.readSellingPrice(this.productDetails);
  }

  private async readSellingPrice(container: Locator): Promise<number> {
    // The shop puts the current GBP price in strong and the original price in del.
    const price = container.locator('.product-price strong');
    await expect(price).toBeVisible();
    const priceText = (await price.innerText()).trim();
    const pounds = /^£\s*((?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2})$/.exec(priceText)?.[1];
    const value = Number(pounds?.replaceAll(',', ''));
    if (!Number.isFinite(value)) {
      throw new Error(`Could not parse the shop selling price "${priceText}" as a GBP amount.`);
    }
    return value;
  }

  // Verification methods
  async verifyPageLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/products\.html$/);
    await expect(this.catalogueHeading).toBeVisible();
  }

  async verifyProductIsDisplayed(productName: string): Promise<void> {
    await expect(this.getProductCard(productName)).toBeVisible();
  }

  async verifySearchSuggestionIsDisplayed(productName: string): Promise<void> {
    await expect(this.getSearchSuggestion(productName)).toBeVisible();
  }

  async verifyProductDetailsName(productName: string): Promise<void> {
    await expect(this.productDetails.getByRole('heading', { name: productName, exact: true })).toBeVisible();
  }
}
