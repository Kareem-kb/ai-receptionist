import { pool } from "@/platform/database/pool.js";
import { getActiveCatalogVersion, type AgeGroup, type Language, type PaymentType } from "./catalog-runtime.js";

interface ServiceRecord {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  category: string;
  department: string | null;
  unit: string;
  adult_applicable: boolean;
  pediatric_applicable: boolean;
  min_age_years: number | string | null;
  max_age_years: number | string | null;
  assessment_required: boolean;
  prescription_required: boolean;
  physician_order_required: boolean;
  safety_level: 'routine' | 'clinician_directed' | 'urgent' | 'emergency';
  safety_notes_en: string;
  safety_notes_ar: string;
  status: 'draft' | 'active' | 'inactive' | 'retired';
  relevance: number;
}

export interface PriceCandidate {
  id: string;
  service_id: string;
  variant_id: string | null;
  variant_code: string | null;
  scope_type: 'service' | 'doctor' | 'department' | 'rank' | 'age' | null;
  variant_doctor_id: string | null;
  variant_department: string | null;
  variant_rank: string | null;
  variant_adult: boolean | null;
  variant_pediatric: boolean | null;
  variant_min_age_years: number | string | null;
  variant_max_age_years: number | string | null;
  variant_name_en: string | null;
  variant_name_ar: string | null;
  price_type: 'fixed' | 'range' | 'starting_at' | 'included' | 'quote_required';
  amount_min: number | null;
  amount_max: number | null;
  currency: 'SAR';
  insurance_note_en: string;
  insurance_note_ar: string;
  inclusions_en: string[];
  inclusions_ar: string[];
  exclusions_en: string[];
  exclusions_ar: string[];
  required_consumables_en: string[];
  required_consumables_ar: string[];
  approval_status: 'approved';
}

interface DoctorContext {
  id: string;
  name: string;
  department: string;
  rank: string;
}

interface PriceContext {
  doctorId?: string;
  department?: string;
  rank?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
}

export interface OfferRecord {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  discount_type: 'percentage' | 'fixed_amount' | 'fixed_price' | 'informational';
  discount_value: number | null;
  eligibility: Record<string, unknown>;
  priority: number;
}

const normalizedRank = (value?: string | null): 'gp' | 'specialist' | 'consultant' | undefined => {
  const text = value?.toLowerCase() ?? '';
  if (/consultant|استشاري/.test(text)) return 'consultant';
  if (/specialist|أخصائي|اخصائي/.test(text)) return 'specialist';
  if (/general practitioner|general dentist|\bgp\b|طبيب عام|ممارس عام/.test(text)) return 'gp';
  return undefined;
};

export const inferConsultationRank = (query: string, explicitRank?: string): string | undefined => {
  if (explicitRank) return explicitRank;
  const rank = normalizedRank(query);
  if (rank === 'consultant') return 'Consultant';
  if (rank === 'specialist') return 'Specialist';
  if (rank === 'gp') return 'General Practitioner';
  return undefined;
};

export const inferDepartmentFromText = (query: string): string | undefined => {
  const text = query.toLocaleLowerCase();
  if (/pediatric|paediatric|child|kids|أطفال|اطفال|طفل/u.test(text)) return 'Pediatrics';
  if (/dermatolog|skin|جلدية|جلديه|بشرة|بشره/u.test(text)) return 'Dermatology & Aesthetics';
  if (/orthopedic|orthopaedic|bone|joint|عظام|مفصل|مفاصل/u.test(text)) return 'Orthopedics & Physiotherapy';
  if (/ob\/?gyn|gynecology|obstetric|pregnan|نساء|ولادة|ولاده|حمل/u.test(text)) return 'Obstetrics & Gynecology (OB/GYN)';
  if (/dental|dentist|tooth|teeth|أسنان|اسنان|سن|ضرس/u.test(text)) return 'Dental Clinic';
  return undefined;
};

const resolveAgeGroup = (ageGroup?: AgeGroup, ageYears?: number): AgeGroup | undefined =>
  ageGroup ?? (ageYears === undefined ? undefined : ageYears < 18 ? 'pediatric' : 'adult');

