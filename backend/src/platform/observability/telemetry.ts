import { pool } from '@/platform/database/pool.js';
import type { Channel } from '@/shared/contracts.js';

export const PROMPT_VERSION = 'lean-receptionist-v5';
export const AGENT_VERSION = 'langgraph-single-model-v4';

export interface ModelUsageTotals {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  estimatedCostMicrousd: number;
}

const PRICING: Record<string, { input: number; output: number }> = {
  'gpt-5.4-mini': { input: 0.75, output: 4.50 },
};

export const emptyModelUsage = (): ModelUsageTotals => ({
  inputTokens: 0,
  outputTokens: 0,
  calls: 0,
  estimatedCostMicrousd: 0,
});

export const getOrCreateConversation = async (
  customerId: string,
  _channel: Channel,
): Promise<string> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`conversation:${customerId}`],
    );
    const active = await client.query<{ id: string }>(
      `SELECT id
       FROM engagement.conversations
       WHERE customer_id = $1
         AND status = 'open'
         AND last_activity_at > now() - interval '24 hours'
       ORDER BY last_activity_at DESC
       LIMIT 1
       FOR UPDATE`,
      [customerId],
    );
    if (active.rowCount) {
      await client.query(
        `UPDATE engagement.conversations SET last_activity_at = now() WHERE id = $1`,
        [active.rows[0].id],
      );
      await client.query('COMMIT');
      return active.rows[0].id;
    }

    await client.query(
      `UPDATE engagement.conversations
       SET status = 'expired', closed_at = COALESCE(closed_at, now())
       WHERE customer_id = $1 AND status = 'open'`,
      [customerId],
    );
    const created = await client.query<{ id: string }>(
      `INSERT INTO engagement.conversations (customer_id)
       VALUES ($1)
       RETURNING id`,
      [customerId],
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
  const created = await pool.query<{ id: string }>(
    `INSERT INTO engagement.messages (
       conversation_id,
       direction,
       purpose,
       provider_message_id,
       status,
       provider_payload,
       created_at
     ) VALUES ($1, 'inbound', 'customer_message', $2, 'received', $3::jsonb, $4)
     ON CONFLICT (provider_message_id) DO NOTHING
     RETURNING id`,
    [
      params.conversationId,
      params.providerMessageId,
      JSON.stringify({
        channel: params.channel,
        customerId: params.channelIdentityId,
      }),
      params.receivedAt,
    ],
  );
  return Boolean(created.rowCount);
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
    ],
  );
  return created.rows[0].id;
};

export const markInboundMessagesProcessed = async (
  _channel: Channel,
  providerMessageIds: string[],
  status: 'processed' | 'failed',
) => {
  if (!providerMessageIds.length) return;
  await pool.query(
    `UPDATE engagement.messages
     SET status = $2,
         failure_code = CASE WHEN $2 = 'failed' THEN 'channel_processing_failed' ELSE NULL END,
         updated_at = now()
     WHERE provider_message_id = ANY($1::text[])`,
    [providerMessageIds, status],
  );
};

export const recordToolStarted = async (params: {
  aiRunId: string;
  providerToolCallId?: string;
  ordinal: number;
  toolName: string;
}): Promise<void> => {
  await pool.query(
    `UPDATE automation.ai_runs
     SET tool_calls = COALESCE(tool_calls, '[]'::jsonb) || $2::jsonb
     WHERE id = $1`,
    [
      params.aiRunId,
      JSON.stringify([{
        event: 'started',
        providerToolCallId: params.providerToolCallId,
        ordinal: params.ordinal,
        toolName: params.toolName,
        at: new Date().toISOString(),
      }]),
    ],
  );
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
  await pool.query(
    `UPDATE automation.ai_runs
     SET tool_calls = COALESCE(tool_calls, '[]'::jsonb) || $2::jsonb
     WHERE id = $1`,
    [
      params.aiRunId,
      JSON.stringify([{
        event: 'completed',
        providerToolCallId: params.providerToolCallId,
        toolName: params.toolName,
        failed: params.failed,
        outcomeCode: params.outcomeCode,
        bookingId: params.appointmentId,
        metadata: params.safeMetadata ?? {},
        at: new Date().toISOString(),
      }]),
    ],
  );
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
  const cost = pricing
    ? Math.max(0, Math.round(
      params.inputTokens * pricing.input + params.outputTokens * pricing.output,
    ))
    : 0;

  await pool.query(
    `UPDATE automation.ai_runs
     SET model_name = COALESCE(model_name, $2),
         input_tokens = COALESCE(input_tokens, 0) + $3,
         output_tokens = COALESCE(output_tokens, 0) + $4
     WHERE id = $1`,
    [params.aiRunId, params.model, params.inputTokens, params.outputTokens],
  );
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
      JSON.stringify([{
        provider: params.provider,
        service: params.service,
        pricingVersion: params.pricingVersion,
        quantity: params.quantity,
        unit: params.unit,
        actualCostMicrousd: Math.max(0, Math.round(params.actualCostMicrousd)),
      }]),
    ],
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
       failure_code
     ) VALUES ($1, $2, $3, 'outbound', $4, $5, $6, $7::jsonb, $8)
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
    ],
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
    [params.providerMessageId, params.status, params.failureCode ?? null],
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
  errorCode?: string;
  catalogMetadata?: Record<string, unknown>;
}) => {
  await pool.query(
    `UPDATE automation.ai_runs
     SET status = $2,
         output_payload = COALESCE(output_payload, '{}'::jsonb) || $3::jsonb,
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
    ],
  );
  await pool.query(
    `UPDATE engagement.conversations
     SET primary_intent = COALESCE(primary_intent, $2),
         customer_language = COALESCE(customer_language, $3),
         resolution_status = $4,
         last_activity_at = now(),
         status = CASE WHEN $4 = 'unresolved' THEN status ELSE 'resolved' END,
         closed_at = CASE WHEN $4 = 'unresolved' THEN closed_at ELSE COALESCE(closed_at, now()) END
     WHERE id = $1`,
    [params.conversationId, params.intent, params.language, params.resolution],
  );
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
