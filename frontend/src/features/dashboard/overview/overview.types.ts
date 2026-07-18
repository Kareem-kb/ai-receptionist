import type { DashboardAppointment } from '@/features/dashboard/appointments/appointments.types';

export interface DashboardKpis {
  appointmentsToday?: number;
  conversionRate?: number;
  uniquePatients?: number;
}

export interface DashboardDoctorStat {
  name: string;
  department: string;
  appointment_count: number;
}

export interface OverviewResponse {
  kpis: DashboardKpis;
  recentAppointments: DashboardAppointment[];
  doctorStats: DashboardDoctorStat[];
}

export interface DashboardData {
  kpis: DashboardKpis | null;
  recentAppointments: DashboardAppointment[];
  doctorStats: DashboardDoctorStat[];
  loading: boolean;
  hasError: boolean;
  errors: string[];
}
