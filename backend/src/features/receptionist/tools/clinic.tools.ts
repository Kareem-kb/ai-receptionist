import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getClinicOperations } from '@/features/clinic/clinic.service.js';
import { executeReceptionistTool } from './tool-result.js';

export const getClinicOperationsTool = tool(
  async (input) =>
    executeReceptionistTool('get_clinic_operations', () => getClinicOperations(input)),
  {
    name: 'get_clinic_operations',
    description:
      'Read authoritative clinic hours, timezone, closures, location, parking, or booking-window policy. Use it before explanatory knowledge search for operational facts.',
    schema: z.object({
      topic: z.enum(['all', 'hours', 'location', 'parking', 'booking_policy']),
      language: z.enum(['en', 'ar']),
    }),
  }
);
