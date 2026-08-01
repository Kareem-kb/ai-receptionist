import { describe, expect, it, vi } from 'vitest';
import { executeReceptionistTool, normalizeToolResult, toolFailure } from './tool-result.js';

describe('shared receptionist tool result contract', () => {
  it('normalizes legacy domain success into the canonical envelope', () => {
    expect(normalizeToolResult({ ok: true, status: 'available', choices: [1, 2] })).toEqual({
      ok: true,
      status: 'available',
      data: { choices: [1, 2] },
    });
  });

  it('uses stable safe failures', () => {
    expect(toolFailure('service_required')).toEqual({
      ok: false,
      status: 'service_required',
      error: {
        code: 'service_required',
        message: 'An approved service must be selected first.',
        retryable: false,
      },
    });
  });

  it('logs only the exception type and never returns a raw provider error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = JSON.parse(
      await executeReceptionistTool('resolve_service', async () => {
        throw new Error('postgres://admin:secret@database/private');
      })
    );

    expect(result).toEqual({
      ok: false,
      status: 'tool_unavailable',
      error: {
        code: 'tool_unavailable',
        message: 'The requested operation is temporarily unavailable.',
        retryable: true,
      },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(log).toHaveBeenCalledWith('[ReceptionistTool:resolve_service] execution failed', {
      errorType: 'Error',
    });
    log.mockRestore();
  });
});
