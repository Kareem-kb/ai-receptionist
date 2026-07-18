import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { processIncomingInstagramMessage } from './channels/instagram.js';
import { processIncomingWhatsAppMessage } from './channels/whatsapp.js';

export interface RequestWithRawBody extends Request { rawBody?: Buffer }

export const messagingRouter = Router();
const webhookLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 500 });

const verifyWebhook = (req: Request, res: Response, verifyToken: string | undefined) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (!mode || !token) { res.status(400).send('Missing parameters'); return; }
  if (mode === 'subscribe' && token === verifyToken) { res.status(200).send(challenge); return; }
  res.sendStatus(403);
};

const hasValidMetaSignature = (req: RequestWithRawBody, secret: string | undefined): boolean => {
  const signature = req.headers['x-hub-signature-256'];
  if (typeof signature !== 'string' || !secret || !req.rawBody) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex')}`;
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
};

messagingRouter.get('/webhook', (req, res) => verifyWebhook(req, res, process.env.WHATSAPP_VERIFY_TOKEN));
messagingRouter.get('/webhooks/whatsapp', (req, res) => verifyWebhook(req, res, process.env.WHATSAPP_VERIFY_TOKEN));
messagingRouter.get('/webhooks/instagram', (req, res) => verifyWebhook(req, res, process.env.INSTAGRAM_VERIFY_TOKEN));

const whatsappHandler = (req: RequestWithRawBody, res: Response) => {
  if (!hasValidMetaSignature(req, process.env.WHATSAPP_APP_SECRET)) { res.sendStatus(403); return; }
  if (!req.body.object) { res.sendStatus(404); return; }
  res.sendStatus(200);
  processIncomingWhatsAppMessage(req.body).catch((error) => {
    console.error('Error in async WhatsApp processing:', error);
  });
};

messagingRouter.post('/webhook', webhookLimiter, whatsappHandler);
messagingRouter.post('/webhooks/whatsapp', webhookLimiter, whatsappHandler);
messagingRouter.post('/webhooks/instagram', webhookLimiter, (req: RequestWithRawBody, res) => {
  if (!hasValidMetaSignature(req, process.env.INSTAGRAM_APP_SECRET)) { res.sendStatus(403); return; }
  res.sendStatus(200);
  processIncomingInstagramMessage(req.body).catch((error) => {
    console.error('[Instagram] Async processing failed:', error instanceof Error ? error.message : 'unknown error');
  });
});
