import axios from 'axios';
import { agent } from '../agent/main-agent.js';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { clearThreadHistoryIfExpired } from '../db/checkpointer.js';
import { pool } from '../db/pool.js';

const getMetaApiUrl = () => {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  return `https://graph.facebook.com/v19.0/${phoneId}/messages`;
};

export const sendWhatsAppMessage = async (to: string, text: string): Promise<void> => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  
  if (!token) {
    console.error('Missing WHATSAPP_ACCESS_TOKEN');
    return;
  }

  try {
    await axios.post(
      getMetaApiUrl(),
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { body: text },
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      }
    );
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      console.error('Error sending WhatsApp message:', error.response?.data || error.message);
    } else {
      console.error('Error sending WhatsApp message:', error);
    }
    throw error;
  }
};

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: Array<{
          from: string;
          id: string;
          type: string;
          text?: { body: string };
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

const processBufferedMessages = async (senderPhone: string, combinedText: string, messageIds: string[]) => {
  try {
    const redactedPhone = senderPhone.length > 7 ? `+${senderPhone.slice(0, 3)}***${senderPhone.slice(-4)}` : '***';
    console.log(`[WhatsApp] Processing buffered messages from ${redactedPhone}:\n${combinedText}`);

    // Clear conversation state if 24 hours have passed and fetch patient name
    const { cleared, patientName } = await clearThreadHistoryIfExpired(senderPhone, 24);

    const initialMessages: (HumanMessage | SystemMessage)[] = [];
    if (cleared && patientName) {
      initialMessages.push(new SystemMessage(`[System Note]: Welcome back! The patient's name is ${patientName}. You can greet them by name, but wait for them to state their need.`));
    }
    initialMessages.push(new HumanMessage(combinedText));

    // Stream the graph state to intercept tool calls for intermediate messages
    // Use the phone number as the thread_id to persist memory per user
    const stream = await agent.stream(
      { messages: initialMessages },
      { configurable: { thread_id: senderPhone, patientPhone: senderPhone }, streamMode: "values" }
    );

    let finalReply = "";

    for await (const chunk of stream) {
      const lastMessage = chunk.messages[chunk.messages.length - 1];

      if (lastMessage._getType() === "ai") {
        const aiMessage = lastMessage as unknown as Record<string, unknown>;
        const toolCalls = aiMessage.tool_calls as Array<{ name: string }>;
        
        if (Array.isArray(toolCalls) && toolCalls.length > 0) {
          const toolNames = toolCalls.map((t) => t.name).join(", ");
          console.log(`[WhatsApp] AI is running tools: ${toolNames}`);
        }
        else if (aiMessage.content) {
          finalReply = typeof aiMessage.content === 'string' 
            ? aiMessage.content 
            : JSON.stringify(aiMessage.content);
        }
      }
    }

    if (finalReply) {
      console.log(`[WhatsApp] Sending reply to ${redactedPhone}`);
      await sendWhatsAppMessage(senderPhone, finalReply);
    }
    
    // Mark all messageIds as processed
    for (const msgId of messageIds) {
      await pool.query('UPDATE processed_webhooks SET status = $1, updated_at = NOW() WHERE message_id = $2', ['processed', msgId]);
    }
  } catch (error) {
    console.error('Error processing buffered WhatsApp messages:', error);
    
    for (const msgId of messageIds) {
      try {
        await pool.query('UPDATE processed_webhooks SET status = $1, updated_at = NOW() WHERE message_id = $2', ['failed', msgId]);
      } catch (dbErr) {
        console.error('Error updating webhook status to failed:', dbErr);
      }
    }

    try {
      await sendWhatsAppMessage(senderPhone, "I'm currently experiencing technical difficulties. Please try again later.");
    } catch {
      // Ignore fallback error
    }
  }
};

export const processIncomingWhatsAppMessage = async (body: MetaWebhookPayload): Promise<void> => {
  try {
    // Validate payload structure
    const entry = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    const messages = value?.messages;

    if (!messages || messages.length === 0) {
      return; // Not a message event (could be a status update like delivered/read)
    }

    const messageObj = messages[0];
    const senderPhone = messageObj.from; // User's WhatsApp number
    const messageId = messageObj.id;
    const redactedPhone = senderPhone.length > 7 ? `+${senderPhone.slice(0, 3)}***${senderPhone.slice(-4)}` : '***';
    
    if (messageId) {
      try {
        const result = await pool.query(
          `INSERT INTO processed_webhooks (message_id, status) VALUES ($1, 'pending')
           ON CONFLICT (message_id) DO UPDATE SET status = 'pending' WHERE processed_webhooks.status = 'failed'
           RETURNING message_id`,
          [messageId]
        );
        if (result.rows.length === 0) {
          console.log(`[WhatsApp] Skipping message ID: ${messageId} (already pending or processed)`);
          return;
        }
      } catch (err: unknown) {
        console.error('Error handling processed_webhooks:', err);
        return; // Fail closed if deduplication table is unavailable
      }
    }

    // Only process text messages for now
    if (messageObj.type !== 'text' || !messageObj.text) {
      await sendWhatsAppMessage(senderPhone, 'Sorry, I can only understand text messages at the moment.');
      return;
    }

    const messageText = messageObj.text.body;
    console.log(`[WhatsApp] Received message from ${redactedPhone}, queuing in debounce buffer...`);

    if (messageBuffer.has(senderPhone)) {
      const buffer = messageBuffer.get(senderPhone)!;
      clearTimeout(buffer.timer);
      buffer.texts.push(messageText);
      if (messageId) buffer.messageIds.push(messageId);
      
      buffer.timer = setTimeout(() => {
        const currentBuffer = messageBuffer.get(senderPhone);
        if (currentBuffer) {
          messageBuffer.delete(senderPhone);
          processBufferedMessages(senderPhone, currentBuffer.texts.join('\n'), currentBuffer.messageIds);
        }
      }, 2000);
    } else {
      messageBuffer.set(senderPhone, {
        texts: [messageText],
        messageIds: messageId ? [messageId] : [],
        timer: setTimeout(() => {
          const currentBuffer = messageBuffer.get(senderPhone);
          if (currentBuffer) {
            messageBuffer.delete(senderPhone);
            processBufferedMessages(senderPhone, currentBuffer.texts.join('\n'), currentBuffer.messageIds);
          }
        }, 2000)
      });
    }
  } catch (error) {
    console.error('Error in processIncomingWhatsAppMessage wrapper:', error);
  }
};
