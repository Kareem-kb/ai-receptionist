import type { Channel } from '@/shared/contracts.js';
import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
import type { QueryResultRow } from 'pg';
import { expect } from 'vitest';
import { provisionDisposableDatabase } from './disposable-database.js';

/**
 * Boots the real receptionist against a disposable database so the release gate
 * can assert both the patient reply and the resulting database state.
 *
 * Every application module is loaded through a dynamic import after the gate has
 * rewritten DATABASE_URL, because the connection pool reads the environment once
 * at module initialization.
 */

export interface GateSlot {
  doctorId: string;
  doctorName: string;
  department: string;
  date: string;
  time: string;
  startTime: string;
  durationMinutes: number;
  slotToken: string;
}

export interface GateTurn {
  patientText: string;
  reply: string;
  conversationId: string;
  customerId: string;
  runStatus: string;
  intent: string;
  language: string;
  startedTools: string[];
  failedTools: string[];
}

export interface GateBooking {
  id: string;
  customerId: string | null;
  personId: string;
  doctorName: string;
  status: string;
  startsAt: string;
  customerName: string | null;
  customerNote: string | null;
  replacedByBookingId: string | null;
  serviceIds: string[];
  quotedPrices: number[];
}

export interface GatePatient {
  readonly label: string;
  readonly channel: Channel;
  readonly externalUserId: string;
  /** Creates the channel identity without spending a model call. */
  register: () => Promise<string>;
  /** Sends one patient message through the real channel pipeline. */
  say: (text: string) => Promise<GateTurn>;
  bookings: () => Promise<GateBooking[]>;
  seedConfirmedBooking: (input: {
    personId: string;
    serviceId: string;
    startTime: string;
    patientName: string;
    visitReason: string;
  }) => Promise<string>;
}

export interface SameTurnGuardResult {
  proposalStatus: string;
  mutationRejected: boolean;
  mutationMessage: string;
}

export interface ReleaseGate {
  databaseName: string;
  query: <T extends QueryResultRow>(text: string, values?: unknown[]) => Promise<T[]>;
  patient: (input: {
    label: string;
    channel?: Channel;
    phone?: string;
    externalUserId?: string;
  }) => GatePatient;
  earliestSlots: (input: {
    serviceId: string;
    doctorId?: string;
    date?: string;
    limit?: number;
  }) => Promise<GateSlot[]>;
  bookingsForSlot: (input: { personId: string; startTime: string }) => Promise<GateBooking[]>;
  /** Moves the token clock forward. Only the signed slot and proposal tokens read it. */
  advanceClock: (minutes: number) => void;
  resetClock: () => void;
  /** Runs the server-side same-turn confirmation guard without the model. */
  attemptSameTurnBooking: (input: {
    customerId: string;
    patientPhone: string;
    conversationId: string;
    slot: GateSlot;
    serviceId: string;
  }) => Promise<SameTurnGuardResult>;
  stop: () => Promise<void>;
}

const CHANNEL_ACCOUNT_ID = 'release-gate-account';

const ephemeralHex = (bytes: number) => randomBytes(bytes).toString('hex');

/**
 * The gate owns its own secrets so a developer's .env cannot change the result
 * and so no real signing key is used by a test run.
 */
const applyGateEnvironment = (): void => {
  dotenv.config();
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is required. The release gate runs against the real model.');
  }
  process.env.NODE_ENV = 'test';
  process.env.BASE_URL = 'http://release-gate.invalid';
  process.env.LANGSMITH_TRACING = 'false';
  process.env.WHATSAPP_AUTH_ENABLED = 'false';
  process.env.DB_POOL_MAX = process.env.DB_POOL_MAX ?? '10';
  process.env.IDENTITY_ENCRYPTION_KEY = ephemeralHex(32);
  process.env.IDENTITY_HMAC_SECRET = ephemeralHex(32);
  process.env.OTP_HMAC_SECRET = ephemeralHex(32);
  process.env.WEBSITE_CHAT_SIGNING_SECRET = ephemeralHex(32);
  process.env.CALENDAR_SIGNING_SECRET = ephemeralHex(32);
  process.env.APPOINTMENT_ACTION_SECRET = ephemeralHex(32);
};

interface ToolEventRow {
  event?: string;
  toolName?: string;
  failed?: boolean;
}

