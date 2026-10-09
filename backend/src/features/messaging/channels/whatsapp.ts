import type { SendTextResult } from '@/features/messaging/channels/channel.types.js';
import { stripDoctorHonorific } from '@/features/notifications/reminder-formatting.js';
import { processChannelMessages } from '@/features/receptionist/receptionist.service.js';
import { consumePatientAllowance, patientRateLimitKey } from '@/platform/http/patient-rate-limit.js';
import { pool } from '@/platform/database/pool.js';
import { updateMessageDelivery } from '@/platform/observability/telemetry.js';
import axios from 'axios';

const getMetaApiUrl = () => {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.META_GRAPH_API_VERSION || 'v25.0';
  if (!phoneId) throw new Error('WHATSAPP_PHONE_NUMBER_ID is required.');
  return `https://graph.facebook.com/${version}/${phoneId}/messages`;
};

const getHeaders = () => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) throw new Error('WHATSAPP_ACCESS_TOKEN is required.');
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
};

interface MetaSendResponse {
  messages?: Array<{ id?: string }>;
}

export type WhatsAppTemplateLanguage = 'en' | 'ar';

export const isWhatsAppAuthenticationConfigured = (
  language: WhatsAppTemplateLanguage = 'en'
): boolean => {
  if (process.env.WHATSAPP_AUTH_ENABLED !== 'true') return false;
  const languageCode =
    language === 'ar'
      ? process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE_AR
      : process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE;
  return Boolean(process.env.WHATSAPP_AUTH_TEMPLATE_NAME?.trim() && languageCode?.trim());
};

const getAuthenticationTemplateConfig = (language: WhatsAppTemplateLanguage) => {
  if (!isWhatsAppAuthenticationConfigured(language)) {
    throw new Error('WhatsApp phone verification is not configured yet.');
  }
  const templateName = process.env.WHATSAPP_AUTH_TEMPLATE_NAME;
  const languageCode =
    language === 'ar'
      ? process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE_AR
      : process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE;
  // The configuration guard above narrows these values at runtime.
  if (!templateName || !languageCode)
    throw new Error('WhatsApp phone verification is not configured yet.');
  return { templateName, languageCode };
};

const getReminderTemplateConfig = (language: WhatsAppTemplateLanguage) => {
  const templateName = process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
  const languageCode =
    language === 'ar'
      ? process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR
      : process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE;
  if (!templateName || !languageCode) {
    throw new Error(
      language === 'ar'
        ? 'WHATSAPP_REMINDER_TEMPLATE_NAME and WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR are required for Arabic reminders.'
        : 'WHATSAPP_REMINDER_TEMPLATE_NAME and WHATSAPP_REMINDER_TEMPLATE_LANGUAGE are required for reminders.'
    );
  }
  return { templateName, languageCode };
};

const getReviewRequestTemplateConfig = (language: WhatsAppTemplateLanguage) => {
  const templateName = process.env.WHATSAPP_REVIEW_TEMPLATE_NAME;
  const languageCode =
    language === 'ar'
      ? process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR
      : process.env.WHATSAPP_REVIEW_TEMPLATE_LANGUAGE;
  if (!templateName || !languageCode) {
    throw new Error(
      'WHATSAPP_REVIEW_TEMPLATE_NAME and the matching template language are required for review requests.'
    );
  }
  return { templateName, languageCode };
};

export const sendWhatsAppMessage = async (to: string, text: string): Promise<SendTextResult> => {
  const response = await axios.post<MetaSendResponse>(
    getMetaApiUrl(),
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { body: text },
    },
    { headers: getHeaders(), timeout: 5000 }
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

/**
 * Marks the patient's inbound message as read and shows the typing bubble while
 * the agent is still working. Meta dismisses the bubble once we reply, or after
 * 25 seconds, so no cleanup call is needed.
 *
 * Best effort by design: a failure here must never stop the reply, so callers
 * should treat a rejection as cosmetic rather than fatal.
 */
export const markWhatsAppReadAndTyping = async (inboundMessageId: string): Promise<void> => {
  await axios.post(
    getMetaApiUrl(),
    {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: inboundMessageId,
      typing_indicator: { type: 'text' },
    },
    { headers: getHeaders(), timeout: 5000 }
  );
};

export const sendWhatsAppVerificationCode = async (
  to: string,
  code: string,
  language: WhatsAppTemplateLanguage = 'en'
): Promise<SendTextResult> => {
  const { templateName, languageCode } = getAuthenticationTemplateConfig(language);
  const response = await axios.post<MetaSendResponse>(
    getMetaApiUrl(),
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: code }],
          },
        ],
      },
    },
    { headers: getHeaders(), timeout: 5000 }
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

export const sendWhatsAppAppointmentReminder = async (
  to: string,
  doctorName: string,
  appointmentTime: string,
  language: WhatsAppTemplateLanguage = 'en'
): Promise<SendTextResult> => {
  const { templateName, languageCode } = getReminderTemplateConfig(language);
  const response = await axios.post<MetaSendResponse>(
    getMetaApiUrl(),
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: stripDoctorHonorific(doctorName) },
              { type: 'text', text: appointmentTime },
            ],
          },
        ],
      },
    },
    { headers: getHeaders(), timeout: 5000 }
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

