import type { AppointmentActionContext } from '@/features/appointments/appointments.service.js';
import {
  bookAppointment as bookAppointmentService,
  cancelAppointment as cancelAppointmentService,
  getPatientBookings as getPatientBookingsService,
  proposeAppointmentAction as proposeAppointmentActionService,
  rescheduleAppointment as rescheduleAppointmentService,
} from '@/features/appointments/appointments.service.js';
import { checkAvailability as checkAvailabilityService } from '@/features/appointments/availability.service.js';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { executeReceptionistTool } from './tool-result.js';

const actionContext = (config: unknown): AppointmentActionContext => {
  const configurable = (config as { configurable?: Record<string, unknown> } | undefined)
    ?.configurable;
  return {
    conversationId:
      typeof configurable?.thread_id === 'string' ? configurable.thread_id : undefined,
    channelIdentityId:
      typeof configurable?.channelIdentityId === 'string'
        ? configurable.channelIdentityId
        : undefined,
    analyticsRunId:
      typeof configurable?.analyticsRunId === 'string' ? configurable.analyticsRunId : undefined,
    currentUserText:
      typeof configurable?.currentUserText === 'string' ? configurable.currentUserText : undefined,
    identityVerified: configurable?.identityVerified === true,
    patientPhone:
      typeof configurable?.patientPhone === 'string' ? configurable.patientPhone : undefined,
    customerId: typeof configurable?.customerId === 'string' ? configurable.customerId : undefined,
  };
};

export const checkAvailability = tool(
  (input) =>
    executeReceptionistTool('check_availability', () =>
      checkAvailabilityService({
        ...input,
        doctorName: input.doctorName ?? undefined,
        department: input.department ?? undefined,
        date: input.date ?? undefined,
        timeOfDay: input.timeOfDay ?? undefined,
        exactTime: input.exactTime ?? undefined,
        eligibleDoctorIds: input.eligibleDoctorIds ?? undefined,
        serviceId: input.serviceId ?? undefined,
      })
    ),
  {
    name: 'check_availability',
    description:
      'Read live bookable slots from structured clinic operations, doctor schedules, and existing appointments. Use date_summary for a requested date, exact_time after a time is supplied, and earliest only when the patient explicitly asks for the soonest option.',
    schema: z
      .object({
        mode: z.enum(['date_summary', 'exact_time', 'earliest']),
        doctorName: z
          .string()
          .nullable()
          .default(null)
          .describe('Doctor name to filter by, otherwise null.'),
        department: z
          .string()
          .nullable()
          .default(null)
          .describe('Authoritative department returned by doctor resolution, otherwise null.'),
        date: z
          .string()
          .nullable()
          .default(null)
          .describe(
            'Requested date in the clinic timezone returned by clinic operations. Required for date_summary and exact_time.'
          ),
        timeOfDay: z
          .enum(['morning', 'afternoon', 'evening'])
          .nullable()
          .default(null)
          .describe(
            'Optional time of day to filter by. morning (8 AM-12 PM), afternoon (12 PM-5 PM), evening (5 PM-10 PM).'
          ),
        exactTime: z
          .string()
          .nullable()
          .default(null)
          .describe('Exact patient-requested time. Required only for exact_time.'),
        eligibleDoctorIds: z
          .array(z.string().uuid())
          .nullable()
          .default(null)
          .describe('Eligible doctor IDs returned by find_qualified_doctors. Do not invent IDs.'),
        serviceId: z
          .string()
          .uuid()
          .nullable()
          .default(null)
          .describe(
            'Resolved approved catalog service ID used for qualification, duration, and buffers.'
          ),
      })
      .superRefine((value, context) => {
        if ((value.mode === 'date_summary' || value.mode === 'exact_time') && !value.date) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['date'],
            message: 'date is required for this mode',
          });
        }
        if (value.mode === 'exact_time' && !value.exactTime) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['exactTime'],
            message: 'exactTime is required for exact_time mode',
          });
        }
      }),
  }
);

