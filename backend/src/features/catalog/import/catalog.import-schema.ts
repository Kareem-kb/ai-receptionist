import { z } from 'zod';
import { canonicalDoctorRank } from '../doctor-ranks.js';
import { offerEligibilitySchema } from '../offer-eligibility.js';

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const optionalText = z.preprocess(emptyToUndefined, z.string().trim().optional());
const requiredText = z.string().trim().min(1);
const optionalNumber = z.preprocess(emptyToUndefined, z.coerce.number().nonnegative().optional());
const optionalDate = z.preprocess(emptyToUndefined, z.iso.date().optional());
const optionalDateTime = z.preprocess(
  emptyToUndefined,
  z.iso.datetime({ offset: true }).optional()
);
const jsonObjectText = z.string().superRefine((value, context) => {
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      context.addIssue({ code: 'custom', message: 'Expected a JSON object.' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'Expected valid JSON.' });
  }
});
const offerEligibilityJson = jsonObjectText.superRefine((value, context) => {
  try {
    const parsed = offerEligibilitySchema.safeParse(JSON.parse(value));
    if (!parsed.success) {
      context.addIssue({
        code: 'custom',
        message: parsed.error.issues[0]?.message ?? 'Invalid offer eligibility rules.',
      });
    }
  } catch {
    // jsonObjectText reports malformed JSON.
  }
});
const tsvBoolean = z.preprocess((value) => {
  if (value === true || value === 'true' || value === 'TRUE' || value === '1') return true;
  if (value === false || value === 'false' || value === 'FALSE' || value === '0') return false;
  return value;
}, z.boolean());

export const splitList = (value: string | undefined): string[] =>
  value
    ?.split(';')
    .map((item) => item.trim())
    .filter(Boolean) ?? [];

export const serviceRowSchema = z.object({
  code: requiredText.regex(/^[A-Z0-9][A-Z0-9._-]+$/),
  nphies_code: optionalText,
  loinc_code: optionalText,
  name_en: requiredText,
  name_ar: requiredText,
  description_en: z.string(),
  description_ar: z.string(),
  category: z.enum([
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
  ]),
  department: optionalText,
  unit: requiredText,
  adult_applicable: tsvBoolean,
  pediatric_applicable: tsvBoolean,
  min_age_years: optionalNumber,
  max_age_years: optionalNumber,
  assessment_required: tsvBoolean,
  prescription_required: tsvBoolean,
  physician_order_required: tsvBoolean,
  safety_level: z.enum(['routine', 'clinician_directed', 'urgent', 'emergency']),
  safety_notes_en: z.string(),
  safety_notes_ar: z.string(),
  status: z.enum(['draft', 'active', 'inactive', 'retired']),
  source: requiredText,
  approver: optionalText,
  review_date: optionalDate,
  aliases_en: z.string(),
  aliases_ar: z.string(),
});

export const variantRowSchema = z
  .object({
    service_code: requiredText,
    code: requiredText.regex(/^[A-Z0-9][A-Z0-9._-]+$/),
    scope_type: z.enum(['service', 'doctor', 'department', 'rank', 'age']),
    doctor_name: optionalText,
    department: optionalText,
    doctor_rank: optionalText.transform((rank) =>
      rank === undefined ? undefined : (canonicalDoctorRank(rank) ?? rank)
    ),
    adult_applicable: z.preprocess(emptyToUndefined, tsvBoolean.optional()),
    pediatric_applicable: z.preprocess(emptyToUndefined, tsvBoolean.optional()),
    min_age_years: optionalNumber,
    max_age_years: optionalNumber,
    name_en: optionalText,
    name_ar: optionalText,
    status: z.enum(['active', 'inactive', 'retired']),
  })
  .superRefine((value, context) => {
    if (value.scope_type === 'service') {
      context.addIssue({
        code: 'custom',
        path: ['scope_type'],
        message: 'Use the base service price instead of a service-scoped variant.',
      });
    }
    const selectors = {
      doctor: value.doctor_name,
      department: value.department,
      rank: value.doctor_rank,
    } as const;
    const required = selectors[value.scope_type as keyof typeof selectors];
    if (required === undefined && value.scope_type in selectors) {
      context.addIssue({
        code: 'custom',
        path: [
          value.scope_type === 'doctor'
            ? 'doctor_name'
            : value.scope_type === 'department'
              ? 'department'
              : 'doctor_rank',
        ],
        message: `The ${value.scope_type} scope requires its matching selector.`,
      });
    }
    if (value.scope_type !== 'doctor' && value.doctor_name !== undefined) {
      context.addIssue({ code: 'custom', path: ['doctor_name'], message: 'Unexpected doctor.' });
    }
    if (value.scope_type !== 'department' && value.department !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['department'],
        message: 'Unexpected department.',
      });
    }
    if (value.scope_type !== 'rank' && value.doctor_rank !== undefined) {
      context.addIssue({ code: 'custom', path: ['doctor_rank'], message: 'Unexpected rank.' });
    }
    if (
      value.scope_type === 'rank' &&
      value.doctor_rank !== undefined &&
      canonicalDoctorRank(value.doctor_rank) === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['doctor_rank'],
        message: 'Use General Practitioner, Specialist, or Consultant for a rank route.',
      });
    }
    if (
      value.scope_type === 'age' &&
      value.adult_applicable !== true &&
      value.pediatric_applicable !== true
    ) {
      context.addIssue({
        code: 'custom',
        path: ['adult_applicable'],
        message: 'An age variant must apply to adults or children.',
      });
    }
    const hasOptionalAgeRule =
      value.adult_applicable !== undefined ||
      value.pediatric_applicable !== undefined ||
      value.min_age_years !== undefined ||
      value.max_age_years !== undefined;
    if (
      value.scope_type !== 'age' &&
      hasOptionalAgeRule &&
      value.adult_applicable !== true &&
      value.pediatric_applicable !== true
    ) {
      context.addIssue({
        code: 'custom',
        path: ['adult_applicable'],
        message: 'Age-restricted routing must apply to adults or children.',
      });
    }
  });

