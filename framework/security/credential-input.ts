import { expect, type Locator } from '@playwright/test';

export async function enterCredential(input: Locator, value: string): Promise<void> {
  await expect(input).toBeEditable();
  // Playwright's fill step title records the value. Evaluation records a generic step title.
  await input.evaluate((element, credential) => {
    if (!(element instanceof HTMLInputElement) || element.disabled || element.readOnly) {
      throw new Error('Credential input is not editable.');
    }
    element.focus();
    element.value = credential;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
