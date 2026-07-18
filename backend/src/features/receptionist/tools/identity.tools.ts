import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { Channel } from '@/shared/contracts.js';
import {
  recordExternalUsageCost,
  recordOutboundMessage,
} from '@/platform/observability/telemetry.js';
import {
  confirmPhoneVerification,
  getIdentityPrincipal,
  startPhoneVerification,
} from '@/features/identity/identity.service.js';
import { getWorkflowState } from '@/features/receptionist/workflow-state.repository.js';
import { pool } from '@/platform/database/pool.js';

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

const getConversationLanguage = async (conversationId: string): Promise<'en' | 'ar'> => {
  const result = await pool.query<{ detected_language: string | null }>(
    `SELECT detected_language
     FROM private.conversations
     WHERE id = $1
     LIMIT 1`,
    [conversationId],
  );
  return result.rows[0]?.detected_language === 'ar' ? 'ar' : 'en';
};

const getVerificationUnavailableMessage = (language: 'en' | 'ar') => language === 'ar'
  ? 'عذراً، التحقق من رقم الهاتف غير مُعدّ حالياً. يرجى المحاولة لاحقاً.'
  : 'Sorry, phone verification is not set up yet. Please try again later.';

export const startPhoneVerificationTool = tool(
  async ({ phone }, config) => {
    try {
      const context = getContext(config);
      if (context.channel === 'whatsapp') return JSON.stringify({ ok: true, status: 'already_verified', resumeOriginalAction: true });
      const principal = await getIdentityPrincipal(context.channelIdentityId);
      if (principal.verified) return JSON.stringify({ ok: true, status: 'already_verified', resumeOriginalAction: true });

      const language = await getConversationLanguage(context.conversationId);
      const whatsapp = await import('@/features/messaging/channels/whatsapp.js');
      if (!whatsapp.isWhatsAppAuthenticationConfigured(language)) {
        const message = getVerificationUnavailableMessage(language);
        return JSON.stringify({
          ok: false,
          status: 'verification_not_configured',
          retryable: false,
          message,
          reason: message,
        });
      }
      let providerMessageId: string | undefined;
      const result = await startPhoneVerification(context.channelIdentityId, phone, async (destination, code) => {
        const delivery = await whatsapp.sendWhatsAppVerificationCode(destination, code, language);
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
      return JSON.stringify({ ok: true, status: 'code_sent', expiresAt: result.expiresAt });
    } catch (error) {
      return JSON.stringify({ ok: false, status: 'verification_start_failed', reason: error instanceof Error ? error.message : String(error) });
    }
  },
  {
    name: 'start_phone_verification',
    description: 'Send a six-digit WhatsApp verification code before protected appointment actions on Instagram or website chat. If the tool returns verification_not_configured, relay its message to the user and do not retry or continue the protected action.',
    schema: z.object({
      phone: z.string().min(8).max(24).describe('The phone number provided by the user, including country code.'),
    }),
  },
);

export const confirmPhoneVerificationTool = tool(
  async ({ code }, config) => {
    try {
      const context = getContext(config);
      if (context.channel !== 'whatsapp') {
        const language = await getConversationLanguage(context.conversationId);
        const { isWhatsAppAuthenticationConfigured } = await import('@/features/messaging/channels/whatsapp.js');
        if (!isWhatsAppAuthenticationConfigured(language)) {
          const message = getVerificationUnavailableMessage(language);
          return JSON.stringify({
            ok: false,
            status: 'verification_not_configured',
            retryable: false,
            message,
            reason: message,
          });
        }
      }
      await confirmPhoneVerification(context.channelIdentityId, code);
      return JSON.stringify({
        ok: true,
        status: 'verified',
        resumeOriginalAction: true,
        resumeState: await getWorkflowState(config),
      });
    } catch (error) {
      return JSON.stringify({ ok: false, status: 'verification_failed', reason: error instanceof Error ? error.message : String(error) });
    }
  },
  {
    name: 'confirm_phone_verification',
    description: 'Verify the six-digit code sent to WhatsApp and link the current Instagram or website identity. If the tool returns verification_not_configured, relay its message to the user and do not retry.',
    schema: z.object({
      code: z.string().regex(/^\d{6}$/).describe('The six-digit verification code the user received on WhatsApp.'),
    }),
  },
);
