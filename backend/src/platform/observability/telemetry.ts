import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, pool } from '@/platform/database/pool.js';
import { aiRuns, aiToolCalls, channelMessages, conversations, usageCostEvents } from '@/platform/database/schema.js';
import type { Channel } from '@/shared/contracts.js';

export const PROMPT_VERSION = 'lean-receptionist-v4';
export const AGENT_VERSION = 'langgraph-single-model-v4';

export interface ModelUsageTotals {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  estimatedCostMicrousd: number;
}

const PRICING: Record<string, { provider: string; input: number; output: number; version: string }> = {
  'gpt-5.4-mini': { provider: 'openai', input: 0.75, output: 4.50, version: '2026-07-16' },
};

export const emptyModelUsage = (): ModelUsageTotals => ({
  inputTokens: 0,
  outputTokens: 0,
  calls: 0,
  estimatedCostMicrousd: 0,
});

export const getOrCreateConversation = async (
  channelIdentityId: string,
  channel: Channel,
): Promise<string> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`conversation:${channelIdentityId}`]);
    const active = await client.query<{ id: string }>(
      `SELECT id
       FROM private.conversations
       WHERE channel_identity_id = $1
         AND status = 'open'
         AND last_activity_at > now() - interval '24 hours'
       ORDER BY last_activity_at DESC
       LIMIT 1
       FOR UPDATE`,
      [channelIdentityId],
    );
    if (active.rowCount) {
      await client.query(`UPDATE private.conversations SET last_activity_at = now() WHERE id = $1`, [active.rows[0].id]);
      await client.query('COMMIT');
      return active.rows[0].id;
    }

    await client.query(
      `UPDATE private.conversations
       SET status = 'expired', closed_at = COALESCE(closed_at, now())
       WHERE channel_identity_id = $1 AND status = 'open'`,
      [channelIdentityId],
    );
    const created = await client.query<{ id: string }>(
      `INSERT INTO private.conversations (channel_identity_id, channel)
       VALUES ($1, $2)
       RETURNING id`,
      [channelIdentityId, channel],
    );
    await client.query('COMMIT');
    return created.rows[0].id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const recordInboundMessage = async (params: {
  conversationId: string;
  channelIdentityId: string;
  channel: Channel;
  providerMessageId: string;
  receivedAt: Date;
}): Promise<boolean> => {
  const created = await db.insert(channelMessages).values({
    conversationId: params.conversationId,
    channelIdentityId: params.channelIdentityId,
    channel: params.channel,
    direction: 'inbound',
    purpose: 'customer_message',
    providerMessageId: params.providerMessageId,
    status: 'received',
    createdAt: params.receivedAt,
  }).onConflictDoNothing().returning({ id: channelMessages.id });
  return created.length > 0;
};

export const createAiRun = async (params: {
  conversationId: string;
  channel: Channel;
  inputMessageCount: number;
}): Promise<string> => {
  const [created] = await db.insert(aiRuns).values({
    ...params,
    promptVersion: PROMPT_VERSION,
    agentVersion: AGENT_VERSION,
  }).returning({ id: aiRuns.id });
  return created.id;
};

export const markInboundMessagesProcessed = async (channel: Channel, providerMessageIds: string[], status: 'processed' | 'failed') => {
  if (!providerMessageIds.length) return;
  await db.update(channelMessages).set({
    status,
    failureCode: status === 'failed' ? 'channel_processing_failed' : null,
  }).where(and(
    eq(channelMessages.channel, channel),
    inArray(channelMessages.providerMessageId, providerMessageIds),
  ));
};

export const recordToolStarted = async (params: {
  aiRunId: string;
  providerToolCallId?: string;
  ordinal: number;
  toolName: string;
}): Promise<void> => {
  await db.insert(aiToolCalls).values({
    ...params,
  }).onConflictDoNothing();
};

export const recordToolCompleted = async (params: {
  aiRunId: string;
  providerToolCallId?: string;
  toolName?: string;
  failed: boolean;
  outcomeCode: string;
  appointmentId?: string;
  safeMetadata?: Record<string, unknown>;
}): Promise<void> => {
  const call = params.providerToolCallId
    ? eq(aiToolCalls.providerToolCallId, params.providerToolCallId)
    : and(eq(aiToolCalls.toolName, params.toolName ?? ''), eq(aiToolCalls.status, 'running'));
  await db.update(aiToolCalls).set({
    status: params.failed ? 'failed' : 'succeeded',
    outcomeCode: params.outcomeCode,
    appointmentId: params.appointmentId
      ? sql`(SELECT id FROM public.appointments WHERE id = ${params.appointmentId}::uuid)`
      : null,
    safeMetadata: params.safeMetadata ?? {},
    completedAt: sql`now()`,
    latencyMs: sql`GREATEST(0, EXTRACT(EPOCH FROM (now() - ${aiToolCalls.startedAt})) * 1000)::int`,
  }).where(and(eq(aiToolCalls.aiRunId, params.aiRunId), call));
};

