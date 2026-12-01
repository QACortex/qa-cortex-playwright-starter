import type { Locator, Page } from '@playwright/test';

export class DynamicElementStatesPage {
  readonly heading: Locator;
  readonly requestAccess: Locator;
  readonly successMessage: Locator;

  constructor(page: Page) {
    const main = page.getByRole('main');
    const delayedVisibility = main.getByRole('region', { name: 'Delayed Visibility', exact: true });
    this.heading = main.getByRole('heading', { name: 'Dynamic Element States', level: 1, exact: true });
    this.requestAccess = delayedVisibility.getByRole('button', { name: 'Request Access', exact: true });
    this.successMessage = delayedVisibility.locator('#access-confirmation');
  }
}
