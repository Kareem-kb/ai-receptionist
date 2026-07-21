import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { agent } from '@/features/receptionist/agent/graph.js';
import {
  extractTextContent,
  sanitizePatientOutput,
} from '@/features/receptionist/agent/formatting.js';
import { hasOfferIntent, hasPriceIntent } from '@/features/receptionist/agent/price-grounding.js';
import type { Channel, SendTextResult } from '@/shared/contracts.js';
import { clearThreadHistoryIfExpired } from '@/platform/database/checkpointer.js';
import {
  getOrCreateChannelIdentity,
  getIdentityPrincipal,
} from '@/features/identity/identity.service.js';
import { getCareGuidance } from '@/features/catalog/care-guidance.service.js';
import { getActiveCatalogVersion } from '@/features/catalog/catalog-runtime.js';
import {
  completeAiRun,
  createAiRun,
  AGENT_VERSION,
  detectLanguage,
  emptyModelUsage,
  getOrCreateConversation,
  inferIntentFromTools,
  markInboundMessagesProcessed,
  recordInboundMessage,
  recordModelUsage,
  recordOutboundMessage,
  recordToolCompleted,
  recordToolStarted,
  PROMPT_VERSION,
  type ModelUsageTotals,
} from '@/platform/observability/telemetry.js';
import {
  extractAppointmentId,
  extractSafeCatalogMetadata,
  getModelName,
  getText,
  getUsage,
  appointmentMutationTools,
  parseStructuredToolResult,
  runNoncriticalAnalytics,
  toolFailed,
} from './receptionist.telemetry.js';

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

const catalogFollowupStatuses = new Set([
  'not_found',
  'ambiguous',
  'inactive',
  'age_ineligible',
  'price_not_listed',
  'quote_required',
  'doctor_not_found',
  'doctor_ambiguous',
  'price_ambiguous',
  'offer_needs_input',
]);

interface ReceptionistTurnInput {
  text: string;
  threadId: string;
  patientName?: string;
  trustedContext?: string;
  configurable?: Record<string, unknown>;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export const streamReceptionistTurn = async (input: ReceptionistTurnInput) => {
  const initialMessages: (HumanMessage | SystemMessage)[] = [];
  if (input.trustedContext) initialMessages.push(new SystemMessage(input.trustedContext));
  // Run the approved database screen for every patient turn. Restricting this lookup
  // to hardcoded phrases would let a newly configured red flag depend on model choice.
  const carePreflight = await getCareGuidance({
    patientMessage: input.text,
    language: detectLanguage(input.text) === 'ar' ? 'ar' : 'en',
  });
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
      },
      tags: input.tags,
      metadata: input.metadata,
      streamMode: 'values',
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
  const accepted: string[] = [];
  for (const providerMessageId of input.providerMessageIds) {
    if (
      await recordInboundMessage({
        conversationId,
        channelIdentityId: identity.id,
        channel: input.channel,
        providerMessageId,
        receivedAt,
      })
    ) {
      accepted.push(providerMessageId);
    }
  }
  if (!accepted.length) return { reply: '', duplicate: true, conversationId };

  const aiRunId = await createAiRun({
    conversationId,
    channel: input.channel,
    inputMessageCount: input.texts.length,
  });
  const usage: ModelUsageTotals = emptyModelUsage();
  const toolNames: string[] = [];
  const seenAiMessages = new Set<string>();
  const seenToolMessages = new Set<string>();
  const catalogTrace = {
    serviceIds: new Set<string>(),
    priceVersionIds: new Set<string>(),
    offerIds: new Set<string>(),
    approvalStatuses: new Set<string>(),
    safetyLevels: new Set<string>(),
    benchmarkUsed: false,
    guidanceCardIds: new Set<string>(),
    catalogVersions: new Set<string>(),
    matchStatuses: new Set<string>(),
  };
  let finalReply = '';

