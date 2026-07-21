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
      'resolve_service',
      'list_services',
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

  it('defines grounded patient-facing response and fallback rules', () => {
    const prompt = getAgentSystemPrompt();
    expect(prompt).toContain('Present choices as numbered lines');
    expect(prompt).toContain('If resolve_service finds no match');
    expect(prompt).toContain(
      'Never answer a service, procedure, package, offer, insurance, or price question from memory'
    );
    expect(prompt).toContain(
      'Never claim that an action succeeded unless the corresponding tool explicitly returned success'
    );
    expect(prompt).toContain('A symptom such as pain is not a named service or procedure');
    expect(prompt).toContain('Do not mention or propose an X-ray');
    expect(prompt).toContain('When a patient gives only a vague symptom');
    expect(prompt).toContain('For nonspecific dental or mouth pain');
    expect(prompt).toContain('generate visitReason yourself');
    expect(prompt).toContain('never ask the patient what to write as the reason');
    expect(prompt).toContain('Never infer a diagnosis');
    expect(prompt).not.toContain('Three options may use one flat hyphen list');
  });

  it('uses one GPT-5.4-mini model and no responder model', () => {
    const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
    expect(graph).toContain("MODEL_NAME = 'gpt-5.4-mini'");
    expect(graph).toContain('useResponsesApi: true');
    expect(graph).toContain('model.bindTools(agentTools)');
    expect(graph).toContain("tool_choice: 'list_services'");
    expect(graph).toContain('shouldForceServiceDiscovery(state.messages)');
    expect(graph).toContain("tool_choice: 'none'");
    expect(graph).toContain('hasServiceDiscoveryResult(state.messages)');
    expect(graph).toContain('new ToolNode(agentTools)');
    expect(graph).not.toMatch(/ChatGoogleGenerativeAI|responderModel|responderNode/);
    expect(graph.match(/initChatModel\(/g)).toHaveLength(1);
  });
});
