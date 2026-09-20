import { getAgentSystemPrompt } from '@/features/receptionist/agent/prompts.js';
import { toolFailure } from '@/features/receptionist/tools/tool-result.js';
import { checkpointer } from '@/platform/database/checkpointer.js';
import { formatClinicDateTimeForPrompt } from '@/platform/time/clinic-time.js';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  trimMessages,
  type BaseMessage,
} from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { StructuredToolInterface } from '@langchain/core/tools';
import {
  END,
  MessagesAnnotation,
  START,
  StateGraph,
  type BaseCheckpointSaver,
} from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { initChatModel } from 'langchain/chat_models/universal';
import {
  mutationToolNameFor,
  requireMutationConfirmationArguments,
  shouldForceMutationConfirmation,
  type PendingMutationProposal,
} from './booking-confirmation.js';
import { agentTools } from './capabilities.js';
import { hasDoctorRoutingResult, shouldForceDoctorRouting } from './doctor-routing-intent.js';
import {
  detectPatientLanguage,
  enforceGreetingPolicy,
  extractTextContent,
  sanitizePatientOutput,
} from './formatting.js';
import {
  getSalesResolutionToolRequirements,
  groundPriceReply,
  isContextualSalesFollowUp,
  isServiceChoiceSalesFollowUp,
  isUnmatchedServiceSalesFollowUp,
  requirePriceResolutionToolArguments,
  shouldForceActivePromotionList,
  shouldForcePriceResolution,
} from './price-grounding.js';
import { hasCurrentActivePromotionListResult } from './pricing-results.js';
import { hasProtectedActionIntent } from './protected-action-intent.js';
import { hasServiceDiscoveryResult, shouldForceServiceDiscovery } from './service-discovery.js';
import { repairSlotTokenArgument } from './slot-token-recovery.js';

export const MODEL_NAME = 'gpt-5.6-terra';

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

type ReceptionistModel = Awaited<ReturnType<typeof initChatModel>>;

export interface ReceptionistAgentDependencies {
  model?: ReceptionistModel;
  tools?: StructuredToolInterface[];
  saver?: BaseCheckpointSaver;
  systemPrompt?: () => string;
  clinicTime?: () => string;
}

