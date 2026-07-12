import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { handleChat } from './api/chat.js';
import { initializeCheckpointer } from './db/checkpointer.js';
import { processIncomingWhatsAppMessage } from './services/whatsapp.js';
import { startReminderService } from './services/reminders.js';
import { getCalendarEvent } from './api/calendar.js';
import { dashboardRouter } from './api/dashboard.js';
import { pool } from './db/pool.js';

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

dotenv.config();

const app = express();
app.set('trust proxy', 1); // Trust the first proxy (e.g. Ngrok/Render)
const PORT = process.env.PORT || 3000;

app.use(cors());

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

app.get('/', (_req: Request, res: Response) => {
  res.json({ status: 'ok', message: 'AI Mind is running.' });
});

// Meta WhatsApp Webhook Verification
app.get('/webhook', (req: Request, res: Response) => {
  const verify_token = process.env.WHATSAPP_VERIFY_TOKEN;
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token) {
    if (mode === 'subscribe' && token === verify_token) {
      console.log('WEBHOOK_VERIFIED');
      res.status(200).send(challenge);
    } else {
      res.sendStatus(403);
    }
  } else {
    res.status(400).send('Missing parameters');
  }
});

// Meta WhatsApp Webhook Receiver
app.post('/webhook', webhookLimiter, (req: RequestWithRawBody, res: Response) => {
  const signature = req.headers['x-hub-signature-256'] as string;
  const appSecret = process.env.WHATSAPP_APP_SECRET;

  if (signature && appSecret && req.rawBody) {
    const expectedSignature = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(req.rawBody)
      .digest('hex')}`;
    
    if (signature !== expectedSignature) {
      console.error('Invalid Meta webhook signature');
      return res.sendStatus(403);
    }
  } else if (!signature || !appSecret) {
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
