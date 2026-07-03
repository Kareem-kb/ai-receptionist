import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import { handleChat } from './api/chat.js';
import { initializeCheckpointer } from './db/checkpointer.js';
import { processIncomingWhatsAppMessage } from './services/whatsapp.js';
import { startReminderService } from './services/reminders.js';
import { getCalendarEvent } from './api/calendar.js';
import { dashboardRouter } from './api/dashboard.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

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
app.post('/webhook', (req: Request, res: Response) => {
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
app.post('/api/chat', handleChat);

// Calendar Endpoint
app.get('/api/calendar/:id', getCalendarEvent);

app.listen(PORT, async () => {
  await initializeCheckpointer();
  startReminderService();
  console.log(`Server is running on http://localhost:${PORT}`);
});
