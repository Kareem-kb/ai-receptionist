import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getClinicOperations } from '@/features/clinic/clinic.service.js';

export const getClinicOperationsTool = tool(
  async (input) => JSON.stringify(await getClinicOperations(input)),
  {
    name: 'get_clinic_operations',
    description: 'Authoritative structured lookup for clinic hours, Jeddah timezone, breaks, location, parking, and booking-window policy. Use this before explanatory knowledge search for operational facts.',
    schema: z.object({
      topic: z.enum(['all', 'hours', 'location', 'parking', 'booking_policy']).default('all'),
      language: z.enum(['en', 'ar']),
    }),
  },
);
