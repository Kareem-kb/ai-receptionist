import { StateGraph, MessagesAnnotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { initChatModel } from 'langchain/chat_models/universal';
import type { RunnableConfig } from '@langchain/core/runnables';
import {
  trimMessages,
  SystemMessage,
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { checkpointer } from '@/platform/database/checkpointer.js';
import { getAgentSystemPrompt } from '@/features/receptionist/agent/prompts.js';
import { formatClinicDateTimeForPrompt } from '@/platform/time/clinic-time.js';
import { agentTools } from './capabilities.js';
import {
  detectPatientLanguage,
  enforceGreetingPolicy,
  extractTextContent,
  sanitizePatientOutput,
} from './formatting.js';
import {
  groundPriceReply,
  isContextualSalesFollowUp,
  isServiceChoiceOfferFollowUp,
  isServiceChoiceSalesFollowUp,
  requirePriceResolutionToolArguments,
  shouldForcePriceResolution,
} from './price-grounding.js';
import { hasServiceDiscoveryResult, shouldForceServiceDiscovery } from './service-discovery.js';

export const MODEL_NAME = 'gpt-5.4-mini';

const estimateTokens = (value: unknown): number =>
  typeof value === 'string'
    ? Math.ceil(value.length / 4)
    : Math.ceil(JSON.stringify(value ?? '').length / 4);

const trimmer = trimMessages({
  maxTokens: 4000,
  strategy: 'last',
  tokenCounter: (messages) =>
    messages.reduce((total, message) => total + estimateTokens(message.content) + 24, 0),
  includeSystem: true,
  allowPartial: false,
  startOn: 'human',
});

const lastHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

const getCurrentSystemContext = (messages: readonly BaseMessage[]): string | undefined => {
  const humanIndex = lastHumanIndex(messages);
  const context: string[] = [];
  for (let index = humanIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!(message instanceof SystemMessage)) break;
    if (typeof message.content === 'string') context.unshift(message.content);
  }
  return context.length ? context.join('\n\n') : undefined;
};

const model = await initChatModel(MODEL_NAME, {
  modelProvider: 'openai',
  useResponsesApi: true,
  reasoning: { effort: 'low' },
  verbosity: 'low',
});
const modelWithTools = model.bindTools(agentTools);
const modelWithRequiredPriceTool = model.bindTools(agentTools, { tool_choice: 'resolve_service' });
const modelWithRequiredServiceListTool = model.bindTools(agentTools, {
  tool_choice: 'list_services',
});
const modelWithToolsDisabled = model.bindTools(agentTools, { tool_choice: 'none' });
const toolNode = new ToolNode(agentTools);

const executeTools = async (state: typeof MessagesAnnotation.State, config: RunnableConfig) =>
  toolNode.invoke(state, {
    ...config,
    configurable: {
      ...config.configurable,
      trustedContextualSalesFollowUp: isContextualSalesFollowUp(state.messages),
    },
  });

async function agentNode(state: typeof MessagesAnnotation.State) {
  const trimmed = await trimmer.invoke(state.messages);
  const humanIndex = lastHumanIndex(trimmed);
  const messages = trimmed.filter((message, index) => {
    if (message instanceof SystemMessage) return false;
    if (index >= humanIndex) return true;
    if (message instanceof ToolMessage) return false;
    return !(message instanceof AIMessage && message.tool_calls?.length);
  });
  const mustResolvePricing = shouldForcePriceResolution(state.messages);
  const serviceListReady = hasServiceDiscoveryResult(state.messages);
  const mustListServices = !mustResolvePricing && shouldForceServiceDiscovery(state.messages);
  const contextualSalesFollowUp = isContextualSalesFollowUp(state.messages);
  const serviceChoiceSalesFollowUp = isServiceChoiceSalesFollowUp(state.messages);
  const serviceChoiceOfferFollowUp = isServiceChoiceOfferFollowUp(state.messages);
  const system = new SystemMessage(
    [
      getAgentSystemPrompt(),
      getCurrentSystemContext(state.messages),
      mustResolvePricing
        ? '[Deterministic Pricing Rule] Call resolve_service now with includePricing=true before answering.'
        : undefined,
      mustListServices
        ? '[Deterministic Service Discovery Rule] Call list_services now before answering.'
        : undefined,
      mustResolvePricing && contextualSalesFollowUp
        ? '[Deterministic Pricing Follow-up] The current message refines the immediately preceding price or offer request. Resolve the same service again, carry forward its service identity, and add the new doctor, rank, age, or payment detail from the current message.'
        : undefined,
      mustResolvePricing && serviceChoiceSalesFollowUp
        ? '[Deterministic Pricing Clarification] The current message uniquely selects one of the service candidates from the preceding sales clarification. Resolve that selected service with includePricing=true before answering, and includeOffers=true when the preceding request asked about offers.'
        : undefined,
      `Clinic time: ${formatClinicDateTimeForPrompt()}.`,
    ]
      .filter(Boolean)
      .join('\n\n')
  );
  const activeModel = mustResolvePricing
    ? modelWithRequiredPriceTool
    : mustListServices
      ? modelWithRequiredServiceListTool
      : serviceListReady
        ? modelWithToolsDisabled
        : modelWithTools;
  const response = await activeModel.invoke([system, ...messages]);
  return {
    messages: [
      requirePriceResolutionToolArguments(response, mustResolvePricing, serviceChoiceOfferFollowUp),
    ],
  };
}

function finalizeNode(state: typeof MessagesAnnotation.State) {
  const messages = state.messages;
  const draft = messages.at(-1) as AIMessage;
  const language = detectPatientLanguage(messages);
  const humanIndex = lastHumanIndex(messages);
  const latestHuman = humanIndex >= 0 ? messages[humanIndex] : undefined;
  const latestText = typeof latestHuman?.content === 'string' ? latestHuman.content : '';
  const hasPriorReply = messages
    .slice(0, -1)
    .some((message) => message instanceof AIMessage && !message.tool_calls?.length);
  const content = groundPriceReply(extractTextContent(draft.content), messages, language);
  const response = new AIMessage(
    sanitizePatientOutput(
      enforceGreetingPolicy(content, {
        hasPriorAssistant: hasPriorReply,
        latestUserSentIslamicGreeting: /(?:السلام عليكم|سلام عليكم|السّلام عليكم)/u.test(
          latestText
        ),
      }),
      language
    )
  );
  response.id = draft.id;
  return { messages: [response] };
}

const routeAfterAgent = (state: typeof MessagesAnnotation.State) => {
  const message = state.messages.at(-1) as AIMessage;
  return message.tool_calls?.length ? 'tools' : 'finalize';
};

const workflow = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', executeTools)
  .addNode('finalize', finalizeNode)
  .addEdge(START, 'agent')
  .addConditionalEdges('agent', routeAfterAgent)
  .addEdge('tools', 'agent')
  .addEdge('finalize', END);

export const agent = workflow.compile({ checkpointer });
