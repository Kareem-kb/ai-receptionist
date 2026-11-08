import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
}));
vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query, connect: database.connect },
}));

import {
  completeAiRun,
  estimateModelUsageCost,
  getOrCreateConversation,
  recordInboundMessages,
} from './telemetry.js';

beforeEach(() => {
  database.query.mockReset();
  database.connect.mockReset();
});

describe('buffered AI-run telemetry', () => {
  it('uses current GPT-5.6 Terra standard and cached-input rates', () => {
    expect(
      estimateModelUsageCost({
        model: 'gpt-5.6-terra',
        inputTokens: 1_000_000,
        cachedInputTokens: 500_000,
        outputTokens: 1_000_000,
      })
    ).toBe(13_100_000);
  });

  it('uses Gemini 3.8 Flash Developer API intro rates', () => {
    expect(
      estimateModelUsageCost({
        model: 'gemini-3.8-flash',
        inputTokens: 1_000_000,
        cachedInputTokens: 0,
        outputTokens: 1_000_000,
      })
    ).toBe(2_250_000);
  });

  it('flushes model usage and all tool events in one run update', async () => {
    // completeAiRun writes the run row and the conversation row in one
    // transaction, so the assertions follow the checked-out client.
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    };
    database.connect.mockResolvedValue(client);
    await completeAiRun({
      aiRunId: 'run-1',
      conversationId: 'conversation-1',
      status: 'succeeded',
      intent: 'booking',
      resolution: 'completed',
      language: 'en',
      modelName: 'gpt-5.6-terra',
      usage: {
        inputTokens: 100,
        cachedInputTokens: 80,
        outputTokens: 20,
        calls: 1,
        estimatedCostMicrousd: 105,
      },
      toolEvents: [
        {
          event: 'started',
          toolName: 'check_availability',
          ordinal: 0,
          at: '2026-07-26T00:00:00.000Z',
        },
        {
          event: 'completed',
          toolName: 'check_availability',
          failed: false,
          at: '2026-07-26T00:00:01.000Z',
        },
      ],
    });

    // BEGIN + run update + conversation update + COMMIT.
    expect(client.query).toHaveBeenCalledTimes(4);
    expect(client.query.mock.calls[0]?.[0]).toBe('BEGIN');
    expect(client.query.mock.calls[1]?.[0]).toContain('tool_calls = $7::jsonb');
    expect(JSON.parse(client.query.mock.calls[1]?.[1]?.[6])).toHaveLength(2);
    expect(client.query.mock.calls[2]?.[0]).toContain("ELSE 'open' END");
    expect(client.query.mock.calls[2]?.[0]).toContain('ELSE NULL END');
    expect(client.query.mock.calls[3]?.[0]).toBe('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });

  it('rolls back and releases when the conversation update fails', async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 1 })
        .mockRejectedValueOnce(new Error('conversation write failed'))
        // Default for BEGIN and for the ROLLBACK issued afterwards.
        .mockResolvedValue({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    };
    database.connect.mockResolvedValue(client);

    await expect(
      completeAiRun({
        aiRunId: 'run-1',
        conversationId: 'conversation-1',
        status: 'succeeded',
        intent: 'booking',
        resolution: 'completed',
        language: 'en',
        usage: {
          inputTokens: 1,
          cachedInputTokens: 0,
          outputTokens: 1,
          calls: 1,
          estimatedCostMicrousd: 1,
        },
      })
    ).rejects.toThrow('conversation write failed');
    // BEGIN, run update (rejects), then ROLLBACK.
    expect(client.query.mock.calls[2]?.[0]).toBe('ROLLBACK');
    expect(client.query.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });

  it('does not reopen a conversation when the turn failed', async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    };
    database.connect.mockResolvedValue(client);

    await completeAiRun({
      aiRunId: 'run-1',
      conversationId: 'conversation-1',
      status: 'failed',
      intent: 'booking',
      resolution: 'failed',
      language: 'en',
      usage: {
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
        calls: 1,
        estimatedCostMicrousd: 1,
      },
    });

    const conversationSql = String(client.query.mock.calls[2]?.[0]);
    // A failed turn must not flip a resolved/expired conversation back to open,
    // which would hand the next message that conversation's checkpoint thread.
    expect(conversationSql).toContain(
      "status = CASE WHEN $5 = 'failed' THEN status ELSE 'open' END"
    );
    expect(conversationSql).toContain(
      "closed_at = CASE WHEN $5 = 'failed' THEN closed_at ELSE NULL END"
    );
  });

  it('batches inbound deduplication into one set-based insert', async () => {
    database.query.mockResolvedValueOnce({
      rows: [{ provider_message_id: 'message-1' }, { provider_message_id: 'message-3' }],
      rowCount: 2,
    });

    await expect(
      recordInboundMessages({
        conversationId: 'conversation-1',
        channelIdentityId: 'identity-1',
        channel: 'whatsapp',
        providerMessageIds: ['message-1', 'message-2', 'message-3'],
        texts: ['hello', 'there'],
        receivedAt: new Date('2026-07-26T00:00:00.000Z'),
      })
    ).resolves.toEqual(['message-1', 'message-3']);
    expect(database.query).toHaveBeenCalledTimes(1);
    expect(database.query.mock.calls[0]?.[0]).toContain('unnest($4::text[], $5::text[])');
    expect(database.query.mock.calls[0]?.[0]).toContain('content_text');
    expect(database.query.mock.calls[0]?.[0]).toContain('ON CONFLICT');
    // A missing text becomes an empty string instead of failing the batch.
    expect(database.query.mock.calls[0]?.[1]?.[4]).toEqual(['hello', 'there', '']);
  });

  it('reuses an active conversation even after a previous turn was resolved', async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ id: 'conversation-1' }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] }),
      release: vi.fn(),
    };
    database.connect.mockResolvedValueOnce(client);

    await expect(getOrCreateConversation('customer-1', 'website')).resolves.toBe('conversation-1');
    const sql = client.query.mock.calls.map((call) => String(call[0])).join('\n');
    expect(sql).toContain("status = 'open'");
    expect(sql).toContain("interval '24 hours'");
    expect(sql).not.toContain('INSERT INTO engagement.conversations');
    expect(client.release).toHaveBeenCalledOnce();
  });
});
