import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import { handleChat } from './api/chat.js';
import { initializeCheckpointer } from './db/checkpointer.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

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
    res.sendStatus(200);
  } else {
    res.sendStatus(404);
  }
});

// Local Testing Route (Phase 4 Prototype)
// This allows us to test the AI and Vector Store without WhatsApp
app.post('/api/chat', handleChat);

app.listen(PORT, async () => {
  await initializeCheckpointer();
  console.log(`Server is running on http://localhost:${PORT}`);
});
