import axios from 'axios';
import type {
  ChannelAdapter,
  SendTextResult,
} from '@/features/messaging/channels/channel.types.js';
import { processChannelMessages } from '@/features/receptionist/receptionist.service.js';

const graphVersion = () => process.env.META_GRAPH_API_VERSION || 'v19.0';

export const sendInstagramMessage = async (
  recipientId: string,
  text: string
): Promise<SendTextResult> => {
  const token = process.env.INSTAGRAM_ACCESS_TOKEN;
  const pageId = process.env.INSTAGRAM_PAGE_ID;
  if (!token || !pageId) throw new Error('Instagram messaging is not configured.');
  const response = await axios.post<{ message_id?: string }>(
    `https://graph.facebook.com/${graphVersion()}/${pageId}/messages`,
    {
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: { text },
    },
    {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      timeout: 5000,
    }
  );
  return { providerMessageId: response.data.message_id };
};

export const instagramAdapter: ChannelAdapter = {
  channel: 'instagram',
  sendText: sendInstagramMessage,
};

interface InstagramWebhookPayload {
  entry?: Array<{
    id?: string;
    messaging?: Array<{
      sender?: { id?: string };
      timestamp?: number;
      message?: {
        mid?: string;
        text?: string;
        is_echo?: boolean;
        attachments?: unknown[];
      };
    }>;
  }>;
}

export const processIncomingInstagramMessage = async (
  body: InstagramWebhookPayload
): Promise<void> => {
  for (const entry of body.entry ?? []) {
    for (const event of entry.messaging ?? []) {
      const senderId = event.sender?.id;
      const message = event.message;
      const messageId = message?.mid;
      if (!senderId || !messageId || !message || message.is_echo) continue;
      if (!message.text) {
        await sendInstagramMessage(
          senderId,
          'يمكنني حاليًا معالجة الرسائل النصية فقط.\nI can currently process text messages only.'
        );
        continue;
      }
      await processChannelMessages({
        channel: 'instagram',
        channelAccountId: entry.id || process.env.INSTAGRAM_PAGE_ID || 'default',
        externalUserId: senderId,
        providerMessageIds: [messageId],
        texts: [message.text],
        receivedAt: event.timestamp ? new Date(event.timestamp) : new Date(),
        verifiedByChannel: false,
        sendText: sendInstagramMessage,
      });
    }
  }
};
