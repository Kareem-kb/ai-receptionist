import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clientQuery: vi.fn(),
  poolQuery: vi.fn(),
  release: vi.fn(),
  sendReminder: vi.fn(),
  getOrCreateIdentity: vi.fn(),
  recordOutboundMessage: vi.fn(),
}));

vi.mock('node-cron', () => ({
  default: { schedule: vi.fn() },
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: {
    connect: vi.fn(async () => ({
      query: mocks.clientQuery,
      release: mocks.release,
    })),
    query: mocks.poolQuery,
  },
}));

vi.mock('@/features/messaging/channels/whatsapp.js', () => ({
  sendWhatsAppAppointmentReminder: mocks.sendReminder,
}));

vi.mock('@/features/identity/identity.service.js', () => ({
  getOrCreateChannelIdentity: mocks.getOrCreateIdentity,
}));

vi.mock('@/platform/observability/telemetry.js', () => ({
  recordOutboundMessage: mocks.recordOutboundMessage,
}));

import { runReminderCycle } from './reminders.job.js';

describe('appointment reminder delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('WITH due AS')) {
        return {
          rows: [
            {
              id: 'appointment-1',
              patient_phone: '+966500000000',
              start_time: new Date('2026-07-20T18:00:00.000Z'),
              attempt_start_time: new Date('2026-07-20T18:00:00.000Z'),
              doctor_name: 'Dr. Yasmin Tariq',
              doctor_name_ar: 'د. ياسمين طارق',
            },
          ],
        };
      }
      return { rows: [] };
    });
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id') && sql.includes('reminder_attempt_start_time = $2')) {
        return { rows: [{ id: 'appointment-1' }] };
      }
      if (sql.includes('detected_language')) return { rows: [{ detected_language: 'ar' }] };
      return { rows: [] };
    });
    mocks.getOrCreateIdentity.mockResolvedValue({ id: 'identity-1' });
    mocks.sendReminder.mockResolvedValue({ providerMessageId: 'wamid.reminder-1' });
    mocks.recordOutboundMessage.mockResolvedValue('message-1');
  });

  it('uses the localized doctor name and natural Arabic appointment time', async () => {
    await runReminderCycle();

    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('LEFT JOIN private.doctor_profiles')
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining(
        'reminder_attempt_start_time IS DISTINCT FROM appointments.start_time'
      )
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET reminder_attempted_at = now()')
    );
    expect(mocks.clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("interval '30 minutes'")
    );
    expect(mocks.poolQuery).toHaveBeenCalledWith(expect.stringContaining("status = 'scheduled'"), [
      'appointment-1',
      new Date('2026-07-20T18:00:00.000Z'),
    ]);
    expect(mocks.sendReminder).toHaveBeenCalledWith(
      '+966500000000',
      'د. ياسمين طارق',
      'الساعة 9:00 م يوم الاثنين، 20 يوليو 2026',
      'ar'
    );
    expect(mocks.recordOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'reminder',
        appointmentId: 'appointment-1',
      })
    );
    expect(mocks.poolQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET reminder_sent = true'),
      ['appointment-1', new Date('2026-07-20T18:00:00.000Z')]
    );
  });

  it('does not resend a delivered reminder when telemetry recording fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.recordOutboundMessage.mockRejectedValueOnce(new Error('telemetry unavailable'));

    await runReminderCycle();

    expect(mocks.sendReminder).toHaveBeenCalledOnce();
    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining(' = NULL'),
      expect.anything()
    );
    expect(errorLog).toHaveBeenCalledWith(
      '[Reminders] Delivery telemetry failed:',
      'telemetry unavailable'
    );
    errorLog.mockRestore();
  });

  it('keeps a failed provider attempt consumed so it cannot auto-resend', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.sendReminder.mockRejectedValueOnce(new Error('provider unavailable'));

    await runReminderCycle();

    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining(' = NULL'),
      expect.anything()
    );
    expect(mocks.recordOutboundMessage).not.toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalledWith(
      '[Reminders] Delivery attempt failed; automatic retry is disabled to prevent duplicates:',
      'provider unavailable'
    );
    errorLog.mockRestore();
  });

  it('retains the claim when the provider accepted delivery but completion persistence fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('detected_language')) return { rows: [{ detected_language: 'ar' }] };
      if (sql.includes('SELECT id') && sql.includes('reminder_attempt_start_time = $2')) {
        return { rows: [{ id: 'appointment-1' }] };
      }
      if (sql.includes('SET reminder_sent = true')) throw new Error('database unavailable');
      return { rows: [] };
    });

    await runReminderCycle();

    expect(mocks.sendReminder).toHaveBeenCalledOnce();
    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining(' = NULL'),
      expect.anything()
    );
    expect(errorLog).toHaveBeenCalledWith(
      '[Reminders] Post-delivery persistence failed; attempt will not be resent automatically:',
      'database unavailable'
    );
    errorLog.mockRestore();
  });

  it('does not send when the appointment was cancelled or rescheduled after its attempt was claimed', async () => {
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id') && sql.includes('reminder_attempt_start_time = $2')) {
        return { rows: [] };
      }
      return { rows: [{ detected_language: 'ar' }] };
    });

    await runReminderCycle();

    expect(mocks.sendReminder).not.toHaveBeenCalled();
    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('SET reminder_sent = true'),
      expect.anything()
    );
  });
});
