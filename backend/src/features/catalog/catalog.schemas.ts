import { z } from 'zod';
import { offerEligibilitySchema } from './offer-eligibility.js';
import { normalizeDoctorLanguages } from './doctor-languages.js';
import { canonicalDoctorRank } from './doctor-ranks.js';

const serviceCategories = [
  'consultation',
  'laboratory',
  'imaging',
  'diagnostic',
  'nursing',
  'procedure',
  'physiotherapy',
  'dental',
  'aesthetic',
  'device',
  'medication_administration',
  'package',
  'administrative',
] as const;
const serviceStatuses = ['draft', 'active', 'inactive', 'retired'] as const;
const safetyLevels = ['routine', 'clinician_directed', 'urgent', 'emergency'] as const;
const priceTypes = ['fixed', 'range', 'starting_at', 'included', 'quote_required'] as const;
const offerStatuses = ['draft', 'active', 'inactive', 'expired'] as const;
const discountTypes = ['percentage', 'fixed_amount', 'fixed_price', 'informational'] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const doctorLanguagesSchema = z
  .array(z.string().trim().min(1).max(100))
  .min(1)
  .max(20)
  .transform(normalizeDoctorLanguages);

export const catalogDepartmentSchema = z.object({
  nameEn: z.string().trim().min(2).max(200),
  nameAr: z.string().trim().min(2).max(200),
});

export const catalogServiceUpdateSchema = z
  .object({
    nphiesCode: z.string().trim().max(100).nullable(),
    loincCode: z.string().trim().max(100).nullable(),
    nameEn: z.string().trim().min(2).max(200),
    nameAr: z.string().trim().min(2).max(200),
    descriptionEn: z.string().trim().max(4000),
    descriptionAr: z.string().trim().max(4000),
    category: z.enum(serviceCategories),
    department: z.string().trim().max(200).nullable(),
    unit: z.string().trim().min(1).max(100),
    adultApplicable: z.boolean(),
    pediatricApplicable: z.boolean(),
    minAgeYears: z.number().min(0).max(130).nullable(),
    maxAgeYears: z.number().min(0).max(130).nullable(),
    assessmentRequired: z.boolean(),
    prescriptionRequired: z.boolean(),
    physicianOrderRequired: z.boolean(),
    safetyLevel: z.enum(safetyLevels),
    safetyNotesEn: z.string().trim().max(4000),
    safetyNotesAr: z.string().trim().max(4000),
    searchAliasesEn: z.array(z.string().trim().min(1).max(200)).max(100),
    searchAliasesAr: z.array(z.string().trim().min(1).max(200)).max(100),
    status: z.enum(serviceStatuses),
    reviewDate: isoDate.nullable(),
  })
  .superRefine((value, context) => {
    if (value.status === 'retired') {
      context.addIssue({
        code: 'custom',
        path: ['status'],
        message:
          'Retire services using the retirement action so dependent catalog rows are retired safely.',
      });
    }
    if (!value.adultApplicable && !value.pediatricApplicable) {
      context.addIssue({
        code: 'custom',
        path: ['adultApplicable'],
        message: 'Select at least one age group.',
      });
    }
    if (
      value.minAgeYears !== null &&
      value.maxAgeYears !== null &&
      value.maxAgeYears < value.minAgeYears
    ) {
      context.addIssue({
        code: 'custom',
        path: ['maxAgeYears'],
        message: 'Maximum age must be greater than or equal to minimum age.',
      });
    }
    if (
      (value.prescriptionRequired || value.physicianOrderRequired) &&
      (value.safetyLevel !== 'clinician_directed' || !value.safetyNotesEn || !value.safetyNotesAr)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['safetyLevel'],
        message:
          'Services requiring a prescription or physician order need bilingual, clinician-directed safety notes.',
      });
    }
  });

