import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { Channel } from '../channels/types.js';
import {
  recordExternalUsageCost,
  recordOutboundMessage,
} from '../services/analytics.js';
import {
  confirmPhoneVerification,
  getIdentityPrincipal,
  startPhoneVerification,
} from '../services/identity.js';

const getContext = (config: unknown) => {
  const configurable = (config as { configurable?: Record<string, unknown> } | undefined)?.configurable;
  const channelIdentityId = typeof configurable?.channelIdentityId === 'string' ? configurable.channelIdentityId : undefined;
  const conversationId = typeof configurable?.thread_id === 'string' ? configurable.thread_id : undefined;
  const aiRunId = typeof configurable?.analyticsRunId === 'string' ? configurable.analyticsRunId : undefined;
  const channel = configurable?.channel as Channel | undefined;
  if (!channelIdentityId || !conversationId || !channel) {
    throw new Error('Phone verification is available only in a configured customer channel.');
  }
  return { channelIdentityId, conversationId, aiRunId, channel };
};

export const startPhoneVerificationTool = tool(
  async ({ phone }, config) => {
    const context = getContext(config);
    if (context.channel === 'whatsapp') return 'This WhatsApp identity is already verified.';
    const principal = await getIdentityPrincipal(context.channelIdentityId);
    if (principal.verified) return 'Identity already verified. Continue with the requested appointment action.';

    let providerMessageId: string | undefined;
    const result = await startPhoneVerification(context.channelIdentityId, phone, async (destination, code) => {
      const { sendWhatsAppVerificationCode } = await import('../services/whatsapp.js');
      const delivery = await sendWhatsAppVerificationCode(destination, code);
      providerMessageId = delivery.providerMessageId;
    });
    const channelMessageId = await recordOutboundMessage({
      conversationId: context.conversationId,
      aiRunId: context.aiRunId,
      channelIdentityId: context.channelIdentityId,
      channel: 'whatsapp',
      providerMessageId,
      purpose: 'verification',
      status: 'sent',
    });
    const configuredCost = Number(process.env.WHATSAPP_AUTH_MESSAGE_COST_MICROUSD || 0);
    if (Number.isFinite(configuredCost) && configuredCost > 0) {
      await recordExternalUsageCost({
        aiRunId: context.aiRunId,
        channelMessageId,
        provider: 'meta',
        service: 'whatsapp_authentication_saudi_arabia',
        pricingVersion: process.env.WHATSAPP_AUTH_PRICING_VERSION || 'configured',
        quantity: 1,
        unit: 'delivered_message',
        actualCostMicrousd: configuredCost,
      });
    }
    return `Verification code sent to WhatsApp. It expires at ${result.expiresAt}. Ask the user for the six-digit code.`;
  },
  {
    name: 'start_phone_verification',
    description: 'Send a six-digit WhatsApp verification code before protected appointment actions on Instagram or website chat.',
    schema: z.object({
      phone: z.string().min(8).max(24).describe('The phone number provided by the user, including country code.'),
    }),
  },
);

export const confirmPhoneVerificationTool = tool(
  async ({ code }, config) => {
    const context = getContext(config);
    const result = await confirmPhoneVerification(context.channelIdentityId, code);
    return result.customerId
      ? 'Identity successfully verified and linked. Continue with the requested appointment action.'
      : 'Identity verification failed.';
  },
  {
    name: 'confirm_phone_verification',
    description: 'Verify the six-digit code sent to WhatsApp and link the current Instagram or website identity.',
    schema: z.object({
      code: z.string().regex(/^\d{6}$/).describe('The six-digit verification code the user received on WhatsApp.'),
    }),
  },
);
