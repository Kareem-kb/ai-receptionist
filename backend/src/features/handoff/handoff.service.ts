import { decryptExternalId } from '@/features/identity/identity-crypto.js';
import { pool } from '@/platform/database/pool.js';
import { HttpError } from '@/platform/http/error-middleware.js';
import type { Channel, SendTextResult } from '@/shared/contracts.js';
import type { PoolClient } from 'pg';

/* State machine for human handoffs. This module owns every SQL statement for
   the feature. The patient-facing side (gate lookups, handoff creation,
   notices) is consumed by the receptionist pipeline; the dashboard side
   (queue, claim, reply, close) is consumed by handoff.routes; the timeout
   sweeps are consumed by handoff.job.

   The service is transport-agnostic on purpose: callers inject sendText, so
   nothing here imports a channel adapter and no import cycle can form through
   the WhatsApp adapter back into the receptionist pipeline. */

export interface OpenHandoff {
  readonly id: string;
  readonly status: 'queued' | 'claimed' | 'active';
  readonly assignedPersonId: string | null;
}

export interface CreatedHandoff {
  readonly id?: string;
  readonly created: boolean;
}

export interface HandoffSummary {
  readonly id: string;
  readonly conversationId: string;
  readonly channel: Channel;
  readonly status: 'queued' | 'claimed' | 'active';
  readonly createdAt: string;
  readonly lastActivityAt: string;
  readonly customerName: string | null;
  readonly assigneeName: string | null;
  readonly lastMessageText: string | null;
  readonly lastMessageAt: string | null;
}

export interface TranscriptMessage {
  readonly id: string;
  readonly direction: 'inbound' | 'outbound';
  readonly purpose: string;
  readonly status: string;
  readonly contentText: string | null;
  readonly createdAt: string;
}

/* ------------------------------------------------------------------ */
/* Patient side: the AI gate and the messages around a handoff.        */
/* ------------------------------------------------------------------ */

