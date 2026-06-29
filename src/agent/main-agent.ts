import { StateGraph, MessagesAnnotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { initChatModel } from 'langchain/chat_models/universal';
import {
  trimMessages,
  SystemMessage,
  AIMessage,
  HumanMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { checkpointer } from '../db/checkpointer.js';
import { getSystemPrompt } from '../prompts/messages.js';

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
} from '../tools/booking-tools.js';

const agentTools = [
  searchClinicKnowledgeBase,
  askUserForClarification,
  checkAvailability,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
];

// 1. Your exact trimmer logic
const trimmer = trimMessages({
  maxTokens: 4000,
  strategy: 'last',
  tokenCounter: (messages) => messages.length * 50,
  includeSystem: true,
  allowPartial: false,
  startOn: 'human',
});

// 2. Pre-initialize Models (Do this OUTSIDE the request cycle)
const conversationModel = await initChatModel('gpt-4o-mini', {
  modelProvider: 'openai',
});
const modelWithTools = conversationModel.bindTools(agentTools);

const toolNode = new ToolNode(agentTools);

// 3. Define the Nodes
async function agentNode(state: typeof MessagesAnnotation.State) {
  // Replaces trimAndPromptMiddleware: Trim messages and inject system prompt natively
  const trimmedMessages = await trimmer.invoke(state.messages);

  // Strip previous turns' RAG/Tool data from context to prevent cost/latency bloat
  let lastHumanMessageIndex = -1;
  for (let i = trimmedMessages.length - 1; i >= 0; i--) {
    if (trimmedMessages[i] instanceof HumanMessage) {
      lastHumanMessageIndex = i;
      break;
    }
  }

  const filteredMessages = trimmedMessages.filter((msg, index) => {
    // Always keep messages from the current turn
    if (index >= lastHumanMessageIndex) return true;

    // For previous turns, discard ToolMessages and AIMessages that just made tool calls
    if (msg instanceof ToolMessage) return false;
    if (msg instanceof AIMessage) {
      if (msg.tool_calls && msg.tool_calls.length > 0) return false;
    }

    return true;
  });

  const systemMessage = new SystemMessage(getSystemPrompt());
  const timeMessage = new SystemMessage(
    `[System Note]: The current local time at the clinic is ${new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit' })}`
  );
  const messagesToModel = [systemMessage, ...filteredMessages, timeMessage];

  // Call GPT-4o-mini
  const response = await modelWithTools.invoke(messagesToModel);
  return { messages: [response] };
}

function routeAfterAgent(state: typeof MessagesAnnotation.State) {
  const lastMessage = state.messages[state.messages.length - 1] as AIMessage;

  // If the agent used a tool (like checkAvailability), route to the tools node
  if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
    return 'tools';
  }
  // Otherwise, it's just normal conversation, so end the flow
  return END;
}

// 4. Build and Compile the Graph
const workflow = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', toolNode)

  .addEdge(START, 'agent')
  .addConditionalEdges('agent', routeAfterAgent)
  .addEdge('tools', 'agent');

// Exporting as 'agent' so your other files don't immediately break when importing
export const agent = workflow.compile({ checkpointer });
