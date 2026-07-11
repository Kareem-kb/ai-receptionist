export interface DashboardKpis {
  appointmentsToday?: number;
  conversionRate?: number;
  uniquePatients?: number;
}

export interface DashboardAppointment {
  id: string;
  patient_name: string;
  patient_phone: string;
  start_time: string;
  status: string;
  visit_reason: string;
  doctor_name: string;
}

export interface DashboardDoctorStat {
  name: string;
  department: string;
  appointment_count: number;
}

export interface DashboardInsights {
  total_appointments: number;
  confirmed_appointments: number;
  cancelled_appointments: number;
  rescheduled_appointments: number;
  reminders_sent: number;
  unique_patients: number;
  appointments_today: number;
  total_webhooks: number;
  processed_webhooks: number;
  pending_webhooks: number;
  failed_webhooks: number;
  conversation_threads: number;
  booked_conversations: number;
  appointment_confirmation_rate: number;
  webhook_success_rate: number;
  chat_booking_rate: number;
  reminder_coverage: number;
  daily_activity: Array<{ day: string; messages: number; bookings: number }>;
  department_activity: Array<{ department: string; appointments: number }>;
}

export interface DashboardData {
  kpis: DashboardKpis | null;
  recentAppointments: DashboardAppointment[];
  doctorStats: DashboardDoctorStat[];
  insights: DashboardInsights | null;
  loading: boolean;
  hasError: boolean;
  errors: string[];
}
