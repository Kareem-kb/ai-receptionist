export interface DashboardKpis {
  appointmentsToday?: number;
  conversionRate?: number;
  uniquePatients?: number;
}

export type AppointmentStatus = 'scheduled' | 'cancelled' | 'rescheduled' | 'completed' | 'no_show';
export type InsightChannel = 'all' | 'whatsapp' | 'instagram' | 'website';

export interface DashboardAppointment {
  id: string;
  doctor_id: string;
  patient_name: string;
  patient_phone: string;
  start_time: string;
  status: AppointmentStatus;
  visit_reason: string;
  doctor_name: string;
}

export interface DashboardDoctor {
  id: string;
  name: string;
  department: string;
  rank: string;
}

export interface CreateAppointmentInput {
  doctorId: string;
  date: string;
  time: string;
  patientName: string;
  patientPhone: string;
  visitReason: string;
}

export interface DashboardDoctorStat {
  name: string;
  department: string;
  appointment_count: number;
}

export interface DashboardInsights {
  range: { from: string; to: string; channel: InsightChannel };
  ai: {
    conversations: number;
    inbound_messages: number;
    ai_runs: number;
    successful_runs: number;
    failed_runs: number;
    successful_actions: number;
    total_actions: number;
    input_tokens: number;
    output_tokens: number;
    actual_cost_microusd: number;
    billable_cost_microusd: number;
    resolved_rate: number;
    action_success_rate: number;
  };
  funnel: {
    booking_intent_conversations: number;
    availability_checks: number;
    booking_attempts: number;
    booked_conversations: number;
    booking_conversion_rate: number;
  };
  cost: {
    actual_cost_microusd: number;
    markup_microusd: number;
    billable_cost_microusd: number;
    cost_per_conversation_microusd: number;
    cost_per_successful_booking_microusd: number;
  };
  appointments: {
    total: number;
    scheduled: number;
    cancelled: number;
    rescheduled: number;
    completed: number;
    no_show: number;
    unique_patients: number;
    repeat_patients: number;
    repeat_patient_share: number;
    reminders_delivered: number;
    reminders_sent: number;
    reminder_delivery_rate: number;
  };
  daily_activity: Array<{ day: string; messages: number; bookings: number }>;
  channel_breakdown: Array<{
    channel: Exclude<InsightChannel, 'all'>;
    conversations: number;
    bookings: number;
    actual_cost_microusd: number;
    billable_cost_microusd: number;
  }>;
  intent_breakdown: Array<{ intent: string; runs: number }>;
  tool_breakdown: Array<{ tool_name: string; calls: number }>;
  department_activity: Array<{ department: string; appointments: number }>;
  health: {
    knowledge_chunks: number;
    last_knowledge_ingestion: string | null;
    stuck_runs: number;
    failed_messages_24h: number;
    database_bytes: number;
  };
}

export interface DashboardData {
  kpis: DashboardKpis | null;
  recentAppointments: DashboardAppointment[];
  doctorStats: DashboardDoctorStat[];
  loading: boolean;
  hasError: boolean;
  errors: string[];
}
