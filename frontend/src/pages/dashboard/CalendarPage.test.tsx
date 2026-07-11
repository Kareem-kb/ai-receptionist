import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import CalendarPage from './CalendarPage';

describe('CalendarPage', () => {
  it('navigates between days and switches to week view', async () => {
    const user = userEvent.setup();
    const appointmentTime = new Date();
    appointmentTime.setHours(10, 0, 0, 0);

    render(
      <CalendarPage
        appointments={[{
          id: 'appointment-1',
          patient_name: 'Calendar Test Patient',
          patient_phone: '+966000000000',
          start_time: appointmentTime.toISOString(),
          status: 'confirmed',
          visit_reason: 'Calendar navigation test',
          doctor_name: 'Dr. Test',
        }]}
      />,
    );

    expect(screen.getAllByText('Calendar Test Patient').length).toBeGreaterThan(0);
    expect(screen.getByText('Day at a glance')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.queryByText('Calendar Test Patient')).not.toBeInTheDocument();
    expect(screen.getByText('No appointments on this day.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getAllByText('Calendar Test Patient').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: 'Week' }));
    expect(screen.getByText('Week at a glance')).toBeInTheDocument();
    expect(screen.getAllByText('Calendar Test Patient').length).toBeGreaterThan(0);
  });
});
