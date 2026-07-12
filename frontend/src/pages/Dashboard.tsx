import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AppSidebar from '../components/Sidebar';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import type { AppointmentStatus, CreateAppointmentInput, DashboardAppointment, DashboardDoctor, DashboardDoctorStat, DashboardInsights, DashboardKpis } from '@/types/dashboard';
import OverviewPage from './dashboard/OverviewPage';
import CalendarPage from './dashboard/CalendarPage';
import InsightsPage from './dashboard/InsightsPage';

interface DashboardProps {
  session: Session;
}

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
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchData = useCallback(async () => {
    const headers = { Authorization: `Bearer ${session.access_token}` };
    const results = await Promise.allSettled([
      fetch('/api/dashboard/kpis', { headers }),
      fetch('/api/dashboard/recent-appointments', { headers }),
      fetch('/api/dashboard/doctor-stats', { headers }),
      fetch('/api/dashboard/insights', { headers }),
      fetch('/api/dashboard/doctors', { headers }),
    ]);

    const failedSources: string[] = [];
    const readResponse = async <T,>(result: PromiseSettledResult<Response>, source: string): Promise<T | null> => {
      if (result.status === 'rejected' || !result.value.ok) {
        failedSources.push(source);
        return null;
      }
      return result.value.json() as Promise<T>;
    };

    const [nextKpis, nextAppointments, nextStats, nextInsights, nextDoctors] = await Promise.all([
      readResponse<DashboardKpis>(results[0], 'errors.patientKpis'),
      readResponse<DashboardAppointment[]>(results[1], 'errors.appointments'),
      readResponse<DashboardDoctorStat[]>(results[2], 'errors.doctorWorkload'),
      readResponse<DashboardInsights>(results[3], 'errors.whatsappInsights'),
      readResponse<DashboardDoctor[]>(results[4], 'errors.doctors'),
    ]);

    if (nextKpis) setKpis(nextKpis);
    if (nextAppointments) setRecentAppointments(nextAppointments);
    if (nextStats) setDoctorStats(nextStats);
    if (nextInsights) setInsights(nextInsights);
    if (nextDoctors) setDoctors(nextDoctors);

    setHasError(failedSources.length > 0);
    setErrors(failedSources);
    setLastUpdated(new Date());
    setLoading(false);
  }, [session.access_token]);

  useEffect(() => {
    fetchData();
    const refreshTimer = window.setInterval(fetchData, 10_000);
    return () => window.clearInterval(refreshTimer);
  }, [fetchData]);

  const updateAppointmentStatus = useCallback(async (
    appointmentId: string,
    status: Extract<AppointmentStatus, 'cancelled'>,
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
    await fetchData();
  }, [fetchData, session.access_token, t]);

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
    await fetchData();
    return body;
  }, [fetchData, session.access_token, t]);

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
    await fetchData();
    return body;
  }, [fetchData, session.access_token, t]);

  const meta = pageMeta[location.pathname] ?? pageMeta['/dashboard'];
  const dashboardData = { kpis, recentAppointments, doctorStats, insights, loading, hasError, errors };
  const lastUpdatedLabel = lastUpdated
    ? t('header.updated', {
        time: lastUpdated.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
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
            <Route path="insights" element={<InsightsPage insights={insights} loading={loading} />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