export const getOpenHandoff = async (conversationId: string): Promise<OpenHandoff | undefined> => {
  const result = await pool.query<{
    id: string;
    status: 'queued' | 'claimed' | 'active';
    assigned_person_id: string | null;
  }>(
    `SELECT id, status, assigned_person_id
     FROM engagement.handoffs
     WHERE conversation_id = $1
       AND status IN ('queued', 'claimed', 'active')
     LIMIT 1`,
    [conversationId]
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { id: row.id, status: row.status, assignedPersonId: row.assigned_person_id };
};

export const createHandoffRequest = async (params: {
  conversationId: string;
  customerId: string;
  channel: Channel;
  sourceProviderMessageId?: string;
}): Promise<CreatedHandoff> => {
  // The partial unique index makes a second open handoff for one conversation
  // impossible at the storage layer, so a concurrent batch that lost the race
  // simply does nothing here.
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO engagement.handoffs (
       conversation_id, customer_id, channel, source_message_id
     )
     SELECT $1, $2, $3, (
       SELECT id FROM engagement.messages WHERE provider_message_id = $4 LIMIT 1
     )
     ON CONFLICT (conversation_id)
       WHERE status IN ('queued', 'claimed', 'active')
     DO NOTHING
     RETURNING id`,
    [
      params.conversationId,
      params.customerId,
      params.channel,
      params.sourceProviderMessageId ?? null,
    ]
  );
  if (inserted.rowCount) return { id: inserted.rows[0].id, created: true };
  const existing = await getOpenHandoff(params.conversationId);
  return { id: existing?.id, created: false };
};

export interface HandoffMessageRecord {
  readonly conversationId: string;
  readonly channelIdentityId: string;
  readonly channel: Channel;
  readonly purpose: 'handoff_notice' | 'assistant_reply';
  readonly status: 'sent' | 'failed' | 'skipped';
  readonly contentText?: string;
  readonly providerMessageId?: string;
  readonly aiRunId?: string;
  readonly payloadExtras?: Record<string, unknown>;
}

export const recordHandoffMessage = async (params: HandoffMessageRecord): Promise<string> => {
  // The feature owns this outbound insert so the shared recordOutboundMessage
  // helper in telemetry keeps its narrow purpose union and payload shape.
  // payloadExtras carries diagnostic keys such as suppressedBy.
  const created = await pool.query<{ id: string }>(
    `INSERT INTO engagement.messages (
       conversation_id,
       ai_run_id,
       direction,
       purpose,
       provider_message_id,
       status,
       provider_payload,
       content_text
     )
     VALUES ($1, $2, 'outbound', $3, $4, $5, $6::jsonb, $7)
     RETURNING id`,
    [
      params.conversationId,
      params.aiRunId ?? null,
      params.purpose,
      params.providerMessageId ?? null,
      params.status,
      JSON.stringify({
        channel: params.channel,
        customerId: params.channelIdentityId,
        ...params.payloadExtras,
      }),
      params.contentText ?? null,
    ]
  );
  return created.rows[0].id;
};

export const touchHandoffActivity = async (handoffId: string): Promise<void> => {
  await pool.query(
    `UPDATE engagement.handoffs
     SET last_activity_at = now()
     WHERE id = $1`,
    [handoffId]
  );
};

/* ------------------------------------------------------------------ */
/* Dashboard side: queue, claim, reply, close.                         */
/* ------------------------------------------------------------------ */

const handoffSummarySelect = `
  SELECT handoff.id,
         handoff.conversation_id,
         handoff.channel,
         handoff.status,
         handoff.created_at,
         handoff.last_activity_at,
         customer.display_name,
         assignee.display_name AS assignee_name,
         last_message.content_text AS last_message_text,
         last_message.created_at AS last_message_at
  FROM engagement.handoffs AS handoff
  JOIN engagement.customers AS customer ON customer.id = handoff.customer_id
  LEFT JOIN business.people AS assignee ON assignee.id = handoff.assigned_person_id
  LEFT JOIN LATERAL (
    SELECT message.content_text, message.created_at
    FROM engagement.messages AS message
    WHERE message.conversation_id = handoff.conversation_id
    ORDER BY message.created_at DESC, message.id DESC
    LIMIT 1
  ) AS last_message ON true`;

const toSummary = (row: {
  id: string;
  conversation_id: string;
  channel: Channel;
  status: 'queued' | 'claimed' | 'active';
  created_at: Date;
  last_activity_at: Date;
  display_name: string | null;
  assignee_name: string | null;
  last_message_text: string | null;
  last_message_at: Date | null;
}): HandoffSummary => ({
  id: row.id,
  conversationId: row.conversation_id,
  channel: row.channel,
  status: row.status,
  createdAt: row.created_at.toISOString(),
  lastActivityAt: row.last_activity_at.toISOString(),
  customerName: row.display_name,
  assigneeName: row.assignee_name,
  lastMessageText: row.last_message_text,
  lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
});

export const listQueuedHandoffs = async (): Promise<HandoffSummary[]> => {
  const result = await pool.query(
    `${handoffSummarySelect}
     WHERE handoff.status = 'queued'
     ORDER BY handoff.created_at, handoff.id`
  );
  return result.rows.map(toSummary);
};

export const listAssignedHandoffs = async (personId: string): Promise<HandoffSummary[]> => {
  const result = await pool.query(
    `${handoffSummarySelect}
     WHERE handoff.status IN ('claimed', 'active')
       AND handoff.assigned_person_id = $1
     ORDER BY handoff.last_activity_at DESC`,
    [personId]
  );
  return result.rows.map(toSummary);
};

export const getHandoff = async (handoffId: string): Promise<HandoffSummary | undefined> => {
  const result = await pool.query(
    `${handoffSummarySelect}
     WHERE handoff.id = $1
     LIMIT 1`,
    [handoffId]
  );
  const row = result.rows[0];
  return row ? toSummary(row) : undefined;
};

export const listTranscript = async (conversationId: string): Promise<TranscriptMessage[]> => {
  const result = await pool.query<{
    id: string;
    direction: 'inbound' | 'outbound';
    purpose: string;
    status: string;
    content_text: string | null;
    created_at: Date;
  }>(
    `SELECT id, direction, purpose, status, content_text, created_at
     FROM engagement.messages
     WHERE conversation_id = $1
     ORDER BY created_at, id`,
    [conversationId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    direction: row.direction,
    purpose: row.purpose,
    status: row.status,
    contentText: row.content_text,
    createdAt: row.created_at.toISOString(),
  }));
};

const withActorTransaction = async <T>(
  personId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Transaction-local actor attribution: business.audit_row_change reads
    // this setting when the handoff row changes.
    await client.query(`SELECT set_config('app.actor_person_id', $1, true)`, [personId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};

export const claimHandoff = async (handoffId: string, personId: string): Promise<boolean> => {
  // One conditional update. Two agents claiming at once are serialized by the
  // row lock: exactly one UPDATE matches status = 'queued', the other matches
  // zero rows and the caller reports 409.
  return withActorTransaction(personId, async (client) => {
    const claimed = await client.query(
      `UPDATE engagement.handoffs
       SET status = 'claimed',
           assigned_person_id = $2,
           claimed_at = now(),
           last_activity_at = now()
       WHERE id = $1
         AND status = 'queued'
       RETURNING id`,
      [handoffId, personId]
    );
    return Boolean(claimed.rowCount);
  });
};

export const releaseHandoff = async (handoffId: string, personId: string): Promise<boolean> => {
  return withActorTransaction(personId, async (client) => {
    const released = await client.query(
      `UPDATE engagement.handoffs
       SET status = 'queued',
           assigned_person_id = NULL,
           claimed_at = NULL,
           first_agent_reply_at = NULL
       WHERE id = $1
         AND status IN ('claimed', 'active')
         AND assigned_person_id = $2
       RETURNING id`,
      [handoffId, personId]
    );
    return Boolean(released.rowCount);
  });
};

export const sendAgentMessage = async (params: {
  handoffId: string;
  personId: string;
  text: string;
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>;
}): Promise<{ messageId: string; providerMessageId?: string }> => {
  const text = params.text.trim();
  if (!text) throw new HttpError(400, 'empty_message', 'The reply text is empty.');

  // Step 1 verifies ownership and renews activity in one conditional update.
  // A handoff closed by the timeout job between steps fails here, which is
  // the single-writer guarantee: only an assignee of an open handoff can send.
  const verified = await pool.query<{
    id: string;
    conversation_id: string;
    customer_id: string;
    channel: Channel;
  }>(
    `UPDATE engagement.handoffs
     SET last_activity_at = now()
     WHERE id = $1
       AND status IN ('claimed', 'active')
       AND assigned_person_id = $2
     RETURNING id, conversation_id, customer_id, channel`,
    [params.handoffId, params.personId]
  );
  const handoff = verified.rows[0];
  if (!handoff) {
    throw new HttpError(409, 'handoff_not_assignable', 'This chat is no longer assigned to you.');
  }
  if (handoff.channel !== 'whatsapp') {
    throw new HttpError(
      400,
      'channel_not_supported',
      'Only WhatsApp chats can be answered in this release.'
    );
  }

  const destination = await pool.query<{ whatsapp_id_ciphertext: string | null }>(
    `SELECT whatsapp_id_ciphertext
     FROM engagement.customers
     WHERE id = $1`,
    [handoff.customer_id]
  );
  const ciphertext = destination.rows[0]?.whatsapp_id_ciphertext;
  if (!ciphertext) {
    throw new HttpError(
      409,
      'no_reachable_destination',
      'This customer has no reachable WhatsApp address.'
    );
  }

  let delivery: SendTextResult;
  try {
    delivery = await params.sendText(decryptExternalId(ciphertext), text);
  } catch {
    // The provider refused the send. Record the failure so the transcript and
    // the inbox show it, then surface a retryable error to the agent.
    await pool
      .query(
        `INSERT INTO engagement.messages (
           conversation_id, direction, purpose, status, provider_payload,
           failure_code, content_text
         )
         VALUES ($1, 'outbound', 'human_agent_reply', 'failed', $2::jsonb, $3, $4)`,
        [
          handoff.conversation_id,
          JSON.stringify({
            channel: handoff.channel,
            customerId: handoff.customer_id,
            sentByPersonId: params.personId,
          }),
          'provider_send_failed',
          text,
        ]
      )
      .catch(() => undefined);
    throw new HttpError(
      502,
      'provider_send_failed',
      'The message could not be delivered. Try again.'
    );
  }

  // Step 3 records the sent message and activates the handoff in one
  // transaction attributed to the agent. If the handoff was closed between
  // steps, the message still commits (it really was delivered) and only the
  // activation is skipped.
  const messageId = await withActorTransaction(params.personId, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO engagement.messages (
         conversation_id, direction, purpose, provider_message_id, status,
         provider_payload, content_text
       )
       VALUES ($1, 'outbound', 'human_agent_reply', $2, 'sent', $3::jsonb, $4)
       RETURNING id`,
      [
        handoff.conversation_id,
        delivery.providerMessageId ?? null,
        JSON.stringify({
          channel: handoff.channel,
          customerId: handoff.customer_id,
          sentByPersonId: params.personId,
        }),
        text,
      ]
    );
    await client.query(
      `UPDATE engagement.handoffs
       SET status = 'active',
           first_agent_reply_at = COALESCE(first_agent_reply_at, now()),
           last_activity_at = now()
       WHERE id = $1
         AND status IN ('claimed', 'active')
         AND assigned_person_id = $2`,
      [params.handoffId, params.personId]
    );
    return inserted.rows[0].id;
  });
  return { messageId, providerMessageId: delivery.providerMessageId };
};

