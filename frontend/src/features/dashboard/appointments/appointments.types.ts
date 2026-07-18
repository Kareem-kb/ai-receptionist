export type AppointmentStatus = 'scheduled' | 'cancelled' | 'rescheduled' | 'completed' | 'no_show';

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

export interface CalendarResponse {
  appointments: DashboardAppointment[];
  doctors: DashboardDoctor[];
}
