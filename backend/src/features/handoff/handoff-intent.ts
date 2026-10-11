/* Detects patients explicitly asking to hand the conversation to a human.
   The list matches requests, not sentiments: complaints about the bot never
   trigger a handoff on their own, and neither do questions about whether the
   assistant is human. Every pattern pairs an explicit ask with a human noun so
   ordinary sentences stay untouched. Near misses from real traffic should be
   logged and folded in here, one test case at a time. */

export interface HandoffIntentResult {
  readonly requested: boolean;
  readonly matchedText?: string;
}

const HANDOFF_PATTERNS: RegExp[] = [
  // English: want/let/can + talk/speak/chat + human noun. The optional "to"
  // covers infinitives such as "I want to talk to a human".
  /\b(?:i\s+(?:want|need|would\s+like|wanna)|let\s+me|(?:can|may|could)\s+i)\s+(?:please\s+)?(?:to\s+)?(?:talk|speak|chat)\s+(?:to|with)\s+(?:a|an|the|some|one)\s+(?:real\s+|actual\s+|human\s+|live\s+)?(?:human|person|agent|representative|receptionist|operator|staff\s+member|human\s+being)\b/iu,
  // English: connect/transfer me to a human.
  /\b(?:connect|transfer|put|route|forward)\s+(?:me\s+)?(?:through\s+)?(?:to|with)\s+(?:a|an|the|some)\s+(?:real\s+|actual\s+|human\s+|live\s+)?(?:human|person|agent|representative|receptionist|operator)\b/iu,
  // English: a human I can talk to, or who can help me.
  /\b(?:human|real\s+person|actual\s+person|live\s+agent)\b\s+(?:i\s+can\s+(?:talk|speak|chat)\s+(?:to|with)|who\s+can\s+(?:help|assist)\s+me)\b/iu,
  // English: bare noun + please ("human please", "customer service please").
  /\b(?:human|agent|operator|representative|real\s+person|customer\s+service|customer\s+support)\s*(?:please|plz|pls)\b/iu,
  // English: I want/need a human, no talk verb required.
  /\b(?:i\s+(?:want|need)|give\s+me|get\s+me)\s+(?:a|an|the)\s+(?:real\s+|actual\s+|human\s+|live\s+)*(?:human|person|agent|representative|operator)\b/iu,
  // English: talk to customer service or the support team.
  /\b(?:talk|speak|chat)\s+(?:to|with)\s+(?:customer\s+(?:service|support|care)|(?:the\s+)?support\s+team)\b/iu,
  // English: is there a human (who can help, or I can talk to).
  /\bis\s+there\s+(?:a|an|any)\s+(?:human|real\s+person|actual\s+person|live\s+agent)\b/iu,
  // English: can a human help, let a human handle it.
  /\b(?:can\s+(?:a|an)\s+(?:human|real\s+person|actual\s+person|live\s+agent)|let\s+(?:a|an)\s+(?:human|real\s+person|live\s+agent))\b/iu,
  // Arabic: want/can + talk with + human noun.
  /(?:أريد|نريد|أرغب|ارغب|ودي|أودي|ابغي|ابغى|أبغى|ابغا|أبغا|بغيت|ممكن)\s+(?:أن\s+|ان\s+)?(?:اتكلم|أتكلم|احكي|أحكي|اتحدث|اتواصل|أتواصل|اتصل)\s+(?:مع|ويا)\s+(?:شخص|إنسان|انسان|بشري|بشرية|موظف|موظفة|ممثل|مندوب|استقبال|خدمة\s+العملاء)/u,
  // Arabic: transfer or connect me to a human.
  /(?:حولني|حولواني|حولوا|وصلوني|وصلوا)\s+(?:إلى|الي|على|مع)\s+(?:شخص|إنسان|انسان|بشري|موظف|موظفة|ممثل|استقبال|خدمة\s+العملاء)/u,
  // Arabic: want + explicit human noun.
  /(?:أريد|نريد|أرغب|ارغب|ودي|أودي|ابغي|ابغى|أبغى|ابغا|أبغا|بغيت)\s+(?:شخص\s+حقيقي|إنسان\s+حقيقي|انسان\s+حقيقي|بشري|موظف|موظفة|ممثل|خدمة\s+العملاء)/u,
  // Arabic: human noun + please.
  /(?:شخص\s+حقيقي|بشري|موظف|موظفة|خدمة\s+العملاء)\s*(?:لو\s+سمحت|من\s+فضلك|رجاء)/u,
  // Arabic: is there a real person.
  /(?:فيه|في)\s+(?:أحد|حد|شخص)\s+(?:حقيقي|بشري)/u,
];

export const detectHandoffRequest = (text: string): HandoffIntentResult => {
  const normalized = text.trim();
  if (!normalized) return { requested: false };
  for (const pattern of HANDOFF_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match) return { requested: true, matchedText: match[0] };
  }
  return { requested: false };
};
