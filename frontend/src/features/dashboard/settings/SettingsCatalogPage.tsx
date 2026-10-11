import { useCallback, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/features/dashboard/usePollingResource';
import { getCatalog } from '@/features/dashboard/catalog/catalog.api';
import SettingsCatalogView from './SettingsCatalogView';

interface SettingsCatalogPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
  canManageCatalog: boolean;
}

export default function SettingsCatalogPage({
  session,
  onUpdated,
  canManageCatalog,
}: SettingsCatalogPageProps) {
  const load = useCallback(
    (bypassCache: boolean) => getCatalog(session.access_token, bypassCache),
    [session.access_token],
  );
  const resource = usePollingResource(load, onUpdated);
  // Bumped on explicit reloads only, so settings forms are not reset by a
  // background poll landing mid-edit.
  const [dataVersion, setDataVersion] = useState(0);
  const reload = () => {
    setDataVersion((current) => current + 1);
    return resource.reload(false, true);
  };

  return (
    <SettingsCatalogView
      data={resource.data}
      loading={resource.loading}
      error={resource.error}
      accessToken={session.access_token}
      onReload={reload}
      canManageCatalog={canManageCatalog}
      dataVersion={dataVersion}
    />
  );
}
