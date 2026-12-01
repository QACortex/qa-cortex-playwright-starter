import type { Locator, Page } from '@playwright/test';

export class UserInformationPage {
  readonly heading: Locator;
  readonly fullName: Locator;
  readonly email: Locator;
  readonly currentAddress: Locator;
  readonly employeeId: Locator;
  readonly submittedDetails: Locator;
  readonly submittedName: Locator;
  readonly submittedEmail: Locator;
  readonly submittedAddress: Locator;
  readonly submittedEmployeeId: Locator;
  private readonly submitButton: Locator;

  constructor(page: Page) {
    const form = page.locator('#textBoxForm');
    this.heading = form.getByRole('heading', { name: 'User Information Form' });
    this.fullName = form.getByLabel('Full Name', { exact: true });
    this.email = form.getByLabel('Email Address', { exact: true });
    this.currentAddress = form.getByLabel('Current Address', { exact: true });
    this.employeeId = form.locator('#employeeId');
    this.submitButton = form.getByRole('button', { name: 'Submit', exact: true });
    this.submittedDetails = form.locator('#output');
    this.submittedName = this.submittedDetails.locator('#outName');
    this.submittedEmail = this.submittedDetails.locator('#outEmail');
    this.submittedAddress = this.submittedDetails.locator('#outCur');
    this.submittedEmployeeId = this.submittedDetails.locator('#outEmployeeId');
  }

  async fillDetails(data: { fullName: string; email: string; currentAddress: string }): Promise<void> {
    await this.fullName.fill(data.fullName);
    await this.email.fill(data.email);
    await this.currentAddress.fill(data.currentAddress);
  }

  async submit(): Promise<void> {
    await this.submitButton.click();
  }
}
