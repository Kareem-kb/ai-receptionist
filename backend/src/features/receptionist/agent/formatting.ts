import { HumanMessage, type BaseMessage } from '@langchain/core/messages';

export type PatientLanguage = 'en' | 'ar' | 'unknown';

export const extractTextContent = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  return content.map((block) => {
    if (typeof block === 'string') return block;
    if (!block || typeof block !== 'object') return '';
    const candidate = block as { type?: unknown; text?: unknown };
    if (candidate.type !== 'text' && candidate.type !== 'output_text') return '';
    return typeof candidate.text === 'string' ? candidate.text : '';
  }).join('');
};

const scriptCounts = (value: string) => ({
  arabic: (value.match(/\p{Script=Arabic}/gu) ?? []).length,
  latin: (value.match(/[A-Za-z]/g) ?? []).length,
});

export const detectPatientLanguage = (messages: readonly BaseMessage[]): PatientLanguage => {
  const humanTexts = messages
    .filter((message) => message instanceof HumanMessage)
    .map((message) => extractTextContent(message.content));
  for (let index = humanTexts.length - 1; index >= 0; index -= 1) {
    const counts = scriptCounts(humanTexts[index]);
    if (counts.arabic >= 2 && counts.arabic > counts.latin) return 'ar';
    if (counts.latin >= 2 && counts.latin >= counts.arabic) return 'en';
  }
  return 'unknown';
};

export const sanitizePatientOutput = (value: string, language: PatientLanguage = 'unknown'): string => {
  const fallback = language === 'ar'
    ? 'عذراً، حصل خلل مؤقت. حاول مرة ثانية، وإذا استمر الخلل أتواصل لك مع الاستقبال.'
    : 'Sorry, there was a temporary issue. Please try again, or I can connect you with reception.';
  const sanitized = value
    .replace(/\*/g, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^.*\b(?:doctor|customer|pending action|channel identity|service)\s*id\b.*$/gim, '')
    .replace(/^.*(?:معرّف الطبيب|معرف الطبيب|معرّف العميل|معرف العميل|رمز الخانة|رمز التفويض).*$/gimu, '')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})\b/g, '')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sanitized || fallback;
};

const greetingPattern = /(?:وعليكم السلام(?: ورحمة الله(?: وبركاته)?)?|السلام عليكم(?: ورحمة الله(?: وبركاته)?)?|[أا]هل(?:ا)?\p{M}*(?: وسهل(?:ا)?\p{M}*)?|مرحب(?:ا)?\p{M}*|يا هلا|هلا|hello|hi|welcome)/giu;

export const enforceGreetingPolicy = (
  value: string,
  options: { hasPriorAssistant: boolean; latestUserSentIslamicGreeting: boolean },
): string => {
  let seen = false;
  let deduplicated = value.replace(greetingPattern, (greeting) => {
    if (seen) return '';
    seen = true;
    return greeting;
  })
    .replace(/^[\s،,؛;:–-]+/, '')
    .replace(/(?:\s*[،,؛;]\s*){2,}/g, '، ')
    .replace(/[،,؛;]\s*\./g, '.')
    .replace(/\s{2,}/g, ' ');
  if (options.hasPriorAssistant && !options.latestUserSentIslamicGreeting) {
    deduplicated = deduplicated
      .replace(new RegExp(`^\\s*(?:${greetingPattern.source})[\\s،,؛;:!.-]*`, 'iu'), '')
      .trim();
  }
  return deduplicated;
};
