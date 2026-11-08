import { getDoctorRoutingOptions } from '@/features/catalog/doctor-routing.service.js';
import {
  listActivePromotions,
  listCatalogServices,
  resolveService,
} from '@/features/catalog/service-resolution.service.js';
import { hasOfferIntent, hasPriceIntent } from '@/features/receptionist/agent/price-grounding.js';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { executeReceptionistTool } from './tool-result.js';

export const resolveServiceTool = tool(
  async (input, config) => {
    const currentUserText = config.configurable?.currentUserText;
    const pricingRequired = typeof currentUserText === 'string' && hasPriceIntent(currentUserText);
    const offersRequired = typeof currentUserText === 'string' && hasOfferIntent(currentUserText);
    return executeReceptionistTool('resolve_service', () =>
      resolveService({
        query: input.query,
        language: input.language,
        serviceId: input.serviceId ?? undefined,
        department: input.department ?? undefined,
        includePricing: pricingRequired || input.includePricing,
        includeOffers: offersRequired || input.includeOffers,
      })
    );
  },
  {
    name: 'resolve_service',
    description:
      'Resolve one named service or procedure against the approved catalog. Use it for service details, fixed published price, active promotions, package components, or service-specific clinical rules. The catalog does not establish insurance coverage, patient age eligibility, price ranges, starting prices, or individual quotations; never infer those.',
    schema: z.object({
      query: z
        .string()
        .min(2)
        .describe(
          'Concise service requested by the patient, preserving relevant specialty or procedure terms.'
        ),
      language: z.enum(['en', 'ar']),
      serviceId: z
        .string()
        .uuid()
        .nullable()
        .default(null)
        .describe('Approved service ID from a preceding resolve_service result, otherwise null.'),
      department: z
        .string()
        .nullable()
        .default(null)
        .describe('Known catalog department, otherwise null.'),
      includePricing: z
        .boolean()
        .default(false)
        .describe(
          'True when the patient asks about price, cost, insurance, inclusions, or package value.'
        ),
      includeOffers: z
        .boolean()
        .default(false)
        .describe('True when the patient asks about a promotion, discount, or offer.'),
    }),
  }
);

export const listServicesTool = tool(
  async (input) => executeReceptionistTool('list_services', () => listCatalogServices(input)),
  {
    name: 'list_services',
    description:
      'List the approved service categories and a few real service examples. Use only for broad questions about the clinic’s services or departments; it does not return prices.',
    schema: z.object({ language: z.enum(['en', 'ar']) }),
  }
);

export const listActivePromotionsTool = tool(
  async (input) =>
    executeReceptionistTool('list_active_promotions', () => listActivePromotions(input)),
  {
    name: 'list_active_promotions',
    description:
      'List up to three currently active approved promotions and their approved services. Use for broad questions about current offers, discounts, or promotions when the patient has not named a service. It does not verify individual eligibility.',
    schema: z.object({ language: z.enum(['en', 'ar']) }),
  }
);

export const findQualifiedDoctorsTool = tool(
  async (input) =>
    executeReceptionistTool('find_qualified_doctors', () =>
      getDoctorRoutingOptions({
        mode: input.mode,
        patientNeed: input.patientNeed ?? undefined,
        doctorName: input.doctorName ?? undefined,
        doctorRank: input.doctorRank ?? undefined,
        spokenLanguage: input.spokenLanguage ?? undefined,
        language: input.language,
        department: input.department ?? undefined,
        serviceIds: input.serviceIds ?? undefined,
      })
    ),
  {
    name: 'find_qualified_doctors',
    description:
      'Find bookable doctors by patient need, name, approved service, department or specialty, spoken language, or professional rank. Returns only whitelisted routing fields and approved service IDs. It does not diagnose or establish age eligibility.',
    schema: z
      .object({
        mode: z.enum(['match_need', 'by_name', 'by_department', 'by_language', 'by_rank']),
        patientNeed: z.string().min(2).nullable().default(null),
        doctorName: z.string().min(2).nullable().default(null),
        doctorRank: z.string().min(2).nullable().default(null),
        spokenLanguage: z.string().min(2).nullable().default(null),
        language: z.enum(['en', 'ar']),
        department: z.string().nullable().default(null),
        serviceIds: z
          .array(z.string().uuid())
          .nullable()
          .default(null)
          .describe('Approved service IDs from resolve_service, otherwise null.'),
      })
      .superRefine((value, context) => {
        if (value.mode === 'match_need' && !value.patientNeed)
          context.addIssue({
            code: 'custom',
            path: ['patientNeed'],
            message: 'patientNeed is required for match_need.',
          });
        if (value.mode === 'by_name' && !value.doctorName)
          context.addIssue({
            code: 'custom',
            path: ['doctorName'],
            message: 'doctorName is required for by_name.',
          });
        if (value.mode === 'by_department' && !value.department)
          context.addIssue({
            code: 'custom',
            path: ['department'],
            message: 'department is required for by_department.',
          });
        if (value.mode === 'by_language' && !value.spokenLanguage)
          context.addIssue({
            code: 'custom',
            path: ['spokenLanguage'],
            message: 'spokenLanguage is required for by_language.',
          });
        if (value.mode === 'by_rank' && !value.doctorRank)
          context.addIssue({
            code: 'custom',
            path: ['doctorRank'],
            message: 'doctorRank is required for by_rank.',
          });
      }),
  }
);
