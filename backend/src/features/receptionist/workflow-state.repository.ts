import { pool } from '@/platform/database/pool.js';

export interface ReceptionistWorkflowState {
  selectedServiceId?: string | null;
  eligibleDoctorIds?: string[];
  selectedSlot?: Record<string, unknown> | null;
  pendingActionId?: string | null;
}

const context = (config: unknown) => {
  const configurable = (config as { configurable?: Record<string, unknown> } | undefined)
    ?.configurable;
  const conversationId =
    typeof configurable?.thread_id === 'string' ? configurable.thread_id : undefined;
  const channelIdentityId =
    typeof configurable?.channelIdentityId === 'string'
      ? configurable.channelIdentityId
      : undefined;
  return conversationId && channelIdentityId ? { conversationId, channelIdentityId } : undefined;
};

let workflowTableAvailable: boolean | undefined;
const hasWorkflowTable = async () => {
  if (workflowTableAvailable !== undefined) return workflowTableAvailable;
  const result = await pool.query<{ table_name: string | null }>(
    `SELECT to_regclass('private.receptionist_workflows')::text AS table_name`
  );
  workflowTableAvailable = Boolean(result.rows[0]?.table_name);
  return workflowTableAvailable;
};

export const saveWorkflowState = async (
  config: unknown,
  state: ReceptionistWorkflowState
): Promise<boolean> => {
  const trusted = context(config);
  if (!trusted || !(await hasWorkflowTable())) return false;
  await pool.query(
    `INSERT INTO private.receptionist_workflows
       (conversation_id, channel_identity_id, selected_service_id, eligible_doctor_ids, selected_slot, pending_action_id, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
     ON CONFLICT (conversation_id) DO UPDATE SET
       channel_identity_id = EXCLUDED.channel_identity_id,
       selected_service_id = CASE WHEN $7 THEN EXCLUDED.selected_service_id ELSE private.receptionist_workflows.selected_service_id END,
       eligible_doctor_ids = CASE WHEN $8 THEN EXCLUDED.eligible_doctor_ids ELSE private.receptionist_workflows.eligible_doctor_ids END,
       selected_slot = CASE WHEN $9 THEN EXCLUDED.selected_slot ELSE private.receptionist_workflows.selected_slot END,
       pending_action_id = CASE WHEN $10 THEN EXCLUDED.pending_action_id ELSE private.receptionist_workflows.pending_action_id END,
       updated_at = NOW()`,
    [
      trusted.conversationId,
      trusted.channelIdentityId,
      state.selectedServiceId ?? null,
      state.eligibleDoctorIds ?? [],
      state.selectedSlot ? JSON.stringify(state.selectedSlot) : null,
      state.pendingActionId ?? null,
      Object.hasOwn(state, 'selectedServiceId'),
      Object.hasOwn(state, 'eligibleDoctorIds'),
      Object.hasOwn(state, 'selectedSlot'),
      Object.hasOwn(state, 'pendingActionId'),
    ]
  );
  return true;
};

export const getWorkflowState = async (
  config: unknown
): Promise<ReceptionistWorkflowState | null> => {
  const trusted = context(config);
  if (!trusted || !(await hasWorkflowTable())) return null;
  const result = await pool.query<{
    selected_service_id: string | null;
    eligible_doctor_ids: string[];
    selected_slot: Record<string, unknown> | null;
    pending_action_id: string | null;
  }>(
    `SELECT selected_service_id, eligible_doctor_ids, selected_slot, pending_action_id
     FROM private.receptionist_workflows
     WHERE conversation_id = $1 AND channel_identity_id = $2
       AND updated_at > NOW() - INTERVAL '24 hours'`,
    [trusted.conversationId, trusted.channelIdentityId]
  );
  const row = result.rows[0];
  return row
    ? {
        selectedServiceId: row.selected_service_id,
        eligibleDoctorIds: row.eligible_doctor_ids,
        selectedSlot: row.selected_slot,
        pendingActionId: row.pending_action_id,
      }
    : null;
};

export const clearSelectedService = async (config: unknown): Promise<void> => {
  const trusted = context(config);
  if (!trusted || !(await hasWorkflowTable())) return;
  await pool.query(
    `UPDATE private.receptionist_workflows
     SET selected_service_id = NULL, updated_at = NOW()
     WHERE conversation_id = $1 AND channel_identity_id = $2`,
    [trusted.conversationId, trusted.channelIdentityId]
  );
};

export const clearWorkflowState = async (config: unknown): Promise<void> => {
  const trusted = context(config);
  if (!trusted || !(await hasWorkflowTable())) return;
  await pool.query(`DELETE FROM private.receptionist_workflows WHERE conversation_id = $1`, [
    trusted.conversationId,
  ]);
};
