import { requestJson } from '@/shared/lib/http';
import type { CatalogDashboardData } from './catalog.types';

export const getCatalog = (accessToken: string, bypassCache = false) =>
  requestJson<CatalogDashboardData>('/api/dashboard/catalog', accessToken, { cache: bypassCache ? 'no-store' : 'default' });
