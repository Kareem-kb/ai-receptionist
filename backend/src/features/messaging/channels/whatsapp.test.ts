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

vi.mock('@/features/insights/telemetry.js', () => ({
  updateMessageDelivery: vi.fn(),
}));

vi.mock('../channel-processor.js', () => ({
  processChannelMessages: vi.fn(),
}));

import { sendWhatsAppAppointmentReminder, sendWhatsAppMessage } from './whatsapp.js';

describe('WhatsApp appointment reminders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.META_GRAPH_API_VERSION = 'v25.0';
    process.env.WHATSAPP_PHONE_NUMBER_ID = 'phone-number-id';
    process.env.WHATSAPP_ACCESS_TOKEN = 'access-token';
    process.env.WHATSAPP_REMINDER_TEMPLATE_NAME = 'appointment_reminder';
    process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE = 'en_US';
    mocks.post.mockResolvedValue({ data: { messages: [{ id: 'wamid.123' }] } });
  });

  afterEach(() => {
    delete process.env.META_GRAPH_API_VERSION;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
    delete process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE;
  });

  it('uses the configured Graph API version and approved utility template', async () => {
    const result = await sendWhatsAppAppointmentReminder(
      '15551234567',
      'Dr. Smith',
      'Monday, July 13 at 10:00 AM',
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
          components: [{
            type: 'body',
            parameters: [
              { type: 'text', text: 'Dr. Smith' },
              { type: 'text', text: 'Monday, July 13 at 10:00 AM' },
            ],
          }],
        },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      },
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
      },
    );
  });

  it('fails before sending when the phone number ID is missing', async () => {
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;

    await expect(
      sendWhatsAppAppointmentReminder('15551234567', 'Dr. Smith', 'Tomorrow at 10:00 AM'),
    ).rejects.toThrow('WHATSAPP_PHONE_NUMBER_ID is required.');
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
