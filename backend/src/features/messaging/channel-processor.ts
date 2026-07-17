import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { agent } from '@/agent/graph.js';
import { extractTextContent, sanitizePatientOutput } from '@/agent/formatting.js';
import type { Channel, SendTextResult } from '@/features/messaging/channels/types.js';
import { clearThreadHistoryIfExpired } from '@/platform/database/checkpointer.js';
import { getOrCreateChannelIdentity, getIdentityPrincipal } from '@/features/identity/identity.service.js';
import { getActiveCatalogVersion, getCareGuidance, needsCarePreflight } from '@/features/catalog/catalog.service.js';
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
} from '@/features/insights/telemetry.js';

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

const getText = (content: unknown): string => typeof content === 'string'
  ? content
  : JSON.stringify(content ?? '');

const getModelName = (message: Record<string, unknown>): string => {
  const metadata = message.response_metadata as Record<string, unknown> | undefined;
  const value = metadata?.model_name ?? metadata?.model ?? metadata?.modelName;
  if (typeof value === 'string') return value.includes('gpt-5.4-mini') ? 'gpt-5.4-mini' : value;
  return 'gpt-5.4-mini';
};

const getUsage = (message: Record<string, unknown>): { inputTokens: number; outputTokens: number } => {
  const usage = message.usage_metadata as Record<string, unknown> | undefined;
  return {
    inputTokens: Number(usage?.input_tokens ?? usage?.inputTokens ?? 0) || 0,
    outputTokens: Number(usage?.output_tokens ?? usage?.outputTokens ?? 0) || 0,
  };
};

const toolFailed = (value: string) => /(^|\b)(failed|error|system error|incorrect|expired|locked)(\b|:)/i.test(value);

const parseStructuredToolResult = (value: string): Record<string, unknown> | undefined => {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
};

const catalogToolNames = new Set([
  'resolve_service',
  'find_qualified_doctors',
  'get_service_sales_options',
  'get_care_guidance',
  'get_doctor_routing_options',
]);

const extractSafeCatalogMetadata = (
  toolName: string | undefined,
  value: string,
): Record<string, unknown> | undefined => {
  if (!toolName) return undefined;
  const parsed = parseStructuredToolResult(value);
  if (!parsed) return { parse_status: 'invalid_json' };
  const common: Record<string, unknown> = {
    source_authority: toolName,
    result_status: parsed.status ?? parsed.matchStatus,
  };
  if (toolName === 'check_availability') {
    return {
      ...common,
      availability_mode: parsed.mode,
      availability_scope: parsed.scope,
      appointment_type: parsed.appointmentType,
      choices_returned: Array.isArray(parsed.choices) ? parsed.choices.length : 0,
      operations_source: parsed.operationsSource,
    };
  }
  if (toolName === 'propose_appointment_action') {
    return { ...common, confirmation_state: parsed.status, action_type: parsed.actionType };
  }
  if (appointmentMutationTools.has(toolName)) {
    return { ...common, confirmation_state: parsed.ok === true ? 'consumed' : 'rejected' };
  }
  if (!catalogToolNames.has(toolName)) return common;
  const tracking = parsed.tracking && typeof parsed.tracking === 'object'
    ? parsed.tracking as Record<string, unknown>
    : {};
  return {
    ...common,
    service_id: tracking.serviceId,
    price_version_id: tracking.priceVersionId,
    price_version_ids: tracking.priceVersionIds,
    offer_id: tracking.offerId,
    approval_status: tracking.approvalStatus,
    benchmark_used: tracking.benchmarkUsed,
    safety_level: tracking.safetyLevel ?? parsed.safetyLevel,
    guidance_card_id: parsed.guidanceCardId,
    match_status: parsed.matchStatus,
    catalog_version: tracking.catalogVersion,
  };
};

const appointmentMutationTools = new Set([
  'book_appointment',
  'cancel_appointment',
  'reschedule_appointment',
]);

