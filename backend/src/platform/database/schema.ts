import {
  bigint,
  integer,
  jsonb,
  numeric,
  pgSchema,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Channel } from '@/platform/contracts/channel.js';

const privateSchema = pgSchema('private');
export const doctors = pgTable('doctors', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  department: text('department').notNull(),
  rank: text('rank').notNull(),
});

export const appointments = pgTable('appointments', {
  id: uuid('id').primaryKey().defaultRandom(),
  doctorId: uuid('doctor_id').notNull(),
  patientName: text('patient_name').notNull(),
  patientPhone: text('patient_phone').notNull(),
  startTime: timestamp('start_time', { withTimezone: true }).notNull(),
  status: text('status').notNull(),
  visitReason: text('visit_reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const conversations = privateSchema.table('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelIdentityId: uuid('channel_identity_id').notNull(),
  channel: text('channel').$type<Channel>().notNull(),
  status: text('status').notNull().default('open'),
  primaryIntent: text('primary_intent'),
  detectedLanguage: text('detected_language'),
  resolutionStatus: text('resolution_status'),
  lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const aiRuns = privateSchema.table('ai_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull(),
  channel: text('channel').$type<Channel>().notNull(),
  status: text('status').notNull().default('running'),
  intent: text('intent'),
  resolution: text('resolution'),
  promptVersion: text('prompt_version').notNull(),
  agentVersion: text('agent_version').notNull(),
  inputMessageCount: integer('input_message_count').notNull(),
  modelUsage: jsonb('model_usage').notNull().default({}),
  catalogMetadata: jsonb('catalog_metadata').notNull().default({}),
  errorCode: text('error_code'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  latencyMs: integer('latency_ms'),
});

export const aiToolCalls = privateSchema.table('ai_tool_calls', {
  aiRunId: uuid('ai_run_id').notNull(),
  providerToolCallId: text('provider_tool_call_id'),
  ordinal: integer('ordinal').notNull(),
  toolName: text('tool_name').notNull(),
  status: text('status').notNull().default('running'),
  outcomeCode: text('outcome_code'),
  appointmentId: uuid('appointment_id'),
  safeMetadata: jsonb('safe_metadata').notNull().default({}),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  latencyMs: integer('latency_ms'),
});

export const channelMessages = privateSchema.table('channel_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id'),
  aiRunId: uuid('ai_run_id'),
  channelIdentityId: uuid('channel_identity_id'),
  appointmentId: uuid('appointment_id'),
  channel: text('channel').$type<Channel>().notNull(),
  direction: text('direction').notNull(),
  purpose: text('purpose').notNull(),
  providerMessageId: text('provider_message_id'),
  status: text('status').notNull(),
  failureCode: text('failure_code'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const usageCostEvents = privateSchema.table('usage_cost_events', {
  aiRunId: uuid('ai_run_id'),
  channelMessageId: uuid('channel_message_id'),
  provider: text('provider').notNull(),
  service: text('service').notNull(),
  pricingVersion: text('pricing_version').notNull(),
  quantity: numeric('quantity', { mode: 'number' }).notNull(),
  unit: text('unit').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  actualCostMicrousd: bigint('actual_cost_microusd', { mode: 'number' }).notNull(),
});
