
import { expect, type Locator, type Page } from '@playwright/test';
import { enterCredential } from '../../../framework/security/credential-input';
import { assertApprovedShopUrl } from './shop-url';

export class AuthPage {
  private readonly page: Page;

  // Locators
  private readonly signInTab: Locator;
  private readonly signInHeading: Locator;
  private readonly emailInput: Locator;
  private readonly passwordInput: Locator;
  private readonly passwordVisibilityButton: Locator;
  private readonly rememberMeCheckbox: Locator;
  private readonly signInButton: Locator;

  // Constructor
  constructor(page: Page) {
    this.page = page;

    this.signInTab = page.getByRole('tab', { name: 'Sign In', exact: true });

    const signInPanel = page.getByRole('tabpanel', { name: 'Sign In', exact: true });

    this.signInHeading = signInPanel.getByRole('heading', { name: 'Sign in to your account', exact: true });
    this.emailInput = signInPanel.getByRole('textbox', { name: 'Email Address', exact: true });
    this.passwordInput = signInPanel.getByLabel('Password', { exact: true });
    this.passwordVisibilityButton = signInPanel.getByRole('button', { name: 'Show password', exact: true });
    this.rememberMeCheckbox = signInPanel.getByRole('checkbox', { name: 'Remember me', exact: true });
    this.signInButton = signInPanel.getByRole('button', { name: 'Sign In', exact: true });
  }

  // Navigation methods
  async open(): Promise<void> {
    await this.page.goto('./');
  }

  // Action methods
  async enterEmail(email: string): Promise<void> {
    assertApprovedShopUrl(this.page.url(), '/shop/', '/shop/index.html');
    await enterCredential(this.emailInput, email);
  }

  async enterPassword(password: string): Promise<void> {
    assertApprovedShopUrl(this.page.url(), '/shop/', '/shop/index.html');
    await enterCredential(this.passwordInput, password);
  }

  async setRememberMe(rememberMe: boolean): Promise<void> {
    await this.rememberMeCheckbox.setChecked(rememberMe);
  }

  async clickSignIn(): Promise<void> {
    await this.signInButton.click();
  }

  // Business flow methods
  async signIn(email: string, password: string, rememberMe: boolean): Promise<void> {
    await this.verifySignInTabIsSelected();
    await this.enterEmail(email);
    await this.enterPassword(password);
    await this.setRememberMe(rememberMe);
    await this.clickSignIn();
  }

  // Verification methods
  async verifyPageLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/shop\/index\.html$/);
    await expect(this.signInHeading).toBeVisible();
    await expect(this.emailInput).toBeVisible();
    await expect(this.passwordInput).toBeVisible();
  }

  async verifySignInTabIsSelected(): Promise<void> {
    await expect(this.signInTab).toHaveAttribute('aria-selected', 'true');
  }

  async verifyRememberMeIsChecked(): Promise<void> {
    await expect(this.rememberMeCheckbox).toBeChecked();
  }

  async verifyRememberMeIsUnchecked(): Promise<void> {
    await expect(this.rememberMeCheckbox).not.toBeChecked();
  }
}
