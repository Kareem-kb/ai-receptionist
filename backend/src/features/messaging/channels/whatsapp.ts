import axios from 'axios';
import type { ChannelAdapter, SendTextResult } from '@/features/messaging/channels/types.js';
import { pool } from '@/platform/database/pool.js';
import { updateMessageDelivery } from '@/features/insights/telemetry.js';
import { processChannelMessages } from '../channel-processor.js';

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
    { headers: getHeaders(), timeout: 5000 },
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

export const sendWhatsAppVerificationCode = async (to: string, code: string): Promise<SendTextResult> => {
  const templateName = process.env.WHATSAPP_AUTH_TEMPLATE_NAME;
  const languageCode = process.env.WHATSAPP_AUTH_TEMPLATE_LANGUAGE;
  if (!templateName || !languageCode) {
    throw new Error('WHATSAPP_AUTH_TEMPLATE_NAME and WHATSAPP_AUTH_TEMPLATE_LANGUAGE are required for verification.');
  }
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
        components: [{ type: 'body', parameters: [{ type: 'text', text: code }] }],
      },
    },
    { headers: getHeaders(), timeout: 5000 },
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

export const sendWhatsAppAppointmentReminder = async (
  to: string,
  doctorName: string,
  appointmentTime: string,
): Promise<SendTextResult> => {
  const templateName = process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
  const languageCode = process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE;
  if (!templateName || !languageCode) {
    throw new Error(
      'WHATSAPP_REMINDER_TEMPLATE_NAME and WHATSAPP_REMINDER_TEMPLATE_LANGUAGE are required for reminders.',
    );
  }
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
        components: [{
          type: 'body',
          parameters: [
            { type: 'text', text: doctorName },
            { type: 'text', text: appointmentTime },
          ],
        }],
      },
    },
    { headers: getHeaders(), timeout: 5000 },
  );
  return { providerMessageId: response.data.messages?.[0]?.id };
};

export const whatsappAdapter: ChannelAdapter = {
  channel: 'whatsapp',
  sendText: sendWhatsAppMessage,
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

const updateLegacyWebhookStatus = async (messageIds: string[], status: 'processed' | 'failed') => {
  if (!messageIds.length) return;
  await pool.query(
    `UPDATE public.processed_webhooks SET status = $1, updated_at = now() WHERE message_id = ANY($2::text[])`,
    [status, messageIds],
  );
};

const processBufferedMessages = async (senderPhone: string, texts: string[], messageIds: string[]) => {
  try {
    const result = await processChannelMessages({
      channel: 'whatsapp',
      channelAccountId: 'default',
      externalUserId: senderPhone,
      providerMessageIds: messageIds,
      texts,
      verifiedByChannel: true,
      sendText: sendWhatsAppMessage,
    });
    await updateLegacyWebhookStatus(messageIds, result.duplicate ? 'processed' : 'processed');
  } catch (error) {
    console.error('[WhatsApp] Failed to process a buffered message batch:', error instanceof Error ? error.message : 'unknown error');
    await updateLegacyWebhookStatus(messageIds, 'failed').catch(() => undefined);
    const arabic = texts.join(' ').match(/\p{Script=Arabic}/gu)?.length ?? 0;
    const latin = texts.join(' ').match(/[A-Za-z]/g)?.length ?? 0;
    await sendWhatsAppMessage(senderPhone, arabic > latin
      ? 'عذراً، حصل خلل تقني مؤقت. حاول مرة ثانية بعد قليل.'
      : 'Sorry, there is a temporary technical issue. Please try again shortly.').catch(() => undefined);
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
        }).catch((error) => console.error('[WhatsApp] Delivery update failed:', error instanceof Error ? error.message : 'unknown error'));
      }

      for (const message of value?.messages ?? []) {
        const dedup = await pool.query(
          `INSERT INTO public.processed_webhooks (message_id, status)
           VALUES ($1, 'pending')
           ON CONFLICT (message_id) DO UPDATE
             SET status = 'pending', updated_at = now()
             WHERE public.processed_webhooks.status = 'failed'
           RETURNING message_id`,
          [message.id],
        );
        if (!dedup.rowCount) continue;

        if (message.type !== 'text' || !message.text?.body) {
          await sendWhatsAppMessage(message.from, 'حالياً أقدر أتعامل مع الرسائل النصية فقط.\nI can currently process text messages only.');
          await updateLegacyWebhookStatus([message.id], 'processed');
          continue;
        }
        enqueueTextMessage(message.from, message.text.body, message.id);
      }
    }
  }
};
