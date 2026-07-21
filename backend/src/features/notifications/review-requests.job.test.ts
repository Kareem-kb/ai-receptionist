import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clientQuery: vi.fn(),
  poolQuery: vi.fn(),
  release: vi.fn(),
  schedule: vi.fn(),
  sendReviewRequest: vi.fn(),
  getOrCreateIdentity: vi.fn(),
  recordOutboundMessage: vi.fn(),
}));

vi.mock('node-cron', () => ({
  default: { schedule: mocks.schedule },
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
  sendWhatsAppReviewRequest: mocks.sendReviewRequest,
}));

vi.mock('@/features/identity/identity.service.js', () => ({
  getOrCreateChannelIdentity: mocks.getOrCreateIdentity,
}));

vi.mock('@/platform/observability/telemetry.js', () => ({
  recordOutboundMessage: mocks.recordOutboundMessage,
}));

import { runReviewRequestCycle, startReviewRequestService } from './review-requests.job.js';

describe('completed-appointment review requests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('WITH due AS')) {
        return {
          rows: [
            {
              id: 'appointment-1',
              patient_name: 'محمد',
              patient_phone: '+966500000000',
            },
          ],
        };
      }
      return { rows: [] };
    });
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id') && sql.includes('review_request_attempted_at IS NOT NULL')) {
        return { rows: [{ id: 'appointment-1' }] };
      }
      if (sql.includes('SELECT detected_language')) {
        return { rows: [{ detected_language: 'ar' }] };
      }
      return { rows: [] };
    });
    mocks.getOrCreateIdentity.mockResolvedValue({ id: 'identity-1' });
    mocks.sendReviewRequest.mockResolvedValue({ providerMessageId: 'wamid.review-1' });
    mocks.recordOutboundMessage.mockResolvedValue('message-1');
  });

  it('claims completed visits, sends in the patient language, and records delivery', async () => {
    await runReviewRequestCycle();

    expect(mocks.clientQuery).toHaveBeenCalledWith('BEGIN');
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('FOR UPDATE SKIP LOCKED')
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('review_request_attempted_at IS NULL')
    );
    expect(mocks.clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("interval '30 minutes'")
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith('COMMIT');
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.sendReviewRequest).toHaveBeenCalledWith('+966500000000', 'محمد', 'ar');
    expect(mocks.poolQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET review_request_sent_at = now()'),
      ['appointment-1']
    );
    expect(mocks.recordOutboundMessage).toHaveBeenCalledWith({
      channelIdentityId: 'identity-1',
      channel: 'whatsapp',
      providerMessageId: 'wamid.review-1',
      purpose: 'review_request',
      status: 'sent',
      appointmentId: 'appointment-1',
    });
  });

  it('keeps a failed provider attempt consumed so it cannot auto-resend', async () => {
    mocks.sendReviewRequest.mockRejectedValue(new Error('Meta unavailable'));

    await runReviewRequestCycle();

    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining(' = NULL'),
      expect.anything()
    );
    expect(mocks.recordOutboundMessage).not.toHaveBeenCalled();
  });

  it('does not send when the completed status changed after the attempt was claimed', async () => {
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id') && sql.includes('review_request_attempted_at IS NOT NULL')) {
        return { rows: [] };
      }
      return { rows: [{ detected_language: 'ar' }] };
    });

    await runReviewRequestCycle();

    expect(mocks.sendReviewRequest).not.toHaveBeenCalled();
  });

  it('does not release the attempt when provider acceptance is followed by a database failure', async () => {
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id') && sql.includes('review_request_attempted_at IS NOT NULL')) {
        return { rows: [{ id: 'appointment-1' }] };
      }
      if (sql.includes('SELECT detected_language')) {
        return { rows: [{ detected_language: 'ar' }] };
      }
      if (sql.includes('SET review_request_sent_at = now()')) {
        throw new Error('database unavailable');
      }
      return { rows: [] };
    });

    await runReviewRequestCycle();

    expect(mocks.sendReviewRequest).toHaveBeenCalledOnce();
    expect(mocks.poolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining(' = NULL'),
      expect.anything()
    );
    expect(mocks.recordOutboundMessage).not.toHaveBeenCalled();
  });

  it('runs at 11:00 and 20:00 in the clinic timezone without local overlap', () => {
    startReviewRequestService();

    expect(mocks.schedule).toHaveBeenCalledWith('0 11,20 * * *', expect.any(Function), {
      name: 'appointment-review-requests',
      timezone: 'Asia/Riyadh',
      noOverlap: true,
    });
  });
});