const withinAgeRange = (
  ageYears: number | undefined,
  minAge: number | string | null | undefined,
  maxAge: number | string | null | undefined,
): boolean => ageYears === undefined
  || ((minAge === null || minAge === undefined || ageYears >= Number(minAge))
    && (maxAge === null || maxAge === undefined || ageYears <= Number(maxAge)));

const candidateScopeMatches = (candidate: PriceCandidate, context: PriceContext): boolean => {
  if (!candidate.scope_type || candidate.scope_type === 'service') return true;
  if (candidate.scope_type === 'doctor') return Boolean(context.doctorId && candidate.variant_doctor_id === context.doctorId);
  if (candidate.scope_type === 'department') {
    return Boolean(context.department && candidate.variant_department?.toLowerCase() === context.department.toLowerCase());
  }
  if (candidate.scope_type === 'rank') {
    return Boolean(context.rank && normalizedRank(candidate.variant_rank) === normalizedRank(context.rank));
  }
  if (candidate.scope_type === 'age') {
    if (!context.ageGroup) return false;
    return context.ageGroup === 'pediatric' ? candidate.variant_pediatric === true : candidate.variant_adult === true;
  }
  return false;
};

const candidateMatches = (candidate: PriceCandidate, context: PriceContext): boolean =>
  withinAgeRange(context.ageYears, candidate.variant_min_age_years, candidate.variant_max_age_years)
  && candidateScopeMatches(candidate, context);

const precedence = (candidate: PriceCandidate): number => {
  if (candidate.scope_type === 'doctor') return 1;
  if (candidate.scope_type === 'department') return 2;
  if (candidate.scope_type === 'rank') return 3;
  if (candidate.scope_type === 'age') return 4;
  return 5;
};

export const selectPriceCandidates = (
  candidates: PriceCandidate[],
  context: PriceContext,
): { selected?: PriceCandidate; options?: PriceCandidate[]; ageIneligible?: boolean } => {
  if (!context.rank && !context.doctorId && !context.department) {
    const rankOptions = candidates.filter((candidate) =>
      candidate.scope_type === 'rank'
      && withinAgeRange(context.ageYears, candidate.variant_min_age_years, candidate.variant_max_age_years));
    if (rankOptions.length > 1) {
      return { options: rankOptions.sort((a, b) => Number(a.amount_min ?? 0) - Number(b.amount_min ?? 0)) };
    }
  }
  const matching = candidates.filter((candidate) => candidateMatches(candidate, context));
  const selected = [...matching].sort((a, b) => precedence(a) - precedence(b))[0];
  const blocked = candidates
    .filter((candidate) => candidateScopeMatches(candidate, context)
      && !withinAgeRange(context.ageYears, candidate.variant_min_age_years, candidate.variant_max_age_years))
    .sort((a, b) => precedence(a) - precedence(b))[0];
  if (blocked && (!selected || precedence(blocked) < precedence(selected))) return { ageIneligible: true };
  return { selected };
};

const pricePayload = (price: PriceCandidate, language: Language) => ({
  priceVersionId: price.id,
  variantCode: price.variant_code,
  variantName: language === 'ar' ? price.variant_name_ar : price.variant_name_en,
  priceType: price.price_type,
  amountMin: price.amount_min === null ? null : Number(price.amount_min),
  amountMax: price.amount_max === null ? null : Number(price.amount_max),
  currency: price.currency,
  insuranceNote: language === 'ar' ? price.insurance_note_ar : price.insurance_note_en,
  inclusions: language === 'ar' ? price.inclusions_ar : price.inclusions_en,
  exclusions: language === 'ar' ? price.exclusions_ar : price.exclusions_en,
  requiredConsumables: language === 'ar' ? price.required_consumables_ar : price.required_consumables_en,
  approvalStatus: price.approval_status,
  benchmarkUsed: false,
});

