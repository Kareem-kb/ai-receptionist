import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  confirmPhoneVerification: vi.fn(),
  getIdentityPrincipal: vi.fn(),
  startPhoneVerification: vi.fn(),
  getWorkflowState: vi.fn(),
  isWhatsAppAuthenticationConfigured: vi.fn(),
  poolQuery: vi.fn(),
  recordExternalUsageCost: vi.fn(),
  recordOutboundMessage: vi.fn(),
  sendWhatsAppVerificationCode: vi.fn(),
}));

vi.mock('@/features/identity/identity.service.js', () => ({
  confirmPhoneVerification: mocks.confirmPhoneVerification,
  getIdentityPrincipal: mocks.getIdentityPrincipal,
  startPhoneVerification: mocks.startPhoneVerification,
}));

vi.mock('@/features/receptionist/workflow-state.repository.js', () => ({
  getWorkflowState: mocks.getWorkflowState,
}));

vi.mock('@/platform/observability/telemetry.js', () => ({
  recordExternalUsageCost: mocks.recordExternalUsageCost,
  recordOutboundMessage: mocks.recordOutboundMessage,
}));

vi.mock('@/features/messaging/channels/whatsapp.js', () => ({
  isWhatsAppAuthenticationConfigured: mocks.isWhatsAppAuthenticationConfigured,
  sendWhatsAppVerificationCode: mocks.sendWhatsAppVerificationCode,
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: mocks.poolQuery },
}));

import { confirmPhoneVerificationTool, startPhoneVerificationTool } from './identity.tools.js';

const toolConfig = {
  configurable: {
    channelIdentityId: 'identity-id',
    thread_id: 'conversation-id',
    channel: 'instagram',
  },
};

const whatsappToolConfig = {
  configurable: {
    channelIdentityId: 'whatsapp-identity-id',
    thread_id: 'whatsapp-conversation-id',
    channel: 'whatsapp',
  },
};

describe('optional WhatsApp phone verification tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getIdentityPrincipal.mockResolvedValue({ verified: false });
    mocks.isWhatsAppAuthenticationConfigured.mockReturnValue(false);
    mocks.poolQuery.mockResolvedValue({ rows: [{ detected_language: 'en' }] });
  });

  it('does not request a second verification for a WhatsApp conversation', async () => {
    const result = JSON.parse(
      await startPhoneVerificationTool.invoke({ phone: '+15551234567' }, whatsappToolConfig)
    );

    expect(result).toEqual({
      ok: true,
      status: 'already_verified',
      resumeOriginalAction: true,
    });
    expect(mocks.getIdentityPrincipal).not.toHaveBeenCalled();
    expect(mocks.startPhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppVerificationCode).not.toHaveBeenCalled();
  });

  it('returns a safe unavailable response instead of starting verification', async () => {
    const result = JSON.parse(
      await startPhoneVerificationTool.invoke({ phone: '+15551234567' }, toolConfig)
    );

    expect(result).toEqual({
      ok: false,
      status: 'verification_not_configured',
      retryable: false,
      message: 'Sorry, phone verification is not set up yet. Please try again later.',
      reason: 'Sorry, phone verification is not set up yet. Please try again later.',
    });
    expect(mocks.startPhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppVerificationCode).not.toHaveBeenCalled();
  });

  it('returns the unavailable response in Arabic for an Arabic conversation', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [{ detected_language: 'ar' }] });

    const result = JSON.parse(
      await startPhoneVerificationTool.invoke({ phone: '+15551234567' }, toolConfig)
    );

    expect(result.status).toBe('verification_not_configured');
    expect(result.message).toBe(
      'عذراً، التحقق من رقم الهاتف غير مُعدّ حالياً. يرجى المحاولة لاحقاً.'
    );
  });

  it('does not attempt to confirm a code while verification is disabled', async () => {
    const result = JSON.parse(
      await confirmPhoneVerificationTool.invoke({ code: '123456' }, toolConfig)
    );

    expect(result.status).toBe('verification_not_configured');
    expect(mocks.confirmPhoneVerification).not.toHaveBeenCalled();
  });

  it('resumes with the current persisted state, including explicit stale-state clears', async () => {
    mocks.isWhatsAppAuthenticationConfigured.mockReturnValue(true);
    mocks.confirmPhoneVerification.mockResolvedValue(undefined);
    mocks.getWorkflowState.mockResolvedValue({
      selectedServiceId: 'service-1',
      eligibleDoctorIds: [],
      selectedSlot: null,
      pendingActionId: null,
    });

    const result = JSON.parse(
      await confirmPhoneVerificationTool.invoke({ code: '123456' }, toolConfig)
    );

    expect(result).toEqual({
      ok: true,
      status: 'verified',
      resumeOriginalAction: true,
      resumeState: {
        selectedServiceId: 'service-1',
        eligibleDoctorIds: [],
        selectedSlot: null,
        pendingActionId: null,
      },
    });
    expect(mocks.getWorkflowState).toHaveBeenCalledWith(
      expect.objectContaining({ configurable: toolConfig.configurable })
    );
  });
});
