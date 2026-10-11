import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
}));

vi.mock('axios', () => ({
  default: { post: mocks.post },
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: vi.fn() },
}));

vi.mock('@/platform/observability/telemetry.js', () => ({
  updateMessageDelivery: vi.fn(),
}));

vi.mock('@/features/receptionist/receptionist.service.js', () => ({
  processChannelMessages: vi.fn(),
}));

import {
  markWhatsAppReadAndTyping,
  sendWhatsAppAppointmentReminder,
  sendWhatsAppMessage,
  sendWhatsAppReviewRequest,
  sendWhatsAppVerificationCode,
} from './whatsapp.js';

describe('WhatsApp read receipt and typing indicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.META_GRAPH_API_VERSION = 'v25.0';
    process.env.WHATSAPP_PHONE_NUMBER_ID = 'phone-number-id';
    process.env.WHATSAPP_ACCESS_TOKEN = 'access-token';
  });

  afterEach(() => {
    delete process.env.META_GRAPH_API_VERSION;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
  });

  it('marks the inbound message read and shows the typing bubble', async () => {
    mocks.post.mockResolvedValueOnce({ data: {} });

    await markWhatsAppReadAndTyping('wamid.INBOUND123');

    expect(mocks.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/phone-number-id/messages',
      {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: 'wamid.INBOUND123',
        typing_indicator: { type: 'text' },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  });
});

describe('WhatsApp appointment reminders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.META_GRAPH_API_VERSION = 'v25.0';
    process.env.WHATSAPP_PHONE_NUMBER_ID = 'phone-number-id';
    process.env.WHATSAPP_ACCESS_TOKEN = 'access-token';
    process.env.WHATSAPP_REMINDER_TEMPLATE_NAME = 'appointment_reminder';
    process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE = 'en_US';
    process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR = 'ar';
    process.env.WHATSAPP_REVIEW_TEMPLATE_NAME = 'appointment_review_request';
    process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE = 'en_US';
    process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR = 'ar';
    process.env.WHATSAPP_AUTH_ENABLED = 'true';
    process.env.WHATSAPP_AUTH_TEMPLATE_NAME = 'appointment_verification_code';
    process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE = 'en_US';
    process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE_AR = 'ar';
    mocks.post.mockResolvedValue({ data: { messages: [{ id: 'wamid.123' }] } });
  });

  afterEach(() => {
    delete process.env.META_GRAPH_API_VERSION;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
    delete process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE;
    delete process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR;
    delete process.env.WHATSAPP_REVIEW_TEMPLATE_NAME;
    delete process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE;
    delete process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR;
    delete process.env.WHATSAPP_AUTH_ENABLED;
    delete process.env.WHATSAPP_AUTH_TEMPLATE_NAME;
    delete process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE;
    delete process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE_AR;
  });

  it('uses the configured Graph API version and approved utility template', async () => {
    const result = await sendWhatsAppAppointmentReminder(
      '15551234567',
      'Dr. Dr. Yasmin Tariq',
      'Monday, July 13 at 10:00 AM'
    );

    expect(result).toEqual({ providerMessageId: 'wamid.123' });
    expect(mocks.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/phone-number-id/messages',
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '15551234567',
        type: 'template',
        template: {
          name: 'appointment_reminder',
          language: { code: 'en_US' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'Yasmin Tariq' },
                { type: 'text', text: 'Monday, July 13 at 10:00 AM' },
              ],
            },
          ],
        },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  });

  it('sends the verification code in both authentication template components', async () => {
    const result = await sendWhatsAppVerificationCode('15551234567', '123456');

    expect(result).toEqual({ providerMessageId: 'wamid.123' });
    expect(mocks.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/phone-number-id/messages',
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '15551234567',
        type: 'template',
        template: {
          name: 'appointment_verification_code',
          language: { code: 'en_US' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: '123456' }] },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: '123456' }],
            },
          ],
        },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  });

  it('does not call Meta when WhatsApp authentication is disabled', async () => {
    process.env.WHATSAPP_AUTH_ENABLED = 'false';

    await expect(sendWhatsAppVerificationCode('15551234567', '123456')).rejects.toThrow(
      'WhatsApp phone verification is not configured yet.'
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('selects the Arabic reminder template language when requested', async () => {
    await sendWhatsAppAppointmentReminder(
      '15551234567',
      'د. أحمد',
      '20 يوليو، الساعة 10:00 صباحًا',
      'ar'
    );

    expect(mocks.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        template: expect.objectContaining({
          name: 'appointment_reminder',
          language: { code: 'ar' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'أحمد' },
                { type: 'text', text: '20 يوليو، الساعة 10:00 صباحًا' },
              ],
            },
          ],
        }),
      }),
      expect.any(Object)
    );
  });

  it('sends the patient name in the approved template', async () => {
    const result = await sendWhatsAppReviewRequest('15551234567', 'محمد', 'ar');

    expect(result).toEqual({ providerMessageId: 'wamid.123' });
    expect(mocks.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/phone-number-id/messages',
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '15551234567',
        type: 'template',
        template: {
          name: 'appointment_review_request',
          language: { code: 'ar' },
          components: [
            {
              type: 'body',
              parameters: [
                {
                  type: 'text',
                  text: 'محمد',
                },
              ],
            },
          ],
        },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  });

  it('selects the Arabic authentication template language when requested', async () => {
    await sendWhatsAppVerificationCode('15551234567', '123456', 'ar');

    expect(mocks.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        template: expect.objectContaining({
          name: 'appointment_verification_code',
          language: { code: 'ar' },
        }),
      }),
      expect.any(Object)
    );
  });

  it('sends the receptionist reply as plain WhatsApp text', async () => {
    await sendWhatsAppMessage('15551234567', 'Hi, how can I help you today?');

    expect(mocks.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/phone-number-id/messages',
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '15551234567',
        type: 'text',
        text: { body: 'Hi, how can I help you today?' },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  });

  it('fails before sending when the phone number ID is missing', async () => {
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;

    await expect(
      sendWhatsAppAppointmentReminder('15551234567', 'Dr. Smith', 'Tomorrow at 10:00 AM')
    ).rejects.toThrow('WHATSAPP_PHONE_NUMBER_ID is required.');
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
