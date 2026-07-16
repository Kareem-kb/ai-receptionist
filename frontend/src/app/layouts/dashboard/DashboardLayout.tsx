import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import OverviewPage from '@/features/overview/OverviewPage';
import CalendarPage from '@/features/appointments/CalendarPage';
import InsightsPage from '@/features/insights/InsightsPage';
import CatalogPage from '@/features/catalog/CatalogPage';
import { SidebarInset, SidebarProvider } from '@/shared/ui/sidebar';
import { getFormattingLocale } from '@/shared/lib/locale';
import DashboardSidebar from './DashboardSidebar';
import { PageHeader } from './PageHeader';

interface DashboardLayoutProps { session: Session }

const pageMeta: Record<string, { title: string; description: string }> = {
  '/dashboard': { title: 'header.overviewTitle', description: 'header.overviewDescription' },
  '/dashboard/calendar': { title: 'header.calendarTitle', description: 'header.calendarDescription' },
  '/dashboard/insights': { title: 'header.insightsTitle', description: 'header.insightsDescription' },
  '/dashboard/catalog': { title: 'header.catalogTitle', description: 'header.catalogDescription' },
};

export default function DashboardLayout({ session }: DashboardLayoutProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const onUpdated = useCallback((date: Date) => setLastUpdated(date), []);
  const meta = pageMeta[location.pathname] ?? pageMeta['/dashboard'];
  const lastUpdatedLabel = lastUpdated
    ? t('header.updated', { time: lastUpdated.toLocaleTimeString(getFormattingLocale(i18n.language), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })
    : null;

  useEffect(() => { setLastUpdated(null); }, [location.pathname]);
  useEffect(() => { document.title = `${t(meta.title)} | ${t('sidebar.title')}`; }, [meta.title, t]);

  return (
    <SidebarProvider>
      <DashboardSidebar session={session} />
      <SidebarInset>
        <PageHeader title={t(meta.title)} description={`${t(meta.description)}${lastUpdatedLabel ? ` · ${lastUpdatedLabel}` : ''}`} />
        <div className="flex flex-1 flex-col p-4 lg:p-6">
          <Routes>
            <Route index element={<OverviewPage session={session} onUpdated={onUpdated} />} />
            <Route path="calendar" element={<CalendarPage session={session} onUpdated={onUpdated} />} />
            <Route path="insights" element={<InsightsPage session={session} onUpdated={onUpdated} />} />
            <Route path="catalog" element={<CatalogPage session={session} onUpdated={onUpdated} />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
