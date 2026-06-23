import { createAgent, createMiddleware } from 'langchain';
import { ChatOpenAI } from '@langchain/openai';
import { trimMessages, SystemMessage } from '@langchain/core/messages';
import { checkpointer } from '../db/checkpointer.js';
import { getSystemPrompt } from '../prompts/messages.js';

import {
  searchClinicKnowledgeBase,
  askUserForClarification,
} from '@/tools/knowledge-base-tools.js';

import {
  checkAvailability,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
} from '../tools/booking-tools.js';

const llmmModel = new ChatOpenAI({
  modelName: 'gpt-4o-mini',
  temperature: 0,
});

const agentTools = [
  searchClinicKnowledgeBase,
  askUserForClarification,
  checkAvailability,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
];

// Memory Trimming Configuration
// We keep the last 4000 tokens of messages to prevent infinite token accumulation.
// Using a basic token estimator: ~50 tokens per message.
const trimmer = trimMessages({
  maxTokens: 3500,
  strategy: 'last',
  tokenCounter: (messages) => messages.length * 50,
  includeSystem: true,
  allowPartial: false,
  startOn: 'human',
});

// Instead of stateModifier, in the new createAgent API we use a Middleware
// to dynamically inject the SystemPrompt and trim the messages before they hit the LLM.
const trimAndPromptMiddleware = createMiddleware({
  name: 'TrimAndPromptMiddleware',
  wrapModelCall: async (request, handler) => {
    // 1. Trim the conversation history
    const trimmedMessages = await trimmer.invoke(request.messages);
    
    // 2. Generate the dynamic system prompt
    const systemMessage = new SystemMessage(getSystemPrompt());
    
    // 3. Pass modified request to the LLM
    return handler({
      ...request,
      messages: trimmedMessages,
      systemMessage: request.systemMessage.concat(systemMessage),
    });
  },
});

// 3. Best Practice: Use createAgent with the middleware pipeline
export const agent = createAgent({
  model: llmmModel,
  tools: agentTools,
  checkpointer: checkpointer,
  middleware: [trimAndPromptMiddleware],
});
