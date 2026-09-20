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
      'list_active_promotions',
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

  it('keeps tool-specific invocation guidance in concise tool descriptions', () => {
    const prompt = getAgentSystemPrompt();
    for (const tool of agentTools) {
      expect(tool.description.trim().length, tool.name).toBeGreaterThan(30);
    }
    expect(prompt).toContain('Authoritative tool results');
    expect(prompt).not.toContain('start_phone_verification:');
  });

  it('defines grounded patient-facing response and fallback rules', () => {
    const prompt = getAgentSystemPrompt();
    expect(prompt).toContain('Present choices as numbered lines');
    expect(prompt).toContain(
      'In an Arabic reply, never copy an ordinary English catalog title or description'
    );
    expect(prompt).toContain('If resolve_service finds no match');
    expect(prompt).toContain(
      'Never answer a service, procedure, package, promotion, insurance, or price question from memory'
    );
    expect(prompt).toContain('Use list_active_promotions for a broad question');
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

  it('uses one GPT-5.6 Terra model and no responder model', () => {
    const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
    expect(graph).toContain("MODEL_NAME = 'gpt-5.6-terra'");
    expect(graph).toContain('useResponsesApi: true');
    expect(graph).toContain('bindTools(tools');
    expect(graph).toContain("tool_choice: 'list_services'");
    expect(graph).toContain("tool_choice: 'list_active_promotions'");
    expect(graph).toContain('shouldForceServiceDiscovery(state.messages)');
    expect(graph).toContain("tool_choice: 'none'");
    expect(graph).toContain('hasServiceDiscoveryResult(state.messages)');
    expect(graph).toContain('new ToolNode(tools');
    expect(graph).not.toMatch(/ChatGoogleGenerativeAI|responderModel|responderNode/);
    expect(graph.match(/initChatModel\(/g)).toHaveLength(1);
  });
});
