import { StateGraph, MessagesAnnotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { initChatModel } from 'langchain/chat_models/universal';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import {
  trimMessages,
  SystemMessage,
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { checkpointer } from '../db/checkpointer.js';
import { getAgentSystemPrompt, getResponderSystemPrompt } from '../prompts/messages.js';
import { CLINIC_TIME_ZONE, formatClinicDateTimeForPrompt } from '../utils/clinic-time.js';

// Your existing tools
import {
  searchClinicKnowledgeBase,
  askUserForClarification,
} from '@/tools/knowledge-base-tools.js';
import {
  checkAvailability,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
  getPatientBookings,
} from '../tools/booking-tools.js';
import {
  confirmPhoneVerificationTool,
  startPhoneVerificationTool,
} from '../tools/identity-tools.js';

const agentTools = [
  searchClinicKnowledgeBase,
  askUserForClarification,
  checkAvailability,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
  getPatientBookings,
  startPhoneVerificationTool,
  confirmPhoneVerificationTool,
];

const estimateTokens = (value: unknown): number => {
  if (typeof value === 'string') return Math.ceil(value.length / 4);
  return Math.ceil(JSON.stringify(value ?? '').length / 4);
};

const getCurrentSystemContext = (messages: readonly BaseMessage[]): string | undefined => {
  let lastHumanMessageIndex = -1;
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index] instanceof HumanMessage) {
      lastHumanMessageIndex = index;
      break;
    }
  }

  const context: string[] = [];
  for (let index = lastHumanMessageIndex - 1; index >= 0; index--) {
    const message = messages[index];
    if (!(message instanceof SystemMessage)) break;
    if (typeof message.content === 'string') context.unshift(message.content);
  }

  return context.length ? context.join('\n\n') : undefined;
};

const createSystemMessage = (...instructions: Array<string | undefined>) =>
  new SystemMessage(instructions.filter(Boolean).join('\n\n'));

// 1. Your exact trimmer logic
const trimmer = trimMessages({
  maxTokens: 4000,
  strategy: 'last',
  tokenCounter: (messages) =>
    messages.reduce((total, message) => total + estimateTokens(message.content) + 24, 0),
  includeSystem: true,
  allowPartial: false,
  startOn: 'human',
});

// 2. Pre-initialize Models (Do this OUTSIDE the request cycle)
const conversationModel = await initChatModel('gpt-4o-mini', {
  modelProvider: 'openai',
});
const modelWithTools = conversationModel.bindTools(agentTools);

const responderModel = new ChatGoogleGenerativeAI({
  model: 'gemini-2.5-flash',
  apiKey: process.env.GOOGLE_API_KEY,
});

const toolNode = new ToolNode(agentTools);

// 3. Define the Nodes
async function agentNode(state: typeof MessagesAnnotation.State) {
  // Replaces trimAndPromptMiddleware: Trim messages and inject system prompt natively
  const trimmedMessages = await trimmer.invoke(state.messages);
  const currentSystemContext = getCurrentSystemContext(state.messages);

  // Strip previous turns' RAG/Tool data from context to prevent cost/latency bloat
  let lastHumanMessageIndex = -1;
  for (let i = trimmedMessages.length - 1; i >= 0; i--) {
    if (trimmedMessages[i] instanceof HumanMessage) {
      lastHumanMessageIndex = i;
      break;
    }
  }

  const filteredMessages = trimmedMessages.filter((msg, index) => {
    // Trusted context is merged into the single leading system message below.
    if (msg instanceof SystemMessage) return false;

    // Always keep messages from the current turn
    if (index >= lastHumanMessageIndex) return true;

    // For previous turns, discard ToolMessages and AIMessages that just made tool calls
    if (msg instanceof ToolMessage) return false;
    if (msg instanceof AIMessage) {
      if (msg.tool_calls && msg.tool_calls.length > 0) return false;
    }

    return true;
  });

  const systemMessage = createSystemMessage(
    getAgentSystemPrompt(),
    currentSystemContext,
    `[System Note]: The current local date/time at the clinic in Jeddah is ${formatClinicDateTimeForPrompt()}. Use ${CLINIC_TIME_ZONE} for all appointment reasoning.`
  );
  const messagesToModel = [systemMessage, ...filteredMessages];

  // Call GPT-4o-mini
  const response = await modelWithTools.invoke(messagesToModel);
  return { messages: [response] };
}

async function responderNode(state: typeof MessagesAnnotation.State) {
  const messages = state.messages;
  const agentMessage = messages[messages.length - 1];
  const internalDraft = agentMessage.content;
  const currentSystemContext = getCurrentSystemContext(messages);

  const responderHistory = await trimmer.invoke(
    messages.slice(0, -1).filter((msg) => {
      // Gemini accepts one system message, and it must be first.
      if (msg instanceof SystemMessage) return false;
      if (msg instanceof ToolMessage) return false;
      if (msg instanceof AIMessage && msg.tool_calls && msg.tool_calls.length > 0) return false;
      return true;
    })
  );

  const systemMessage = createSystemMessage(getResponderSystemPrompt(), currentSystemContext);
  const prompt = [
    systemMessage,
    ...responderHistory,
    new HumanMessage(`INTERNAL AGENT DRAFT TO TRANSLATE AND FORMAT:\n${internalDraft}`),
  ];

  const response = await responderModel.invoke(prompt);
  // Overwrite the agent's message so the state only has the final user-facing response
  response.id = agentMessage.id;

  return { messages: [response] };
}

function routeAfterAgent(state: typeof MessagesAnnotation.State) {
  const lastMessage = state.messages[state.messages.length - 1] as AIMessage;

  // If the agent used a tool (like checkAvailability), route to the tools node
  if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
    return 'tools';
  }
  // Otherwise, route to responder
  return 'responder';
}

// 4. Build and Compile the Graph
const workflow = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', toolNode)
  .addNode('responder', responderNode)

  .addEdge(START, 'agent')
  .addConditionalEdges('agent', routeAfterAgent)
  .addEdge('tools', 'agent')
  .addEdge('responder', END);

// Exporting as 'agent' so your other files don't immediately break when importing
export const agent = workflow.compile({ checkpointer });
