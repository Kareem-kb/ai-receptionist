import { createHash, createHmac } from 'node:crypto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { GraphRecursionError } from '@langchain/langgraph';
import { agent } from '@/features/receptionist/agent/graph.js';
import { HttpError } from '@/platform/http/error-middleware.js';
import type { Channel, SendTextResult } from '@/shared/contracts.js';
import { clearThreadHistoryIfExpired } from '@/platform/database/checkpointer.js';
import {
  getOrCreateChannelIdentity,
  getIdentityPrincipal,
} from '@/features/identity/identity.service.js';
import { getCareGuidance } from '@/features/catalog/care-guidance.service.js';
import { getClinicIdentity } from '@/features/clinic/clinic.service.js';
import { getActiveCatalogVersion } from '@/features/catalog/catalog-runtime.js';
import {
  completeAiRun,
  createAiRun,
  AGENT_VERSION,
  detectLanguage,
  getOrCreateConversation,
  markInboundMessagesProcessed,
  recordInboundMessages,
  recordOutboundMessage,
  PROMPT_VERSION,
} from '@/platform/observability/telemetry.js';
import { runNoncriticalAnalytics } from './receptionist.telemetry.js';
import { ReceptionistTurnTrace } from './receptionist.trace.js';
import { screenPatientInput } from './agent/input-guard.js';

interface ProcessChannelMessagesInput {
  channel: Channel;
  channelAccountId: string;
  externalUserId: string;
  providerMessageIds: string[];
  texts: string[];
  receivedAt?: Date;
  verifiedByChannel: boolean;
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>;
}

interface ProcessChannelMessagesResult {
  reply: string;
  duplicate: boolean;
  conversationId?: string;
}

