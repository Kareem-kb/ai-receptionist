import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/database/vector-store.js', () => ({
  vectorStore: { maxMarginalRelevanceSearch: vi.fn() },
}));

import { agentTools } from './capabilities.js';
import { getAgentSystemPrompt } from './prompts.js';

describe('lean receptionist graph', () => {
  it('binds unique structured tools', () => {
    const names = agentTools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([
      'get_care_guidance',
      'resolve_service',
      'find_qualified_doctors',
      'get_clinic_operations',
      'search_clinic_knowledge_base',
      'check_availability',
      'get_patient_bookings',
      'start_phone_verification',
      'confirm_phone_verification',
      'propose_appointment_action',
      'book_appointment',
      'cancel_appointment',
      'reschedule_appointment',
    ]);
  });

  it('makes every registered tool and its capability visible to the model', () => {
    const prompt = getAgentSystemPrompt();
    for (const tool of agentTools) {
      expect(tool.description.trim().length, tool.name).toBeGreaterThan(30);
      expect(prompt, tool.name).toContain(tool.name);
    }
  });

  it('uses one GPT-5.4-mini model and no responder model', () => {
    const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
    expect(graph).toContain("MODEL_NAME = 'gpt-5.4-mini'");
    expect(graph).toContain('useResponsesApi: true');
    expect(graph).toContain('model.bindTools(agentTools)');
    expect(graph).toContain('new ToolNode(agentTools)');
    expect(graph).not.toMatch(/ChatGoogleGenerativeAI|responderModel|responderNode/);
    expect(graph.match(/initChatModel\(/g)).toHaveLength(1);
  });
});
