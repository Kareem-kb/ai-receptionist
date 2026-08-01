import { requestJson } from '@/shared/lib/http';
import type { DashboardInsights, InsightChannel } from './insights.types';

export const getInsights = (
  accessToken: string,
  days: number,
  channel: InsightChannel,
  timeZone: string,
  bypassCache = false
) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const to = formatter.format(new Date());
  const from = new Date(`${to}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  const query = new URLSearchParams({
    from: from.toISOString().slice(0, 10),
    to,
    channel,
  });
  return requestJson<DashboardInsights>(`/api/dashboard/insights?${query}`, accessToken, {
    cache: bypassCache ? 'no-store' : 'default',
  });
};