export const catalogServiceCreateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9][A-Z0-9._-]+$/)
      .max(100),
    service: catalogServiceUpdateSchema,
  })
  .superRefine((value, context) => {
    if (value.service.status === 'active') {
      context.addIssue({
        code: 'custom',
        path: ['service', 'status'],
        message:
          'Create the service as draft or inactive, add an approved price, then activate it.',
      });
    }
  });

export const catalogPriceCreateSchema = z
  .object({
    variantId: z.string().uuid().nullable(),
    priceType: z.enum(priceTypes),
    amountMin: z.number().min(0).nullable(),
    amountMax: z.number().min(0).nullable(),
    insuranceNoteEn: z.string().trim().max(2000),
    insuranceNoteAr: z.string().trim().max(2000),
    inclusionsEn: z.array(z.string().trim().min(1).max(300)).max(50),
    inclusionsAr: z.array(z.string().trim().min(1).max(300)).max(50),
    exclusionsEn: z.array(z.string().trim().min(1).max(300)).max(50),
    exclusionsAr: z.array(z.string().trim().min(1).max(300)).max(50),
    requiredConsumablesEn: z.array(z.string().trim().min(1).max(300)).max(50),
    requiredConsumablesAr: z.array(z.string().trim().min(1).max(300)).max(50),
    effectiveFrom: isoDate,
    effectiveTo: isoDate.nullable(),
    approvalStatus: z.enum(['draft', 'approved']),
    reviewDate: isoDate.nullable(),
  })
  .superRefine((value, context) => {
    const numeric = ['fixed', 'range', 'starting_at'].includes(value.priceType);
    if (numeric && value.amountMin === null) {
      context.addIssue({
        code: 'custom',
        path: ['amountMin'],
        message: 'This price type requires a minimum amount.',
      });
    }
    if (value.priceType === 'fixed' && value.amountMin !== value.amountMax) {
      context.addIssue({
        code: 'custom',
        path: ['amountMax'],
        message: 'A fixed price requires equal minimum and maximum amounts.',
      });
    }
    if (
      value.priceType === 'range' &&
      (value.amountMax === null || value.amountMin === null || value.amountMax < value.amountMin)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['amountMax'],
        message: 'A range requires a maximum greater than or equal to its minimum.',
      });
    }
    if (value.priceType === 'starting_at' && value.amountMax !== null) {
      context.addIssue({
        code: 'custom',
        path: ['amountMax'],
        message: 'Starting-at prices cannot have a maximum.',
      });
    }
    if (
      ['included', 'quote_required'].includes(value.priceType) &&
      (value.amountMin !== null || value.amountMax !== null)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['amountMin'],
        message: 'Included and quote-required prices cannot contain amounts.',
      });
    }
    if (value.effectiveTo && value.effectiveTo < value.effectiveFrom) {
      context.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'The end date cannot precede the start date.',
      });
    }
    if (value.approvalStatus === 'approved' && !value.reviewDate) {
      context.addIssue({
        code: 'custom',
        path: ['reviewDate'],
        message: 'Approved prices require a review date.',
      });
    }
  });