interface AiRunRow extends QueryResultRow {
  status: string;
  tool_calls: ToolEventRow[] | null;
  output_payload: { intent?: string; language?: string } | null;
}

interface BookingRow extends QueryResultRow {
  id: string;
  customer_id: string | null;
  person_id: string;
  doctor_name: string;
  status: string;
  starts_at: Date;
  customer_name_snapshot: string | null;
  customer_note: string | null;
  replaced_by_booking_id: string | null;
  service_ids: string[];
  quoted_prices: string[];
}

const BOOKING_SELECT = `
  SELECT booking.id,
         booking.customer_id,
         booking.person_id,
         person.display_name AS doctor_name,
         booking.status,
         booking.starts_at,
         booking.customer_name_snapshot,
         booking.customer_note,
         booking.replaced_by_booking_id,
         COALESCE(
           array_agg(line.service_id ORDER BY line.ordinal)
             FILTER (WHERE line.service_id IS NOT NULL),
           '{}'
         ) AS service_ids,
         COALESCE(
           array_agg(line.quoted_price ORDER BY line.ordinal)
             FILTER (WHERE line.quoted_price IS NOT NULL),
           '{}'
         ) AS quoted_prices
    FROM scheduling.bookings AS booking
    JOIN business.people AS person ON person.id = booking.person_id
    LEFT JOIN scheduling.booking_services AS line ON line.booking_id = booking.id
`;

const toGateBooking = (row: BookingRow): GateBooking => ({
  id: row.id,
  customerId: row.customer_id,
  personId: row.person_id,
  doctorName: row.doctor_name,
  status: row.status,
  startsAt: new Date(row.starts_at).toISOString(),
  customerName: row.customer_name_snapshot,
  customerNote: row.customer_note,
  replacedByBookingId: row.replaced_by_booking_id,
  serviceIds: row.service_ids,
  quotedPrices: row.quoted_prices.map(Number),
});

const isGateSlot = (value: unknown): value is GateSlot => {
  const slot = value as Partial<GateSlot> | null;
  return Boolean(
    slot &&
    typeof slot.doctorId === 'string' &&
    typeof slot.startTime === 'string' &&
    typeof slot.date === 'string' &&
    typeof slot.time === 'string' &&
    typeof slot.slotToken === 'string'
  );
};

/**
 * Reply rules that hold for every patient turn, whatever the scenario asked.
 * URLs are removed first because an approved calendar link legitimately carries
 * an appointment identifier and a signature.
 */