export const offerIsEligible = (
  offer: OfferRecord,
  paymentType: PaymentType,
  price?: PriceCandidate,
): boolean => {
  const expectedPayment = offer.eligibility.payment_type;
  if (expectedPayment === 'cash' && paymentType !== 'cash') return false;
  if (expectedPayment === 'self_pay' && !['cash', 'self_pay'].includes(paymentType)) return false;
  if (offer.eligibility.insurance === false && paymentType === 'insurance') return false;
  const minimum = Number(offer.eligibility.minimum_price ?? 0);
  if (minimum > 0 && Number(price?.amount_min ?? 0) < minimum) return false;
  return true;
};

const findDoctor = async (doctorName?: string): Promise<DoctorContext | undefined> => {
  if (!doctorName) return undefined;
  const result = await pool.query<DoctorContext>(
    `SELECT id, name, department, rank
     FROM public.doctors
     WHERE lower(name) = lower($1)
        OR lower(name) LIKE '%' || lower($1) || '%'
     ORDER BY CASE WHEN lower(name) = lower($1) THEN 0 ELSE 1 END
     LIMIT 2`,
    [doctorName],
  );
  return result.rowCount === 1 ? result.rows[0] : undefined;
};

const findServices = async (query: string): Promise<ServiceRecord[]> => {
  const result = await pool.query<ServiceRecord>(
    `SELECT s.*,
       CASE
         WHEN lower(s.code) = lower($1) OR lower(s.name_en) = lower($1) OR s.name_ar = $1 THEN 0
         WHEN lower($1) LIKE '%' || lower(s.name_en) || '%' OR $1 LIKE '%' || s.name_ar || '%' THEN 1
         WHEN EXISTS (SELECT 1 FROM unnest(s.search_aliases_en) a WHERE lower($1) LIKE '%' || lower(a) || '%')
           OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_ar) a WHERE $1 LIKE '%' || a || '%') THEN 2
         WHEN lower(s.name_en) LIKE '%' || lower($1) || '%' OR s.name_ar LIKE '%' || $1 || '%' THEN 3
         ELSE 4
       END AS relevance
     FROM private.catalog_services s
     WHERE s.status IN ('active', 'inactive')
       AND (
         lower(s.code) = lower($1)
         OR lower(s.name_en) LIKE '%' || lower($1) || '%'
         OR lower($1) LIKE '%' || lower(s.name_en) || '%'
         OR s.name_ar LIKE '%' || $1 || '%'
         OR $1 LIKE '%' || s.name_ar || '%'
         OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_en) a WHERE lower($1) LIKE '%' || lower(a) || '%' OR lower(a) LIKE '%' || lower($1) || '%')
         OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_ar) a WHERE $1 LIKE '%' || a || '%' OR a LIKE '%' || $1 || '%')
       )
     ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END, relevance, length(s.name_en)
     LIMIT 6`,
    [query.trim()],
  );
  return result.rows;
};

const getPrices = async (serviceId: string): Promise<PriceCandidate[]> => {
  const result = await pool.query<PriceCandidate>(
    `SELECT p.id, p.service_id, p.variant_id, v.code AS variant_code,
       v.scope_type, v.doctor_id AS variant_doctor_id, v.department AS variant_department,
       v.doctor_rank AS variant_rank, v.adult_applicable AS variant_adult,
       v.pediatric_applicable AS variant_pediatric,
       v.min_age_years AS variant_min_age_years, v.max_age_years AS variant_max_age_years,
       v.name_en AS variant_name_en, v.name_ar AS variant_name_ar, p.price_type,
       p.amount_min, p.amount_max, p.currency, p.insurance_note_en, p.insurance_note_ar,
       p.inclusions_en, p.inclusions_ar, p.exclusions_en, p.exclusions_ar,
       p.required_consumables_en, p.required_consumables_ar, p.approval_status
     FROM private.service_price_versions p
     LEFT JOIN private.service_variants v ON v.id = p.variant_id AND v.status = 'active'
     WHERE p.service_id = $1
       AND p.source_kind = 'clinic'
       AND p.approval_status = 'approved'
       AND p.effective_from <= CURRENT_DATE
       AND (p.effective_to IS NULL OR p.effective_to >= CURRENT_DATE)
     ORDER BY p.version DESC`,
    [serviceId],
  );
  return result.rows;
};

