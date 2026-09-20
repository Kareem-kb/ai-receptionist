import { verifySlotToken } from '@/features/appointments/appointment-safety.js';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

/**
 * The signed slotToken is a long opaque string the model must copy verbatim
 * from a check_availability result into propose_appointment_action within the
 * same turn. When that copy is corrupted (a single mistyped character
 * invalidates the signature), the proposal fails even though the patient's
 * intent was perfectly clear. This recovers the correct token when it can be
 * determined without guessing: either check_availability offered exactly one
 * candidate slot this turn, or it was called in "earliest" mode, whose first
 * (soonest) result is unambiguous by definition regardless of how many
 * alternates came back with it. A genuinely ambiguous offer from another mode
 * is never guessed at, so a patient can never be silently booked into the
 * wrong slot. A legitimately expired token from an earlier turn is
 * untouched: this only looks within the current turn's own tool results.
 */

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

const findUnambiguousCurrentTurnSlotToken = (
  messages: readonly BaseMessage[]
): string | undefined => {
  const humanIndex = latestHumanIndex(messages);
  for (let index = messages.length - 1; index > humanIndex; index -= 1) {
    const message = messages[index];
    if (!isToolMessageNamed(message, 'check_availability')) continue;
    try {
      const parsed = recordValue(JSON.parse(messageText(message)));
      if (!parsed || parsed.ok !== true) {
        console.warn('[slot-token-recovery] check_availability result was not ok; cannot recover.');
        return undefined;
      }
      const data = recordValue(parsed.data);
      const choices = data?.choices;
      if (!Array.isArray(choices) || choices.length === 0) {
        console.warn(
          '[slot-token-recovery] check_availability returned no choices; cannot recover.'
        );
        return undefined;
      }
      // "earliest" mode is sorted by start time ascending, so its first choice
      // is unambiguously "the soonest slot" regardless of how many alternates
      // came back. Other modes may present genuinely distinct options (e.g. a
      // different doctor or time the patient must pick between), so those are
      // only recovered when there was exactly one choice to begin with.
      const isEarliestMode = data?.mode === 'earliest';
      if (!isEarliestMode && choices.length !== 1) {
        console.warn(
          `[slot-token-recovery] check_availability (mode=${String(data?.mode)}) returned ${choices.length} choices this turn; ambiguous, declining to guess.`
        );
        return undefined;
      }
      const token = recordValue(choices[0])?.slotToken;
      if (typeof token === 'string') {
        console.warn(
          `[slot-token-recovery] recovered a slot token this turn (mode=${String(data?.mode)}, choices=${choices.length}).`
        );
        return token;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }
  console.warn('[slot-token-recovery] no check_availability call found in the current turn.');
  return undefined;
};

export const repairSlotTokenArgument = (
  message: AIMessage,
  messages: readonly BaseMessage[]
): AIMessage => {
  for (const toolCall of message.tool_calls ?? []) {
    if (toolCall.name !== 'propose_appointment_action') continue;
    if (toolCall.args.actionType !== 'book' && toolCall.args.actionType !== 'reschedule') continue;
    const suppliedToken = toolCall.args.slotToken;
    if (typeof suppliedToken === 'string') {
      try {
        verifySlotToken(suppliedToken);
        continue; // already valid; leave it untouched
      } catch {
        console.warn(
          '[slot-token-recovery] supplied slotToken failed verification; attempting recovery.'
        );
      }
    } else {
      console.warn('[slot-token-recovery] no slotToken was supplied at all; attempting recovery.');
    }
    const recovered = findUnambiguousCurrentTurnSlotToken(messages);
    if (recovered) toolCall.args = { ...toolCall.args, slotToken: recovered };
  }
  return message;
};
