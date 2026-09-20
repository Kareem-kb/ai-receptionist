import { isExplicitConfirmation } from '@/features/appointments/appointment-safety.js';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

/**
 * Carries a pending booking, cancellation, or reschedule proposal's identity
 * across the turn boundary so the model can act on it once the patient
 * explicitly confirms in a later message.
 *
 * The per-turn message filter in graph.ts strips prior tool call payloads from
 * the model's context (by design, to keep old internal data out of view), which
 * also erases the pendingActionId returned by propose_appointment_action. This
 * module recovers that value out-of-band, from the full checkpointed history, so
 * a later "yes" can still be turned into a book_appointment / cancel_appointment
 * / reschedule_appointment call. The appointment service independently verifies
 * the token, ownership, and turn boundaries, so this is additive, not a safety
 * relaxation.
 */
export interface PendingMutationProposal {
  actionType: 'book' | 'cancel' | 'reschedule';
  pendingActionId: string;
}

const mutationToolNames = [
  'book_appointment',
  'cancel_appointment',
  'reschedule_appointment',
] as const;

const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

const messageText = (message: BaseMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : '';

const recordValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const isToolMessageNamed = (message: BaseMessage, name: string): boolean =>
  (message instanceof ToolMessage || message._getType() === 'tool') &&
  (message as ToolMessage & { name?: string }).name === name;

const unwrapProposal = (value: string): PendingMutationProposal | undefined => {
  try {
    const parsed = recordValue(JSON.parse(value));
    if (!parsed || parsed.ok !== true) return undefined;
    const data = recordValue(parsed.data);
    const actionType = data?.actionType;
    const pendingActionId = data?.pendingActionId;
    if (
      (actionType === 'book' || actionType === 'cancel' || actionType === 'reschedule') &&
      typeof pendingActionId === 'string' &&
      pendingActionId
    ) {
      return { actionType, pendingActionId };
    }
    return undefined;
  } catch {
    return undefined;
  }
};

/**
 * Finds the latest unresolved proposal from a strictly earlier patient turn.
 * A proposal created within the current turn is never returned, so the server's
 * same-turn confirmation guard is never bypassed. A proposal already followed by
 * a mutation attempt (successful or not) is treated as resolved.
 */
export const getPendingMutationProposal = (
  messages: readonly BaseMessage[]
): PendingMutationProposal | undefined => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex <= 0) return undefined;
  for (let index = humanIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (mutationToolNames.some((name) => isToolMessageNamed(message, name))) return undefined;
    if (!isToolMessageNamed(message, 'propose_appointment_action')) continue;
    return unwrapProposal(messageText(message));
  }
  return undefined;
};

export const shouldForceMutationConfirmation = (
  messages: readonly BaseMessage[]
): PendingMutationProposal | undefined => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return undefined;
  const text = messageText(messages[humanIndex]);
  if (!text || !isExplicitConfirmation(text)) return undefined;
  // Once a mutation tool has been attempted for this confirmation, stop forcing
  // it, or the agent loop would retry it forever regardless of the outcome.
  const alreadyAttemptedThisTurn = messages
    .slice(humanIndex + 1)
    .some((message) => mutationToolNames.some((name) => isToolMessageNamed(message, name)));
  if (alreadyAttemptedThisTurn) return undefined;
  return getPendingMutationProposal(messages);
};

export const mutationToolNameFor = (actionType: PendingMutationProposal['actionType']): string =>
  actionType === 'book'
    ? 'book_appointment'
    : actionType === 'cancel'
      ? 'cancel_appointment'
      : 'reschedule_appointment';

/**
 * Forcibly sets the exact pendingActionId on the forced mutation tool call.
 * The token is a long opaque signed string; relying on the model to retype it
 * from a text instruction risks a single mistyped character invalidating the
 * signature. Injecting it here, the same way resolve_service's arguments are
 * overridden, removes that risk entirely.
 */
export const requireMutationConfirmationArguments = (
  message: AIMessage,
  pendingMutation: PendingMutationProposal | undefined
): AIMessage => {
  if (!pendingMutation) return message;
  const expectedToolName = mutationToolNameFor(pendingMutation.actionType);
  for (const toolCall of message.tool_calls ?? []) {
    if (toolCall.name !== expectedToolName) continue;
    toolCall.args = { ...toolCall.args, pendingActionId: pendingMutation.pendingActionId };
  }
  return message;
};