const getOffer = async (
  service: ServiceRecord,
  paymentType: PaymentType,
  price?: PriceCandidate,
): Promise<OfferRecord | undefined> => {
  const result = await pool.query<OfferRecord>(
    `SELECT id, code, name_en, name_ar, description_en, description_ar,
       discount_type, discount_value, eligibility, priority
     FROM private.offers
     WHERE status = 'active'
       AND starts_at <= now()
       AND (ends_at IS NULL OR ends_at >= now())
       AND (service_id IS NULL OR service_id = $1)
       AND (category IS NULL OR category = $2)
       AND (department IS NULL OR department = $3)
     ORDER BY priority ASC, starts_at DESC`,
    [service.id, service.category, service.department],
  );
  return result.rows.find((offer) => offerIsEligible(offer, paymentType, price));
};

export interface ServiceSalesQuery {
  query: string;
  language: Language;
  department?: string;
  doctorName?: string;
  doctorRank?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
  paymentType?: PaymentType;
}

export interface ServiceResolutionQuery extends ServiceSalesQuery {
  includePricing?: boolean;
  includeOffers?: boolean;
}

interface ServiceVariantRecord {
  id: string;
  code: string;
  scope_type: string;
  doctor_id: string | null;
  department: string | null;
  doctor_rank: string | null;
  adult_applicable: boolean | null;
  pediatric_applicable: boolean | null;
  min_age_years: number | string | null;
  max_age_years: number | string | null;
  name_en: string | null;
  name_ar: string | null;
}

const getServiceVariants = async (serviceId: string, language: Language) => {
  const result = await pool.query<ServiceVariantRecord>(
    `SELECT id, code, scope_type, doctor_id, department, doctor_rank,
       adult_applicable, pediatric_applicable, min_age_years, max_age_years,
       name_en, name_ar
     FROM private.service_variants
     WHERE service_id = $1 AND status = 'active'
     ORDER BY code`,
    [serviceId],
  );
  return result.rows.map((variant) => ({
    variantId: variant.id,
    code: variant.code,
    scopeType: variant.scope_type,
    doctorId: variant.doctor_id,
    department: variant.department,
    doctorRank: variant.doctor_rank,
    adultApplicable: variant.adult_applicable,
    pediatricApplicable: variant.pediatric_applicable,
    minAgeYears: variant.min_age_years === null ? null : Number(variant.min_age_years),
    maxAgeYears: variant.max_age_years === null ? null : Number(variant.max_age_years),
    name: language === 'ar' ? variant.name_ar : variant.name_en,
    nameEn: variant.name_en,
    nameAr: variant.name_ar,
  }));
};

const getPackageComponents = async (serviceId: string, language: Language) => {
  const result = await pool.query<{
    service_id: string;
    code: string;
    name_en: string;
    name_ar: string;
    quantity: number | string;
    notes_en: string;
    notes_ar: string;
  }>(
    `SELECT component.id AS service_id, component.code, component.name_en, component.name_ar,
       pc.quantity, pc.notes_en, pc.notes_ar
     FROM private.package_components pc
     JOIN private.catalog_services component ON component.id = pc.component_service_id
     WHERE pc.package_service_id = $1
       AND component.status = 'active'
     ORDER BY component.name_en`,
    [serviceId],
  );
  return result.rows.map((component) => ({
    serviceId: component.service_id,
    code: component.code,
    name: language === 'ar' ? component.name_ar : component.name_en,
    nameEn: component.name_en,
    nameAr: component.name_ar,
    quantity: Number(component.quantity),
    notes: language === 'ar' ? component.notes_ar : component.notes_en,
    notesEn: component.notes_en,
    notesAr: component.notes_ar,
  }));
};

