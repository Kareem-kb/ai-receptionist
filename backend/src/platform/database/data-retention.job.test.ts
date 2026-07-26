import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  deleteThread: vi.fn(),
  schedule: vi.fn(),
}));
vi.mock('./pool.js', () => ({ pool: { connect: mocks.connect } }));
vi.mock('./checkpointer.js', () => ({
  checkpointer: { deleteThread: mocks.deleteThread },
}));
vi.mock('node-cron', () => ({
  default: { schedule: mocks.schedule },
}));

import { cleanupExpiredOperationalData } from './data-retention.job.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('checkpoint data retention', () => {
  it('uses the checkpointer transactional delete API for every expired thread', async () => {
    const client = {
      query: vi
        .fn()
        .mockImplementation(async (sql: string) =>
          sql.includes('FROM public.checkpoints')
            ? { rows: [{ thread_id: 'thread-1' }, { thread_id: 'thread-2' }] }
            : { rows: [] }
        ),
      release: vi.fn(),
    };
    mocks.connect.mockResolvedValueOnce(client);
    mocks.deleteThread.mockResolvedValue(undefined);

    await cleanupExpiredOperationalData();

    expect(mocks.deleteThread).toHaveBeenNthCalledWith(1, 'thread-1');
    expect(mocks.deleteThread).toHaveBeenNthCalledWith(2, 'thread-2');
    const sql = client.query.mock.calls.map((call) => String(call[0])).join('\n');
    expect(sql).not.toContain('DELETE FROM public.checkpoint_writes');
    expect(sql).not.toContain('DELETE FROM public.checkpoint_blobs');
    expect(client.release).toHaveBeenCalledOnce();
  });
});
