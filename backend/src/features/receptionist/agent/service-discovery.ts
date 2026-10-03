import { ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { latestHumanIndex, messageText } from '../message-scan.js';

const englishServiceDiscoveryIntent =
  /\b(?:what|which)\s+(?:(?:kinds?|types?|sorts?)\s+of\s+)?(?:services|departments|clinics)\s+(?:do\s+you\s+(?:offer|have|provide)|are\s+available)\b|\b(?:list|show|tell\s+me\s+about)\s+(?:your|the)?\s*(?:services|departments|clinics)\b|\b(?:services|departments|clinics)\s+(?:you\s+offer|available|offered|provided)\b/iu;
const arabicServiceDiscoveryIntent =
  /(?:ما|ماذا|وش|ايش|إيش)\s+(?:هي\s+)?(?:الخدمات|العيادات|الأقسام|الاقسام)|(?:الخدمات|العيادات|الأقسام|الاقسام)\s+(?:المتاحة|الموجودة|التي\s+تقدمونها|عندكم)|(?:اعرض|أعرض|اذكر)\s+(?:الخدمات|العيادات|الأقسام|الاقسام)/u;

export const hasServiceDiscoveryIntent = (text: string): boolean =>
  englishServiceDiscoveryIntent.test(text) || arabicServiceDiscoveryIntent.test(text);

export const hasServiceDiscoveryResult = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return (
    humanIndex >= 0 &&
    messages
      .slice(humanIndex + 1)
      .some((message) => message instanceof ToolMessage && message.name === 'list_services')
  );
};

export const shouldForceServiceDiscovery = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return false;
  if (!hasServiceDiscoveryIntent(messageText(messages[humanIndex]))) return false;
  return !hasServiceDiscoveryResult(messages);
};
