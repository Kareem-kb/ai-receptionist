import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  getDashboardInsights,
  type InsightsRange,
} from './insights.repository.js';
import { CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';

export const insightsDashboardRouter = Router();

const rangeSchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  channel: z.enum(['all', 'whatsapp', 'instagram', 'website']).default('all'),
});

const resolveRange = (query: z.infer<typeof rangeSchema>): InsightsRange => {
  const to =
    query.to ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: CLINIC_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const defaultFrom = new Date(`${to}T00:00:00Z`);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 29);
  const from = query.from ?? defaultFrom.toISOString().slice(0, 10);
  const days = Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (!Number.isFinite(days) || days < 1 || days > 366) {
    throw new Error('Date range must be between 1 and 366 days.');
  }
  return { from, to, channel: query.channel };
};

const badQuery = (res: Response, error: z.ZodError) => {
  res.status(400).json({ error: error.issues[0]?.message ?? 'Invalid dashboard filters' });
};

insightsDashboardRouter.get('/insights', async (req: Request, res: Response) => {
  const parsed = rangeSchema.safeParse(req.query);
  if (!parsed.success) return void badQuery(res, parsed.error);
  try {
    res.set('Cache-Control', 'private, max-age=15, stale-while-revalidate=15');
    res.set('Vary', 'Authorization');
    res.json(await getDashboardInsights(resolveRange(parsed.data)));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Date range')) {
      return void res.status(400).json({ error: error.message });
    }
    console.error('Error fetching dashboard insights:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard insights' });
  }
});
