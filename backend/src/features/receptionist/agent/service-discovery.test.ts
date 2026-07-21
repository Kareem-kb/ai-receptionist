import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { hasServiceDiscoveryResult, shouldForceServiceDiscovery } from './service-discovery.js';

describe('deterministic service discovery routing', () => {
  it.each([
    'What services do you offer?',
    'Which departments are available?',
    'List your clinics',
    'ما هي الخدمات المتاحة؟',
    'وش العيادات عندكم؟',
  ])('forces broad catalog discovery: %s', (message) => {
    expect(shouldForceServiceDiscovery([new HumanMessage(message)])).toBe(true);
  });

  it('stops forcing after list_services returns for the current turn', () => {
    const messages = [
      new HumanMessage('What services do you offer?'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'services', name: 'list_services', args: { language: 'en' } }],
      }),
      new ToolMessage({
        content: '{"ok":true,"departments":[]}',
        name: 'list_services',
        tool_call_id: 'services',
      }),
    ];

    expect(hasServiceDiscoveryResult(messages)).toBe(true);
    expect(shouldForceServiceDiscovery(messages)).toBe(false);
  });

  it('does not force a named service question', () => {
    expect(shouldForceServiceDiscovery([new HumanMessage('Do you offer dental cleaning?')])).toBe(
      false
    );
  });
});
