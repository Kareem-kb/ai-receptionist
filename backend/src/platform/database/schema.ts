import {
  bigint,
  boolean,
  char,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const businessSchema = pgSchema('business');
export const catalogSchema = pgSchema('catalog');
export const schedulingSchema = pgSchema('scheduling');
export const engagementSchema = pgSchema('engagement');
export const automationSchema = pgSchema('automation');
export const knowledgeSchema = pgSchema('knowledge');
export const clinicalSchema = pgSchema('clinical');

export const businessProfile = businessSchema.table('profile', {
  id: smallint('id').primaryKey(),
  businessType: text('business_type').notNull(),
  name: text('name').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  defaultLanguage: char('default_language', { length: 2 }).notNull(),
  timezone: text('timezone').notNull(),
  phone: text('phone'),
  whatsappAccountId: text('whatsapp_account_id'),
  addressText: text('address_text'),
  mapUrl: text('map_url'),
  parkingText: text('parking_text'),
  bookingHorizonDays: integer('booking_horizon_days').notNull(),
  slotIntervalMinutes: integer('slot_interval_minutes').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const people = businessSchema.table('people', {
  id: uuid('id').primaryKey().defaultRandom(),
  authUserId: uuid('auth_user_id').unique(),
  personType: text('person_type').notNull(),
  displayName: text('display_name').notNull(),
  description: text('description'),
  spokenLanguages: text('spoken_languages').array().notNull(),
  isBookable: boolean('is_bookable').notNull(),
  professionalData: jsonb('professional_data').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const auditEvents = businessSchema.table('audit_events', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  actorPersonId: uuid('actor_person_id'),
  entityType: text('entity_type').notNull(),
  recordId: text('record_id').notNull(),
  action: text('action').notNull(),
  oldValues: jsonb('old_values'),
  newValues: jsonb('new_values'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const categories = catalogSchema.table('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const services = catalogSchema.table('services', {
  id: uuid('id').primaryKey().defaultRandom(),
  categoryId: uuid('category_id').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  keywords: text('keywords').array().notNull(),
  price: numeric('price', { mode: 'number' }).notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  bufferBeforeMinutes: integer('buffer_before_minutes').notNull(),
  bufferAfterMinutes: integer('buffer_after_minutes').notNull(),
  publicationStatus: text('publication_status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const promotions = catalogSchema.table('promotions', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  description: text('description'),
  discountType: text('discount_type').notNull(),
  discountValue: numeric('discount_value', { mode: 'number' }).notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  publicationStatus: text('publication_status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const promotionServices = catalogSchema.table(
  'promotion_services',
  {
    promotionId: uuid('promotion_id').notNull(),
    serviceId: uuid('service_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.promotionId, table.serviceId] })],
);

export const serviceComponents = catalogSchema.table(
  'service_components',
  {
    packageServiceId: uuid('package_service_id').notNull(),
    componentServiceId: uuid('component_service_id').notNull(),
    quantity: numeric('quantity', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.packageServiceId, table.componentServiceId] })],
);

export const openingHours = schedulingSchema.table(
  'opening_hours',
  {
    dayOfWeek: smallint('day_of_week').notNull(),
    startLocal: time('start_local').notNull(),
    endLocal: time('end_local').notNull(),
  },
  (table) => [primaryKey({ columns: [table.dayOfWeek, table.startLocal, table.endLocal] })],
);

export const closures = schedulingSchema.table('closures', {
  closedOn: text('closed_on').primaryKey(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const personWorkingHours = schedulingSchema.table(
  'person_working_hours',
  {
    personId: uuid('person_id').notNull(),
    dayOfWeek: smallint('day_of_week').notNull(),
    startLocal: time('start_local').notNull(),
    endLocal: time('end_local').notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.personId, table.dayOfWeek, table.startLocal, table.endLocal],
    }),
  ],
);

export const personServices = schedulingSchema.table(
  'person_services',
  {
    personId: uuid('person_id').notNull(),
    serviceId: uuid('service_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.personId, table.serviceId] })],
);

export const bookings = schedulingSchema.table('bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id'),
  personId: uuid('person_id').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  reservedFrom: timestamp('reserved_from', { withTimezone: true }).notNull(),
  reservedUntil: timestamp('reserved_until', { withTimezone: true }).notNull(),
  status: text('status').notNull(),
  customerNameSnapshot: text('customer_name_snapshot'),
  customerNote: text('customer_note'),
  phoneHash: text('phone_hash'),
  phoneCiphertext: text('phone_ciphertext'),
  replacedByBookingId: uuid('replaced_by_booking_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const bookingServices = schedulingSchema.table(
  'booking_services',
  {
    bookingId: uuid('booking_id').notNull(),
    ordinal: smallint('ordinal').notNull(),
    serviceId: uuid('service_id').notNull(),
    quotedPrice: numeric('quoted_price', { mode: 'number' }).notNull(),
    serviceStartsAt: timestamp('service_starts_at', { withTimezone: true }).notNull(),
    serviceEndsAt: timestamp('service_ends_at', { withTimezone: true }).notNull(),
    bufferBeforeMinutes: integer('buffer_before_minutes').notNull(),
    bufferAfterMinutes: integer('buffer_after_minutes').notNull(),
  },
  (table) => [primaryKey({ columns: [table.bookingId, table.ordinal] })],
);

export const customers = engagementSchema.table('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  displayName: text('display_name'),
  whatsappIdHash: text('whatsapp_id_hash').unique(),
  whatsappIdCiphertext: text('whatsapp_id_ciphertext'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const verificationChallenges = engagementSchema.table('verification_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull(),
  destinationHash: text('destination_hash').notNull(),
  destinationCiphertext: text('destination_ciphertext').notNull(),
  codeHash: text('code_hash').notNull(),
  status: text('status').notNull(),
  attempts: smallint('attempts').notNull(),
  sendCount: smallint('send_count').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const conversations = engagementSchema.table('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull(),
  status: text('status').notNull(),
  primaryIntent: text('primary_intent'),
  customerLanguage: text('customer_language'),
  resolutionStatus: text('resolution_status'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const webhookEvents = engagementSchema.table('webhook_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  providerEventId: text('provider_event_id').notNull().unique(),
  status: text('status').notNull(),
  payload: jsonb('payload').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const aiRuns = automationSchema.table('ai_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id'),
  status: text('status').notNull(),
  modelName: text('model_name'),
  inputPayload: jsonb('input_payload'),
  outputPayload: jsonb('output_payload'),
  toolCalls: jsonb('tool_calls'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const messages = engagementSchema.table('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id'),
  aiRunId: uuid('ai_run_id'),
  bookingId: uuid('booking_id'),
  direction: text('direction').notNull(),
  purpose: text('purpose').notNull(),
  providerMessageId: text('provider_message_id').unique(),
  status: text('status').notNull(),
  contentText: text('content_text'),
  providerPayload: jsonb('provider_payload'),
  failureCode: text('failure_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  readAt: timestamp('read_at', { withTimezone: true }),
});

export const serviceRequestSets = automationSchema.table('service_request_sets', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull(),
  sourceMessageId: uuid('source_message_id'),
  customerLanguage: text('customer_language'),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const serviceRequests = automationSchema.table('service_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestSetId: uuid('request_set_id').notNull(),
  ordinal: smallint('ordinal').notNull(),
  mentionText: text('mention_text').notNull(),
  matchStatus: text('match_status').notNull(),
  selectedServiceId: uuid('selected_service_id'),
  selectedAt: timestamp('selected_at', { withTimezone: true }),
});

export const notificationJobs = engagementSchema.table('notification_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookingId: uuid('booking_id').notNull(),
  messageId: uuid('message_id'),
  jobType: text('job_type').notNull(),
  status: text('status').notNull(),
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  failureCode: text('failure_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const knowledgeDocuments = knowledgeSchema.table('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentType: text('document_type').notNull(),
  serviceId: uuid('service_id'),
  personId: uuid('person_id'),
  sourceContent: text('source_content').notNull(),
  contentHash: text('content_hash').notNull(),
  publicationStatus: text('publication_status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const clinicalServiceRules = clinicalSchema.table('service_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  serviceId: uuid('service_id').notNull(),
  ruleType: text('rule_type').notNull(),
  ruleText: text('rule_text'),
  ruleData: jsonb('rule_data').notNull(),
  publicationStatus: text('publication_status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});
