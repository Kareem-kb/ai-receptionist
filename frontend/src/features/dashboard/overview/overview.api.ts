import { requestJson } from '@/shared/lib/http';
import type { OverviewResponse } from './overview.types';

export const getOverview = (accessToken: string, bypassCache = false) =>
  requestJson<OverviewResponse>('/api/dashboard/overview', accessToken, {
    cache: bypassCache ? 'no-store' : 'default',
  });
