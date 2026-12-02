import { expect, test } from '@playwright/test';
import { LabHomePage } from '../../pages/lab/lab-home.page';
import { DynamicWebTablesPage } from '../../pages/lab/dynamic-web-tables.page';
import data from '../../test-data/lab/appointment.json';

test('TC-07 – Handling Dynamic Web Tables', { tag: '@regression' }, async ({ page }) => {
  const lab = new LabHomePage(page);
  const table = new DynamicWebTablesPage(page);
  const id = data.appointmentId;

  await test.step('Open the Lab and select Dynamic Web Tables', async () => {
    await lab.open();
    await expect(lab.heading).toBeVisible();
    await lab.sideNavigation.selectMenuItem('Web Tables & Data', 'Dynamic Web Tables');
    await expect(page).toHaveURL(url => url.hash === '#/web-tables-data/dynamic-web-tables');
    await expect(table.heading).toBeVisible();
    await expect(table.appointments).toBeVisible();
  });

  const originalDoctor = await test.step('Identify and select the unique appointment row', async () => {
    await expect(table.getAppointmentRow(id)).toHaveCount(1);
    const doctor = await table.getDoctorNameCell(id);
    await expect(doctor).toHaveText(/\S/);
    const original = (await doctor.innerText()).trim();
    expect(original).not.toBe(data.updatedDoctorName);
    await table.selection(id).check();
    await expect(table.selection(id)).toBeChecked();
    return original;
  });

  await test.step('Change the doctor and verify the saved appointment', async () => {
    await table.editAppointment(id);
    await expect(table.editMode).toBeVisible();
    await expect(table.editMode).toHaveText('Editing ' + id);
    await expect(table.doctor).toBeEnabled();
    await expect(table.doctor).toHaveValue(originalDoctor);
    await table.updateDoctorName(data.updatedDoctorName);
    await table.saveChanges();
    await expect(table.saveConfirmation).toBeVisible();
    await expect(table.saveConfirmation).toHaveText(id + ' updated.');
    await expect(table.getAppointmentRow(id)).toHaveCount(1);
    await expect(await table.getDoctorNameCell(id)).toHaveText(data.updatedDoctorName);
  });
});
