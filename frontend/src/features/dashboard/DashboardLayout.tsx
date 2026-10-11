import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DashboardContentSkeleton } from '@/app/PageSkeleton';
import { Separator } from '@/shared/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/shared/ui/sidebar';
import { getFormattingLocale } from '@/i18n';
import { LanguageSwitcher } from '@/i18n/LanguageSwitcher';
import DashboardSidebar from './DashboardSidebar';
import {
  getDashboardContext,
  getDashboardMe,
  type DashboardContext,
  type DashboardMe,
} from './dashboard-session.api';
import { JEDDAH_IANA_TIME_ZONE } from '@/shared/lib/clinic-time';

const OverviewPage = lazy(() => import('@/features/dashboard/overview/OverviewPage'));
const CalendarPage = lazy(() => import('@/features/dashboard/appointments/CalendarPage'));
const InboxPage = lazy(() => import('@/features/dashboard/inbox/InboxPage'));
const InsightsPage = lazy(() => import('@/features/dashboard/insights/InsightsPage'));
const CatalogPage = lazy(() => import('@/features/dashboard/catalog/CatalogPage'));
const SettingsPage = lazy(() => import('@/features/dashboard/settings/SettingsPage'));

interface DashboardLayoutProps {
  session: Session;
}

const pageMeta: Record<string, { title: string; description: string }> = {
  '/dashboard': {
    title: 'header.overviewTitle',
    description: 'header.overviewDescription',
  },
  '/dashboard/calendar': {
    title: 'header.calendarTitle',
    description: 'header.calendarDescription',
  },
  '/dashboard/inbox': {
    title: 'header.inboxTitle',
    description: 'header.inboxDescription',
  },
  '/dashboard/insights': {
    title: 'header.insightsTitle',
    description: 'header.insightsDescription',
  },
  '/dashboard/catalog': {
    title: 'header.catalogTitle',
    description: 'header.catalogDescription',
  },
  '/dashboard/settings': {
    title: 'header.settingsTitle',
    description: 'header.settingsDescription',
  },
};

function PageHeader({ title, description }: { title: string; description: string }) {
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-2 border-b px-4 lg:px-6">
      <SidebarTrigger className="-ms-1" />
      <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-medium">{title}</h2>
        <p className="hidden truncate text-xs text-muted-foreground sm:block">{description}</p>
      </div>
      <LanguageSwitcher />
    </header>
  );
}

export default function DashboardLayout({ session }: DashboardLayoutProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [dashboardMe, setDashboardMe] = useState<DashboardMe | null>(null);
  const [dashboardContext, setDashboardContext] = useState<DashboardContext | null>(null);
  const [dashboardMeResolved, setDashboardMeResolved] = useState(false);
  const onUpdated = useCallback((date: Date) => setLastUpdated(date), []);
  const meta = location.pathname.startsWith('/dashboard/settings')
    ? pageMeta['/dashboard/settings']
    : pageMeta[location.pathname] ?? pageMeta['/dashboard'];
  // Mirrors the backend's requireAdmin (owner | administrator). Fails closed: while
  // dashboardMe is unresolved this is false, so mutation controls stay hidden.
  const isOwnerOrAdmin = dashboardMe?.role === 'owner' || dashboardMe?.role === 'administrator';
  const lastUpdatedLabel = lastUpdated
    ? t('header.updated', {
        time: lastUpdated.toLocaleTimeString(getFormattingLocale(i18n.language), {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      })
    : null;

  useEffect(() => {
    setLastUpdated(null);
  }, [location.pathname]);
  useEffect(() => {
    let active = true;
    setDashboardMeResolved(false);
    void Promise.all([
      getDashboardMe(session.access_token),
      getDashboardContext(session.access_token),
    ])
      .then(([person, context]) => {
        if (active) {
          setDashboardMe(person);
          setDashboardContext(context);
        }
      })
      .catch(() => {
        if (active) {
          setDashboardMe(null);
          setDashboardContext(null);
        }
      })
      .finally(() => {
        if (active) setDashboardMeResolved(true);
      });
    return () => {
      active = false;
    };
  }, [session.access_token]);
  useEffect(() => {
    document.title = `${t(meta.title)} | ${t('sidebar.title')}`;
  }, [meta.title, t]);

  const businessName = dashboardContext?.businessName ?? t('sidebar.title');
  const timeZone = dashboardContext?.timeZone ?? JEDDAH_IANA_TIME_ZONE;

  return (
    <SidebarProvider>
      <DashboardSidebar
        session={session}
        role={dashboardMe?.role ?? 'manager'}
        businessName={businessName}
      />
      <SidebarInset>
        <PageHeader
          title={t(meta.title)}
          description={`${t(meta.description)}${lastUpdatedLabel ? ` — ${lastUpdatedLabel}` : ''}`}
        />
        <div className="flex flex-1 flex-col p-4 lg:p-6">
          <Suspense fallback={<DashboardContentSkeleton />}>
            <Routes>
              <Route
                index
                element={
                  <OverviewPage
                    session={session}
                    onUpdated={onUpdated}
                    timeZone={timeZone}
                  />
                }
              />
              <Route
                path="calendar"
                element={
                  <CalendarPage
                    session={session}
                    onUpdated={onUpdated}
                    timeZone={timeZone}
                  />
                }
              />
              <Route
                path="inbox"
                element={<InboxPage session={session} onUpdated={onUpdated} />}
              />
              <Route
                path="insights"
                element={
                  <InsightsPage
                    session={session}
                    onUpdated={onUpdated}
                    timeZone={timeZone}
                  />
                }
              />
              <Route
                path="catalog"
                element={<CatalogPage session={session} onUpdated={onUpdated} canManageCatalog={isOwnerOrAdmin} />}
              />
              <Route
                path="settings"
                element={
                  <SettingsPage
                    session={session}
                    onUpdated={onUpdated}
                    canManageAdmins={isOwnerOrAdmin}
                  />
                }
              />
              <Route
                path="settings/*"
                element={<Navigate to="/dashboard/settings" replace />}
              />
              <Route
                path="admin-users"
                element={
                  !dashboardMeResolved ? (
                    <DashboardContentSkeleton />
                  ) : isOwnerOrAdmin ? (
                    <Navigate to="/dashboard/settings" replace />
                  ) : (
                    <Navigate to="/dashboard" replace />
                  )
                }
              />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