export const proposeAppointmentAction = tool(
  (input, config) =>
    executeReceptionistTool('propose_appointment_action', () =>
      proposeAppointmentActionService(
        {
          ...input,
          bookingId: input.bookingId ?? undefined,
          slotToken: input.slotToken ?? undefined,
          patientName: input.patientName ?? undefined,
          visitReason: input.visitReason ?? undefined,
          serviceId: input.serviceId ?? undefined,
          language: input.language ?? undefined,
          rememberName: input.rememberName ?? undefined,
        },
        actionContext(config)
      )
    ),
  {
    name: 'propose_appointment_action',
    description:
      'Create a server-side booking, cancellation, or rescheduling proposal after identity and all required fields are available. For booking or rescheduling, visitReason should be a concise neutral summary of the symptoms or requested care the patient already stated; never invent a diagnosis or make the patient repeat known information. This does not mutate an appointment. Present the proposal and wait for an explicit confirmation in a subsequent patient message.',
    schema: z
      .object({
        actionType: z.enum(['book', 'cancel', 'reschedule']),
        bookingId: z
          .string()
          .uuid()
          .nullable()
          .default(null)
          .describe(
            'Appointment ID from get_patient_bookings; required for cancel and reschedule.'
          ),
        slotToken: z
          .string()
          .nullable()
          .default(null)
          .describe(
            'Signed token from an exact check_availability result; required for book and reschedule.'
          ),
        patientName: z.string().min(2).max(160).nullable().default(null),
        visitReason: z
          .string()
          .min(2)
          .max(500)
          .nullable()
          .default(null)
          .describe(
            "Concise neutral summary derived from the patient's stated symptom, requested care, and clarification answers. Include only stated facts and no diagnosis."
          ),
        serviceId: z.string().uuid().nullable().default(null),
        language: z.enum(['en', 'ar']).nullable().default(null),
        rememberName: z
          .boolean()
          .nullable()
          .default(null)
          .describe('True only after the patient consents to storing the display name.'),
      })
      .superRefine((value, context) => {
        if (
          (value.actionType === 'cancel' || value.actionType === 'reschedule') &&
          !value.bookingId
        ) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['bookingId'],
            message: 'bookingId is required',
          });
        }
        if (value.actionType !== 'cancel') {
          for (const field of ['slotToken', 'patientName', 'visitReason'] as const) {
            if (!value[field])
              context.addIssue({
                code: z.ZodIssueCode.custom,
                path: [field],
                message: `${field} is required`,
              });
          }
        }
      }),
  }
);

export const bookAppointment = tool(
  (input, config) =>
    executeReceptionistTool('book_appointment', () =>
      bookAppointmentService(
        { pendingActionId: input.pendingActionId ?? undefined },
        actionContext(config)
      )
    ),
  {
    name: 'book_appointment',
    description:
      'Execute a previously proposed booking. The server rejects missing, same-turn, expired, unverified, or non-explicit confirmation.',
    schema: z.object({
      pendingActionId: z
        .string()
        .nullable()
        .default(null)
        .describe('Signed proposal token returned by propose_appointment_action.'),
    }),
  }
);

export const cancelAppointment = tool(
  (input, config) =>
    executeReceptionistTool('cancel_appointment', () =>
      cancelAppointmentService(
        { pendingActionId: input.pendingActionId ?? undefined },
        actionContext(config)
      )
    ),
  {
    name: 'cancel_appointment',
    description:
      'Execute a previously proposed cancellation. The server requires verified ownership and a subsequent explicit confirmation.',
    schema: z.object({
      pendingActionId: z
        .string()
        .nullable()
        .default(null)
        .describe('Signed proposal token returned by propose_appointment_action.'),
    }),
  }
);

export const rescheduleAppointment = tool(
  (input, config) =>
    executeReceptionistTool('reschedule_appointment', () =>
      rescheduleAppointmentService(
        { pendingActionId: input.pendingActionId ?? undefined },
        actionContext(config)
      )
    ),
  {
    name: 'reschedule_appointment',
    description:
      'Execute a previously proposed reschedule. The server rechecks ownership, slot signature, expiry, and overlap after a subsequent explicit confirmation.',
    schema: z.object({
      pendingActionId: z
        .string()
        .nullable()
        .default(null)
        .describe('Signed proposal token returned by propose_appointment_action.'),
    }),
  }
);

export const getPatientBookings = tool(
  (input, config) =>
    executeReceptionistTool('get_patient_bookings', () =>
      getPatientBookingsService(input, actionContext(config))
    ),
  {
    name: 'get_patient_bookings',
    description:
      'Fetch active appointments for a patient. Use this tool BEFORE trying to cancel or reschedule an appointment to retrieve the correct booking ID.',
    schema: z.object({}),
  }
);