  try {
    const principal = await getIdentityPrincipal(identity.id);
    const { cleared, patientName } = await clearThreadHistoryIfExpired(
      conversationId,
      24,
      principal.patientPhone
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

    let toolOrdinal = 0;
    for await (const chunk of stream) {
      const lastMessage = chunk.messages[chunk.messages.length - 1];
      if (lastMessage instanceof AIMessage || lastMessage._getType() === 'ai') {
        const aiMessage = lastMessage as AIMessage & Record<string, unknown>;
        const aiText = extractTextContent(aiMessage.content);
        const messageKey =
          aiMessage.id || `${aiMessage._getType()}:${chunk.messages.length}:${aiText}`;
        const calls = aiMessage.tool_calls ?? [];
        // LangGraph emits the raw agent draft and then the finalized replacement with the
        // same message ID. Keep analytics deduplicated, but always accept the latest
        // no-tool text so a raw draft can never shadow the grounded/sanitized final reply.
        if (!calls.length && aiText) finalReply = aiText;
        if (!seenAiMessages.has(messageKey)) {
          seenAiMessages.add(messageKey);
          const model = getModelName(aiMessage);
          const modelUsage = getUsage(aiMessage);
          if (modelUsage.inputTokens || modelUsage.outputTokens) {
            usage.inputTokens += modelUsage.inputTokens;
            usage.outputTokens += modelUsage.outputTokens;
            usage.calls += 1;
            const recordedCost = await runNoncriticalAnalytics('record model usage', () =>
              recordModelUsage({ aiRunId, model, ...modelUsage })
            );
            usage.estimatedCostMicrousd += recordedCost ?? 0;
          }
          if (calls.length) {
            for (const call of calls) {
              toolNames.push(call.name);
              await runNoncriticalAnalytics('record tool start', () =>
                recordToolStarted({
                  aiRunId,
                  providerToolCallId: call.id,
                  ordinal: toolOrdinal++,
                  toolName: call.name,
                })
              );
            }
          }
        }
      } else if (lastMessage instanceof ToolMessage || lastMessage._getType() === 'tool') {
        const trailingToolMessages: Array<ToolMessage & { name?: string; tool_call_id?: string }> =
          [];
        for (let index = chunk.messages.length - 1; index >= 0; index -= 1) {
          const message = chunk.messages[index];
          if (!(message instanceof ToolMessage) && message._getType() !== 'tool') break;
          trailingToolMessages.unshift(
            message as ToolMessage & { name?: string; tool_call_id?: string }
          );
        }
        for (const toolMessage of trailingToolMessages) {
          const toolKey =
            toolMessage.id ||
            toolMessage.tool_call_id ||
            `${toolMessage.name}:${getText(toolMessage.content)}`;
          if (seenToolMessages.has(toolKey)) continue;
          seenToolMessages.add(toolKey);
          const resultText = getText(toolMessage.content);
          const structured = parseStructuredToolResult(resultText);
          const failed = structured?.ok === false || toolFailed(resultText);
          const safeMetadata = extractSafeCatalogMetadata(toolMessage.name, resultText);
          if (safeMetadata) {
            if (typeof safeMetadata.service_id === 'string')
              catalogTrace.serviceIds.add(safeMetadata.service_id);
            if (typeof safeMetadata.price_version_id === 'string')
              catalogTrace.priceVersionIds.add(safeMetadata.price_version_id);
            if (Array.isArray(safeMetadata.price_version_ids)) {
              safeMetadata.price_version_ids.forEach(
                (id) => typeof id === 'string' && catalogTrace.priceVersionIds.add(id)
              );
            }
            if (typeof safeMetadata.offer_id === 'string')
              catalogTrace.offerIds.add(safeMetadata.offer_id);
            if (Array.isArray(safeMetadata.offer_ids)) {
              safeMetadata.offer_ids.forEach(
                (id) => typeof id === 'string' && catalogTrace.offerIds.add(id)
              );
            }
            if (typeof safeMetadata.approval_status === 'string')
              catalogTrace.approvalStatuses.add(safeMetadata.approval_status);
            if (typeof safeMetadata.safety_level === 'string')
              catalogTrace.safetyLevels.add(safeMetadata.safety_level);
            if (typeof safeMetadata.guidance_card_id === 'string')
              catalogTrace.guidanceCardIds.add(safeMetadata.guidance_card_id);
            if (typeof safeMetadata.catalog_version === 'string')
              catalogTrace.catalogVersions.add(safeMetadata.catalog_version);
            if (typeof safeMetadata.match_status === 'string')
              catalogTrace.matchStatuses.add(safeMetadata.match_status);
            if (safeMetadata.benchmark_used === true) catalogTrace.benchmarkUsed = true;
          }
          await runNoncriticalAnalytics('record tool completion', () =>
            recordToolCompleted({
              aiRunId,
              providerToolCallId: toolMessage.tool_call_id,
              toolName: toolMessage.name,
              failed,
              outcomeCode: failed ? 'tool_failed' : 'completed',
              appointmentId: extractAppointmentId(toolMessage.name, resultText, failed),
              safeMetadata,
            })
          );
        }
      }
    }

    const language = detectLanguage(combinedText);
    const pricingIntent = hasPriceIntent(combinedText) || hasOfferIntent(combinedText);
    const intent = pricingIntent ? 'pricing' : inferIntentFromTools(toolNames);
    const needsCatalogFollowup = [...catalogTrace.matchStatuses].some((status) =>
      catalogFollowupStatuses.has(status)
    );
    if (finalReply) finalReply = sanitizePatientOutput(finalReply, language);
    const formattingResult = finalReply
      ? {
          star_free: !finalReply.includes('*'),
          internal_id_free:
            !/\b(?:doctor|customer|pending action|channel identity|service)\s*id\b/i.test(
              finalReply
            ),
          raw_timestamp_free: !/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(finalReply),
        }
      : null;
    const catalogMetadata = {
      service_ids: [...catalogTrace.serviceIds],
      price_version_ids: [...catalogTrace.priceVersionIds],
      offer_ids: [...catalogTrace.offerIds],
      approval_statuses: [...catalogTrace.approvalStatuses],
      safety_levels: [...catalogTrace.safetyLevels],
      benchmark_used: catalogTrace.benchmarkUsed,
      guidance_card_ids: [...catalogTrace.guidanceCardIds],
      catalog_versions: [...catalogTrace.catalogVersions],
      match_statuses: [...catalogTrace.matchStatuses],
      model_count: usage.calls,
      tool_count: toolNames.length,
      availability_scope: null,
      confirmation_state: toolNames.includes('propose_appointment_action')
        ? 'proposal_created'
        : toolNames.some((name) => appointmentMutationTools.has(name))
          ? 'mutation_attempted'
          : 'not_applicable',
      formatting_result: formattingResult,
      evaluator_result: pricingIntent ? { price_grounding: 'enforced' } : null,
    };
    if (!finalReply) {
      await Promise.all([
        runNoncriticalAnalytics('mark inbound message failed', () =>
          markInboundMessagesProcessed(input.channel, accepted, 'failed')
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
            catalogMetadata,
            errorCode: 'empty_agent_reply',
          })
        ),
      ]);
      return { reply: '', duplicate: false, conversationId };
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
          resolution: toolNames.some((name) => appointmentMutationTools.has(name))
            ? 'action_completed'
            : needsCatalogFollowup
              ? 'needs_followup'
              : 'answered',
          language,
          usage,
          catalogMetadata,
        })
      ),
    ]);
    return { reply: finalReply, duplicate: false, conversationId };
  } catch (error) {
    await markInboundMessagesProcessed(input.channel, accepted, 'failed').catch(() => undefined);
    await completeAiRun({
      aiRunId,
      conversationId,
      status: 'failed',
      intent:
        hasPriceIntent(combinedText) || hasOfferIntent(combinedText)
          ? 'pricing'
          : inferIntentFromTools(toolNames),
      resolution: 'failed',
      language: detectLanguage(combinedText),
      usage,
      errorCode: error instanceof Error ? error.name : 'channel_processing_failed',
    }).catch(() => undefined);
    throw error;
  }
};
