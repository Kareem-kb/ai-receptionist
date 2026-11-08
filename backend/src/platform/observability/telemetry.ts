import { pool } from '@/platform/database/pool.js';
import type { Channel } from '@/shared/contracts.js';

export const PROMPT_VERSION = 'lean-receptionist-v8';
export const AGENT_VERSION = 'langgraph-single-model-v7';

export interface ModelUsageTotals {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  calls: number;
  estimatedCostMicrousd: number;
}

export interface AiRunToolEvent {
  event: 'started' | 'completed';
  providerToolCallId?: string;
  ordinal?: number;
  toolName?: string;
  failed?: boolean;
  outcomeCode?: string;
  bookingId?: string;
  metadata?: Record<string, unknown>;
  at: string;
}

const PRICING: Record<string, { input: number; cachedInput: number; output: number }> = {
  // Gemini Developer API intro rates (through Dec 31, 2026) — they double from Jan 1, 2027.
  'gemini-3.8-flash': { input: 0.375, cachedInput: 0.0375, output: 1.875 },
  'gpt-5.6-terra': { input: 2.0, cachedInput: 0.2, output: 12.0 },
};

export const emptyModelUsage = (): ModelUsageTotals => ({
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  calls: 0,
  estimatedCostMicrousd: 0,
});

export const getOrCreateConversation = async (
  customerId: string,
  _channel: Channel
): Promise<string> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `conversation:${customerId}`,
    ]);
    const active = await client.query<{ id: string }>(
      `SELECT id
       FROM engagement.conversations
       WHERE customer_id = $1
         AND status = 'open'
         AND last_activity_at > now() - interval '24 hours'
       ORDER BY last_activity_at DESC
       LIMIT 1
       FOR UPDATE`,
      [customerId]
    );
    if (active.rowCount) {
      await client.query(
        `UPDATE engagement.conversations SET last_activity_at = now() WHERE id = $1`,
        [active.rows[0].id]
      );
      await client.query('COMMIT');
      return active.rows[0].id;
    }

    await client.query(
      `UPDATE engagement.conversations
       SET status = 'expired', closed_at = COALESCE(closed_at, now())
       WHERE customer_id = $1 AND status = 'open'`,
      [customerId]
    );
    const created = await client.query<{ id: string }>(
      `INSERT INTO engagement.conversations (customer_id)
       VALUES ($1)
       RETURNING id`,
      [customerId]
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

export const recordInboundMessages = async (params: {
  conversationId: string;
  channelIdentityId: string;
  channel: Channel;
  providerMessageIds: string[];
  texts: string[];
  receivedAt: Date;
}): Promise<string[]> => {
  if (!params.providerMessageIds.length) return [];
  // providerMessageIds and texts are parallel arrays by channel-adapter
  // contract. A missing text becomes an empty string rather than failing the
  // whole batch, because a stored message without text still beats a lost one.
  const contentTexts = params.providerMessageIds.map((_, index) => params.texts[index] ?? '');
  const created = await pool.query<{ provider_message_id: string }>(
    `INSERT INTO engagement.messages (
       conversation_id,
       direction,
       purpose,
       provider_message_id,
       status,
       provider_payload,
       content_text,
       created_at
     )
     SELECT $1,
            'inbound',
            'customer_message',
            input.provider_message_id,
            'received',
            $2::jsonb,
            input.content_text,
            $3
     FROM unnest($4::text[], $5::text[]) AS input(provider_message_id, content_text)
     ON CONFLICT (provider_message_id) DO NOTHING
     RETURNING provider_message_id`,
    [
      params.conversationId,
      JSON.stringify({
        channel: params.channel,
        customerId: params.channelIdentityId,
      }),
      params.receivedAt,
      params.providerMessageIds,
      contentTexts,
    ]
  );
  return created.rows.map((row) => row.provider_message_id);
};

export const createAiRun = async (params: {
  conversationId: string;
  channel: Channel;
  inputMessageCount: number;
}): Promise<string> => {
  const created = await pool.query<{ id: string }>(
    `INSERT INTO automation.ai_runs (
       conversation_id,
       input_payload,
       tool_calls
     ) VALUES ($1, $2::jsonb, '[]'::jsonb)
     RETURNING id`,
    [
      params.conversationId,
      JSON.stringify({
        channel: params.channel,
        inputMessageCount: params.inputMessageCount,
        promptVersion: PROMPT_VERSION,
        agentVersion: AGENT_VERSION,
      }),
    ]
  );
  return created.rows[0].id;
};

export const markInboundMessagesProcessed = async (
  _channel: Channel,
  providerMessageIds: string[],
  status: 'processed' | 'failed'
) => {
  if (!providerMessageIds.length) return;
  await pool.query(
    `UPDATE engagement.messages
     SET status = $2,
         failure_code = CASE WHEN $2 = 'failed' THEN 'channel_processing_failed' ELSE NULL END,
         updated_at = now()
     WHERE provider_message_id = ANY($1::text[])`,
    [providerMessageIds, status]
  );
};

export const estimateModelUsageCost = (params: {
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}): number => {
  const exact = PRICING[params.model];
  const fallbackKey = Object.keys(PRICING).find((key) => params.model.startsWith(key));
  const pricing = exact ?? (fallbackKey ? PRICING[fallbackKey] : undefined);
  if (!pricing) return 0;
  const cachedInputTokens = Math.min(
    Math.max(0, params.cachedInputTokens),
    Math.max(0, params.inputTokens)
  );
  const uncachedInputTokens = Math.max(0, params.inputTokens - cachedInputTokens);
  return Math.max(
    0,
    Math.round(
      uncachedInputTokens * pricing.input +
        cachedInputTokens * pricing.cachedInput +
        Math.max(0, params.outputTokens) * pricing.output
    )
  );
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
  if (!params.aiRunId) return;
  await pool.query(
    `UPDATE automation.ai_runs
     SET output_payload = COALESCE(output_payload, '{}'::jsonb)
       || jsonb_build_object(
         'externalUsage',
         COALESCE(output_payload->'externalUsage', '[]'::jsonb) || $2::jsonb
       )
     WHERE id = $1`,
    [
      params.aiRunId,
      JSON.stringify([
        {
          provider: params.provider,
          service: params.service,
          pricingVersion: params.pricingVersion,
          quantity: params.quantity,
          unit: params.unit,
          actualCostMicrousd: Math.max(0, Math.round(params.actualCostMicrousd)),
        },
      ]),
    ]
  );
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
  contentText?: string;
}): Promise<string> => {
  const created = await pool.query<{ id: string }>(
    `INSERT INTO engagement.messages (
       conversation_id,
       ai_run_id,
       booking_id,
       direction,
       purpose,
       provider_message_id,
       status,
       provider_payload,
       failure_code,
       content_text
     ) VALUES ($1, $2, $3, 'outbound', $4, $5, $6, $7::jsonb, $8, $9)
     RETURNING id`,
    [
      params.conversationId ?? null,
      params.aiRunId ?? null,
      params.appointmentId ?? null,
      params.purpose,
      params.providerMessageId ?? null,
      params.status,
      JSON.stringify({
        channel: params.channel,
        customerId: params.channelIdentityId,
      }),
      params.failureCode ?? null,
      params.contentText ?? null,
    ]
  );
  return created.rows[0].id;
};

