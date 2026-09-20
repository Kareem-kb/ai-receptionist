import { HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

/**
 * Detects a question ABOUT a doctor (their specialty, background, or who treats
 * a given need) as opposed to a booking request that merely names a doctor.
 * Naming a doctor while booking (e.g. "with Dr. Lina Haddad") must not trigger
 * this, or it would force find_qualified_doctors mid-booking and stall the flow.
 */
const englishDoctorNeedIntent =
  /\b(?:which|what)\s+doctor\b.{0,40}\b(?:treats?|handles?|sees?|deals?\s+with|specializes?\s+in|can\s+help|manages?)\b/iu;
const arabicDoctorNeedIntent =
  /(?:أي|اي|أيّ)\s+(?:دكتور|طبيب|طبيبة)\b.{0,40}(?:يعالج|يتابع|مختص|متخصص)/u;
const englishDoctorByNameInfoIntent =
  /\b(?:tell\s+me\s+about|who\s+is|what\s+is|do\s+you\s+know|can\s+you\s+tell\s+me\s+about)\b.{0,20}\b(?:dr\.?|doctor)\s+[A-Z]/iu;
const arabicDoctorByNameInfoIntent =
  /(?:من\s+هو|من\s+هي|حدثني\s+عن|أخبرني\s+عن|اخبرني\s+عن)\s+(?:الدكتور|الدكتورة|دكتور|دكتورة|د\.)\s*[\u0600-\u06FF]/u;

export const hasDoctorRoutingIntent = (text: string): boolean =>
  englishDoctorNeedIntent.test(text) ||
  arabicDoctorNeedIntent.test(text) ||
  englishDoctorByNameInfoIntent.test(text) ||
  arabicDoctorByNameInfoIntent.test(text);

const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

export const hasDoctorRoutingResult = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return (
    humanIndex >= 0 &&
    messages
      .slice(humanIndex + 1)
      .some(
        (message) => message instanceof ToolMessage && message.name === 'find_qualified_doctors'
      )
  );
};

export const shouldForceDoctorRouting = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return false;
  const text = messages[humanIndex].content;
  if (typeof text !== 'string' || !hasDoctorRoutingIntent(text)) {
    return false;
  }

  return !hasDoctorRoutingResult(messages);
};
