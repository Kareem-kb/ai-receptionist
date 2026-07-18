import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { processChannelMessages } from '@/features/receptionist/receptionist.service.js';
import { createWebsiteSessionToken, verifyWebsiteSessionToken } from '@/features/identity/identity-crypto.js';

export const widgetRouter = Router();

const widgetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

const messageSchema = z.object({ message: z.string().trim().min(1).max(2000) });

widgetRouter.use(widgetLimiter);

widgetRouter.post('/session', (_req: Request, res: Response) => {
  try {
    const sessionId = crypto.randomUUID();
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    res.status(201).json({
      token: createWebsiteSessionToken(sessionId, expiresAt),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : 'Website chat is unavailable.' });
  }
});

widgetRouter.post('/messages', async (req: Request, res: Response) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    return;
  }
  const token = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice('Bearer '.length)
    : '';
  const sessionId = token ? verifyWebsiteSessionToken(token) : null;
  if (!sessionId) {
    res.status(401).json({ error: 'Website chat session is missing or expired.' });
    return;
  }

  try {
    const localMessageId = crypto.randomUUID();
    const result = await processChannelMessages({
      channel: 'website',
      channelAccountId: 'website-widget',
      externalUserId: sessionId,
      providerMessageIds: [localMessageId],
      texts: [parsed.data.message],
      verifiedByChannel: false,
      sendText: async () => ({ providerMessageId: crypto.randomUUID() }),
    });
    res.json({ reply: result.reply, conversationId: result.conversationId });
  } catch (error) {
    console.error('[Website chat] Message processing failed:', error instanceof Error ? error.message : 'unknown error');
    res.status(500).json({ error: 'The assistant could not process this message.' });
  }
});
