import type { Locator, Page } from '@playwright/test';

export class DynamicTextAttributesPage {
  readonly heading: Locator;
  readonly startShipmentButton: Locator;
  readonly shipmentStatus: Locator;

  constructor(page: Page) {
    const main = page.getByRole('main');
    const shipment = main.getByRole('region', { name: 'Dynamic Text (Status Change)', exact: true });
    this.heading = main.getByRole('heading', { name: 'Dynamic Text & Attributes', level: 1, exact: true });
    this.startShipmentButton = shipment.getByRole('button', { name: 'Start Shipment', exact: true });
    this.shipmentStatus = shipment.getByRole('status');
  }

  async startShipment(): Promise<void> {
    await this.startShipmentButton.click();
  }
}