export const closeHandoffByAgent = async (params: {
  handoffId: string;
  personId: string;
  reason?: 'agent_ended';
}): Promise<
  | {
      conversationId: string;
      customerId: string;
      channel: Channel;
    }
  | undefined
> => {
  // A queued handoff can be dismissed by any dashboard user; an owned handoff
  // can only be ended by its assignee.
  return withActorTransaction(params.personId, async (client) => {
    const closed = await client.query<{
      conversation_id: string;
      customer_id: string;
      channel: Channel;
    }>(
      `UPDATE engagement.handoffs
       SET status = 'closed',
           closed_at = now(),
           close_reason = $3
       WHERE id = $1
         AND (
           status = 'queued'
           OR (status IN ('claimed', 'active') AND assigned_person_id = $2)
         )
       RETURNING conversation_id, customer_id, channel`,
      [params.handoffId, params.personId, params.reason ?? 'agent_ended']
    );
    const row = closed.rows[0];
    if (!row) return undefined;
    return {
      conversationId: row.conversation_id,
      customerId: row.customer_id,
      channel: row.channel,
    };
  });
};

/* ------------------------------------------------------------------ */
/* Notices and timeout sweeps.                                         */
/* ------------------------------------------------------------------ */

const conversationLanguage = async (conversationId: string): Promise<'en' | 'ar'> => {
  const result = await pool.query<{ customer_language: string | null }>(
    `SELECT customer_language
     FROM engagement.conversations
     WHERE id = $1
     LIMIT 1`,
    [conversationId]
  );
  return result.rows[0]?.customer_language === 'ar' ? 'ar' : 'en';
};

