import { MemorySaver } from '@langchain/langgraph';
import { describe, expect, it, vi } from 'vitest';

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
import { createReceptionistAgent, MODEL_NAME } from './graph.js';

describe('dependency-injected receptionist agent factory', () => {
  it('keeps production on GPT-5.4-mini and strict tool schemas', async () => {
    expect(MODEL_NAME).toBe('gpt-5.4-mini');
    expect(mocks.initChatModel).toHaveBeenCalledWith(
      'gpt-5.4-mini',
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
    expect(bindTools).toHaveBeenCalledTimes(5);
    for (const call of bindTools.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ strict: true }));
    }
  });
});
