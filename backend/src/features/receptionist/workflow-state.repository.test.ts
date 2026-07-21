import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query },
}));

const config = {
  configurable: {
    thread_id: 'conversation-1',
    channelIdentityId: 'identity-1',
  },
};

describe('receptionist workflow state writes', () => {
  beforeEach(() => {
    vi.resetModules();
    database.query.mockReset();
    database.query.mockResolvedValue({ rows: [] });
  });

  it('distinguishes omitted values from explicit empty and null clears', async () => {
    database.query
      .mockResolvedValueOnce({ rows: [{ table_name: 'private.receptionist_workflows' }] })
      .mockResolvedValue({ rows: [] });
    const { saveWorkflowState } = await import('./workflow-state.repository.js');

    await saveWorkflowState(config, {
      eligibleDoctorIds: [],
      selectedSlot: null,
      pendingActionId: null,
    });

    const [, values] = database.query.mock.calls[1] as [string, unknown[]];
    expect(values.slice(6)).toEqual([false, true, true, true]);
    expect(values.slice(2, 6)).toEqual([null, [], null, null]);
  });

  it('leaves previously persisted fields untouched when they are omitted', async () => {
    database.query
      .mockResolvedValueOnce({ rows: [{ table_name: 'private.receptionist_workflows' }] })
      .mockResolvedValue({ rows: [] });
    const { saveWorkflowState } = await import('./workflow-state.repository.js');

    await saveWorkflowState(config, { selectedServiceId: 'service-1' });

    const [sql, values] = database.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain('CASE WHEN $7');
    expect(sql).toContain('CASE WHEN $10');
    expect(values.slice(6)).toEqual([true, false, false, false]);
  });
});
