import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: {
    query: database.query,
    connect: vi.fn(async () => ({
      query: database.clientQuery,
      release: database.release,
    })),
  },
}));

vi.mock('@/features/identity/identity-crypto.js', () => ({
  decryptExternalId: vi.fn(() => '+966500000000'),
}));

import {
  claimHandoff,
  closeInactiveHandoffs,
  closeUnclaimedHandoffs,
  deleteExpiredClosedHandoffs,
  listQueuedHandoffs,
  releaseHandoff,
  sendAgentMessage,
} from './handoff.service.js';

beforeEach(() => {
  database.query.mockReset();
  database.clientQuery.mockReset();
  database.release.mockReset();
});

describe('handoff claiming', () => {
  it('claims a queued chat and attributes the actor for the audit trail', async () => {
    database.clientQuery.mockResolvedValue({ rowCount: 1, rows: [] });

    await expect(claimHandoff('handoff-1', 'person-1')).resolves.toBe(true);

    expect(database.clientQuery).toHaveBeenCalledWith(
      `SELECT set_config('app.actor_person_id', $1, true)`,
      ['person-1']
    );
    const updateCall = database.clientQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes("status = 'queued'")
    );
    expect(updateCall).toBeTruthy();
  });

  it('reports false when the chat was claimed by someone else first', async () => {
    database.clientQuery.mockResolvedValue({ rowCount: 0, rows: [] });

    await expect(claimHandoff('handoff-1', 'person-2')).resolves.toBe(false);
  });

  it('releases a chat only for its assignee', async () => {
    database.clientQuery.mockResolvedValue({ rowCount: 1, rows: [] });

    await expect(releaseHandoff('handoff-1', 'person-1')).resolves.toBe(true);

    const updateCall = database.clientQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('assigned_person_id = $2')
    );
    expect(updateCall).toBeTruthy();
  });
});

describe('agent replies', () => {
  const handoffRow = {
    id: 'handoff-1',
    conversation_id: 'conversation-1',
    customer_id: 'customer-1',
    channel: 'whatsapp',
  };

  it('sends through the injected adapter and records the reply', async () => {
    database.query
      .mockResolvedValueOnce({ rowCount: 1, rows: [handoffRow] })
      .mockResolvedValueOnce({ rows: [{ whatsapp_id_ciphertext: 'cipher' }] });
    database.clientQuery.mockResolvedValue({ rowCount: 1, rows: [{ id: 'message-1' }] });
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'out-1' });

    const result = await sendAgentMessage({
      handoffId: 'handoff-1',
      personId: 'person-1',
      text: '  Hello, how can I help?  ',
      sendText,
    });

    expect(result).toEqual({ messageId: 'message-1', providerMessageId: 'out-1' });
    expect(sendText).toHaveBeenCalledWith('+966500000000', 'Hello, how can I help?');
    const insertCall = database.clientQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('human_agent_reply')
    );
    expect(insertCall).toBeTruthy();
  });

  it('rejects a chat that is no longer assigned to the caller', async () => {
    database.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const sendText = vi.fn();

    await expect(
      sendAgentMessage({ handoffId: 'handoff-1', personId: 'person-2', text: 'Hi', sendText })
    ).rejects.toThrow('no longer assigned');
    expect(sendText).not.toHaveBeenCalled();
  });

  it('records a failed delivery and reports a retryable error', async () => {
    database.query
      .mockResolvedValueOnce({ rowCount: 1, rows: [handoffRow] })
      .mockResolvedValueOnce({ rows: [{ whatsapp_id_ciphertext: 'cipher' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-failed' }] });
    const sendText = vi.fn().mockRejectedValue(new Error('meta down'));

    await expect(
      sendAgentMessage({ handoffId: 'handoff-1', personId: 'person-1', text: 'Hi', sendText })
    ).rejects.toThrow('could not be delivered');

    const failedCall = database.query.mock.calls.at(-1);
    const failedInsert = failedCall?.[0] as string;
    const failedParams = failedCall?.[1] as unknown[];
    expect(failedInsert).toContain("'failed'");
    expect(failedParams[2]).toBe('provider_send_failed');
  });
});

describe('timeout sweeps', () => {
  it('closes inactive chats and sends the resume notice in the chat language', async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'handoff-1',
            conversation_id: 'conversation-1',
            customer_id: 'customer-1',
            channel: 'whatsapp',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ customer_language: 'ar' }] })
      .mockResolvedValueOnce({ rows: [{ whatsapp_id_ciphertext: 'cipher' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'notice-1' }] });
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'notice-out-1' });

    await expect(closeInactiveHandoffs(30, sendText)).resolves.toBe(1);

    expect(sendText).toHaveBeenCalledWith(
      '+966500000000',
      expect.stringContaining('ابتعد أحد أعضاء فريقنا')
    );
  });

  it('closes unclaimed chats with the clinic phone in the notice', async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'handoff-2',
            conversation_id: 'conversation-2',
            customer_id: 'customer-2',
            channel: 'whatsapp',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ customer_language: 'en' }] })
      .mockResolvedValueOnce({ rows: [{ phone: '+966122222222' }] })
      .mockResolvedValueOnce({ rows: [{ whatsapp_id_ciphertext: 'cipher' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'notice-2' }] });
    const sendText = vi.fn().mockResolvedValue({ providerMessageId: 'notice-out-2' });

    await expect(closeUnclaimedHandoffs(15, sendText)).resolves.toBe(1);

    expect(sendText).toHaveBeenCalledWith(
      '+966500000000',
      expect.stringContaining('+966122222222')
    );
  });

  it('deletes expired closed handoffs and reports the count', async () => {
    database.query.mockResolvedValueOnce({ rowCount: 2, rows: [{ id: 'h1' }, { id: 'h2' }] });

    await expect(deleteExpiredClosedHandoffs()).resolves.toBe(2);
  });
});

describe('queue listing', () => {
  it('maps database rows to dashboard summaries', async () => {
    database.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'handoff-1',
          conversation_id: 'conversation-1',
          channel: 'whatsapp',
          status: 'queued',
          created_at: new Date('2026-01-01T00:00:00Z'),
          last_activity_at: new Date('2026-01-01T00:05:00Z'),
          display_name: 'Sara',
          assignee_name: null,
          last_message_text: 'I want to talk to a human',
          last_message_at: new Date('2026-01-01T00:04:00Z'),
        },
      ],
    });

    const queue = await listQueuedHandoffs();

    expect(queue[0]).toEqual(
      expect.objectContaining({
        id: 'handoff-1',
        customerName: 'Sara',
        lastMessageText: 'I want to talk to a human',
        createdAt: '2026-01-01T00:00:00.000Z',
      })
    );
  });
});
