import type { StructuredToolInterface } from '@langchain/core/tools';
import { searchClinicKnowledgeBase } from '@/features/knowledge/knowledge.tools.js';
import {
  checkAvailability,
  proposeAppointmentAction,
  bookAppointment,
  cancelAppointment,
  rescheduleAppointment,
  getPatientBookings,
} from '@/features/appointments/appointments.tools.js';
import { confirmPhoneVerificationTool, startPhoneVerificationTool } from '@/features/identity/identity.tools.js';
import { getCareGuidanceTool, findQualifiedDoctorsTool, resolveServiceTool } from '@/features/catalog/catalog.tools.js';
import { getClinicOperationsTool } from '@/features/operations/clinic-operations.tools.js';

export const agentTools: StructuredToolInterface[] = [
  getCareGuidanceTool,
  resolveServiceTool,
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