export const recordModelUsage = async (params: {
  aiRunId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}): Promise<number> => {
  const exact = PRICING[params.model];
  const fallbackKey = Object.keys(PRICING).find((key) => params.model.startsWith(key));
  const pricing = exact ?? (fallbackKey ? PRICING[fallbackKey] : undefined);
  if (!pricing) return 0;

  // A USD-per-million-token price maps directly to micro-USD per token.
  const cost = Math.max(0, Math.round(params.inputTokens * pricing.input + params.outputTokens * pricing.output));
  await db.insert(usageCostEvents).values({
    aiRunId: params.aiRunId,
    provider: pricing.provider,
    service: params.model,
    pricingVersion: pricing.version,
    quantity: params.inputTokens + params.outputTokens,
    unit: 'tokens',
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    actualCostMicrousd: cost,
  });
  return cost;
};

export const recordExternalUsageCost = async (params: {
  aiRunId?: string;
  channelMessageId?: string;
  provider: string;
  service: string;
  pricingVersion: string;
  quantity: number;
  unit: string;
  actualCostMicrousd: number;
}) => {
  await db.insert(usageCostEvents).values({
    ...params,
    actualCostMicrousd: Math.max(0, Math.round(params.actualCostMicrousd)),
  });
};

export const recordOutboundMessage = async (params: {
  conversationId?: string;
  aiRunId?: string;
  channelIdentityId: string;
  channel: Channel;
  providerMessageId?: string;
  purpose: 'assistant_reply' | 'reminder' | 'review_request' | 'verification' | 'fallback';
  status: 'sent' | 'delivered' | 'failed';
  appointmentId?: string;
  failureCode?: string;
}): Promise<string> => {
  const [created] = await db.insert(channelMessages).values({
    ...params,
    direction: 'outbound',
  }).returning({ id: channelMessages.id });
  return created.id;
};

export const updateMessageDelivery = async (params: {
  channel: Channel;
  providerMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  failureCode?: string;
}) => {
  await db.update(channelMessages).set({
    status: params.status,
    failureCode: params.failureCode,
    deliveredAt: params.status === 'delivered' || params.status === 'read'
      ? sql`COALESCE(${channelMessages.deliveredAt}, now())`
      : channelMessages.deliveredAt,
    readAt: params.status === 'read'
      ? sql`COALESCE(${channelMessages.readAt}, now())`
      : channelMessages.readAt,
  }).where(and(
    eq(channelMessages.channel, params.channel),
    eq(channelMessages.providerMessageId, params.providerMessageId),
  ));
};

export const completeAiRun = async (params: {
  aiRunId: string;
  conversationId: string;
  status: 'succeeded' | 'failed' | 'no_reply';
  intent: string;
  resolution: string;
  language: 'en' | 'ar' | 'unknown';
  usage: ModelUsageTotals;
  errorCode?: string;
  catalogMetadata?: Record<string, unknown>;
}) => {
  await db.update(aiRuns).set({
    status: params.status,
    intent: params.intent,
    resolution: params.resolution,
    modelUsage: params.usage,
    catalogMetadata: params.catalogMetadata ?? {},
    errorCode: params.errorCode,
    completedAt: sql`now()`,
    latencyMs: sql`GREATEST(0, EXTRACT(EPOCH FROM (now() - ${aiRuns.startedAt})) * 1000)::int`,
  }).where(eq(aiRuns.id, params.aiRunId));
  await db.update(conversations).set({
    primaryIntent: sql`COALESCE(${conversations.primaryIntent}, ${params.intent})`,
    detectedLanguage: sql`COALESCE(${conversations.detectedLanguage}, ${params.language})`,
    resolutionStatus: params.resolution,
    lastActivityAt: sql`now()`,
  }).where(eq(conversations.id, params.conversationId));
};

export const inferIntentFromTools = (toolNames: string[]): string => {
  if (toolNames.includes('book_appointment')) return 'booking';
  if (toolNames.includes('reschedule_appointment')) return 'rescheduling';
  if (toolNames.includes('cancel_appointment')) return 'cancellation';
  if (toolNames.includes('check_availability')) return 'availability';
  if (toolNames.includes('resolve_service')) return 'service';
  if (toolNames.includes('get_service_sales_options')) return 'pricing';
  if (toolNames.includes('get_care_guidance')) return 'care_guidance';
  if (toolNames.includes('find_qualified_doctors')) return 'doctor_routing';
  if (toolNames.includes('get_doctor_routing_options')) return 'doctor_routing';
  if (toolNames.includes('get_patient_bookings')) return 'booking_management';
  if (toolNames.includes('start_phone_verification') || toolNames.includes('confirm_phone_verification')) return 'identity_verification';
  if (toolNames.includes('search_clinic_knowledge_base')) return 'information';
  return 'other';
};

export const detectLanguage = (text: string): 'en' | 'ar' | 'unknown' => {
  const arabic = (text.match(/\p{Script=Arabic}/gu) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (arabic >= 2 && arabic > latin) return 'ar';
  if (latin >= 2 && latin >= arabic) return 'en';
  return 'unknown';
};
