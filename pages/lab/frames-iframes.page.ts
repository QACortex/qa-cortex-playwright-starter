import type { FrameLocator, Locator, Page } from '@playwright/test';

export class FramesIframesPage {
  readonly heading: Locator;
  readonly feedbackHeading: Locator;
  readonly successMessage: Locator;
  private readonly feedbackFrame: FrameLocator;
  private readonly nameInput: Locator;
  private readonly emailInput: Locator;
  private readonly rating: Locator;
  private readonly comments: Locator;
  private readonly submitButton: Locator;

  constructor(page: Page) {
    this.heading = page.getByRole('heading', { name: 'Frames (iFrames)', level: 1, exact: true });
    this.feedbackFrame = page.frameLocator('iframe#customer-feedback-frame');
    this.feedbackHeading = this.feedbackFrame.getByRole('heading', { name: 'Customer Feedback', exact: true });
    this.nameInput = this.feedbackFrame.getByLabel('Customer Name', { exact: true });
    this.emailInput = this.feedbackFrame.getByLabel('Email Address', { exact: true });
    this.rating = this.feedbackFrame.getByLabel('Rating', { exact: true });
    this.comments = this.feedbackFrame.getByLabel(/^Comments/);
    this.submitButton = this.feedbackFrame.getByRole('button', { name: 'Submit Feedback', exact: true });
    this.successMessage = this.feedbackFrame.getByRole('status');
  }

  async submitFeedback(data: { customerName: string; email: string; rating: string; comments: string }): Promise<void> {
    await this.nameInput.fill(data.customerName);
    await this.emailInput.fill(data.email);
    await this.rating.selectOption({ label: '5 – ' + data.rating });
    await this.comments.fill(data.comments);
    await this.submitButton.click();
  }
}
