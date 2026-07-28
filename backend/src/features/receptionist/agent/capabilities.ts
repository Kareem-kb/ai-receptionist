import type { StructuredToolInterface } from '@langchain/core/tools';
import { searchClinicKnowledgeBase } from '@/features/receptionist/tools/knowledge.tools.js';
import {
  checkAvailability,
  proposeAppointmentAction,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
  getPatientBookings,
} from '@/features/receptionist/tools/appointments.tools.js';
import {
  confirmPhoneVerificationTool,
  startPhoneVerificationTool,
} from '@/features/receptionist/tools/identity.tools.js';
import {
  findQualifiedDoctorsTool,
  listActivePromotionsTool,
  listServicesTool,
  resolveServiceTool,
} from '@/features/receptionist/tools/catalog.tools.js';
import { getClinicOperationsTool } from '@/features/receptionist/tools/clinic.tools.js';

export const agentTools: StructuredToolInterface[] = [
  resolveServiceTool,
  listActivePromotionsTool,
  listServicesTool,
  findQualifiedDoctorsTool,
  getClinicOperationsTool,
  searchClinicKnowledgeBase,
  checkAvailability,
  getPatientBookings,
  startPhoneVerificationTool,
  confirmPhoneVerificationTool,
  proposeAppointmentAction,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
];

const requiredTools = new Set(agentTools.map((tool) => tool.name));
if (requiredTools.size !== agentTools.length) throw new Error('Duplicate receptionist tool name.');
