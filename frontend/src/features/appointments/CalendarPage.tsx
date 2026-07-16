import { useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { usePollingResource } from '@/shared/hooks/use-polling-resource';
import CalendarView from './components/CalendarView';
import { createAppointment, getCalendar, rescheduleAppointment, updateAppointmentStatus } from './appointments.api';
import type { CreateAppointmentInput } from './appointments.types';

interface CalendarPageProps { session: Session; onUpdated: (date: Date) => void }

export default function CalendarPage({ session, onUpdated }: CalendarPageProps) {
  const load = useCallback((bypassCache: boolean) => getCalendar(session.access_token, bypassCache), [session.access_token]);
  const resource = usePollingResource(load, onUpdated);
  const refresh = () => resource.reload(false, true);
  const withStatus = async <T,>(action: () => Promise<T>) => {
    const result = await action();
    await refresh();
    return result;
  };
  return <CalendarView
    appointments={resource.data?.appointments ?? []}
    doctors={resource.data?.doctors ?? []}
    onCreate={(input: CreateAppointmentInput) => withStatus(() => createAppointment(session.access_token, input))}
    onReschedule={(id, input) => withStatus(() => rescheduleAppointment(session.access_token, id, input))}
    onStatusChange={(id, status) => withStatus(() => updateAppointmentStatus(session.access_token, id, status)).then(() => undefined)}
  />;
}
