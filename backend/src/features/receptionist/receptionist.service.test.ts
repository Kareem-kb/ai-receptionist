import { AIMessage } from '@langchain/core/messages';
import { GraphRecursionError } from '@langchain/langgraph';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stream: vi.fn(),
  care: vi.fn(),
  clearHistory: vi.fn(),
  getOrCreateIdentity: vi.fn(),
  getPrincipal: vi.fn(),
  recordInboundMessages: vi.fn(),
  getOrCreateConversation: vi.fn(),
  createAiRun: vi.fn(),
  completeAiRun: vi.fn(),
  markInbound: vi.fn(),
  recordOutbound: vi.fn(),
  estimateModelUsageCost: vi.fn(),
  getClinicIdentity: vi.fn(),
}));

vi.mock('./agent/graph.js', () => ({ agent: { stream: mocks.stream } }));
vi.mock('@/features/catalog/care-guidance.service.js', () => ({
  getCareGuidance: mocks.care,
}));
vi.mock('@/features/clinic/clinic.service.js', () => ({
  getClinicIdentity: mocks.getClinicIdentity,
}));
vi.mock('@/platform/database/checkpointer.js', () => ({
  clearThreadHistoryIfExpired: mocks.clearHistory,
}));
vi.mock('@/features/identity/identity.service.js', () => ({
  getOrCreateChannelIdentity: mocks.getOrCreateIdentity,
  getIdentityPrincipal: mocks.getPrincipal,
}));
vi.mock('@/features/catalog/catalog-runtime.js', () => ({
  getActiveCatalogVersion: () => 'catalog-test',
}));
vi.mock('@/platform/observability/telemetry.js', () => ({
  AGENT_VERSION: 'agent-test',
  PROMPT_VERSION: 'prompt-test',
  completeAiRun: mocks.completeAiRun,
  createAiRun: mocks.createAiRun,
  detectLanguage: () => 'en',
  emptyModelUsage: () => ({
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    calls: 0,
    estimatedCostMicrousd: 0,
  }),
  estimateModelUsageCost: mocks.estimateModelUsageCost,
  getOrCreateConversation: mocks.getOrCreateConversation,
  inferIntentFromTools: () => 'information',
  markInboundMessagesProcessed: mocks.markInbound,
  recordInboundMessages: mocks.recordInboundMessages,
  recordOutboundMessage: mocks.recordOutbound,
}));

import { processChannelMessages, streamReceptionistTurn } from './receptionist.service.js';

beforeEach(() => {
  mocks.stream.mockReset().mockResolvedValue({
    async *[Symbol.asyncIterator]() {
      /* no streamed messages needed */
    },
  });
  mocks.care.mockReset().mockResolvedValue({ ok: true, safetyLevel: 'routine' });
  mocks.getClinicIdentity.mockReset().mockResolvedValue({
    name: 'Naseem Jeddah Medical Center',
    timezone: 'Asia/Riyadh',
  });
  mocks.clearHistory.mockReset().mockResolvedValue({ cleared: false, patientName: null });
  mocks.getOrCreateIdentity.mockReset().mockResolvedValue({ id: 'identity-1' });
  mocks.getPrincipal.mockReset().mockResolvedValue({
    verified: true,
    patientPhone: '+966500000000',
    customerId: 'customer-1',
  });
  mocks.recordInboundMessages
    .mockReset()
    .mockImplementation(async (input) => input.providerMessageIds);
  mocks.getOrCreateConversation.mockReset().mockResolvedValue('conversation-1');
  mocks.createAiRun.mockReset().mockResolvedValue('run-1');
  mocks.completeAiRun.mockReset().mockResolvedValue(undefined);
  mocks.markInbound.mockReset().mockResolvedValue(undefined);
  mocks.recordOutbound.mockReset().mockResolvedValue(undefined);
  mocks.estimateModelUsageCost.mockReset().mockReturnValue(0);
});