export const updateMessageDelivery = async (params: {
  channel: Channel;
  providerMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  failureCode?: string;
}) => {
  await pool.query(
    `UPDATE engagement.messages
     SET status = $2,
         failure_code = $3,
         delivered_at = CASE
           WHEN $2 IN ('delivered', 'read') THEN COALESCE(delivered_at, now())
           ELSE delivered_at
         END,
         read_at = CASE WHEN $2 = 'read' THEN COALESCE(read_at, now()) ELSE read_at END,
         updated_at = now()
     WHERE provider_message_id = $1`,
    [params.providerMessageId, params.status, params.failureCode ?? null]
  );
};

export const completeAiRun = async (params: {
  aiRunId: string;
  conversationId: string;
  status: 'succeeded' | 'failed' | 'no_reply';
  intent: string;
  resolution: string;
  language: 'en' | 'ar' | 'unknown';
  usage: ModelUsageTotals;
  modelName?: string;
  toolEvents?: AiRunToolEvent[];
  errorCode?: string;
  catalogMetadata?: Record<string, unknown>;
}) => {
  // Both writes belong to one unit of work: if the conversation update failed
  // on its own, the run stayed 'succeeded' while the conversation kept a stale
  // intent and a stale last_activity_at, with nothing to reconcile it later.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE automation.ai_runs
     SET status = $2,
         output_payload = COALESCE(output_payload, '{}'::jsonb) || $3::jsonb,
         model_name = COALESCE(model_name, $4),
         input_tokens = $5,
         output_tokens = $6,
         tool_calls = $7::jsonb,
         completed_at = now()
     WHERE id = $1`,
      [
        params.aiRunId,
        params.status,
        JSON.stringify({
          intent: params.intent,
          resolution: params.resolution,
          language: params.language,
          usage: params.usage,
          errorCode: params.errorCode,
          catalogMetadata: params.catalogMetadata ?? {},
          promptVersion: PROMPT_VERSION,
          agentVersion: AGENT_VERSION,
        }),
        params.modelName ?? null,
        params.usage.inputTokens,
        params.usage.outputTokens,
        JSON.stringify(params.toolEvents ?? []),
      ]
    );
    await client.query(
      `UPDATE engagement.conversations
     SET primary_intent = COALESCE(primary_intent, $2),
         customer_language = COALESCE(customer_language, $3),
         resolution_status = $4,
         last_activity_at = CASE WHEN $5 = 'failed' THEN last_activity_at ELSE now() END,
         status = CASE WHEN $5 = 'failed' THEN status ELSE 'open' END,
         closed_at = CASE WHEN $5 = 'failed' THEN closed_at ELSE NULL END
     WHERE id = $1`,
      [params.conversationId, params.intent, params.language, params.resolution, params.status]
    );
    await client.query('COMMIT');
  } catch (error) {
    // A rollback failure here means the connection is already gone, which is
    // exactly when the original error matters most. Never let it mask it.
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};

export const inferIntentFromTools = (toolNames: string[]): string => {
  if (toolNames.includes('book_appointment')) return 'booking';
  if (toolNames.includes('reschedule_appointment')) return 'rescheduling';
  if (toolNames.includes('cancel_appointment')) return 'cancellation';
  if (toolNames.includes('check_availability')) return 'availability';
  if (toolNames.includes('resolve_service')) return 'service';
  if (toolNames.includes('find_qualified_doctors')) return 'doctor_routing';
  if (toolNames.includes('get_patient_bookings')) return 'booking_management';
  if (
    toolNames.includes('start_phone_verification') ||
    toolNames.includes('confirm_phone_verification')
  )
    return 'identity_verification';
  if (toolNames.includes('get_clinic_operations')) return 'information';
  return 'other';
};

export const detectLanguage = (text: string): 'en' | 'ar' | 'unknown' => {
  const arabic = (text.match(/\p{Script=Arabic}/gu) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (arabic >= 2 && arabic > latin) return 'ar';
  if (latin >= 2 && latin >= arabic) return 'en';
  return 'unknown';
};
