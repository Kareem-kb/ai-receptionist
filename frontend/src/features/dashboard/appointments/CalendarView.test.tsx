import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CalendarPage from './CalendarView';

const TEST_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('CalendarPage', () => {
  it('navigates between days and switches to week view', async () => {
    const user = userEvent.setup();
    const appointmentTime = new Date();
    appointmentTime.setHours(10, 0, 0, 0);

    render(
      <CalendarPage
        appointments={[{
          id: 'appointment-1',
          doctor_id: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
          patient_name: 'Calendar Test Patient',
          patient_phone: '+966000000000',
          start_time: appointmentTime.toISOString(),
          status: 'scheduled',
          visit_reason: 'Calendar navigation test',
          doctor_name: 'Dr. Test',
        }]}
        doctors={[]}
        timeZone={TEST_TIME_ZONE}
        onCreate={vi.fn()}
        onReschedule={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );

    expect(screen.getAllByText('Calendar Test Patient').length).toBeGreaterThan(0);
    expect(screen.queryByText('Day at a glance')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.queryByText('Calendar Test Patient')).not.toBeInTheDocument();
    expect(screen.getByText('No appointments on this day.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getAllByText('Calendar Test Patient').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: 'Week' }));
    expect(screen.getByRole('tab', { name: 'Week' })).toHaveAttribute('data-active');

    await user.click(screen.getByRole('tab', { name: 'Month' }));
    expect(screen.getByRole('tab', { name: 'Month' })).toHaveAttribute('data-active');
  });

  it('limits month navigation to four months ahead', async () => {
    const user = userEvent.setup();
    render(<CalendarPage appointments={[]} doctors={[]} timeZone={TEST_TIME_ZONE} onCreate={vi.fn()} onReschedule={vi.fn()} onStatusChange={vi.fn()} />);

    await user.click(screen.getByRole('tab', { name: 'Month' }));
    const nextMonth = screen.getByRole('button', { name: 'Next month' });
    for (let month = 0; month < 4; month += 1) await user.click(nextMonth);
    expect(nextMonth).toBeDisabled();
  });

  it('shows multiple doctors at the same time and opens selected appointment details', async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    const appointmentTime = new Date();
    appointmentTime.setHours(10, 0, 0, 0);
    const appointments = [
      {
        id: 'appointment-one',
        doctor_id: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
        patient_name: 'Patient One',
        patient_phone: '+966500000001',
        start_time: appointmentTime.toISOString(),
        status: 'scheduled' as const,
        visit_reason: 'First patient reason',
        doctor_name: 'Dr. One',
      },
      {
        id: 'appointment-two',
        doctor_id: '2a3ee109-1313-4bad-852a-5ee8bc7fdc87',
        patient_name: 'Patient Two',
        patient_phone: '+966500000002',
        start_time: appointmentTime.toISOString(),
        status: 'scheduled' as const,
        visit_reason: 'Second patient reason',
        doctor_name: 'Dr. Two',
      },
    ];

    render(<CalendarPage appointments={appointments} doctors={[]} timeZone={TEST_TIME_ZONE} onCreate={vi.fn()} onReschedule={vi.fn()} onStatusChange={onStatusChange} />);

    expect(screen.getAllByText('Patient One').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Patient Two').length).toBeGreaterThan(0);
    await user.click(screen.getByText('Patient Two').closest('button')!);
    expect(screen.getByText('Second patient reason')).toBeInTheDocument();
    expect(screen.getAllByText('Dr. Two').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Cancel appointment' }));
    expect(onStatusChange).toHaveBeenCalledWith('appointment-two', 'cancelled');
  });

  it('creates an appointment from the doctor and patient form', async () => {
    const user = userEvent.setup();
    const appointmentTime = new Date();
    appointmentTime.setDate(appointmentTime.getDate() + 1);
    if (appointmentTime.getDay() === 5) appointmentTime.setDate(appointmentTime.getDate() + 1);
    appointmentTime.setHours(10, 0, 0, 0);
    const onCreate = vi.fn().mockResolvedValue({
      id: 'created-appointment',
      doctor_id: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
      patient_name: 'New Patient',
      patient_phone: '+966500000003',
      start_time: appointmentTime.toISOString(),
      status: 'scheduled',
      visit_reason: 'New visit reason',
      doctor_name: 'Dr. One',
    });

    render(
      <CalendarPage
        appointments={[]}
        doctors={[{ id: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf', name: 'Dr. One', department: 'Dental', rank: 'Specialist' }]}
        timeZone={TEST_TIME_ZONE}
        onCreate={onCreate}
        onReschedule={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Create appointment' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Doctor' }), '0a83a43f-2b92-4816-a194-a4ed86cbb0cf');
    await user.type(screen.getByLabelText('Patient name'), 'New Patient');
    await user.type(screen.getByLabelText('Patient phone'), '+966500000003');
    await user.type(screen.getByLabelText('Date'), appointmentTime.toISOString().slice(0, 10));
    await user.click(screen.getByRole('combobox', { name: 'Time' }));
    await user.click(await screen.findByRole('option', { name: '10:00 AM' }));
    await user.type(screen.getByLabelText('Reason for visit'), 'New visit reason');
    await user.click(screen.getByRole('button', { name: 'Create appointment' }));

    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      doctorId: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
      patientName: 'New Patient',
      time: '10:00',
    }));
  });

  it('opens appointment details and reschedules from the popup', async () => {
    const initialDate = new Date();
    initialDate.setHours(10, 0, 0, 0);
    const appointmentTime = new Date(initialDate);
    appointmentTime.setDate(appointmentTime.getDate() + 1);
    if (appointmentTime.getDay() === 5) appointmentTime.setDate(appointmentTime.getDate() + 1);
    const rescheduledTime = new Date(appointmentTime);
    rescheduledTime.setHours(10, 30, 0, 0);
    const appointment = {
      id: 'appointment-reschedule',
      doctor_id: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
      patient_name: 'Reschedule Patient',
      patient_phone: '+966500000004',
      start_time: appointmentTime.toISOString(),
      status: 'scheduled' as const,
      visit_reason: 'Follow-up visit',
      doctor_name: 'Dr. One',
    };
    const onReschedule = vi.fn().mockResolvedValue({ ...appointment, start_time: rescheduledTime.toISOString() });

    render(
      <CalendarPage
        appointments={[appointment]}
        doctors={[{ id: appointment.doctor_id, name: 'Dr. One', department: 'Dental', rank: 'Specialist' }]}
        timeZone={TEST_TIME_ZONE}
        onCreate={vi.fn()}
        onReschedule={onReschedule}
        onStatusChange={vi.fn()}
      />,
    );
    const user = userEvent.setup();

    const daysAhead = Math.round((appointmentTime.getTime() - initialDate.getTime()) / 86_400_000);
    for (let day = 0; day < daysAhead; day += 1) {
      await user.click(screen.getByRole('button', { name: 'Next day' }));
    }

    await user.click(screen.getByRole('button', { name: /Reschedule Patient/ }));
    expect(screen.getByText('Follow-up visit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reschedule' }));
    expect(screen.getByRole('heading', { name: 'Reschedule appointment' })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Time' }));
    await user.click(await screen.findByRole('option', { name: '10:30 AM' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(onReschedule).toHaveBeenCalledWith(appointment.id, expect.objectContaining({ time: '10:30' }));
  });
});
