import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getCareGuidance } from '@/features/catalog/care-guidance.service.js';
import { getDoctorRoutingOptions } from '@/features/catalog/doctor-routing.service.js';
import { getServiceSalesOptions, resolveService } from '@/features/catalog/service-resolution.service.js';
import { saveWorkflowState } from '@/features/receptionist/workflow-state.repository.js';

export const resolveServiceTool = tool(
  async (input, config) => {
    const result = await resolveService(input);
    const service = 'service' in result ? result.service as { serviceId?: string } | undefined : undefined;
    if (result.matchStatus === 'resolved' || result.matchStatus === 'priced' || result.matchStatus === 'price_options') {
      await saveWorkflowState(config, { selectedServiceId: service?.serviceId });
    }
    return JSON.stringify(result);
  },
  {
    name: 'resolve_service',
    description: 'Authoritative outpatient service resolver. Use for every named service or procedure. It can return service status, requirements, age limits, variants, package components, scheduling policy, and optionally approved pricing and one eligible offer.',
    schema: z.object({
      query: z.string().min(2).describe('Concise service requested by the patient, preserving relevant specialty or procedure terms.'),
      language: z.enum(['en', 'ar']),
      department: z.string().optional(),
      doctorName: z.string().optional(),
      doctorRank: z.string().optional(),
      ageGroup: z.enum(['adult', 'pediatric']).optional(),
      ageYears: z.number().min(0).max(130).optional().describe('Patient age in years when known; required to enforce numeric pediatric or adult limits.'),
      paymentType: z.enum(['cash', 'self_pay', 'insurance', 'unknown']).default('unknown'),
      includePricing: z.boolean().default(false).describe('True only when the patient asked about price, cost, insurance, or package value.'),
      includeOffers: z.boolean().default(false).describe('True only when the patient asked about offers or pricing and routine safety allows it.'),
    }),
  },
);

export const getServiceSalesOptionsTool = tool(
  async (input) => JSON.stringify(await getServiceSalesOptions(input)),
  {
    name: 'get_service_sales_options',
    description: 'Compatibility pricing resolver. New agent composition uses resolve_service.',
    schema: z.object({
      query: z.string().min(2),
      language: z.enum(['en', 'ar']),
      department: z.string().optional(),
      doctorName: z.string().optional(),
      doctorRank: z.string().optional(),
      ageGroup: z.enum(['adult', 'pediatric']).optional(),
      ageYears: z.number().min(0).max(130).optional(),
      paymentType: z.enum(['cash', 'self_pay', 'insurance', 'unknown']).default('unknown'),
    }),
  },
);

export const findQualifiedDoctorsTool = tool(
  async (input, config) => {
    const result = await getDoctorRoutingOptions(input);
    await saveWorkflowState(config, { eligibleDoctorIds: result.doctors.map((doctor) => doctor.doctorId) });
    return JSON.stringify(result);
  },
  {
    name: 'find_qualified_doctors',
    description: 'Authoritative doctor resolver for stated needs, named doctors, departments, supported languages, age eligibility, credentials, and expertise. It routes but does not diagnose.',
    schema: z.object({
      mode: z.enum(['match_need', 'by_name', 'by_department', 'by_language']).default('match_need'),
      patientNeed: z.string().min(2).optional(),
      doctorName: z.string().min(2).optional(),
      spokenLanguage: z.string().min(2).optional(),
      language: z.enum(['en', 'ar']),
      department: z.string().optional(),
      ageGroup: z.enum(['adult', 'pediatric']).optional(),
      ageYears: z.number().min(0).max(130).optional(),
    }).superRefine((value, context) => {
      if (value.mode === 'match_need' && !value.patientNeed) context.addIssue({ code: 'custom', path: ['patientNeed'], message: 'patientNeed is required for match_need.' });
      if (value.mode === 'by_name' && !value.doctorName) context.addIssue({ code: 'custom', path: ['doctorName'], message: 'doctorName is required for by_name.' });
      if (value.mode === 'by_language' && !value.spokenLanguage) context.addIssue({ code: 'custom', path: ['spokenLanguage'], message: 'spokenLanguage is required for by_language.' });
    }),
  },
);

export const getDoctorRoutingOptionsTool = tool(
  async (input) => JSON.stringify(await getDoctorRoutingOptions(input)),
  {
    name: 'get_doctor_routing_options',
    description: 'Compatibility doctor-routing tool. New agent composition uses find_qualified_doctors.',
    schema: z.object({
      symptoms: z.string().min(2), language: z.enum(['en', 'ar']), department: z.string().optional(),
      ageGroup: z.enum(['adult', 'pediatric']).optional(), ageYears: z.number().min(0).max(130).optional(),
    }),
  },
);

export const getCareGuidanceTool = tool(
  async (input) => JSON.stringify(await getCareGuidance(input)),
  {
    name: 'get_care_guidance',
    description: 'Screen the patient message for emergency/urgent routing and retrieve only clinician-approved non-drug comfort guidance. Call before pricing or offers when symptoms, pain, oxygen, insulin, IV fluids, injections, or treatment advice are discussed.',
    schema: z.object({
      patientMessage: z.string().min(2).describe('The patient symptom or treatment question, kept as close as possible to their own words.'),
      language: z.enum(['en', 'ar']),
    }),
  },
);
