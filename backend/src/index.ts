import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import compression from 'compression';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { handleChat } from './api/chat.js';
import { initializeCheckpointer } from './db/checkpointer.js';
import { processIncomingWhatsAppMessage } from './services/whatsapp.js';
import { processIncomingInstagramMessage } from './services/instagram.js';
import { startReminderService } from './services/reminders.js';
import { getCalendarEvent } from './api/calendar.js';
import { dashboardRouter } from './api/dashboard.js';
import { pool } from './db/pool.js';
import { widgetRouter } from './api/widget.js';
import { startMaintenanceService } from './services/maintenance.js';

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

dotenv.config();

const app = express();
app.set('trust proxy', 1); // Trust the first proxy (e.g. Ngrok/Render)
app.set('etag', 'weak');
app.use(compression());
const PORT = process.env.PORT || 3000;

const allowedOrigins = (process.env.WEBSITE_CHAT_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || process.env.NODE_ENV !== 'production' || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Origin is not allowed.'));
  },
}));

// Capture raw body for webhook verification
app.use(express.json({
  verify: (req: RequestWithRawBody, res: Response, buf: Buffer) => {
    req.rawBody = buf;
  }
}));

// Global Rate Limiter
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200, // Limit each IP to 200 requests per `window`
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

const webhookLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
});


app.use('/api/dashboard', dashboardRouter);
app.use('/api/widget', widgetRouter);

app.get('/', (_req: Request, res: Response) => {
  res.json({ status: 'ok', message: 'AI Mind is running.' });
});

// Meta WhatsApp Webhook Verification
const verifyWebhook = (req: Request, res: Response, verifyToken: string | undefined) => {
  const verify_token = process.env.WHATSAPP_VERIFY_TOKEN;
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token) {
    if (mode === 'subscribe' && token === (verifyToken ?? verify_token)) {
      console.log('WEBHOOK_VERIFIED');
      res.status(200).send(challenge);
    } else {
      res.sendStatus(403);
    }
  } else {
    res.status(400).send('Missing parameters');
  }
};

app.get('/webhook', (req, res) => verifyWebhook(req, res, process.env.WHATSAPP_VERIFY_TOKEN));
app.get('/webhooks/whatsapp', (req, res) => verifyWebhook(req, res, process.env.WHATSAPP_VERIFY_TOKEN));
app.get('/webhooks/instagram', (req, res) => verifyWebhook(req, res, process.env.INSTAGRAM_VERIFY_TOKEN));

const hasValidMetaSignature = (req: RequestWithRawBody, secret: string | undefined): boolean => {
  const signature = req.headers['x-hub-signature-256'];
  if (typeof signature !== 'string' || !secret || !req.rawBody) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex')}`;
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
};

// Meta WhatsApp Webhook Receiver
const whatsappWebhookHandler = (req: RequestWithRawBody, res: Response) => {
  if (!hasValidMetaSignature(req, process.env.WHATSAPP_APP_SECRET)) {
    console.error('Missing Meta webhook signature or secret');
    return res.sendStatus(403);
  }

  const body = req.body;
  if (body.object) {
    console.log('Incoming Webhook POST request from Meta');
    // Acknowledge the webhook immediately to prevent Meta retries
    res.sendStatus(200);

    // Process the incoming message in the background
    processIncomingWhatsAppMessage(body).catch((err) => {
      console.error('Error in async WhatsApp processing:', err);
    });
  } else {
    res.sendStatus(404);
  }
};

app.post('/webhook', webhookLimiter, whatsappWebhookHandler);
app.post('/webhooks/whatsapp', webhookLimiter, whatsappWebhookHandler);
app.post('/webhooks/instagram', webhookLimiter, (req: RequestWithRawBody, res: Response) => {
  if (!hasValidMetaSignature(req, process.env.INSTAGRAM_APP_SECRET)) {
    res.sendStatus(403);
    return;
  }
  res.sendStatus(200);
  processIncomingInstagramMessage(req.body).catch((error) => {
    console.error('[Instagram] Async processing failed:', error instanceof Error ? error.message : 'unknown error');
  });
});

// Local Testing Route (Phase 4 Prototype)
// This allows us to test the AI and Vector Store without WhatsApp
app.post('/api/chat', (_req: Request, res: Response, next) => {
  if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
    res.status(404).json({ error: 'Endpoint disabled.' });
    return;
  }
  next();
}, handleChat);

// Calendar Endpoint
app.get('/api/calendar/:id', getCalendarEvent);

const startServer = async () => {
  try {
    await initializeCheckpointer();
    // Test DB connection
    await pool.query('SELECT 1');
    startReminderService();
    startMaintenanceService();
    
    const server = app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });

    // Graceful Shutdown
    const shutdown = async () => {
      console.log('SIGTERM/SIGINT received. Shutting down gracefully...');
      server.close(() => {
        console.log('HTTP server closed.');
      });
      try {
        await pool.end();
        console.log('Database pool closed.');
        process.exit(0);
      } catch (err) {
        console.error('Error during database pool shutdown', err);
        process.exit(1);
      }
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (error) {
    console.error('Failed to initialize dependencies. Exiting...', error);
    process.exit(1);
  }
};

startServer();