export const catalogVariantSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9][A-Z0-9._-]+$/)
      .max(100),
    scopeType: z.enum(['service', 'doctor', 'department', 'rank', 'age']),
    doctorId: z.string().uuid().nullable(),
    department: z.string().trim().min(2).max(200).nullable(),
    doctorRank: z
      .string()
      .trim()
      .min(2)
      .max(200)
      .nullable()
      .transform((rank) => (rank === null ? null : (canonicalDoctorRank(rank) ?? rank))),
    adultApplicable: z.boolean().nullable(),
    pediatricApplicable: z.boolean().nullable(),
    minAgeYears: z.number().min(0).max(130).nullable(),
    maxAgeYears: z.number().min(0).max(130).nullable(),
    nameEn: z.string().trim().min(1).max(200).nullable(),
    nameAr: z.string().trim().min(1).max(200).nullable(),
    status: z.enum(['active', 'inactive', 'retired']),
  })
  .superRefine((value, context) => {
    if (value.scopeType === 'service') {
      context.addIssue({
        code: 'custom',
        path: ['scopeType'],
        message: 'Use the base service price instead of a service-scoped variant.',
      });
    }
    const requiredByScope = {
      doctor: value.doctorId,
      department: value.department,
      rank: value.doctorRank,
    } as const;
    const required = requiredByScope[value.scopeType as keyof typeof requiredByScope];
    if (required === null) {
      context.addIssue({
        code: 'custom',
        path: [
          value.scopeType === 'doctor'
            ? 'doctorId'
            : value.scopeType === 'department'
              ? 'department'
              : 'doctorRank',
        ],
        message: `The ${value.scopeType} scope requires its matching value.`,
      });
    }
    if (value.scopeType !== 'doctor' && value.doctorId !== null)
      context.addIssue({ code: 'custom', path: ['doctorId'], message: 'Unexpected doctor.' });
    if (value.scopeType !== 'department' && value.department !== null)
      context.addIssue({ code: 'custom', path: ['department'], message: 'Unexpected department.' });
    if (value.scopeType !== 'rank' && value.doctorRank !== null)
      context.addIssue({ code: 'custom', path: ['doctorRank'], message: 'Unexpected rank.' });
    if (
      value.scopeType === 'rank' &&
      value.doctorRank !== null &&
      canonicalDoctorRank(value.doctorRank) === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['doctorRank'],
        message: 'Use General Practitioner, Specialist, or Consultant for a rank route.',
      });
    }
    if (
      value.minAgeYears !== null &&
      value.maxAgeYears !== null &&
      value.maxAgeYears < value.minAgeYears
    ) {
      context.addIssue({
        code: 'custom',
        path: ['maxAgeYears'],
        message: 'Maximum age must be greater than or equal to minimum age.',
      });
    }
    if (
      value.scopeType === 'age' &&
      value.adultApplicable !== true &&
      value.pediatricApplicable !== true
    ) {
      context.addIssue({
        code: 'custom',
        path: ['adultApplicable'],
        message: 'An age variant must apply to adults or children.',
      });
    }
    const hasOptionalAgeRule =
      value.adultApplicable !== null ||
      value.pediatricApplicable !== null ||
      value.minAgeYears !== null ||
      value.maxAgeYears !== null;
    if (
      value.scopeType !== 'age' &&
      hasOptionalAgeRule &&
      value.adultApplicable !== true &&
      value.pediatricApplicable !== true
    ) {
      context.addIssue({
        code: 'custom',
        path: ['adultApplicable'],
        message: 'Age-restricted routing must apply to adults or children.',
      });
    }
  });

export const priceStatusSchema = z
  .object({
    approvalStatus: z.enum(['approved', 'retired']),
    reviewDate: isoDate.nullable(),
  })
  .superRefine((value, context) => {
    if (value.approvalStatus === 'approved' && !value.reviewDate) {
      context.addIssue({
        code: 'custom',
        path: ['reviewDate'],
        message: 'Approved prices require a review date.',
      });
    }
  });

export const catalogOfferSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9][A-Z0-9._-]+$/)
      .max(100),
    nameEn: z.string().trim().min(2).max(200),
    nameAr: z.string().trim().min(2).max(200),
    descriptionEn: z.string().trim().min(2).max(2000),
    descriptionAr: z.string().trim().min(2).max(2000),
    serviceId: z.string().uuid().nullable(),
    category: z.enum(serviceCategories).nullable(),
    department: z.string().trim().max(200).nullable(),
    discountType: z.enum(discountTypes),
    discountValue: z.number().min(0).nullable(),
    eligibility: offerEligibilitySchema,
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    priority: z.number().int().min(0).max(10000),
    status: z.enum(offerStatuses),
    reviewDate: isoDate.nullable(),
  })
  .superRefine((value, context) => {
    const targets = [value.serviceId, value.category, value.department].filter(
      (target) => target !== null
    );
    if (targets.length > 1) {
      context.addIssue({
        code: 'custom',
        path: ['serviceId'],
        message: 'An offer must target only one service, category, or department.',
      });
    }
    if ((value.discountType === 'informational') !== (value.discountValue === null)) {
      context.addIssue({
        code: 'custom',
        path: ['discountValue'],
        message: 'Informational offers have no value; other discount types require one.',
      });
    }
    if (
      value.discountType === 'percentage' &&
      (value.discountValue === null || value.discountValue <= 0 || value.discountValue > 100)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['discountValue'],
        message: 'Percentage discounts must be greater than 0 and no more than 100.',
      });
    }
    if (value.endsAt && value.endsAt <= value.startsAt) {
      context.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'Offer end time must follow its start time.',
      });
    }
  });

