
import { expect, test } from '@playwright/test';
import { AuthPage } from '../../pages/shop/auth.page';

test.describe('Authentication', () => {
  test('Verify successful sign-in with valid credentials', async ({ page }) => {
    // Test data
    const { QA_USERNAME: email, QA_PASSWORD: password } = process.env;

    if (!email || !password) {
      throw new Error('Set QA_USERNAME and QA_PASSWORD before running the shop authentication test.');
    }

    // Page objects
    const authPage = new AuthPage(page);

    // Launch the application
    await authPage.open();

    // Verify Sign In tab is selected
    await authPage.verifySignInTabIsSelected();

    // Enter credentials
    await authPage.enterEmail(email);
    await authPage.enterPassword(password);

    // Select and verify Remember me
    await authPage.setRememberMe(true);
    await authPage.verifyRememberMeIsChecked();

    // Sign in
    await authPage.clickSignIn();

    // Verify successful navigation
    await expect(page).toHaveURL(/\/products\.html$/);
    await expect(page.getByRole('heading', { name: 'All Products', level: 1, exact: true })).toBeVisible();
  });
});
