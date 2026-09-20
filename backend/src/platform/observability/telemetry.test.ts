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

  it('flushes model usage and all tool events in one run update', async () => {
    database.query.mockResolvedValue({ rows: [], rowCount: 1 });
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

    expect(database.query).toHaveBeenCalledTimes(2);
    expect(database.query.mock.calls[0]?.[0]).toContain('tool_calls = $7::jsonb');
    expect(JSON.parse(database.query.mock.calls[0]?.[1]?.[6])).toHaveLength(2);
    expect(database.query.mock.calls[1]?.[0]).toContain("status = 'open'");
    expect(database.query.mock.calls[1]?.[0]).toContain('closed_at = NULL');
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
        receivedAt: new Date('2026-07-26T00:00:00.000Z'),
      })
    ).resolves.toEqual(['message-1', 'message-3']);
    expect(database.query).toHaveBeenCalledTimes(1);
    expect(database.query.mock.calls[0]?.[0]).toContain('unnest($4::text[])');
    expect(database.query.mock.calls[0]?.[0]).toContain('ON CONFLICT');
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
