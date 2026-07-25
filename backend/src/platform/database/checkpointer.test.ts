import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearThreadHistoryIfExpired, checkpointer } from '@/platform/database/checkpointer.js';
import { pool } from '@/platform/database/pool.js';

// Mock the database pool and the checkpointer dependencies
vi.mock('@/platform/database/pool.js', () => ({
  pool: {
    query: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
}));

vi.mock('@langchain/langgraph-checkpoint-postgres', () => {
  return {
    PostgresSaver: class {
      setup = vi.fn<() => Promise<void>>();
      getTuple = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    },
  };
});

describe('Checkpointer History Expiry Logic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.IDENTITY_HMAC_SECRET = 'test-identity-hmac-secret-32-characters';
  });

  it('should return cleared=true and patientName when session is new or already cleared', async () => {
    // Mock getTuple to return null (meaning no existing session)
    vi.mocked(checkpointer.getTuple).mockResolvedValueOnce(undefined);
    
    // Mock the DB returning a patient's name from a past appointment
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ customer_name_snapshot: 'John Doe' }],
    } as never);

    const result = await clearThreadHistoryIfExpired('conversation-id', 24, '1234567890');

    expect(result.cleared).toBe(true);
    expect(result.patientName).toBe('John Doe');
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM scheduling.bookings'),
      [expect.any(String)]
    );
  });

  it('should return cleared=false when session is active and under the maxHours limit', async () => {
    // Mock getTuple to return a recent checkpoint
    const recentDate = new Date();
    vi.mocked(checkpointer.getTuple).mockResolvedValueOnce({
      checkpoint: { ts: recentDate.toISOString() },
    } as never);

    const result = await clearThreadHistoryIfExpired('1234567890', 24);

    expect(result.cleared).toBe(false);
    expect(result.patientName).toBeUndefined();
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('should clear history and fetch patient name if the session is older than maxHours', async () => {
    // Mock getTuple to return an old checkpoint (48 hours ago)
    const oldDate = new Date();
    oldDate.setHours(oldDate.getHours() - 48);
    
    vi.mocked(checkpointer.getTuple).mockResolvedValueOnce({
      checkpoint: { ts: oldDate.toISOString() },
    } as never);

    // Mock the DB returning a patient's name
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ customer_name_snapshot: 'Jane Smith' }],
    } as never);

    const result = await clearThreadHistoryIfExpired('1234567890', 24, '1234567890');

    expect(result.cleared).toBe(true);
    expect(result.patientName).toBe('Jane Smith');
    
    // It should have called query 4 times: 3 DELETEs and 1 SELECT
    expect(pool.query).toHaveBeenCalledTimes(4);
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM checkpoint_writes'), ['1234567890']);
  });
});
