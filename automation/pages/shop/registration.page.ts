import { expect, type Locator, type Page } from '@playwright/test';
import { enterCredential } from '../../../framework/security/credential-input';

type RegistrationData = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  acceptTerms: boolean;
};

export class RegistrationPage {
  // Locators
  private readonly createAccountTab: Locator;
  private readonly signInTab: Locator;
  private readonly firstName: Locator;
  private readonly lastName: Locator;
  private readonly emailAddress: Locator;
  private readonly password: Locator;
  private readonly confirmPassword: Locator;
  private readonly terms: Locator;
  private readonly submit: Locator;
  private readonly status: Locator;

  // Constructor
  constructor(page: Page) {
    const form = page.getByRole('tabpanel', { name: 'Create Account', exact: true });
    this.createAccountTab = page.getByRole('tab', { name: 'Create Account', exact: true });
    this.signInTab = page.getByRole('tab', { name: 'Sign In', exact: true });
    this.firstName = form.getByLabel('First Name', { exact: true });
    this.lastName = form.getByLabel('Last Name', { exact: true });
    this.emailAddress = form.getByLabel('Email Address', { exact: true });
    this.password = form.getByLabel('Password', { exact: true });
    this.confirmPassword = form.getByLabel('Confirm Password', { exact: true });
    this.terms = form.getByRole('checkbox', { name: 'I accept the Terms and Conditions.', exact: true });
    this.submit = form.getByRole('button', { name: 'Create Account', exact: true });
    this.status = page.getByRole('status').and(page.locator('#registration-success'));
  }

  // Action methods
  async openRegistrationForm(): Promise<void> {
    await this.createAccountTab.click();
  }

  async enterFirstName(firstName: string): Promise<void> {
    await this.firstName.fill(firstName);
  }

  async enterLastName(lastName: string): Promise<void> {
    await this.lastName.fill(lastName);
  }

  async enterEmail(email: string): Promise<void> {
    await enterCredential(this.emailAddress, email);
  }

  async enterPassword(password: string): Promise<void> {
    await enterCredential(this.password, password);
  }

  async enterConfirmationPassword(password: string): Promise<void> {
    await enterCredential(this.confirmPassword, password);
  }

  async setAcceptTerms(acceptTerms: boolean): Promise<void> {
    await this.terms.setChecked(acceptTerms);
  }

  async submitRegistration(): Promise<void> {
    await this.submit.click();
  }

  async openSignInForm(): Promise<void> {
    await this.signInTab.click();
  }

  // Business flow methods
  async registerUser(data: RegistrationData): Promise<void> {
    await this.openRegistrationForm();
    await this.enterFirstName(data.firstName);
    await this.enterLastName(data.lastName);
    await this.enterEmail(data.email);
    await this.enterPassword(data.password);
    await this.enterConfirmationPassword(data.password);
    await this.setAcceptTerms(data.acceptTerms);
    await this.submitRegistration();
    await this.verifyRegistrationSucceeded();
    await this.openSignInForm();
  }

  // Verification methods
  async verifyRegistrationSucceeded(): Promise<void> {
    await expect(this.status).toHaveText('Account created successfully. You can now sign in.');
  }
}
