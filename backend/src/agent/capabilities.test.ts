import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/database/vector-store.js', () => ({
  vectorStore: { maxMarginalRelevanceSearch: vi.fn() },
}));

import { agentTools } from './capabilities.js';

describe('lean receptionist graph', () => {
  it('binds unique structured tools', () => {
    const names = agentTools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('resolve_service');
    expect(names).toContain('check_availability');
    expect(names).toContain('book_appointment');
  });

  it('uses one GPT-5.4-mini model and no responder model', () => {
    const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
    expect(graph).toContain("MODEL_NAME = 'gpt-5.4-mini'");
    expect(graph).toContain('useResponsesApi: true');
    expect(graph).not.toMatch(/ChatGoogleGenerativeAI|responderModel|responderNode/);
    expect(graph.match(/initChatModel\(/g)).toHaveLength(1);
  });
});
