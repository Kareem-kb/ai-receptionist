import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stream: vi.fn(),
  care: vi.fn(),
}));

vi.mock('./agent/graph.js', () => ({ agent: { stream: mocks.stream } }));
vi.mock('@/features/catalog/care-guidance.service.js', () => ({
  needsCarePreflight: () => true,
  getCareGuidance: mocks.care,
}));

import { streamReceptionistTurn } from './receptionist.service.js';

beforeEach(() => {
  mocks.stream.mockReset().mockResolvedValue({
    async *[Symbol.asyncIterator]() { /* no streamed messages needed */ },
  });
  mocks.care.mockReset().mockResolvedValue({ ok: true, safetyLevel: 'routine' });
});

describe('receptionist turn parity', () => {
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
    expect(localConfig.configurable).toEqual(expect.objectContaining({
      thread_id: 'local-thread',
      currentUserText: 'I have pain',
    }));
    expect(channelConfig.configurable).toEqual(expect.objectContaining({
      thread_id: 'channel-thread',
      currentUserText: 'I have pain',
      channel: 'website',
    }));
  });
});