export const createReceptionistAgent = async (dependencies: ReceptionistAgentDependencies = {}) => {
  const tools = dependencies.tools ?? agentTools;
  const model =
    dependencies.model ??
    (await initChatModel(MODEL_NAME, {
      modelProvider: 'openai',
      useResponsesApi: true,
      reasoning: { effort: 'low' },
      verbosity: 'low',
    }));
  const strictToolOptions = { strict: true } as const;
  const modelWithTools = model.bindTools(tools, strictToolOptions);
  const modelWithRequiredPriceTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'resolve_service',
  });
  const modelWithRequiredServiceListTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'list_services',
  });
  const modelWithRequiredPromotionListTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'list_active_promotions',
  });
  const modelWithRequiredDoctorRoutingTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'find_qualified_doctors',
  });
  const modelWithRequiredBookTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'book_appointment',
  });
  const modelWithRequiredCancelTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'cancel_appointment',
  });
  const modelWithRequiredRescheduleTool = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'reschedule_appointment',
  });
  const mutationModelByActionType: Record<
    PendingMutationProposal['actionType'],
    typeof modelWithRequiredBookTool
  > = {
    book: modelWithRequiredBookTool,
    cancel: modelWithRequiredCancelTool,
    reschedule: modelWithRequiredRescheduleTool,
  };
  const modelWithToolsDisabled = model.bindTools(tools, {
    ...strictToolOptions,
    tool_choice: 'none',
  });
  const toolNode = new ToolNode(tools, { handleToolErrors: false });

  const executeTools = async (state: typeof MessagesAnnotation.State, config: RunnableConfig) => {
    try {
      return await toolNode.invoke(state, {
        ...config,
        configurable: {
          ...config.configurable,
          trustedContextualSalesFollowUp: isContextualSalesFollowUp(state.messages),
        },
      });
    } catch (error) {
      const draft = state.messages.at(-1) as AIMessage;
      console.error('[ReceptionistTool] input validation failed', {
        errorType: error instanceof Error ? error.name : 'UnknownError',
      });
      return {
        messages: (draft.tool_calls ?? []).map(
          (call) =>
            new ToolMessage({
              status: 'error',
              name: call.name,
              tool_call_id: call.id ?? '',
              content: JSON.stringify(
                toolFailure('invalid_tool_input', {
                  message: 'The tool input was invalid. Correct the arguments and try once more.',
                  retryable: true,
                })
              ),
            })
        ),
      };
    }
  };

  const agentNode = async (state: typeof MessagesAnnotation.State, config: RunnableConfig) => {
    const trimmed = await trimmer.invoke(state.messages);
    const humanIndex = lastHumanIndex(trimmed);
    const messages = trimmed.filter((message, index) => {
      if (message instanceof SystemMessage) return false;
      if (index >= humanIndex) return true;
      if (message instanceof ToolMessage) return false;
      return !(message instanceof AIMessage && message.tool_calls?.length);
    });
    const mustListActivePromotions = shouldForceActivePromotionList(state.messages);
    const promotionListReady = hasCurrentActivePromotionListResult(state.messages);
    const mustResolvePricing =
      !mustListActivePromotions && shouldForcePriceResolution(state.messages);
    const serviceListReady = hasServiceDiscoveryResult(state.messages);
    const mustListServices = !mustResolvePricing && shouldForceServiceDiscovery(state.messages);
    const doctorRoutingReady = hasDoctorRoutingResult(state.messages);
    const mustFindQualifiedDoctors =
      !mustResolvePricing &&
      !mustListActivePromotions &&
      !mustListServices &&
      !doctorRoutingReady &&
      shouldForceDoctorRouting(state.messages);
    const pendingMutation = shouldForceMutationConfirmation(state.messages);
    const configuredIdentityVerified = config.configurable?.identityVerified === true;
    const configuredChannel =
      typeof config.configurable?.channel === 'string' ? config.configurable.channel : undefined;
    const latestHumanText =
      humanIndex >= 0 && typeof trimmed[humanIndex]?.content === 'string'
        ? (trimmed[humanIndex].content as string)
        : '';
    const mustAssertVerificationRequirement =
      !configuredIdentityVerified &&
      configuredChannel !== 'whatsapp' &&
      hasProtectedActionIntent(latestHumanText);
    const contextualSalesFollowUp = isContextualSalesFollowUp(state.messages);
    const serviceChoiceSalesFollowUp = isServiceChoiceSalesFollowUp(state.messages);
    const unmatchedServiceSalesFollowUp = isUnmatchedServiceSalesFollowUp(state.messages);
    const salesToolRequirements = getSalesResolutionToolRequirements(state.messages);
    const configuredClinicName =
      typeof config.configurable?.clinicName === 'string'
        ? config.configurable.clinicName
        : undefined;
    const configuredClinicTimeZone =
      typeof config.configurable?.clinicTimeZone === 'string'
        ? config.configurable.clinicTimeZone
        : undefined;
    const system = new SystemMessage(
      [
        dependencies.systemPrompt
          ? dependencies.systemPrompt()
          : getAgentSystemPrompt(configuredClinicName),
        getCurrentSystemContext(state.messages),
        mustResolvePricing
          ? '[Deterministic Pricing Rule] Call resolve_service now with includePricing=true before answering.'
          : undefined,
        mustListActivePromotions
          ? '[Deterministic Promotion Rule] Call list_active_promotions now before answering.'
          : undefined,
        mustListServices
          ? '[Deterministic Service Discovery Rule] Call list_services now before answering.'
          : undefined,
        mustFindQualifiedDoctors
          ? '[Deterministic Doctor Routing Rule] Call find_qualified_doctors now before answering.'
          : undefined,
        pendingMutation
          ? `[Deterministic Confirmation Rule] The patient just gave an explicit confirmation for a pending ${pendingMutation.actionType} proposal. Call ${mutationToolNameFor(pendingMutation.actionType)} now to execute it. Do not ask for confirmation again and do not repeat earlier questions.`
          : undefined,
        mustAssertVerificationRequirement
          ? '[Deterministic Identity Verification Rule] This channel is unverified. Before checking availability, booking, listing, cancelling, or rescheduling anything, tell the patient this action requires phone verification and ask for their phone number so start_phone_verification can be used. State this even if no slot turns out to be available; do not silently answer as if verification were not required.'
          : undefined,
        mustResolvePricing && contextualSalesFollowUp
          ? '[Deterministic Pricing Follow-up] The current message asks for another catalog detail about the immediately preceding service. Resolve that same service again and fail closed for unsupported insurance, age, range, quote, or doctor-specific claims.'
          : undefined,
        mustResolvePricing && serviceChoiceSalesFollowUp
          ? '[Deterministic Pricing Clarification] The current message uniquely selects one of the preceding service candidates. Resolve that selected service and include active promotions only when requested.'
          : undefined,
        mustResolvePricing && unmatchedServiceSalesFollowUp
          ? '[Deterministic Sales Clarification] The latest message clarifies the named service from the preceding unresolved sales question. Preserve the preceding price or offer intent and resolve the combined service description without asking the patient to repeat it.'
          : undefined,
        `Clinic time: ${
          dependencies.clinicTime
            ? dependencies.clinicTime()
            : formatClinicDateTimeForPrompt(new Date(), configuredClinicTimeZone)
        }.`,
      ]
        .filter(Boolean)
        .join('\n\n')
    );
    const activeModel = mustListActivePromotions
      ? modelWithRequiredPromotionListTool
      : mustResolvePricing
        ? modelWithRequiredPriceTool
        : mustListServices
          ? modelWithRequiredServiceListTool
          : pendingMutation
            ? mutationModelByActionType[pendingMutation.actionType]
            : mustFindQualifiedDoctors
              ? modelWithRequiredDoctorRoutingTool
              : serviceListReady || promotionListReady
                ? modelWithToolsDisabled
                : modelWithTools;
    const safetyIdentifier = config.configurable?.openaiSafetyIdentifier;
    const response = await activeModel.invoke([system, ...messages], {
      ...config,
      ...(typeof safetyIdentifier === 'string' ? { safety_identifier: safetyIdentifier } : {}),
    });
    return {
      messages: [
        repairSlotTokenArgument(
          requireMutationConfirmationArguments(
            requirePriceResolutionToolArguments(
              response,
              mustResolvePricing,
              salesToolRequirements
            ),
            pendingMutation
          ),
          state.messages
        ),
      ],
    };
  };

  const finalizeNode = (state: typeof MessagesAnnotation.State) => {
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
  };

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

  return workflow.compile({ checkpointer: dependencies.saver ?? checkpointer });
};

export const agent = await createReceptionistAgent();
