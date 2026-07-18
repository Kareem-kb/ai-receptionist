import { requestJson } from '@/shared/lib/http';
import type { DashboardInsights, InsightChannel } from './insights.types';

export const getInsights = (accessToken: string, days: number, channel: InsightChannel, bypassCache = false) => {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - (days - 1));
  const query = new URLSearchParams({
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
    channel,
  });
  return requestJson<DashboardInsights>(`/api/dashboard/insights?${query}`, accessToken, {
    cache: bypassCache ? 'no-store' : 'default',
  });
};
