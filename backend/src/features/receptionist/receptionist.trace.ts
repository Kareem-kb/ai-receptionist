import { AIMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { extractTextContent, sanitizePatientOutput } from './agent/formatting.js';
import { hasOfferIntent, hasPriceIntent } from './agent/price-grounding.js';
import {
  detectLanguage,
  emptyModelUsage,
  estimateModelUsageCost,
  inferIntentFromTools,
  type AiRunToolEvent,
  type ModelUsageTotals,
} from '@/platform/observability/telemetry.js';
import {
  appointmentMutationTools,
  extractAppointmentId,
  extractSafeCatalogMetadata,
  getModelName,
  getText,
  getUsage,
  toolFailed,
} from './receptionist.telemetry.js';

const catalogFollowupStatuses = new Set(['not_found', 'ambiguous', 'doctor_not_found']);

export interface ReceptionistTraceSnapshot {
  finalReply: string;
  intent: string;
  language: 'en' | 'ar' | 'unknown';
  needsCatalogFollowup: boolean;
  completedAppointmentAction: boolean;
  usage: ModelUsageTotals;
  modelName?: string;
  toolEvents: AiRunToolEvent[];
  catalogMetadata: Record<string, unknown>;
}

export class ReceptionistTurnTrace {
  private readonly seenAiMessages = new Set<string>();
  private readonly seenToolMessages = new Set<string>();
  private readonly toolNames: string[] = [];
  private readonly toolEvents: AiRunToolEvent[] = [];
  private readonly usage = emptyModelUsage();
  private readonly serviceIds = new Set<string>();
  private readonly promotionIds = new Set<string>();
  private readonly clinicalRuleTypes = new Set<string>();
  private readonly matchStatuses = new Set<string>();
  private toolOrdinal = 0;
  private finalReply = '';
  private modelName?: string;

  observe(messages: readonly BaseMessage[]): void {
    const lastMessage = messages.at(-1);
    if (!lastMessage) return;
    if (lastMessage instanceof AIMessage || lastMessage._getType() === 'ai') {
      this.observeAiMessage(lastMessage as AIMessage & Record<string, unknown>, messages.length);
      return;
    }
    if (lastMessage instanceof ToolMessage || lastMessage._getType() === 'tool') {
      this.observeTrailingToolMessages(messages);
    }
  }

  private observeAiMessage(aiMessage: AIMessage & Record<string, unknown>, messageCount: number) {
    const text = extractTextContent(aiMessage.content);
    const key = aiMessage.id || `${aiMessage._getType()}:${messageCount}:${text}`;
    const calls = aiMessage.tool_calls ?? [];
    // LangGraph can emit a raw draft and finalized replacement with one ID.
    // Always take the latest no-tool text but deduplicate its usage.
    if (!calls.length && text) this.finalReply = text;
    if (this.seenAiMessages.has(key)) return;
    this.seenAiMessages.add(key);

    const model = getModelName(aiMessage);
    const modelUsage = getUsage(aiMessage);
    if (modelUsage.inputTokens || modelUsage.outputTokens) {
      this.modelName ??= model;
      this.usage.inputTokens += modelUsage.inputTokens;
      this.usage.cachedInputTokens += modelUsage.cachedInputTokens;
      this.usage.outputTokens += modelUsage.outputTokens;
      this.usage.calls += 1;
      this.usage.estimatedCostMicrousd += estimateModelUsageCost({
        model,
        ...modelUsage,
      });
    }
    for (const call of calls) {
      this.toolNames.push(call.name);
      this.toolEvents.push({
        event: 'started',
        providerToolCallId: call.id,
        ordinal: this.toolOrdinal++,
        toolName: call.name,
        at: new Date().toISOString(),
      });
    }
  }

  private observeTrailingToolMessages(messages: readonly BaseMessage[]) {
    const trailing: Array<ToolMessage & { name?: string; tool_call_id?: string }> = [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!(message instanceof ToolMessage) && message._getType() !== 'tool') break;
      trailing.unshift(message as ToolMessage & { name?: string; tool_call_id?: string });
    }
    for (const message of trailing) {
      const resultText = getText(message.content);
      const key = message.id || message.tool_call_id || `${message.name}:${resultText}`;
      if (this.seenToolMessages.has(key)) continue;
      this.seenToolMessages.add(key);
      const failed = toolFailed(resultText);
      const metadata = extractSafeCatalogMetadata(message.name, resultText);
      if (typeof metadata?.service_id === 'string') this.serviceIds.add(metadata.service_id);
      if (Array.isArray(metadata?.promotion_ids)) {
        metadata.promotion_ids.forEach((id) => typeof id === 'string' && this.promotionIds.add(id));
      }
      if (Array.isArray(metadata?.clinical_rule_types)) {
        metadata.clinical_rule_types.forEach(
          (type) => typeof type === 'string' && this.clinicalRuleTypes.add(type)
        );
      }
      if (typeof metadata?.match_status === 'string') this.matchStatuses.add(metadata.match_status);
      this.toolEvents.push({
        event: 'completed',
        providerToolCallId: message.tool_call_id,
        toolName: message.name,
        failed,
        outcomeCode: failed ? 'tool_failed' : 'completed',
        bookingId: extractAppointmentId(message.name, resultText, failed),
        metadata: metadata ?? {},
        at: new Date().toISOString(),
      });
    }
  }

  snapshot(patientText: string): ReceptionistTraceSnapshot {
    const language = detectLanguage(patientText);
    const pricingIntent = hasPriceIntent(patientText) || hasOfferIntent(patientText);
    const intent = pricingIntent ? 'pricing' : inferIntentFromTools(this.toolNames);
    const finalReply = this.finalReply
      ? sanitizePatientOutput(this.finalReply, language)
      : this.finalReply;
    const completedAppointmentAction = this.toolNames.some((name) =>
      appointmentMutationTools.has(name)
    );
    return {
      finalReply,
      intent,
      language,
      needsCatalogFollowup: [...this.matchStatuses].some((status) =>
        catalogFollowupStatuses.has(status)
      ),
      completedAppointmentAction,
      usage: this.usage,
      modelName: this.modelName,
      toolEvents: this.toolEvents,
      catalogMetadata: {
        service_ids: [...this.serviceIds],
        promotion_ids: [...this.promotionIds],
        clinical_rule_types: [...this.clinicalRuleTypes],
        match_statuses: [...this.matchStatuses],
        model_count: this.usage.calls,
        tool_count: this.toolNames.length,
        availability_scope: null,
        confirmation_state: this.toolNames.includes('propose_appointment_action')
          ? 'proposal_created'
          : completedAppointmentAction
            ? 'mutation_attempted'
            : 'not_applicable',
        formatting_result: finalReply
          ? {
              star_free: !finalReply.includes('*'),
              internal_id_free:
                !/\b(?:doctor|customer|pending action|channel identity|service)\s*id\b/i.test(
                  finalReply
                ),
              raw_timestamp_free: !/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(finalReply),
            }
          : null,
        evaluator_result: pricingIntent ? { price_grounding: 'enforced' } : null,
      },
    };
  }
}