let schedulingTableAvailable: boolean | undefined;
const getServiceScheduling = async (serviceId: string) => {
  if (schedulingTableAvailable === undefined) {
    const table = await pool.query<{ table_name: string | null }>(
      `SELECT to_regclass('private.service_scheduling')::text AS table_name`,
    );
    schedulingTableAvailable = Boolean(table.rows[0]?.table_name);
  }
  if (!schedulingTableAvailable) {
    return { durationMinutes: 30, bufferBeforeMinutes: 0, bufferAfterMinutes: 0, bookingMode: 'assessment' as const, source: 'fallback' as const };
  }
  const result = await pool.query<{
    duration_minutes: number;
    buffer_before_minutes: number;
    buffer_after_minutes: number;
    booking_mode: 'procedure' | 'assessment';
  }>(
    `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes, booking_mode
     FROM private.service_scheduling WHERE service_id = $1`,
    [serviceId],
  );
  const row = result.rows[0];
  return row ? {
    durationMinutes: row.duration_minutes,
    bufferBeforeMinutes: row.buffer_before_minutes,
    bufferAfterMinutes: row.buffer_after_minutes,
    bookingMode: row.booking_mode,
    source: 'database' as const,
  } : {
    durationMinutes: 30,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    bookingMode: 'assessment' as const,
    source: 'fallback' as const,
  };
};

