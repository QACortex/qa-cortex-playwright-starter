import { expect, test } from '../../fixtures/lab/lab.fixture';
import { FramesIframesPage } from '../../pages/lab/frames-iframes.page';
import data from '../../test-data/lab/customer-feedback.json';

test('TC-06 – Handling Iframes', { tag: '@regression' }, async ({ page, labHomePage }) => {
  const frames = new FramesIframesPage(page);

  await test.step('Open the Lab and select Frames (iFrames)', async () => {
    await labHomePage.open();
    await expect(labHomePage.heading).toBeVisible();
    await labHomePage.sideNavigation.selectMenuItem('Alerts, Frames & Windows', 'Frames (iFrames)');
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
