import { MemorySaver } from '@langchain/langgraph';
import { describe, expect, it, vi } from 'vitest';
import { createReceptionistAgent, MODEL_NAME } from './graph.js';

const mocks = vi.hoisted(() => {
  const productionBindTools = vi.fn().mockReturnValue({ invoke: vi.fn() });
  return {
    productionBindTools,
    initChatModel: vi.fn().mockResolvedValue({ bindTools: productionBindTools }),
  };
});
vi.mock('langchain/chat_models/universal', () => ({
  initChatModel: mocks.initChatModel,
}));

describe('dependency-injected receptionist agent factory', () => {
  it('keeps production on GPT-5.6 Terra and strict tool schemas', async () => {
    expect(MODEL_NAME).toBe('gpt-5.6-terra');
    expect(mocks.initChatModel).toHaveBeenCalledWith(
      'gpt-5.6-terra',
      expect.objectContaining({
        modelProvider: 'openai',
        useResponsesApi: true,
        reasoning: { effort: 'low' },
        verbosity: 'low',
      })
    );

    const bindTools = vi.fn().mockReturnValue({ invoke: vi.fn() });
    const compiled = await createReceptionistAgent({
      model: { bindTools } as never,
      tools: [],
      saver: new MemorySaver(),
      systemPrompt: () => 'Test receptionist.',
      clinicTime: () => 'Fixed clinic time',
    });

    expect(compiled).toBeDefined();
    expect(bindTools).toHaveBeenCalledTimes(9);
    for (const call of bindTools.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ strict: true }));
    }
  });
});
