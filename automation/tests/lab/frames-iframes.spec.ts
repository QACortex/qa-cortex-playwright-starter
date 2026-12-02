import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { FramesIframesPage } from '../../pages/lab/frames-iframes.page';
import data from '../../test-data/lab/customer-feedback.json';

test('TC-06 – Handling Iframes', { tag: '@regression' }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const frames = new FramesIframesPage(page);

  await test.step('Open the Lab and select Frames (iFrames)', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Alerts, Frames & Windows', 'Frames (iFrames)');
    await expect(page).toHaveURL(url => url.hash === '#/alerts-frames-windows/frames-iframes');
    await expect(frames.heading).toBeVisible();
  });

  await test.step('Submit customer feedback inside the iframe', async () => {
    await expect(frames.feedbackHeading).toBeVisible();
    await frames.submitFeedback(data);
    await expect(frames.successMessage).toBeVisible();
    await expect(frames.successMessage).toHaveText(data.expectedSuccessMessage);
  });
});