describe('receptionist turn parity', () => {
  it('screens a database-only red-flag phrase before invoking the model', async () => {
    mocks.care.mockResolvedValue({
      ok: true,
      redFlagDetected: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      escalation: 'Call 997 now.',
    });

    const { initialMessages } = await streamReceptionistTurn({
      text: 'A sudden curtain came over my vision',
      threadId: 'db-red-flag-thread',
    });

    expect(mocks.care).toHaveBeenCalledWith({
      patientMessage: 'A sudden curtain came over my vision',
      language: 'en',
    });
    expect(initialMessages[0]?.content).toContain('[Deterministic Care Preflight]');
    expect(initialMessages[0]?.content).toContain('"redFlagDetected":true');
    expect(initialMessages.at(-1)?.content).toBe('A sudden curtain came over my vision');
  });

  it('uses the same agent and care-preflight pipeline for local and channel turns', async () => {
    await streamReceptionistTurn({ text: 'I have pain', threadId: 'local-thread' });
    await streamReceptionistTurn({
      text: 'I have pain',
      threadId: 'channel-thread',
      trustedContext: '[Trusted Channel Context]',
      configurable: { channel: 'website' },
    });

    expect(mocks.care).toHaveBeenCalledTimes(2);
    expect(mocks.stream).toHaveBeenCalledTimes(2);
    const [localState, localConfig] = mocks.stream.mock.calls[0];
    const [channelState, channelConfig] = mocks.stream.mock.calls[1];
    expect(localState.messages.at(-1)?.content).toBe('I have pain');
    expect(channelState.messages.at(-1)?.content).toBe('I have pain');
    expect(localConfig.configurable).toEqual(
      expect.objectContaining({
        thread_id: 'local-thread',
        currentUserText: 'I have pain',
        clinicName: 'Naseem Jeddah Medical Center',
        clinicTimeZone: 'Asia/Riyadh',
      })
    );
    expect(channelConfig.configurable).toEqual(
      expect.objectContaining({
        thread_id: 'channel-thread',
        currentUserText: 'I have pain',
        channel: 'website',
        clinicName: 'Naseem Jeddah Medical Center',
        clinicTimeZone: 'Asia/Riyadh',
      })
    );
  });

  it('delivers the finalized replacement when a raw draft shares its message ID', async () => {
    const rawDraft = new AIMessage('The consultation costs SAR 9999.');
    rawDraft.id = 'shared-message-id';
    const groundedFinal = new AIMessage(
      'I could not find an approved clinic price, so I cannot quote an amount yet.'
    );
    groundedFinal.id = 'shared-message-id';
    mocks.stream.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { messages: [rawDraft] };
        yield { messages: [groundedFinal] };
      },
    });
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'outbound-1' });

    const result = await processChannelMessages({
      channel: 'whatsapp',
      channelAccountId: 'account-1',
      externalUserId: 'external-1',
      providerMessageIds: ['inbound-1'],
      texts: ['How much is a consultation?'],
      verifiedByChannel: true,
      sendText,
    });

    expect(result.reply).toBe(groundedFinal.content);
    expect(sendText).toHaveBeenCalledWith('external-1', groundedFinal.content);
    expect(sendText).not.toHaveBeenCalledWith('external-1', rawDraft.content);
  });

  it('delivers and records a safe fallback when the agent produces no final reply', async () => {
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'fallback-1' });

    const result = await processChannelMessages({
      channel: 'whatsapp',
      channelAccountId: 'account-1',
      externalUserId: 'external-1',
      providerMessageIds: ['inbound-1'],
      texts: ['Do you provide teeth whitening?'],
      verifiedByChannel: true,
      sendText,
    });

    expect(result.reply).toContain('could not complete the reply');
    expect(sendText).toHaveBeenCalledWith('external-1', result.reply);
    expect(mocks.recordOutbound).toHaveBeenCalledWith(
      expect.objectContaining({
        providerMessageId: 'fallback-1',
        purpose: 'fallback',
        status: 'sent',
      })
    );
    expect(mocks.markInbound).toHaveBeenCalledWith('whatsapp', ['inbound-1'], 'processed');
    expect(mocks.completeAiRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'no_reply', errorCode: 'empty_agent_reply' })
    );
  });

  it('reuses one conversation for clarification, proposal, and later explicit confirmation', async () => {
    let turn = 0;
    mocks.stream.mockImplementation(async () => ({
      async *[Symbol.asyncIterator]() {
        turn += 1;
        yield {
          messages: [
            new AIMessage(
              turn === 1
                ? 'Which cleaning service do you mean?'
                : turn === 2
                  ? 'Your appointment proposal is ready. Please confirm in a new message.'
                  : 'The fixture appointment is confirmed.'
            ),
          ],
        };
      },
    }));
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'outbound' });
    const common = {
      channel: 'website' as const,
      channelAccountId: 'account-1',
      externalUserId: 'external-1',
      verifiedByChannel: false,
      sendText,
    };

    await processChannelMessages({
      ...common,
      providerMessageIds: ['inbound-1'],
      texts: ['I want cleaning'],
    });
    await processChannelMessages({
      ...common,
      providerMessageIds: ['inbound-2'],
      texts: ['Deep cleaning'],
    });
    await processChannelMessages({
      ...common,
      providerMessageIds: ['inbound-3'],
      texts: ['Yes, confirm it'],
    });

    expect(mocks.getOrCreateConversation).toHaveBeenCalledTimes(3);
    expect(mocks.clearHistory).toHaveBeenNthCalledWith(1, 'conversation-1', 24, 'customer-1');
    expect(mocks.clearHistory).toHaveBeenNthCalledWith(2, 'conversation-1', 24, 'customer-1');
    expect(mocks.clearHistory).toHaveBeenNthCalledWith(3, 'conversation-1', 24, 'customer-1');
    expect(mocks.stream.mock.calls[0]?.[1].configurable.thread_id).toBe('conversation-1');
    expect(mocks.stream.mock.calls[1]?.[1].configurable.thread_id).toBe('conversation-1');
    expect(mocks.stream.mock.calls[2]?.[1].configurable.thread_id).toBe('conversation-1');
    expect(mocks.stream.mock.calls[0]?.[1].configurable.openaiSafetyIdentifier).toMatch(
      /^[a-f0-9]{64}$/u
    );
    expect(mocks.stream.mock.calls[1]?.[1].configurable.openaiSafetyIdentifier).toBe(
      mocks.stream.mock.calls[0]?.[1].configurable.openaiSafetyIdentifier
    );
    expect(mocks.stream.mock.calls[2]?.[1].configurable.openaiSafetyIdentifier).toBe(
      mocks.stream.mock.calls[0]?.[1].configurable.openaiSafetyIdentifier
    );
  });
});

