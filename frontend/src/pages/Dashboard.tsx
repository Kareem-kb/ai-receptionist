import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AppSidebar from '../components/Sidebar';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { getFormattingLocale } from '@/lib/locale';
import type { AppointmentStatus, CreateAppointmentInput, DashboardAppointment, DashboardDoctor, DashboardDoctorStat, DashboardInsights, DashboardKpis, InsightChannel } from '@/types/dashboard';
import OverviewPage from './dashboard/OverviewPage';
import CalendarPage from './dashboard/CalendarPage';
import InsightsPage from './dashboard/InsightsPage';

interface DashboardProps {
  session: Session;
}

interface OverviewResponse {
  kpis: DashboardKpis;
  recentAppointments: DashboardAppointment[];
  doctorStats: DashboardDoctorStat[];
}

interface CalendarResponse {
  appointments: DashboardAppointment[];
  doctors: DashboardDoctor[];
}

type DashboardSection = 'overview' | 'calendar' | 'insights';
const refreshIntervalMs = 30_000;

const pageMeta: Record<string, { title: string; description: string }> = {
  '/dashboard': { title: 'header.overviewTitle', description: 'header.overviewDescription' },
  '/dashboard/calendar': { title: 'header.calendarTitle', description: 'header.calendarDescription' },
  '/dashboard/insights': { title: 'header.insightsTitle', description: 'header.insightsDescription' },
};

export default function Dashboard({ session }: DashboardProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [kpis, setKpis] = useState<DashboardKpis | null>(null);
  const [recentAppointments, setRecentAppointments] = useState<DashboardAppointment[]>([]);
  const [doctorStats, setDoctorStats] = useState<DashboardDoctorStat[]>([]);
  const [doctors, setDoctors] = useState<DashboardDoctor[]>([]);
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [insightDays, setInsightDays] = useState(30);
  const [insightChannel, setInsightChannel] = useState<InsightChannel>('all');
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const section: DashboardSection = location.pathname.endsWith('/calendar')
    ? 'calendar'
    : location.pathname.endsWith('/insights')
      ? 'insights'
      : 'overview';

  const fetchPageData = useCallback(async (showLoading = false, bypassCache = false) => {
    if (showLoading) setLoading(true);
    setHasError(false);
    setErrors([]);
    const headers = { Authorization: `Bearer ${session.access_token}` };
    const request = async <T,>(url: string): Promise<T> => {
      const response = await fetch(url, {
        headers,
        cache: bypassCache ? 'no-store' : 'default',
      });
      if (!response.ok) {
        throw new Error(`Dashboard request failed with status ${response.status}`);
      }
      return response.json() as Promise<T>;
    };

    try {
      if (section === 'overview') {
        const data = await request<OverviewResponse>('/api/dashboard/overview');
        setKpis(data.kpis);
        setRecentAppointments(data.recentAppointments);
        setDoctorStats(data.doctorStats);
      } else if (section === 'calendar') {
        const data = await request<CalendarResponse>('/api/dashboard/calendar');
        setRecentAppointments(data.appointments);
        setDoctors(data.doctors);
      } else {
        const to = new Date();
        const from = new Date(to);
        from.setDate(from.getDate() - (insightDays - 1));
        const query = new URLSearchParams({
          from: from.toISOString().slice(0, 10),
          to: to.toISOString().slice(0, 10),
          channel: insightChannel,
        });
        setInsights(await request<DashboardInsights>(`/api/dashboard/insights?${query}`));
      }
      setLastUpdated(new Date());
    } catch {
      setHasError(true);
      setErrors([`errors.${section === 'insights' ? 'whatsappInsights' : section}`]);
    } finally {
      setLoading(false);
    }
  }, [insightChannel, insightDays, section, session.access_token]);

  useEffect(() => {
    const refreshIfVisible = (showLoading = false) => {
      if (document.visibilityState === 'visible') void fetchPageData(showLoading);
    };
    refreshIfVisible(true);
    const refreshTimer = window.setInterval(() => refreshIfVisible(false), refreshIntervalMs);
    const handleVisibilityChange = () => refreshIfVisible(false);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(refreshTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [fetchPageData]);

  const updateAppointmentStatus = useCallback(async (
    appointmentId: string,
    status: Extract<AppointmentStatus, 'cancelled' | 'completed' | 'no_show'>,
  ) => {
    const response = await fetch(`/api/dashboard/appointments/${appointmentId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status }),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error ?? t('appointmentsTable.updateFailed'));
    }

    setRecentAppointments((current) => current.map((appointment) => (
      appointment.id === appointmentId ? { ...appointment, status } : appointment
    )));
    await fetchPageData(false, true);
  }, [fetchPageData, session.access_token, t]);

  const createAppointment = useCallback(async (input: CreateAppointmentInput) => {
    const response = await fetch('/api/dashboard/appointments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null) as (DashboardAppointment & { error?: string }) | null;
    if (!response.ok || !body) {
      const error = new Error(body?.error ?? t('calendar.createFailed')) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }

    setRecentAppointments((current) => [body, ...current]);
    await fetchPageData(false, true);
    return body;
  }, [fetchPageData, session.access_token, t]);

  const rescheduleAppointment = useCallback(async (appointmentId: string, input: CreateAppointmentInput) => {
    const response = await fetch(`/api/dashboard/appointments/${appointmentId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null) as (DashboardAppointment & { error?: string }) | null;
    if (!response.ok || !body) {
      const error = new Error(body?.error ?? t('calendar.rescheduleFailed')) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }

    setRecentAppointments((current) => current.map((appointment) => appointment.id === appointmentId ? body : appointment));
    await fetchPageData(false, true);
    return body;
  }, [fetchPageData, session.access_token, t]);

  const meta = pageMeta[location.pathname] ?? pageMeta['/dashboard'];
  const dashboardData = {
    kpis,
    recentAppointments,
    doctorStats,
    loading: loading && section === 'overview',
    hasError: hasError && section === 'overview',
    errors,
  };
  const lastUpdatedLabel = lastUpdated
    ? t('header.updated', {
        time: lastUpdated.toLocaleTimeString(getFormattingLocale(i18n.language), { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      })
    : null;

  useEffect(() => {
    document.title = `${t(meta.title)} | ${t('sidebar.title')}`;
  }, [meta.title, t]);

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <PageHeader
          title={t(meta.title)}
          description={`${t(meta.description)}${lastUpdatedLabel ? ` · ${lastUpdatedLabel}` : ''}`}
        />
        <div className="flex flex-1 flex-col p-4 lg:p-6">
          <Routes>
            <Route index element={<OverviewPage data={dashboardData} onStatusChange={updateAppointmentStatus} />} />
            <Route path="calendar" element={<CalendarPage appointments={recentAppointments} doctors={doctors} onCreate={createAppointment} onReschedule={rescheduleAppointment} onStatusChange={updateAppointmentStatus} />} />
            <Route path="insights" element={(
              <InsightsPage
                insights={insights}
                loading={loading && section === 'insights'}
                days={insightDays}
                channel={insightChannel}
                onDaysChange={setInsightDays}
                onChannelChange={setInsightChannel}
              />
            )} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
