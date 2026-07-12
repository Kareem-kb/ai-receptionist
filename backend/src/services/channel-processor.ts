import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { agent } from '../agent/main-agent.js';
import type { Channel, SendTextResult } from '../channels/types.js';
import { clearThreadHistoryIfExpired } from '../db/checkpointer.js';
import { getOrCreateChannelIdentity, getIdentityPrincipal } from './identity.js';
import {
  completeAiRun,
  createAiRun,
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
  type ModelUsageTotals,
} from './analytics.js';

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
  if (typeof value === 'string') return value;
  if (metadata?.model_provider === 'google-genai') return 'gemini-2.5-flash';
  return 'gpt-4o-mini';
};

const getUsage = (message: Record<string, unknown>): { inputTokens: number; outputTokens: number } => {
  const usage = message.usage_metadata as Record<string, unknown> | undefined;
  return {
    inputTokens: Number(usage?.input_tokens ?? usage?.inputTokens ?? 0) || 0,
    outputTokens: Number(usage?.output_tokens ?? usage?.outputTokens ?? 0) || 0,
  };
};

const toolFailed = (value: string) => /(^|\b)(failed|error|system error|incorrect|expired|locked)(\b|:)/i.test(value);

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
        },
        streamMode: 'values',
      },
    );

    let toolOrdinal = 0;
    for await (const chunk of stream) {
      const lastMessage = chunk.messages[chunk.messages.length - 1];
      if (lastMessage instanceof AIMessage || lastMessage._getType() === 'ai') {
        const aiMessage = lastMessage as AIMessage & Record<string, unknown>;
        const messageKey = aiMessage.id || `${aiMessage._getType()}:${chunk.messages.length}:${getText(aiMessage.content)}`;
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
        } else if (aiMessage.content) {
          finalReply = getText(aiMessage.content);
        }
      } else if (lastMessage instanceof ToolMessage || lastMessage._getType() === 'tool') {
        const toolMessage = lastMessage as ToolMessage & { name?: string; tool_call_id?: string };
        const resultText = getText(toolMessage.content);
        const failed = toolFailed(resultText);
        await runNoncriticalAnalytics('record tool completion', () =>
          recordToolCompleted({
            aiRunId,
            providerToolCallId: toolMessage.tool_call_id,
            toolName: toolMessage.name,
            failed,
            outcomeCode: failed ? 'tool_failed' : 'completed',
            appointmentId: extractAppointmentId(toolMessage.name, resultText, failed),
          }),
        );
      }
    }

    const language = detectLanguage(combinedText);
    const intent = inferIntentFromTools(toolNames);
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
