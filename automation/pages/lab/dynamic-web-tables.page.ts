import type { Locator, Page } from '@playwright/test';

export class DynamicWebTablesPage {
  readonly heading: Locator;
  readonly appointments: Locator;
  readonly editMode: Locator;
  readonly doctor: Locator;
  readonly saveConfirmation: Locator;
  private readonly saveButton: Locator;

  constructor(private readonly page: Page) {
    const main = page.getByRole('main');
    const form = main.locator('#appointment-form');
    this.heading = main.getByRole('heading', { name: 'Patient Appointment Management', level: 1, exact: true });
    this.appointments = main.getByRole('table', { name: 'Patient appointments', exact: true });
    this.editMode = form.locator('#appointment-edit-mode');
    this.doctor = form.locator('#doctor-name');
    this.saveButton = form.getByRole('button', { name: 'Save Changes', exact: true });
    this.saveConfirmation = main.locator('#appointment-message');
  }

  getAppointmentRow(appointmentId: string): Locator {
    return this.appointments.getByRole('row').filter({
      has: this.page.getByRole('cell', { name: appointmentId, exact: true }),
    });
  }

  selection(appointmentId: string): Locator {
    return this.getAppointmentRow(appointmentId).getByRole('checkbox', {
      name: 'Select appointment ' + appointmentId,
      exact: true,
    });
  }

  async getDoctorNameCell(appointmentId: string): Promise<Locator> {
    const header = this.appointments.getByRole('columnheader', { name: 'Doctor Name', exact: true });
    const column = await header.evaluate(cell => (cell as HTMLTableCellElement).cellIndex);
    return this.getAppointmentRow(appointmentId).getByRole('cell').nth(column);
  }

  async editAppointment(appointmentId: string): Promise<void> {
    await this.getAppointmentRow(appointmentId).getByRole('button', {
      name: 'Edit appointment ' + appointmentId,
      exact: true,
    }).click();
  }

  async updateDoctorName(name: string): Promise<void> {
    await this.doctor.selectOption({ label: name });
  }

  async saveChanges(): Promise<void> {
    await this.saveButton.click();
  }
}
