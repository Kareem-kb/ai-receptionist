import { HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

export const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

export const previousHumanIndex = (
  messages: readonly BaseMessage[],
  beforeIndex: number
): number => {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

export const messageText = (message: BaseMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : '';

export const recordValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const isToolMessageNamed = (message: BaseMessage, name: string): boolean =>
  (message instanceof ToolMessage || message._getType() === 'tool') &&
  (message as ToolMessage & { name?: string }).name === name;