const whatsappDestinationFor = async (customerId: string): Promise<string | undefined> => {
  const result = await pool.query<{ whatsapp_id_ciphertext: string | null }>(
    `SELECT whatsapp_id_ciphertext
     FROM engagement.customers
     WHERE id = $1`,
    [customerId]
  );
  const ciphertext = result.rows[0]?.whatsapp_id_ciphertext;
  return ciphertext ? decryptExternalId(ciphertext) : undefined;
};

const closedNoticeText = (reason: 'agent_ended' | 'inactivity_timeout', language: 'en' | 'ar') => {
  if (reason === 'inactivity_timeout') {
    return language === 'ar'
      ? 'ابتعد أحد أعضاء فريقنا. أنا هنا إذا احتجت أي شيء آخر.'
      : 'Our team member has stepped away. I am here if you need anything else.';
  }
  return language === 'ar'
    ? 'كنت تتحدث مع أحد أعضاء فريقنا. أنا هنا إذا احتجت أي شيء آخر.'
    : 'You were talking with our team member. I am here if you need anything else.';
};

const deliverNotice = async (params: {
  conversationId: string;
  customerId: string;
  channel: Channel;
  text: string;
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>;
}): Promise<void> => {
  // Only WhatsApp customers have a stored, decryptable destination. For other
  // channels the notice is skipped rather than guessed.
  if (params.channel !== 'whatsapp') return;
  const destination = await whatsappDestinationFor(params.customerId);
  if (!destination) return;
  try {
    const delivery = await params.sendText(destination, params.text);
    await recordHandoffMessage({
      conversationId: params.conversationId,
      channelIdentityId: params.customerId,
      channel: params.channel,
      purpose: 'handoff_notice',
      providerMessageId: delivery.providerMessageId,
      status: 'sent',
      contentText: params.text,
    });
  } catch (error) {
    // A failed notice must never fail the close itself.
    console.error(
      '[Handoff] Closing notice could not be delivered:',
      error instanceof Error ? error.message : 'unknown error'
    );
  }
};

export const sendHandoffClosedNotice = async (params: {
  conversationId: string;
  customerId: string;
  channel: Channel;
  reason: 'agent_ended' | 'inactivity_timeout';
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>;
}): Promise<void> => {
  const language = await conversationLanguage(params.conversationId);
  await deliverNotice({
    conversationId: params.conversationId,
    customerId: params.customerId,
    channel: params.channel,
    text: closedNoticeText(params.reason, language),
    sendText: params.sendText,
  });
};