export const sendWhatsAppReviewRequest = async (
  to: string,
  patientName: string,
  language: WhatsAppTemplateLanguage = 'en'
): Promise<SendTextResult> => {
  const { templateName, languageCode } = getReviewRequestTemplateConfig(language);
  const response = await axios.post<MetaSendResponse>(
    getMetaApiUrl(),
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: patientName }],
          },
        ],
      },
    },
    { headers: getHeaders(), timeout: 5000 }
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: Array<{
          from: string;
          id: string;
          type: string;
          timestamp?: string;
          text?: { body: string };
        }>;
        statuses?: Array<{
          id: string;
          status: 'sent' | 'delivered' | 'read' | 'failed';
          errors?: Array<{ code?: number }>;
        }>;
      };
    }>;
  }>;
}

interface BufferedMessage {
  texts: string[];
  messageIds: string[];
  timer: NodeJS.Timeout;
}

const messageBuffer = new Map<string, BufferedMessage>();

const updateWebhookStatus = async (messageIds: string[], status: 'processed' | 'failed') => {
  if (!messageIds.length) return;
  await pool.query(
    `UPDATE engagement.webhook_events
     SET status = $1, updated_at = now()
     WHERE provider_event_id = ANY($2::text[])`,
    [status, messageIds]
  );
};

const processBufferedMessages = async (
  senderPhone: string,
  texts: string[],
  messageIds: string[]
) => {
  try {
    // Show the typing bubble and mark the message read before the agent runs,
    // so a slow turn does not look like a dropped message.
    await markWhatsAppReadAndTyping(messageIds[messageIds.length - 1]).catch(() => undefined);
    const result = await processChannelMessages({
      channel: 'whatsapp',
      channelAccountId: 'default',
      externalUserId: senderPhone,
      providerMessageIds: messageIds,
      texts,
      verifiedByChannel: true,
      sendText: sendWhatsAppMessage,
    });
    await updateWebhookStatus(messageIds, result.duplicate ? 'processed' : 'processed');
  } catch (error) {
    console.error(
      '[WhatsApp] Failed to process a buffered message batch:',
      error instanceof Error ? error.message : 'unknown error'
    );
    await updateWebhookStatus(messageIds, 'failed').catch(() => undefined);
    const arabic = texts.join(' ').match(/\p{Script=Arabic}/gu)?.length ?? 0;
    const latin = texts.join(' ').match(/[A-Za-z]/g)?.length ?? 0;
    await sendWhatsAppMessage(
      senderPhone,
      arabic > latin
        ? 'عذرًا، حدث خلل تقني مؤقت. يُرجى المحاولة مرة أخرى بعد قليل.'
        : 'Sorry, there is a temporary technical issue. Please try again shortly.'
    ).catch(() => undefined);
  }
};

const enqueueTextMessage = (senderPhone: string, text: string, messageId: string) => {
  const existing = messageBuffer.get(senderPhone);
  if (existing) {
    clearTimeout(existing.timer);
    existing.texts.push(text);
    existing.messageIds.push(messageId);
    existing.timer = setTimeout(() => {
      const batch = messageBuffer.get(senderPhone);
      if (!batch) return;
      messageBuffer.delete(senderPhone);
      void processBufferedMessages(senderPhone, batch.texts, batch.messageIds);
    }, 2000);
    return;
  }

  const buffer: BufferedMessage = {
    texts: [text],
    messageIds: [messageId],
    timer: setTimeout(() => {
      const batch = messageBuffer.get(senderPhone);
      if (!batch) return;
      messageBuffer.delete(senderPhone);
      void processBufferedMessages(senderPhone, batch.texts, batch.messageIds);
    }, 2000),
  };
  messageBuffer.set(senderPhone, buffer);
};

export const processIncomingWhatsAppMessage = async (body: MetaWebhookPayload): Promise<void> => {
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      for (const status of value?.statuses ?? []) {
        await updateMessageDelivery({
          channel: 'whatsapp',
          providerMessageId: status.id,
          status: status.status,
          failureCode: status.errors?.[0]?.code ? String(status.errors[0].code) : undefined,
        }).catch((error) =>
          console.error(
            '[WhatsApp] Delivery update failed:',
            error instanceof Error ? error.message : 'unknown error'
          )
        );
      }

      for (const message of value?.messages ?? []) {
        const dedup = await pool.query(
          `INSERT INTO engagement.webhook_events (
             provider_event_id,
             status,
             payload
           ) VALUES ($1, 'pending', $2::jsonb)
           ON CONFLICT (provider_event_id) DO UPDATE
             SET status = 'pending', updated_at = now()
             WHERE engagement.webhook_events.status = 'failed'
           RETURNING provider_event_id`,
          [message.id, JSON.stringify(message)]
        );
        if (!dedup.rowCount) continue;

        if (message.type !== 'text' || !message.text?.body) {
          await sendWhatsAppMessage(
            message.from,
            'يمكنني حاليًا معالجة الرسائل النصية فقط.\nI can currently process text messages only.'
          );
          await updateWebhookStatus([message.id], 'processed');
          continue;
        }
        const allowance = consumePatientAllowance(
          patientRateLimitKey('whatsapp', message.from)
        );
        if (!allowance.allowed) {
          console.error('[WhatsApp] Patient message allowance exhausted', {
            retryAfterSeconds: allowance.retryAfterSeconds,
          });
          await sendWhatsAppMessage(
            message.from,
            'وصلت رسائلك كثيرة قليلًا. يُرجى الانتظار قليلًا قبل إرسال المزيد.\n' +
              'You have sent quite a few messages. Please wait a moment before sending more.'
          ).catch(() => undefined);
          await updateWebhookStatus([message.id], 'processed');
          continue;
        }
        enqueueTextMessage(message.from, message.text.body, message.id);
      }
    }
  }
};
