import { requestJson } from '@/shared/lib/http';
import type { AppointmentStatus, CalendarResponse, CreateAppointmentInput, DashboardAppointment } from './appointments.types';

export const getCalendar = (accessToken: string, bypassCache = false) =>
  requestJson<CalendarResponse>('/api/dashboard/calendar', accessToken, { cache: bypassCache ? 'no-store' : 'default' });

export const updateAppointmentStatus = (accessToken: string, appointmentId: string, status: Extract<AppointmentStatus, 'cancelled' | 'completed' | 'no_show'>) =>
  requestJson<DashboardAppointment>(`/api/dashboard/appointments/${appointmentId}/status`, accessToken, { method: 'PATCH', body: JSON.stringify({ status }) });

export const createAppointment = (accessToken: string, input: CreateAppointmentInput) =>
  requestJson<DashboardAppointment>('/api/dashboard/appointments', accessToken, { method: 'POST', body: JSON.stringify(input) });

export const rescheduleAppointment = (accessToken: string, appointmentId: string, input: CreateAppointmentInput) =>
  requestJson<DashboardAppointment>(`/api/dashboard/appointments/${appointmentId}`, accessToken, { method: 'PATCH', body: JSON.stringify(input) });
