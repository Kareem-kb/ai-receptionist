import { useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/shared/hooks/use-polling-resource';
import CatalogView from './components/CatalogView';
import { getCatalog } from './catalog.api';

interface CatalogPageProps { session: Session; onUpdated: (date: Date) => void }

export default function CatalogPage({ session, onUpdated }: CatalogPageProps) {
  const load = useCallback((bypassCache: boolean) => getCatalog(session.access_token, bypassCache), [session.access_token]);
  const resource = usePollingResource(load, onUpdated);
  return <CatalogView data={resource.data} loading={resource.loading} error={resource.error} accessToken={session.access_token} onReload={() => resource.reload(false, true)} />;
}
