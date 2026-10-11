import { sendWhatsAppMessage } from '@/features/messaging/channels/whatsapp.js';
import { authenticatedPerson } from '@/platform/auth/auth.middleware.js';
import { HttpError } from '@/platform/http/error-middleware.js';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  claimHandoff,
  closeHandoffByAgent,
  getHandoff,
  listAssignedHandoffs,
  listQueuedHandoffs,
  listTranscript,
  releaseHandoff,
  sendAgentMessage,
  sendHandoffClosedNotice,
} from './handoff.service.js';

/* Dashboard API for the human handoff queue. Mounted under /api/dashboard, so
   requireAuth and rejectNonAsciiDigits already ran. Every dashboard role may
   work the queue (plan decision D4); only the assignee of an open handoff can
   reply to or end it, enforced inside the service. */

export const handoffRouter = Router();

const messageSchema = z.object({ text: z.string().trim().min(1).max(2000) });

const requireDashboardPerson: RequestHandler = (req, res, next) => {
  if (!authenticatedPerson(req)) {
    res.status(403).json({ error: 'Forbidden: Requires dashboard access' });
    return;
  }
  next();
};

const personId = (req: Request): string => {
  const person = authenticatedPerson(req);
  if (!person) {
    throw new HttpError(403, 'no_dashboard_person', 'Forbidden: Requires dashboard access');
  }
  return person.id;
};

handoffRouter.use(requireDashboardPerson);

handoffRouter.get('/handoffs', async (req, res) => {
  const [queue, mine] = await Promise.all([
    listQueuedHandoffs(),
    listAssignedHandoffs(personId(req)),
  ]);
  res.json({ queue, mine });
});

handoffRouter.get('/handoffs/:id', async (req, res) => {
  const handoff = await getHandoff(req.params.id);
  if (!handoff) {
    res.status(404).json({ error: 'Handoff not found.' });
    return;
  }
  const messages = await listTranscript(handoff.conversationId);
  res.json({ handoff, messages });
});

handoffRouter.post('/handoffs/:id/claim', async (req, res) => {
  const claimed = await claimHandoff(req.params.id, personId(req));
  if (!claimed) {
    throw new HttpError(409, 'handoff_not_claimable', 'This chat was already claimed.');
  }
  res.json({ ok: true });
});

handoffRouter.post('/handoffs/:id/release', async (req, res) => {
  const released = await releaseHandoff(req.params.id, personId(req));
  if (!released) {
    throw new HttpError(409, 'handoff_not_releasable', 'This chat is no longer yours to release.');
  }
  res.json({ ok: true });
});

handoffRouter.post('/handoffs/:id/messages', async (req, res) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    return;
  }
  await sendAgentMessage({
    handoffId: req.params.id,
    personId: personId(req),
    text: parsed.data.text,
    sendText: sendWhatsAppMessage,
  });
  res.status(201).json({ ok: true });
});

handoffRouter.post('/handoffs/:id/close', async (req, res) => {
  const closed = await closeHandoffByAgent({
    handoffId: req.params.id,
    personId: personId(req),
  });
  if (!closed) {
    throw new HttpError(409, 'handoff_not_closable', 'This chat can no longer be closed by you.');
  }
  // Best effort: the close already happened, the notice is courtesy.
  await sendHandoffClosedNotice({
    conversationId: closed.conversationId,
    customerId: closed.customerId,
    channel: closed.channel,
    reason: 'agent_ended',
    sendText: sendWhatsAppMessage,
  }).catch((error) =>
    console.error(
      '[Handoff] Closing notice failed:',
      error instanceof Error ? error.message : 'unknown error'
    )
  );
  res.json({ ok: true });
});
