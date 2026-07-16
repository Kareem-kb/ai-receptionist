import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import {
  bookAppointment as bookAppointmentService,
  cancelAppointment as cancelAppointmentService,
  checkAvailability as checkAvailabilityService,
  getPatientBookings as getPatientBookingsService,
  proposeAppointmentAction as proposeAppointmentActionService,
  rescheduleAppointment as rescheduleAppointmentService,
} from './appointments.service.js';
import { saveWorkflowState } from '@/agent/workflow-state.js';

export const checkAvailability = tool(async (input, config) => {
  const result = await checkAvailabilityService(input);
  if (input.mode === 'exact_time' && result.ok && Array.isArray(result.choices) && result.choices.length === 1) {
    await saveWorkflowState(config, { selectedSlot: result.choices[0] as Record<string, unknown> });
  }
  return result;
}, {
  name: 'check_availability',
  description: 'Read live bookable slots from structured clinic operations, doctor schedules, and existing appointments. Use date_summary for a requested date, exact_time after a time is supplied, and earliest only when the patient explicitly asks for the soonest option.',
  schema: z.object({
    mode: z.enum(['date_summary', 'exact_time', 'earliest']),
    doctorName: z.string().optional().describe('Optional name of the doctor to filter by.'),
    department: z.string().optional().describe('Optional authoritative department filter returned by doctor resolution.'),
    date: z.string().optional().describe('Requested date in Jeddah time. Required for date_summary and exact_time.'),
    timeOfDay: z.enum(['morning', 'afternoon', 'evening']).optional().describe('Optional time of day to filter by. morning (8 AM-12 PM), afternoon (12 PM-5 PM), evening (5 PM-10 PM).'),
    exactTime: z.string().optional().describe('Exact patient-requested time. Required only for exact_time.'),
    eligibleDoctorIds: z.array(z.string().uuid()).optional().describe('Eligible doctor IDs returned by find_qualified_doctors. Do not invent IDs.'),
    serviceId: z.string().uuid().optional().describe('Resolved catalog service ID used to determine duration. Unknown duration produces an assessment slot.'),
  }).superRefine((value, context) => {
    if ((value.mode === 'date_summary' || value.mode === 'exact_time') && !value.date) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['date'], message: 'date is required for this mode' });
    }
    if (value.mode === 'exact_time' && !value.exactTime) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['exactTime'], message: 'exactTime is required for exact_time mode' });
    }
  }),
});

export const proposeAppointmentAction = tool(proposeAppointmentActionService, {
  name: 'propose_appointment_action',
  description: 'Create a server-side booking, cancellation, or rescheduling proposal after identity and all required fields are available. This does not mutate an appointment. Present the proposal and wait for an explicit confirmation in a subsequent patient message.',
  schema: z.object({
    actionType: z.enum(['book', 'cancel', 'reschedule']),
    bookingId: z.string().uuid().optional().describe('Appointment ID from get_patient_bookings; required for cancel and reschedule.'),
    slotToken: z.string().optional().describe('Signed token from an exact check_availability result; required for book and reschedule.'),
    patientName: z.string().min(2).max(160).optional(),
    visitReason: z.string().min(2).max(500).optional(),
    serviceId: z.string().uuid().optional(),
    language: z.enum(['en', 'ar']).optional(),
    rememberName: z.boolean().optional().describe('True only after the patient consents to storing the display name.'),
  }).superRefine((value, context) => {
    if ((value.actionType === 'cancel' || value.actionType === 'reschedule') && !value.bookingId) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['bookingId'], message: 'bookingId is required' });
    }
    if (value.actionType !== 'cancel') {
      for (const field of ['slotToken', 'patientName', 'visitReason'] as const) {
        if (!value[field]) context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${field} is required` });
      }
    }
  }),
});

export const bookAppointment = tool(bookAppointmentService, {
  name: 'book_appointment',
  description: 'Execute a previously proposed booking. The server rejects missing, same-turn, expired, unverified, or non-explicit confirmation.',
  schema: z.object({ pendingActionId: z.string().uuid().optional().describe('Optional. The server selects the latest valid pending booking in this conversation when omitted.') }),
});

export const cancelAppointment = tool(cancelAppointmentService, {
  name: 'cancel_appointment',
  description: 'Execute a previously proposed cancellation. The server requires verified ownership and a subsequent explicit confirmation.',
  schema: z.object({ pendingActionId: z.string().uuid().optional().describe('Optional. The server selects the latest valid pending cancellation in this conversation when omitted.') }),
});

export const rescheduleAppointment = tool(rescheduleAppointmentService, {
  name: 'reschedule_appointment',
  description: 'Execute a previously proposed reschedule. The server rechecks ownership, slot signature, expiry, and overlap after a subsequent explicit confirmation.',
  schema: z.object({ pendingActionId: z.string().uuid().optional().describe('Optional. The server selects the latest valid pending reschedule in this conversation when omitted.') }),
});

export const getPatientBookings = tool(getPatientBookingsService, {
  name: 'get_patient_bookings',
  description: 'Fetch active appointments for a patient. Use this tool BEFORE trying to cancel or reschedule an appointment to retrieve the correct booking ID.',
  schema: z.object({}),
});