describe('the agent loop is bounded and hands off when it is not', () => {
  const channelInput = {
    channel: 'whatsapp' as const,
    channelAccountId: 'default',
    externalUserId: '+966500000000',
    providerMessageIds: ['msg-1'],
    texts: ['Book me with Dr. Lina'],
    verifiedByChannel: true,
    sendText: vi.fn(),
  };

  beforeEach(() => {
    channelInput.sendText.mockReset().mockResolvedValue({ providerMessageId: 'out-1' });
  });

  it('passes a recursion limit so a stuck loop cannot burn tokens', async () => {
    await streamReceptionistTurn({ text: 'I have pain', threadId: 'limit-thread' });

    const [, config] = mocks.stream.mock.calls.at(-1) ?? [];
    expect(config?.recursionLimit).toBe(8);
  });

  it('replies with a human handoff instead of a raw recursion failure', async () => {
    mocks.stream.mockReset().mockImplementation(async () => {
      throw new GraphRecursionError('Recursion limit of 8 reached');
    });

    const result = await processChannelMessages(channelInput);

    expect(result).toEqual({
      reply: expect.stringContaining('reception team'),
      duplicate: false,
      conversationId: 'conversation-1',
    });
    expect(channelInput.sendText).toHaveBeenCalledWith(
      '+966500000000',
      expect.stringContaining('reception team')
    );
  });

  it('closes the run as needing a human rather than leaving it open', async () => {
    mocks.stream.mockReset().mockImplementation(async () => {
      throw new GraphRecursionError('Recursion limit of 8 reached');
    });

    await processChannelMessages(channelInput);

    expect(mocks.completeAiRun).toHaveBeenCalledWith(
      expect.objectContaining({
        aiRunId: 'run-1',
        conversationId: 'conversation-1',
        status: 'failed',
        resolution: 'needs_human',
        errorCode: 'agent_recursion_limit',
      })
    );
    expect(mocks.markInbound).toHaveBeenCalledWith('whatsapp', ['msg-1'], 'processed');
    expect(mocks.recordOutbound).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'fallback', status: 'sent' })
    );
  });

  it('does not swallow unrelated failures into a handoff', async () => {
    mocks.stream.mockReset().mockImplementation(async () => {
      throw new Error('database connection lost');
    });

    await expect(processChannelMessages(channelInput)).rejects.toThrow(
      'database connection lost'
    );
    expect(channelInput.sendText).not.toHaveBeenCalled();
  });
});