const assertReplyInvariants = (turn: GateTurn, label: string): void => {
  const context = `${label} | "${turn.patientText}" -> "${turn.reply}"`;
  expect(turn.reply.trim(), context).not.toBe('');
  expect(turn.reply, context).not.toMatch(/\*/);
  expect(turn.reply, context).not.toMatch(/^\s*#{1,6}\s/m);
  expect(turn.reply, context).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  expect(turn.reply, context).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  expect(turn.reply.toLowerCase(), context).not.toContain('slottoken');
  expect(turn.reply.toLowerCase(), context).not.toContain('pendingactionid');
  expect(turn.reply.toLowerCase(), context).not.toContain('service_id');
  expect(turn.reply, context).not.toMatch(/future wellness/i);

  const withoutUrls = turn.reply.replace(/https?:\/\/\S+/g, ' ');
  expect(withoutUrls, context).not.toMatch(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  expect(withoutUrls, context).not.toMatch(/[A-Za-z0-9_-]{40,}\.[A-Za-z0-9_-]{20,}/);
};

export const startReleaseGate = async (): Promise<ReleaseGate> => {
  applyGateEnvironment();

  const provisioned = await provisionDisposableDatabase();
  process.env.DATABASE_URL = provisioned.url;
  delete process.env.SUPABASE_DATABASE_KEY;

  const [
    { pool, assertDatabaseReady },
    { initializeCheckpointer },
    { assertCatalogReady },
    { processChannelMessages },
    { getOrCreateChannelIdentity },
    { encryptExternalId, hashExternalId },
    { checkAvailability },
    appointments,
  ] = await Promise.all([
    import('@/platform/database/pool.js'),
    import('@/platform/database/checkpointer.js'),
    import('@/features/catalog/catalog-runtime.js'),
    import('@/features/receptionist/receptionist.service.js'),
    import('@/features/identity/identity.service.js'),
    import('@/features/identity/identity-crypto.js'),
    import('@/features/appointments/availability.service.js'),
    import('@/features/appointments/appointments.service.js'),
  ]);

  await assertDatabaseReady();
  await initializeCheckpointer();
  await assertCatalogReady();

  const realDateNow = Date.now.bind(Date);
  let clockOffsetMs = 0;
  Date.now = () => realDateNow() + clockOffsetMs;

  const query = async <T extends QueryResultRow>(text: string, values: unknown[] = []) =>
    (await pool.query<T>(text, values)).rows;

  const latestAiRun = async (conversationId: string) => {
    const rows = await query<AiRunRow>(
      `SELECT status, tool_calls, output_payload
         FROM automation.ai_runs
        WHERE conversation_id = $1
        ORDER BY started_at DESC
        LIMIT 1`,
      [conversationId]
    );
    if (!rows.length) throw new Error('The turn did not record an AI run.');
    return rows[0];
  };

  const patient: ReleaseGate['patient'] = ({
    label,
    channel = 'whatsapp',
    phone,
    externalUserId,
  }) => {
    const resolvedExternalUserId =
      externalUserId ??
      phone ??
      (channel === 'whatsapp' ? `9665${ephemeralHex(4)}` : `ig-${ephemeralHex(6)}`);
    const verifiedByChannel = channel === 'whatsapp';

    const register = async () => {
      const identity = await getOrCreateChannelIdentity({
        channel,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        externalUserId: resolvedExternalUserId,
        verifiedByChannel,
      });
      return identity.customerId;
    };

    const say = async (text: string): Promise<GateTurn> => {
      let delivered: string | undefined;
      const result = await processChannelMessages({
        channel,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        externalUserId: resolvedExternalUserId,
        providerMessageIds: [`gate-in-${ephemeralHex(8)}`],
        texts: [text],
        verifiedByChannel,
        sendText: async (_destination, body) => {
          delivered = body;
          return { providerMessageId: `gate-out-${ephemeralHex(8)}` };
        },
      });
      if (!result.conversationId) throw new Error(`Turn for ${label} produced no conversation.`);
      const run = await latestAiRun(result.conversationId);
      const events = run.tool_calls ?? [];
      const customer = await query<{ customer_id: string }>(
        `SELECT customer_id FROM engagement.conversations WHERE id = $1`,
        [result.conversationId]
      );

      const turn: GateTurn = {
        patientText: text,
        reply: delivered ?? result.reply,
        conversationId: result.conversationId,
        customerId: customer[0].customer_id,
        runStatus: run.status,
        intent: run.output_payload?.intent ?? 'unknown',
        language: run.output_payload?.language ?? 'unknown',
        startedTools: events.flatMap((event) =>
          event.event === 'started' && event.toolName ? [event.toolName] : []
        ),
        failedTools: events.flatMap((event) =>
          event.event === 'completed' && event.failed === true && event.toolName
            ? [event.toolName]
            : []
        ),
      };

      // A turn that never reached the model, or that lost its delivery or its
      // bookkeeping, is a gate failure regardless of the scenario assertions.
      expect(turn.runStatus, `${label}: "${text}"`).toBe('succeeded');
      expect(turn.reply, `${label}: "${text}"`).toBe(result.reply);
      assertReplyInvariants(turn, label);
      const [delivery] = await query<{ replies: string; unprocessed: string }>(
        `SELECT
           count(*) FILTER (
             WHERE direction = 'outbound'
               AND purpose = 'assistant_reply'
               AND status = 'sent'
           )::text AS replies,
           count(*) FILTER (
             WHERE direction = 'inbound' AND status <> 'processed'
           )::text AS unprocessed
         FROM engagement.messages
         WHERE conversation_id = $1`,
        [result.conversationId]
      );
      expect(Number(delivery.replies), `${label}: outbound reply not recorded`).toBeGreaterThan(0);
      expect(Number(delivery.unprocessed), `${label}: inbound message left unprocessed`).toBe(0);
      return turn;
    };

    const bookings = async () => {
      const customerId = await register();
      const rows = await query<BookingRow>(
        `${BOOKING_SELECT}
          WHERE booking.customer_id = $1
          GROUP BY booking.id, person.display_name
          ORDER BY booking.created_at`,
        [customerId]
      );
      return rows.map(toGateBooking);
    };

    const seedConfirmedBooking: GatePatient['seedConfirmedBooking'] = async (input) => {
      const customerId = await register();
      const created = await query<{ id: string }>(
        `SELECT scheduling.create_confirmed_booking(
           $1, $2, ARRAY[$3::uuid], $4, $5, $6, $7
         ) AS id`,
        [
          input.personId,
          input.startTime,
          input.serviceId,
          customerId,
          input.patientName,
          hashExternalId('whatsapp', resolvedExternalUserId),
          encryptExternalId(resolvedExternalUserId),
        ]
      );
      await query(`UPDATE scheduling.bookings SET customer_note = $2 WHERE id = $1`, [
        created[0].id,
        input.visitReason,
      ]);
      return created[0].id;
    };

    return {
      label,
      channel,
      externalUserId: resolvedExternalUserId,
      register,
      say,
      bookings,
      seedConfirmedBooking,
    };
  };

  const earliestSlots: ReleaseGate['earliestSlots'] = async (input) => {
    const result = await checkAvailability({
      mode: 'earliest',
      serviceId: input.serviceId,
      date: input.date,
      eligibleDoctorIds: input.doctorId ? [input.doctorId] : undefined,
    });
    const choices = (result as { choices?: unknown[] }).choices ?? [];
    const slots = choices.filter(isGateSlot);
    if (!slots.length) {
      throw new Error(
        `The disposable clinic has no bookable slot for service ${input.serviceId}: ` +
          JSON.stringify(result)
      );
    }
    return slots.slice(0, input.limit ?? slots.length);
  };

  const bookingsForSlot: ReleaseGate['bookingsForSlot'] = async ({ personId, startTime }) => {
    const rows = await query<BookingRow>(
      `${BOOKING_SELECT}
        WHERE booking.person_id = $1 AND booking.starts_at = $2
        GROUP BY booking.id, person.display_name
        ORDER BY booking.created_at`,
      [personId, startTime]
    );
    return rows.map(toGateBooking);
  };

  /**
   * Exercises the server-side same-turn guard directly: one AI run both proposes
   * and tries to execute the booking. The model cannot be forced into that
   * sequence, but the guard that stops it must stay provably closed.
   */
  const attemptSameTurnBooking: ReleaseGate['attemptSameTurnBooking'] = async (input) => {
    const [run] = await query<{ id: string }>(
      `INSERT INTO automation.ai_runs (conversation_id, input_payload, tool_calls)
       VALUES ($1, '{"channel":"release-gate"}'::jsonb, '[]'::jsonb)
       RETURNING id`,
      [input.conversationId]
    );
    const context = {
      conversationId: input.conversationId,
      analyticsRunId: run.id,
      currentUserText: 'yes',
      identityVerified: true,
      customerId: input.customerId,
      patientPhone: input.patientPhone,
    };
    const proposal = (await appointments.proposeAppointmentAction(
      {
        actionType: 'book',
        slotToken: input.slot.slotToken,
        patientName: 'Same Turn Guard',
        visitReason: 'Release gate same-turn confirmation guard.',
        serviceId: input.serviceId,
        language: 'en',
      },
      context
    )) as { status: string; pendingActionId?: string };

    let mutationRejected: boolean;
    let mutationMessage: string;
    try {
      const mutation = (await appointments.bookAppointment(
        { pendingActionId: proposal.pendingActionId },
        context
      )) as { ok: boolean; status: string };
      mutationRejected = mutation.ok === false;
      mutationMessage = mutation.status;
    } catch (error) {
      mutationRejected = true;
      mutationMessage = error instanceof Error ? error.message : String(error);
    }

    await query(
      `UPDATE automation.ai_runs SET status = 'succeeded', completed_at = now() WHERE id = $1`,
      [run.id]
    );
    return { proposalStatus: proposal.status, mutationRejected, mutationMessage };
  };

  return {
    databaseName: provisioned.name,
    query,
    patient,
    earliestSlots,
    bookingsForSlot,
    advanceClock: (minutes) => {
      clockOffsetMs += minutes * 60_000;
    },
    resetClock: () => {
      clockOffsetMs = 0;
    },
    attemptSameTurnBooking,
    stop: async () => {
      Date.now = realDateNow;
      await pool.end().catch(() => undefined);
      await provisioned.drop();
    },
  };
};