export const priceRowSchema = z.object({
  service_code: requiredText,
  variant_code: optionalText,
  version: z.coerce.number().int().positive(),
  price_type: z.enum(['fixed', 'range', 'starting_at', 'included', 'quote_required']),
  amount_min: optionalNumber,
  amount_max: optionalNumber,
  insurance_note_en: z.string(),
  insurance_note_ar: z.string(),
  inclusions_en: z.string(),
  inclusions_ar: z.string(),
  exclusions_en: z.string(),
  exclusions_ar: z.string(),
  required_consumables_en: z.string(),
  required_consumables_ar: z.string(),
  effective_from: z.iso.date(),
  effective_to: optionalDate,
  source_kind: z.enum(['clinic', 'benchmark']),
  source: requiredText,
  source_links: z.string(),
  research_date: optionalDate,
  benchmark_median: optionalNumber,
  approval_status: z.enum(['draft', 'approved', 'retired']),
  approver: optionalText,
  review_date: optionalDate,
});

export const packageComponentRowSchema = z.object({
  package_code: requiredText,
  component_code: requiredText,
  quantity: z.coerce.number().positive(),
  notes_en: z.string(),
  notes_ar: z.string(),
});

export const offerRowSchema = z.object({
  code: requiredText,
  name_en: requiredText,
  name_ar: requiredText,
  description_en: requiredText,
  description_ar: requiredText,
  service_code: optionalText,
  category: optionalText,
  department: optionalText,
  discount_type: z.enum(['percentage', 'fixed_amount', 'fixed_price', 'informational']),
  discount_value: optionalNumber,
  eligibility_json: offerEligibilityJson,
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: optionalDateTime,
  priority: z.coerce.number().int(),
  status: z.enum(['draft', 'active', 'inactive', 'expired']),
  source: requiredText,
  approver: optionalText,
  review_date: optionalDate,
});

export const doctorProfileRowSchema = z.object({
  doctor_name: requiredText,
  name_ar: requiredText,
  biography_en: z.string(),
  biography_ar: z.string(),
  expertise_en: z.string(),
  expertise_ar: z.string(),
  symptom_keywords_en: z.string(),
  symptom_keywords_ar: z.string(),
  age_groups: z.string(),
  status: z.enum(['active', 'inactive']),
  source: requiredText,
  approver: optionalText,
  review_date: optionalDate,
});

export const careGuidanceRowSchema = z.object({
  code: requiredText,
  topic_en: requiredText,
  topic_ar: requiredText,
  symptom_keywords_en: z.string(),
  symptom_keywords_ar: z.string(),
  red_flags_en: z.string(),
  red_flags_ar: z.string(),
  comfort_guidance_en: z.string(),
  comfort_guidance_ar: z.string(),
  recommended_department: optionalText,
  safety_level: z.enum(['routine', 'urgent', 'emergency']),
  escalation_en: requiredText,
  escalation_ar: requiredText,
  status: z.enum(['draft', 'approved', 'retired']),
  source: requiredText,
  clinical_approver: optionalText,
  review_date: optionalDate,
});

export type ServiceRow = z.infer<typeof serviceRowSchema>;
export type VariantRow = z.infer<typeof variantRowSchema>;
export type PriceRow = z.infer<typeof priceRowSchema>;
export type PackageComponentRow = z.infer<typeof packageComponentRowSchema>;
export type OfferRow = z.infer<typeof offerRowSchema>;
export type DoctorProfileRow = z.infer<typeof doctorProfileRowSchema>;
export type CareGuidanceRow = z.infer<typeof careGuidanceRowSchema>;

export interface CatalogBundle {
  version: string;
  services: ServiceRow[];
  variants: VariantRow[];
  prices: PriceRow[];
  packageComponents: PackageComponentRow[];
  offers: OfferRow[];
  doctorProfiles: DoctorProfileRow[];
  careGuidance: CareGuidanceRow[];
}
