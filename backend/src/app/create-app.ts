import { getCalendarEvent } from '@/features/appointments/calendar.routes.js';
import { messagingRouter, type RequestWithRawBody } from '@/features/messaging/messaging.routes.js';
import { widgetRouter } from '@/features/messaging/widget.routes.js';
import { handleChat } from '@/features/receptionist/receptionist.routes.js';
import {
  errorMiddleware,
  HttpError,
  notFoundMiddleware,
  requestContextMiddleware,
} from '@/platform/http/error-middleware.js';
import compression from 'compression';
import cors from 'cors';
import express, { type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { dashboardRouter } from './dashboard.routes.js';

export function createApp() {
  const app = express();
  const allowedOrigins = (process.env.WEBSITE_CHAT_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.set('trust proxy', 1);
  app.use(requestContextMiddleware);
  app.use(compression());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || process.env.NODE_ENV !== 'production' || allowedOrigins.includes(origin))
          callback(null, true);
        else callback(new HttpError(403, 'origin_not_allowed', 'Origin is not allowed.'));
      },
    })
  );
  app.use(
    express.json({
      verify: (req: RequestWithRawBody, _res: Response, buffer: Buffer) => {
        req.rawBody = buffer;
      },
    })
  );
  app.use(
    rateLimit({ windowMs: 15 * 60 * 1000, max: 200, standardHeaders: true, legacyHeaders: false })
  );

  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/widget', widgetRouter);
  app.use(messagingRouter);
  app.get('/', (_req, res) => {
    res.json({ status: 'ok', message: 'AI Receptionist is running.' });
  });
  app.post(
    '/api/chat',
    (_req, res, next) => {
      if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
        res.status(404).json({ error: 'Endpoint disabled.' });
        return;
      }
      next();
    },
    handleChat
  );
  app.get('/api/calendar/:id', getCalendarEvent);
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);
  return app;
}
