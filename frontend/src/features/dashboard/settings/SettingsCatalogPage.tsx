import { useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/features/dashboard/usePollingResource';
import { getCatalog } from '@/features/dashboard/catalog/catalog.api';
import SettingsCatalogView from './SettingsCatalogView';

interface SettingsCatalogPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
}

export default function SettingsCatalogPage({
  session,
  onUpdated,
}: SettingsCatalogPageProps) {
  const load = useCallback(
    (bypassCache: boolean) => getCatalog(session.access_token, bypassCache),
    [session.access_token],
  );
  const resource = usePollingResource(load, onUpdated);

  return (
    <SettingsCatalogView
      data={resource.data}
      loading={resource.loading}
      error={resource.error}
      accessToken={session.access_token}
      onReload={() => resource.reload(false, true)}
    />
  );
}
