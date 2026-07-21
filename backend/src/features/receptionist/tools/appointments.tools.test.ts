import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn(),
  saveWorkflowState: vi.fn(),
}));

vi.mock('@/features/appointments/appointments.service.js', () => ({
  bookAppointment: vi.fn(),
  cancelAppointment: vi.fn(),
  getPatientBookings: vi.fn(),
  proposeAppointmentAction: vi.fn(),
  rescheduleAppointment: vi.fn(),
}));
vi.mock('@/features/appointments/availability.service.js', () => ({
  checkAvailability: mocks.checkAvailability,
}));
vi.mock('@/features/receptionist/workflow-state.repository.js', () => ({
  clearWorkflowState: vi.fn(),
  saveWorkflowState: mocks.saveWorkflowState,
}));

import { checkAvailability } from './appointments.tools.js';

const input = {
  mode: 'exact_time' as const,
  date: '2026-07-21',
  exactTime: '09:00',
};
const config = {
  configurable: { thread_id: 'conversation-1', channelIdentityId: 'identity-1' },
};

describe('appointment tool workflow state', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    { ok: true, status: 'not_available', choices: [] },
    { ok: false, status: 'system_error' },
    { ok: true, status: 'ambiguous', choices: [{ id: 'one' }, { id: 'two' }] },
  ])('clears a stale selected slot when exact availability is not unique', async (result) => {
    mocks.checkAvailability.mockResolvedValue(result);

    await checkAvailability.invoke(input, config);

    expect(mocks.saveWorkflowState).toHaveBeenCalledWith(
      expect.objectContaining({ configurable: config.configurable }),
      { selectedSlot: null }
    );
  });

  it('stores the only exact slot when availability is unambiguous', async () => {
    const slot = { doctorId: 'doctor-1', startTime: '2026-07-21T06:00:00.000Z' };
    mocks.checkAvailability.mockResolvedValue({ ok: true, status: 'available', choices: [slot] });

    await checkAvailability.invoke(input, config);

    expect(mocks.saveWorkflowState).toHaveBeenCalledWith(
      expect.objectContaining({ configurable: config.configurable }),
      { selectedSlot: slot }
    );
  });
});