const extractAppointmentId = (
  toolName: string | undefined,
  value: string,
  failed: boolean,
): string | undefined => {
  if (failed || !toolName || !appointmentMutationTools.has(toolName)) return undefined;
  const parsed = parseStructuredToolResult(value);
  if (typeof parsed?.appointmentId === 'string') return parsed.appointmentId;
  return value.match(
    /\b(?:appointment|booking) id:\s*([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b/i,
  )?.[1];
};

const runNoncriticalAnalytics = async <T>(
  operation: string,
  callback: () => Promise<T>,
): Promise<T | undefined> => {
  try {
    return await callback();
  } catch (error) {
    console.error(
      `[Analytics] ${operation} failed; customer processing will continue:`,
      error instanceof Error ? error.name : 'unknown error',
    );
    return undefined;
  }
};

export const processChannelMessages = async (
  input: ProcessChannelMessagesInput,
): Promise<ProcessChannelMessagesResult> => {
  const combinedText = input.texts.map((value) => value.trim()).filter(Boolean).join('\n');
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
    if (await recordInboundMessage({
      conversationId,
      channelIdentityId: identity.id,
      channel: input.channel,
      providerMessageId,
      receivedAt,
    })) {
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
  };
  let finalReply = '';

  try {
    const principal = await getIdentityPrincipal(identity.id);
    const { cleared, patientName } = await clearThreadHistoryIfExpired(
      conversationId,
      24,
      principal.patientPhone,
    );
    const initialMessages: (HumanMessage | SystemMessage)[] = [];
    initialMessages.push(new SystemMessage(
      `[Trusted Channel Context]: channel=${input.channel}; identity_verified=${principal.verified}; `
      + `protected appointment actions require a verified identity. `
      + `If unverified, use the phone verification tools before booking, listing, cancelling, or rescheduling.`,
    ));
    if (needsCarePreflight(combinedText)) {
      const carePreflight = await getCareGuidance({
        patientMessage: combinedText,
        language: detectLanguage(combinedText) === 'ar' ? 'ar' : 'en',
      });
      initialMessages.push(new SystemMessage(`[Deterministic Care Preflight] ${JSON.stringify(carePreflight)}`));
    }
    if (cleared && patientName) {
      initialMessages.push(new SystemMessage(
        `[System Note]: Welcome back. The patient's name is ${patientName}. Wait for them to state their need.`,
      ));
    }
    initialMessages.push(new HumanMessage(combinedText));

    const stream = await agent.stream(
      { messages: initialMessages },
      {
        configurable: {
          thread_id: conversationId,
          patientPhone: principal.patientPhone,
          customerId: principal.customerId,
          channelIdentityId: identity.id,
          channel: input.channel,
          identityVerified: principal.verified,
          analyticsRunId: aiRunId,
          currentUserText: combinedText,
        },
        tags: ['capability-receptionist-v3', input.channel],
        metadata: {
          analytics_run_id: aiRunId,
          prompt_version: PROMPT_VERSION,
          agent_version: AGENT_VERSION,
          catalog_version: getActiveCatalogVersion(),
          channel: input.channel,
        },
        streamMode: 'values',
      },
    );

    let toolOrdinal = 0;
    for await (const chunk of stream) {
      const lastMessage = chunk.messages[chunk.messages.length - 1];
      if (lastMessage instanceof AIMessage || lastMessage._getType() === 'ai') {
        const aiMessage = lastMessage as AIMessage & Record<string, unknown>;
        const aiText = extractTextContent(aiMessage.content);
        const messageKey = aiMessage.id || `${aiMessage._getType()}:${chunk.messages.length}:${aiText}`;
        if (!seenAiMessages.has(messageKey)) {
          seenAiMessages.add(messageKey);
          const model = getModelName(aiMessage);
          const modelUsage = getUsage(aiMessage);
          if (modelUsage.inputTokens || modelUsage.outputTokens) {
            usage.inputTokens += modelUsage.inputTokens;
            usage.outputTokens += modelUsage.outputTokens;
            usage.calls += 1;
            const recordedCost = await runNoncriticalAnalytics('record model usage', () =>
              recordModelUsage({ aiRunId, model, ...modelUsage }),
            );
            usage.estimatedCostMicrousd += recordedCost ?? 0;
          }
          const calls = aiMessage.tool_calls ?? [];
          if (calls.length) {
            for (const call of calls) {
              toolNames.push(call.name);
              await runNoncriticalAnalytics('record tool start', () =>
                recordToolStarted({
                  aiRunId,
                  providerToolCallId: call.id,
                  ordinal: toolOrdinal++,
                  toolName: call.name,
                }),
              );
            }
          } else if (aiText) {
            finalReply = aiText;
          }
        }
      } else if (lastMessage instanceof ToolMessage || lastMessage._getType() === 'tool') {
        const trailingToolMessages: Array<ToolMessage & { name?: string; tool_call_id?: string }> = [];
        for (let index = chunk.messages.length - 1; index >= 0; index -= 1) {
          const message = chunk.messages[index];
          if (!(message instanceof ToolMessage) && message._getType() !== 'tool') break;
          trailingToolMessages.unshift(message as ToolMessage & { name?: string; tool_call_id?: string });
        }
        for (const toolMessage of trailingToolMessages) {
          const toolKey = toolMessage.id || toolMessage.tool_call_id || `${toolMessage.name}:${getText(toolMessage.content)}`;
          if (seenToolMessages.has(toolKey)) continue;
          seenToolMessages.add(toolKey);
          const resultText = getText(toolMessage.content);
          const structured = parseStructuredToolResult(resultText);
          const failed = structured?.ok === false || toolFailed(resultText);
          const safeMetadata = extractSafeCatalogMetadata(toolMessage.name, resultText);
          if (safeMetadata) {
            if (typeof safeMetadata.service_id === 'string') catalogTrace.serviceIds.add(safeMetadata.service_id);
            if (typeof safeMetadata.price_version_id === 'string') catalogTrace.priceVersionIds.add(safeMetadata.price_version_id);
            if (Array.isArray(safeMetadata.price_version_ids)) {
              safeMetadata.price_version_ids.forEach((id) => typeof id === 'string' && catalogTrace.priceVersionIds.add(id));
            }
            if (typeof safeMetadata.offer_id === 'string') catalogTrace.offerIds.add(safeMetadata.offer_id);
            if (typeof safeMetadata.approval_status === 'string') catalogTrace.approvalStatuses.add(safeMetadata.approval_status);
            if (typeof safeMetadata.safety_level === 'string') catalogTrace.safetyLevels.add(safeMetadata.safety_level);
            if (typeof safeMetadata.guidance_card_id === 'string') catalogTrace.guidanceCardIds.add(safeMetadata.guidance_card_id);
            if (typeof safeMetadata.catalog_version === 'string') catalogTrace.catalogVersions.add(safeMetadata.catalog_version);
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
            }),
          );
        }
      }
    }

    const language = detectLanguage(combinedText);
    const intent = inferIntentFromTools(toolNames);
    if (finalReply) finalReply = sanitizePatientOutput(finalReply, language);
    const formattingResult = finalReply ? {
      star_free: !finalReply.includes('*'),
      internal_id_free: !/\b(?:doctor|customer|pending action|channel identity|service)\s*id\b/i.test(finalReply),
      raw_timestamp_free: !/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(finalReply),
    } : null;
    const catalogMetadata = {
      service_ids: [...catalogTrace.serviceIds],
      price_version_ids: [...catalogTrace.priceVersionIds],
      offer_ids: [...catalogTrace.offerIds],
      approval_statuses: [...catalogTrace.approvalStatuses],
      safety_levels: [...catalogTrace.safetyLevels],
      benchmark_used: catalogTrace.benchmarkUsed,
      guidance_card_ids: [...catalogTrace.guidanceCardIds],
      catalog_versions: [...catalogTrace.catalogVersions],
      model_count: usage.calls,
      tool_count: toolNames.length,
      availability_scope: null,
      confirmation_state: toolNames.includes('propose_appointment_action') ? 'proposal_created'
        : toolNames.some((name) => appointmentMutationTools.has(name)) ? 'mutation_attempted' : 'not_applicable',
      formatting_result: formattingResult,
      evaluator_result: null,
    };
    if (!finalReply) {
      await Promise.all([
        runNoncriticalAnalytics('mark inbound message failed', () =>
          markInboundMessagesProcessed(input.channel, accepted, 'failed'),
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
          }),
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
        }),
      ),
      runNoncriticalAnalytics('mark inbound message processed', () =>
        markInboundMessagesProcessed(input.channel, accepted, 'processed'),
      ),
      runNoncriticalAnalytics('complete successful AI run', () =>
        completeAiRun({
          aiRunId,
          conversationId,
          status: 'succeeded',
          intent,
          resolution: toolNames.some((name) => appointmentMutationTools.has(name))
            ? 'action_completed'
            : 'answered',
          language,
          usage,
          catalogMetadata,
        }),
      ),
    ]);
    return { reply: finalReply, duplicate: false, conversationId };
  } catch (error) {
    await markInboundMessagesProcessed(input.channel, accepted, 'failed').catch(() => undefined);
    await completeAiRun({
      aiRunId,
      conversationId,
      status: 'failed',
      intent: inferIntentFromTools(toolNames),
      resolution: 'failed',
      language: detectLanguage(combinedText),
      usage,
      errorCode: error instanceof Error ? error.name : 'channel_processing_failed',
    }).catch(() => undefined);
    throw error;
  }
};
