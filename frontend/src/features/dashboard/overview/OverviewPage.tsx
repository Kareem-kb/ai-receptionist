import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { Session } from '@supabase/supabase-js';
import { updateAppointmentStatus } from '@/features/dashboard/appointments/appointments.api';
import type { AppointmentStatus } from '@/features/dashboard/appointments/appointments.types';
import { usePollingResource } from '@/features/dashboard/usePollingResource';
import OverviewView from './OverviewView';
import { getOverview } from './overview.api';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';

interface OverviewPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
  timeZone: string;
}

export default function OverviewPage({ session, onUpdated, timeZone }: OverviewPageProps) {
  const { t } = useTranslation();
  const load = useCallback((bypassCache: boolean) => getOverview(session.access_token, bypassCache), [session.access_token]);
  const resource = usePollingResource(load, onUpdated);
  const onStatusChange = async (appointmentId: string, status: Extract<AppointmentStatus, 'cancelled' | 'completed' | 'no_show'>) => {
    await updateAppointmentStatus(session.access_token, appointmentId, status);
    await resource.reload(false, true);
  };
  if (!resource.loading && resource.error && !resource.data) {
    return <ResourceErrorState title={t('overview.unavailable')} description={t('overview.unavailableDescription')} onRetry={() => void resource.reload(true, true)} />;
  }
  return <OverviewView data={{ kpis: resource.data?.kpis ?? null, recentAppointments: resource.data?.recentAppointments ?? [], doctorStats: resource.data?.doctorStats ?? [], loading: resource.loading, hasError: resource.error, errors: resource.error ? ['errors.overview'] : [] }} onStatusChange={onStatusChange} timeZone={timeZone} />;
}
