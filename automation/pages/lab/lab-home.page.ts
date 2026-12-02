import type { Locator, Page } from '@playwright/test';
import { SideNavigationComponent } from '../../components/lab/side-navigation.component';
import project from '../../../framework/configuration/project.cjs';

export class LabHomePage {
  readonly heading: Locator;
  readonly sideNavigation: SideNavigationComponent;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole('heading', { name: 'Test Automation Lab', exact: true });
    this.sideNavigation = new SideNavigationComponent(page);
  }

  async open(): Promise<void> {
    const lab = project.resolveEnvironment().targets?.lab;
    if (!lab) throw new Error('The Lab example requires environments.<profile>.targets.lab in config/project.config.ts.');
    await this.page.goto(lab);
  }
}
