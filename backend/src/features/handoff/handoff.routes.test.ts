import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listQueued: vi.fn(),
  listAssigned: vi.fn(),
  getHandoff: vi.fn(),
  listTranscript: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  send: vi.fn(),
  close: vi.fn(),
  closedNotice: vi.fn(),
  sendWhatsApp: vi.fn(),
}));

vi.mock('@/platform/auth/auth.middleware.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/platform/auth/auth.middleware.js')>();
  return {
    ...original,
    requireAuth: (_req: express.Request, _res: express.Response, next: express.NextFunction) => {
      next();
    },
    authenticatedPerson: vi.fn(),
    authenticatedRole: () => 'owner',
  };
});

vi.mock('./handoff.service.js', () => ({
  claimHandoff: mocks.claim,
  closeHandoffByAgent: mocks.close,
  getHandoff: mocks.getHandoff,
  listAssignedHandoffs: mocks.listAssigned,
  listQueuedHandoffs: mocks.listQueued,
  listTranscript: mocks.listTranscript,
  releaseHandoff: mocks.release,
  sendAgentMessage: mocks.send,
  sendHandoffClosedNotice: mocks.closedNotice,
}));

vi.mock('@/features/messaging/channels/whatsapp.js', () => ({
  sendWhatsAppMessage: mocks.sendWhatsApp,
}));

import { authenticatedPerson } from '@/platform/auth/auth.middleware.js';
import { handoffRouter } from './handoff.routes.js';

const app = express();
app.use(express.json());
app.use('/api/dashboard', handoffRouter);

const dashboardPerson = {
  id: 'person-1',
  authUserId: 'auth-user-1',
  personType: 'administrator' as const,
  dashboardRole: 'owner' as const,
  displayName: 'Clinic Admin',
};

beforeEach(() => {
  vi.mocked(authenticatedPerson).mockReset().mockReturnValue(dashboardPerson);
  mocks.listQueued.mockReset().mockResolvedValue([]);
  mocks.listAssigned.mockReset().mockResolvedValue([]);
  mocks.getHandoff.mockReset().mockResolvedValue(undefined);
  mocks.listTranscript.mockReset().mockResolvedValue([]);
  mocks.claim.mockReset().mockResolvedValue(true);
  mocks.release.mockReset().mockResolvedValue(true);
  mocks.send.mockReset().mockResolvedValue({ messageId: 'message-1' });
  mocks.close.mockReset().mockResolvedValue({
    conversationId: 'conversation-1',
    customerId: 'customer-1',
    channel: 'whatsapp',
  });
  mocks.closedNotice.mockReset().mockResolvedValue(undefined);
  mocks.sendWhatsApp.mockReset().mockResolvedValue({ providerMessageId: 'out-1' });
});

describe('handoff dashboard routes', () => {
  it('returns the queue and my chats in one poll', async () => {
    mocks.listQueued.mockResolvedValue([{ id: 'handoff-1', status: 'queued' }]);
    mocks.listAssigned.mockResolvedValue([{ id: 'handoff-2', status: 'active' }]);

    const response = await request(app).get('/api/dashboard/handoffs');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      queue: [{ id: 'handoff-1', status: 'queued' }],
      mine: [{ id: 'handoff-2', status: 'active' }],
    });
    expect(mocks.listAssigned).toHaveBeenCalledWith('person-1');
  });

  it('returns a handoff with its transcript', async () => {
    mocks.getHandoff.mockResolvedValue({ id: 'handoff-1', conversationId: 'conversation-1' });
    mocks.listTranscript.mockResolvedValue([{ id: 'message-1', direction: 'inbound' }]);

    const response = await request(app).get('/api/dashboard/handoffs/handoff-1');

    expect(response.status).toBe(200);
    expect(response.body.messages).toHaveLength(1);
    expect(mocks.listTranscript).toHaveBeenCalledWith('conversation-1');
  });

  it('reports 404 for an unknown handoff', async () => {
    const response = await request(app).get('/api/dashboard/handoffs/missing');

    expect(response.status).toBe(404);
  });

  it('claims a queued chat for the signed-in person', async () => {
    const response = await request(app).post('/api/dashboard/handoffs/handoff-1/claim');

    expect(response.status).toBe(200);
    expect(mocks.claim).toHaveBeenCalledWith('handoff-1', 'person-1');
  });

  it('reports 409 when the chat was already claimed', async () => {
    mocks.claim.mockResolvedValue(false);

    const response = await request(app).post('/api/dashboard/handoffs/handoff-1/claim');

    expect(response.status).toBe(409);
  });

  it('rejects an empty reply before touching the service', async () => {
    const response = await request(app)
      .post('/api/dashboard/handoffs/handoff-1/messages')
      .send({ text: '   ' });

    expect(response.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('sends a reply through the WhatsApp adapter', async () => {
    const response = await request(app)
      .post('/api/dashboard/handoffs/handoff-1/messages')
      .send({ text: 'Hello, how can I help?' });

    expect(response.status).toBe(201);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        handoffId: 'handoff-1',
        personId: 'person-1',
        text: 'Hello, how can I help?',
        sendText: mocks.sendWhatsApp,
      })
    );
  });

  it('closes a chat and delivers the closing notice', async () => {
    const response = await request(app).post('/api/dashboard/handoffs/handoff-1/close');

    expect(response.status).toBe(200);
    expect(mocks.close).toHaveBeenCalledWith(
      expect.objectContaining({ handoffId: 'handoff-1', personId: 'person-1' })
    );
    expect(mocks.closedNotice).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'agent_ended', sendText: mocks.sendWhatsApp })
    );
  });

  it('forbids callers without a dashboard person', async () => {
    vi.mocked(authenticatedPerson).mockReturnValueOnce(undefined);

    const response = await request(app).get('/api/dashboard/handoffs');

    expect(response.status).toBe(403);
  });
});
