import { verifySlotToken } from '@/features/appointments/appointment-safety.js';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { isToolMessageNamed, latestHumanIndex, messageText, recordValue } from '../message-scan.js';

/**
 * The signed slotToken is a long opaque string the model must copy verbatim
 * from a check_availability result into propose_appointment_action within the
 * same turn. When that copy is corrupted (a single mistyped character
 * invalidates the signature), the proposal fails even though the patient's
 * intent was perfectly clear. This recovers the correct token when it can be
 * determined without guessing: check_availability offered exactly one candidate
 * slot this turn. Anything else is never guessed at, so a patient can never be
 * silently booked into the wrong slot. "earliest" mode used to be exempt on the
 * grounds that its first result is the soonest slot, but "soonest available" is
 * not "the slot this patient asked for" -- they may have named a doctor or time
 * that matched a later result, and recovering choice 0 booked them somewhere
 * else. A legitimately expired token from an earlier turn is untouched: this
 * only looks within the current turn's own tool results.
 */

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
      // Only a single offered slot is unambiguous. Several results may be
      // different doctors or times the patient must choose between, so picking
      // one on their behalf could book the wrong appointment.
      if (choices.length !== 1) {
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