export const sendHandoffUnavailableNotice = async (params: {
  conversationId: string;
  customerId: string;
  channel: Channel;
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>;
}): Promise<void> => {
  const language = await conversationLanguage(params.conversationId);
  const profile = await pool.query<{ phone: string | null }>(
    `SELECT phone FROM business.profile WHERE id = 1`
  );
  const clinicPhone = profile.rows[0]?.phone;
  const text =
    language === 'ar'
      ? `فريقنا غير متاح حاليًا. يُرجى الاتصال بنا${clinicPhone ? ` على ${clinicPhone}` : ''} أو إرسال رسالة أخرى وسنتابع معك.`
      : `Our team is unavailable right now. Please call us${clinicPhone ? ` at ${clinicPhone}` : ''} or send another message and we will follow up.`;
  await deliverNotice({
    conversationId: params.conversationId,
    customerId: params.customerId,
    channel: params.channel,
    text,
    sendText: params.sendText,
  });
};

const closeStaleHandoffs = async (params: {
  statuses: ('queued' | 'claimed' | 'active')[];
  olderThanColumn: 'created_at' | 'last_activity_at';
  olderThanMinutes: number;
  reason: 'inactivity_timeout' | 'no_agent';
  limit?: number;
}): Promise<
  Array<{ id: string; conversationId: string; customerId: string; channel: Channel }>
> => {
  // Same atomic-claim shape as engagement.claim_due_notification_jobs: the
  // subquery locks candidate rows with SKIP LOCKED so two backend processes
  // can never close the same handoff twice.
  const result = await pool.query<{
    id: string;
    conversation_id: string;
    customer_id: string;
    channel: Channel;
  }>(
    `WITH stale AS (
       SELECT id
       FROM engagement.handoffs
       WHERE status = ANY($1::text[])
         AND ${params.olderThanColumn} < now() - make_interval(mins => $2)
       ORDER BY ${params.olderThanColumn}, id
       LIMIT $3
       FOR UPDATE SKIP LOCKED
     )
     UPDATE engagement.handoffs AS handoff
     SET status = 'closed',
         closed_at = now(),
         close_reason = $4
     FROM stale
     WHERE handoff.id = stale.id
     RETURNING handoff.id, handoff.conversation_id, handoff.customer_id, handoff.channel`,
    [params.statuses, params.olderThanMinutes, params.limit ?? 100, params.reason]
  );
  return result.rows.map((row) => ({
    id: row.id,
    conversationId: row.conversation_id,
    customerId: row.customer_id,
    channel: row.channel,
  }));
};

export const closeInactiveHandoffs = async (
  inactivityMinutes: number,
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>
): Promise<number> => {
  const closed = await closeStaleHandoffs({
    statuses: ['claimed', 'active'],
    olderThanColumn: 'last_activity_at',
    olderThanMinutes: inactivityMinutes,
    reason: 'inactivity_timeout',
  });
  for (const handoff of closed) {
    await sendHandoffClosedNotice({
      conversationId: handoff.conversationId,
      customerId: handoff.customerId,
      channel: handoff.channel,
      reason: 'inactivity_timeout',
      sendText,
    });
  }
  return closed.length;
};

export const closeUnclaimedHandoffs = async (
  escalationMinutes: number,
  sendText: (externalUserId: string, text: string) => Promise<SendTextResult>
): Promise<number> => {
  const closed = await closeStaleHandoffs({
    statuses: ['queued'],
    olderThanColumn: 'created_at',
    olderThanMinutes: escalationMinutes,
    reason: 'no_agent',
  });
  for (const handoff of closed) {
    await sendHandoffUnavailableNotice({
      conversationId: handoff.conversationId,
      customerId: handoff.customerId,
      channel: handoff.channel,
      sendText,
    });
  }
  return closed.length;
};

export const deleteExpiredClosedHandoffs = async (batchLimit = 500): Promise<number> => {
  // Closed handoff rows are operational data, cleaned up on the same one-year
  // schedule as ai_runs. The audit trail keeps the state history forever.
  const result = await pool.query<{ id: string }>(
    `WITH stale AS (
       SELECT id
       FROM engagement.handoffs
       WHERE status = 'closed'
         AND closed_at < now() - interval '1 year'
       ORDER BY closed_at, id
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     DELETE FROM engagement.handoffs AS handoff
     USING stale
     WHERE handoff.id = stale.id
     RETURNING handoff.id`,
    [batchLimit]
  );
  return result.rowCount ?? 0;
};
