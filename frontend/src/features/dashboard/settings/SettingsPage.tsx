import type { Session } from '@supabase/supabase-js';
import { useTranslation } from 'react-i18next';
import AdminUsersPage from '@/features/dashboard/admin-users/AdminUsersPage';
import SettingsCatalogPage from './SettingsCatalogPage';

interface SettingsPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
  canManageAdmins: boolean;
}

export default function SettingsPage({
  session,
  onUpdated,
  canManageAdmins,
}: SettingsPageProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('settings.description')}</p>
      </div>

      <SettingsCatalogPage session={session} onUpdated={onUpdated} canManageCatalog={canManageAdmins} />

      {canManageAdmins ? <AdminUsersPage session={session} /> : null}
    </div>
  );
}