interface ReceptionistTurnInput {
  text: string;
  threadId: string;
  patientName?: string;
  trustedContext?: string;
  configurable?: Record<string, unknown>;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export const createOpenAiSafetyIdentifier = (
  customerId: string,
  secret = process.env.IDENTITY_HMAC_SECRET
): string =>
  secret
    ? createHmac('sha256', secret).update(customerId).digest('hex')
    : createHash('sha256').update(customerId).digest('hex');

export const streamReceptionistTurn = async (input: ReceptionistTurnInput) => {
  const guard = screenPatientInput(input.text);
  if (guard.blocked) {
    throw new HttpError(
      400,
      'invalid_message',
      'This message cannot be processed. Please contact reception for help with your request.'
    );
  }
  const initialMessages: (HumanMessage | SystemMessage)[] = [];
  if (input.trustedContext) initialMessages.push(new SystemMessage(input.trustedContext));
  // Run the deterministic conservative screen before every model turn.
  const [carePreflight, clinic] = await Promise.all([
    getCareGuidance({
      patientMessage: input.text,
      language: detectLanguage(input.text) === 'ar' ? 'ar' : 'en',
    }),
    getClinicIdentity(),
  ]);
  initialMessages.push(
    new SystemMessage(`[Deterministic Care Preflight] ${JSON.stringify(carePreflight)}`)
  );
  if (input.patientName) {
    initialMessages.push(
      new SystemMessage(
        `[System Note]: Welcome back. The patient's name is ${input.patientName}. Wait for them to state their need.`
      )
    );
  }
  initialMessages.push(new HumanMessage(input.text));

  const stream = await agent.stream(
    { messages: initialMessages },
    {
      configurable: {
        ...input.configurable,
        thread_id: input.threadId,
        currentUserText: input.text,
        clinicName: clinic.name,
        clinicTimeZone: clinic.timezone,
      },
      tags: input.tags,
      metadata: input.metadata,
      streamMode: 'values',
      // A normal booking needs about five tool calls. Anything beyond this
      // means the conversation is stuck, and every extra step costs tokens.
      recursionLimit: 8,
    }
  );
  return { initialMessages, stream };
};

export const processChannelMessages = async (
  input: ProcessChannelMessagesInput
): Promise<ProcessChannelMessagesResult> => {
  const combinedText = input.texts
    .map((value) => value.trim())
    .filter(Boolean)
    .join('\n');
  if (!combinedText) throw new Error('At least one non-empty text message is required.');

  const identity = await getOrCreateChannelIdentity({
    channel: input.channel,
    channelAccountId: input.channelAccountId,
    externalUserId: input.externalUserId,
    verifiedByChannel: input.verifiedByChannel,
  });
  const conversationId = await getOrCreateConversation(identity.id, input.channel);
  const receivedAt = input.receivedAt ?? new Date();
  const accepted = await recordInboundMessages({
    conversationId,
    channelIdentityId: identity.id,
    channel: input.channel,
    providerMessageIds: input.providerMessageIds,
    receivedAt,
  });
  if (!accepted.length) return { reply: '', duplicate: true, conversationId };

  const aiRunId = await createAiRun({
    conversationId,
    channel: input.channel,
    inputMessageCount: input.texts.length,
  });
  const trace = new ReceptionistTurnTrace();

  try {
    const principal = await getIdentityPrincipal(identity.id);
    const { cleared, patientName } = await clearThreadHistoryIfExpired(
      conversationId,
      24,
      principal.customerId
    );
    const { stream } = await streamReceptionistTurn({
      text: combinedText,
      threadId: conversationId,
      patientName: cleared ? patientName : undefined,
      trustedContext:
        `[Trusted Channel Context]: channel=${input.channel}; identity_verified=${principal.verified}; ` +
        `protected appointment actions require a verified identity. ` +
        `If unverified, use the phone verification tools before booking, listing, cancelling, or rescheduling.`,
      configurable: {
        patientPhone: principal.patientPhone,
        customerId: principal.customerId,
        channelIdentityId: identity.id,
        channel: input.channel,
        identityVerified: principal.verified,
        analyticsRunId: aiRunId,
        openaiSafetyIdentifier: createOpenAiSafetyIdentifier(principal.customerId),
      },
      tags: ['capability-receptionist-v3', input.channel],
      metadata: {
        analytics_run_id: aiRunId,
        prompt_version: PROMPT_VERSION,
        agent_version: AGENT_VERSION,
        catalog_version: getActiveCatalogVersion(),
        channel: input.channel,
      },
    });

    for await (const chunk of stream) {
      trace.observe(chunk.messages);
    }

    const turn = trace.snapshot(combinedText);
    const {
      finalReply,
      intent,
      language,
      needsCatalogFollowup,
      completedAppointmentAction,
      usage,
      modelName,
      toolEvents,
      catalogMetadata,
    } = turn;
    if (!finalReply) {
      const fallbackReply =
        language === 'ar'
          ? 'عذرًا، ما قدرت أكمل الرد الآن. حاول مرة أخرى، وإذا استمر الخلل تواصل مع قسم الاستقبال.'
          : 'Sorry, I could not complete the reply right now. Please try again, or contact reception if the issue continues.';
      const delivery = await input.sendText(input.externalUserId, fallbackReply);
      await Promise.all([
        runNoncriticalAnalytics('record no-reply fallback', () =>
          recordOutboundMessage({
            conversationId,
            aiRunId,
            channelIdentityId: identity.id,
            channel: input.channel,
            providerMessageId: delivery.providerMessageId,
            purpose: 'fallback',
            status: 'sent',
          })
        ),
        runNoncriticalAnalytics('mark fallback-covered inbound message processed', () =>
          markInboundMessagesProcessed(input.channel, accepted, 'processed')
        ),
        runNoncriticalAnalytics('complete no-reply AI run', () =>
          completeAiRun({
            aiRunId,
            conversationId,
            status: 'no_reply',
            intent,
            resolution: 'no_reply',
            language,
            usage,
            modelName,
            toolEvents,
            catalogMetadata,
            errorCode: 'empty_agent_reply',
          })
        ),
      ]);
      return { reply: fallbackReply, duplicate: false, conversationId };
    }

    const delivery = await input.sendText(input.externalUserId, finalReply);
    await Promise.all([
      runNoncriticalAnalytics('record outbound message', () =>
        recordOutboundMessage({
          conversationId,
          aiRunId,
          channelIdentityId: identity.id,
          channel: input.channel,
          providerMessageId: delivery.providerMessageId,
          purpose: 'assistant_reply',
          status: 'sent',
        })
      ),
      runNoncriticalAnalytics('mark inbound message processed', () =>
        markInboundMessagesProcessed(input.channel, accepted, 'processed')
      ),
      runNoncriticalAnalytics('complete successful AI run', () =>
        completeAiRun({
          aiRunId,
          conversationId,
          status: 'succeeded',
          intent,
          resolution: completedAppointmentAction
            ? 'action_completed'
            : needsCatalogFollowup
              ? 'needs_followup'
              : 'answered',
          language,
          usage,
          modelName,
          toolEvents,
          catalogMetadata,
        })
      ),
    ]);
    return { reply: finalReply, duplicate: false, conversationId };
  } catch (error) {
    if (error instanceof HttpError && error.code === 'invalid_message') {
      // The deterministic input guard refused this text. Tell the patient
      // plainly instead of reporting a technical failure.
      const refusal =
        detectLanguage(combinedText) === 'ar'
          ? 'ما أقدر أستقبل هذا النوع من الطلبات. إذا عندك طلب حقيقي يُرجى توضيحه، أو تواصل مع قسم الاستقبال.'
          : 'I cannot accept that type of request. If you have a real request please describe it plainly, or contact our reception team.';
      const turn = trace.snapshot(combinedText);
      const delivery = await input.sendText(input.externalUserId, refusal);
      await Promise.all([
        runNoncriticalAnalytics('record refused input message', () =>
          recordOutboundMessage({
            conversationId,
            aiRunId,
            channelIdentityId: identity.id,
            channel: input.channel,
            providerMessageId: delivery.providerMessageId,
            purpose: 'fallback',
            status: 'sent',
          })
        ),
        runNoncriticalAnalytics('mark refused inbound message processed', () =>
          markInboundMessagesProcessed(input.channel, accepted, 'processed')
        ),
        runNoncriticalAnalytics('complete refused AI run', () =>
          completeAiRun({
            aiRunId,
            conversationId,
            status: 'failed',
            intent: turn.intent,
            resolution: 'refused',
            language: turn.language,
            usage: turn.usage,
            modelName: turn.modelName,
            toolEvents: turn.toolEvents,
            catalogMetadata: turn.catalogMetadata,
            errorCode: 'input_guard_refused',
          })
        ),
      ]);
      return { reply: refusal, duplicate: false, conversationId };
    }
    if (error instanceof GraphRecursionError) {
      // The agent loop hit its step budget. Reply with a human handoff rather
      // than a generic technical failure, and close the run cleanly.
      const language = detectLanguage(combinedText) === 'ar' ? 'ar' : 'en';
      const handoffReply =
        language === 'ar'
          ? 'عذرًا، ما قدرت أكمل طلبك. سأحولك إلى قسم الاستقبال لإكماله.'
          : 'Sorry, I could not complete that request. I am handing you to our reception team to finish it.';
      const turn = trace.snapshot(combinedText);
      const delivery = await input.sendText(input.externalUserId, handoffReply);
      await Promise.all([
        runNoncriticalAnalytics('record recursion handoff message', () =>
          recordOutboundMessage({
            conversationId,
            aiRunId,
            channelIdentityId: identity.id,
            channel: input.channel,
            providerMessageId: delivery.providerMessageId,
            purpose: 'fallback',
            status: 'sent',
          })
        ),
        runNoncriticalAnalytics('mark recursion-covered inbound message processed', () =>
          markInboundMessagesProcessed(input.channel, accepted, 'processed')
        ),
        runNoncriticalAnalytics('complete recursion AI run', () =>
          completeAiRun({
            aiRunId,
            conversationId,
            status: 'failed',
            intent: turn.intent,
            resolution: 'needs_human',
            language: turn.language,
            usage: turn.usage,
            modelName: turn.modelName,
            toolEvents: turn.toolEvents,
            catalogMetadata: turn.catalogMetadata,
            errorCode: 'agent_recursion_limit',
          })
        ),
      ]);
      return { reply: handoffReply, duplicate: false, conversationId };
    }
    const turn = trace.snapshot(combinedText);
    await markInboundMessagesProcessed(input.channel, accepted, 'failed').catch(() => undefined);
    await completeAiRun({
      aiRunId,
      conversationId,
      status: 'failed',
      intent: turn.intent,
      resolution: 'failed',
      language: turn.language,
      usage: turn.usage,
      modelName: turn.modelName,
      toolEvents: turn.toolEvents,
      errorCode: error instanceof Error ? error.name : 'channel_processing_failed',
    }).catch(() => undefined);
    throw error;
  }
};