export const resolveService = async (input: ServiceResolutionQuery) => {
  const services = await findServices(input.query);
  if (!services.length) {
    return {
      ok: true,
      matchStatus: 'not_found',
      message: input.language === 'ar'
        ? 'الخدمة غير موجودة في الكتالوج الحالي. اعرض التأكد من الاستقبال.'
        : 'The service was not found in the current catalog. Offer to confirm with reception.',
      offer: null,
      tracking: { benchmarkUsed: false, catalogVersion: getActiveCatalogVersion() },
    };
  }

  const best = services[0];
  const tied = services.filter((service) => service.relevance === best.relevance && service.status === best.status);
  if (tied.length > 1 && best.relevance >= 3) {
    return {
      ok: true,
      matchStatus: 'ambiguous',
      candidates: tied.map((service) => ({
        serviceId: service.id,
        code: service.code,
        name: input.language === 'ar' ? service.name_ar : service.name_en,
      })),
      offer: null,
      tracking: { benchmarkUsed: false, catalogVersion: getActiveCatalogVersion() },
    };
  }

  const doctor = await findDoctor(input.doctorName);
  const rank = inferConsultationRank(input.query, input.doctorRank ?? doctor?.rank);
  const ageGroup = resolveAgeGroup(input.ageGroup, input.ageYears);
  const service = best;
  const base = {
    service: {
      serviceId: service.id,
      code: service.code,
      name: input.language === 'ar' ? service.name_ar : service.name_en,
      nameEn: service.name_en,
      nameAr: service.name_ar,
      description: input.language === 'ar' ? service.description_ar : service.description_en,
      category: service.category,
      department: service.department,
      unit: service.unit,
      status: service.status,
      adultApplicable: service.adult_applicable,
      pediatricApplicable: service.pediatric_applicable,
      minAgeYears: service.min_age_years === null ? null : Number(service.min_age_years),
      maxAgeYears: service.max_age_years === null ? null : Number(service.max_age_years),
    },
    requirements: {
      assessmentRequired: service.assessment_required,
      prescriptionRequired: service.prescription_required,
      physicianOrderRequired: service.physician_order_required,
      safetyLevel: service.safety_level,
      safetyNote: input.language === 'ar' ? service.safety_notes_ar : service.safety_notes_en,
    },
  };
  const ageIneligibleResponse = () => {
    const subject = input.ageYears === undefined
      ? input.language === 'ar' ? 'لهذه الفئة العمرية' : 'for this age group'
      : input.language === 'ar' ? `لعمر ${input.ageYears} سنة` : `for age ${input.ageYears}`;
    return {
      ok: true,
      matchStatus: 'age_ineligible',
      ...base,
      message: input.language === 'ar'
        ? `${subject}، الخدمة غير مدرجة كخدمة متاحة. أقدر أتأكد من الاستقبال أو أساعدك في اختيار خدمة مناسبة للعمر.`
        : `This service is not listed as available ${subject}. I can confirm with reception or help find an age-appropriate service.`,
      offer: null,
      tracking: {
        serviceId: service.id,
        approvalStatus: 'age_ineligible',
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  };

  if (service.status !== 'active') {
    return {
      ok: true,
      matchStatus: 'inactive',
      ...base,
      message: input.language === 'ar'
        ? 'الخدمة والسعر غير مؤكدين حالياً. لا تعرضها كخدمة متوفرة واعرض التأكد من الاستقبال.'
        : 'The service and price are not currently confirmed. Do not advertise it; offer to confirm with reception.',
      offer: null,
      tracking: {
        serviceId: service.id,
        approvalStatus: 'inactive',
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }

  const ageApplicable = withinAgeRange(input.ageYears, service.min_age_years, service.max_age_years)
    && (ageGroup === undefined
      || (ageGroup === 'pediatric' ? service.pediatric_applicable : service.adult_applicable));
  if (!ageApplicable) return ageIneligibleResponse();

  const [variants, packageComponents, scheduling] = await Promise.all([
    getServiceVariants(service.id, input.language),
    service.category === 'package' ? getPackageComponents(service.id, input.language) : Promise.resolve([]),
    getServiceScheduling(service.id),
  ]);

  if (input.includePricing !== true) {
    return {
      ok: true,
      matchStatus: 'resolved',
      ...base,
      variants,
      packageComponents,
      scheduling,
      price: null,
      priceOptions: [],
      offer: null,
      tracking: {
        serviceId: service.id,
        approvalStatus: service.status,
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }

  const prices = await getPrices(service.id);
  const selected = selectPriceCandidates(prices, {
    doctorId: doctor?.id,
    department: input.department ?? doctor?.department ?? service.department ?? inferDepartmentFromText(input.query),
    rank,
    ageGroup,
    ageYears: input.ageYears,
  });
  if (selected.ageIneligible) return ageIneligibleResponse();
  if (selected.options) {
    return {
      ok: true,
      matchStatus: 'price_options',
      ...base,
      variants,
      packageComponents,
      scheduling,
      priceOptions: selected.options.map((price) => pricePayload(price, input.language)),
      offer: null,
      tracking: {
        serviceId: service.id,
        priceVersionIds: selected.options.map((price) => price.id),
        approvalStatus: 'approved',
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }
  if (!selected.selected) {
    return {
      ok: true,
      matchStatus: 'price_not_listed',
      ...base,
      variants,
      packageComponents,
      scheduling,
      message: input.language === 'ar'
        ? 'السعر غير مدرج حالياً. اعرض التأكد من الاستقبال.'
        : 'The price is not currently listed. Offer to confirm with reception.',
      offer: null,
      tracking: {
        serviceId: service.id,
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }

  const price = selected.selected;
  const offer = input.includeOffers === true
    ? await getOffer(service, input.paymentType ?? 'unknown', price)
    : undefined;
  return {
    ok: true,
    matchStatus: price.price_type === 'quote_required' ? 'price_not_listed' : 'priced',
    ...base,
    price: pricePayload(price, input.language),
    variants,
    packageComponents,
    scheduling,
    offer: offer ? {
      offerId: offer.id,
      code: offer.code,
      name: input.language === 'ar' ? offer.name_ar : offer.name_en,
      description: input.language === 'ar' ? offer.description_ar : offer.description_en,
      discountType: offer.discount_type,
      discountValue: offer.discount_value === null ? null : Number(offer.discount_value),
    } : null,
    tracking: {
      serviceId: service.id,
      priceVersionId: price.id,
      offerId: offer?.id,
      approvalStatus: price.approval_status,
      benchmarkUsed: false,
      safetyLevel: service.safety_level,
      catalogVersion: getActiveCatalogVersion(),
    },
    responseOrder: ['price', 'inclusions', 'possible_additional_services', 'one_offer', 'availability_or_booking'],
  };
};

export const getServiceSalesOptions = async (input: ServiceSalesQuery) => resolveService({
  ...input,
  includePricing: true,
  includeOffers: true,
});