export const doctorProfileSchema = z.object({
  nameAr: z.string().trim().min(2).max(200),
  biographyEn: z.string().trim().max(4000),
  biographyAr: z.string().trim().max(4000),
  expertiseEn: z.array(z.string().trim().min(1).max(300)).max(50),
  expertiseAr: z.array(z.string().trim().min(1).max(300)).max(50),
  symptomKeywordsEn: z.array(z.string().trim().min(1).max(200)).max(100),
  symptomKeywordsAr: z.array(z.string().trim().min(1).max(200)).max(100),
  ageGroups: z
    .array(
      z
        .string()
        .trim()
        .regex(/^(?:adult|pediatric|neonatal|pediatric_\d+(?:\.\d+)?_plus)$/)
    )
    .min(1)
    .max(20),
  status: z.enum(['active', 'inactive']),
  reviewDate: isoDate.nullable(),
});

export const doctorCreateSchema = z.object({
  name: z.string().trim().min(2).max(200),
  department: z.string().trim().min(2).max(200),
  rank: z.string().trim().min(2).max(200),
  languages: doctorLanguagesSchema,
  clinicalFocus: z.string().trim().min(2).max(4000),
  scheduleSummary: z.string().trim().min(2).max(2000),
  profile: doctorProfileSchema,
});

export const doctorUpdateSchema = doctorProfileSchema.extend({
  name: z.string().trim().min(2).max(200),
  department: z.string().trim().min(2).max(200),
  rank: z.string().trim().min(2).max(200),
  languages: doctorLanguagesSchema,
  clinicalFocus: z.string().trim().min(2).max(4000),
  scheduleSummary: z.string().trim().min(2).max(2000),
});

export const packageComponentsSchema = z
  .object({
    components: z
      .array(
        z.object({
          serviceId: z.string().uuid(),
          quantity: z.number().positive().max(1000),
          notesEn: z.string().trim().max(1000),
          notesAr: z.string().trim().max(1000),
        })
      )
      .max(100),
  })
  .superRefine((value, context) => {
    const ids = value.components.map((component) => component.serviceId);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: 'custom',
        path: ['components'],
        message: 'A package cannot contain the same service more than once.',
      });
    }
  });

export const careGuidanceSchema = z.object({
  topicEn: z.string().trim().min(2).max(200),
  topicAr: z.string().trim().min(2).max(200),
  symptomKeywordsEn: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
  symptomKeywordsAr: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
  redFlagsEn: z.array(z.string().trim().min(1).max(300)).max(50),
  redFlagsAr: z.array(z.string().trim().min(1).max(300)).max(50),
  comfortGuidanceEn: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
  comfortGuidanceAr: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
  recommendedDepartment: z.string().trim().max(200).nullable(),
  safetyLevel: z.enum(['routine', 'urgent', 'emergency']),
  escalationEn: z.string().trim().min(2).max(2000),
  escalationAr: z.string().trim().min(2).max(2000),
});

export const guidanceApprovalSchema = z.object({
  status: z.enum(['approved', 'retired']),
  reviewDate: isoDate,
});
