import { pool } from '@/platform/database/pool.js';
import { canonicalDoctorRank, normalizeDoctorRankKey } from './doctor-ranks.js';
import { CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';
import {
  getActiveCatalogVersion,
  type AgeGroup,
  type Language,
  type PaymentType,
} from './catalog-runtime.js';
import { offerEligibilitySchema } from './offer-eligibility.js';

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
  name_ar: string | null;
  department: string;
  rank: string;
  relevance: number;
}

interface DoctorLookup {
  status: 'matched' | 'not_found' | 'ambiguous';
  doctor?: DoctorContext;
  candidates: DoctorContext[];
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

interface ServiceGroupRecord {
  department_en: string;
  department_ar: string;
  service_count: number | string;
  examples_en: string[];
  examples_ar: string[];
}

export const listCatalogServices = async (input: { language: Language }) => {
  const result = await pool.query<ServiceGroupRecord>(
    `SELECT COALESCE(service.department, 'General services') AS department_en,
       COALESCE(department.name_ar, 'خدمات عامة') AS department_ar,
       count(*) AS service_count,
       (array_agg(service.name_en ORDER BY service.name_en))[1:3] AS examples_en,
       (array_agg(service.name_ar ORDER BY service.name_ar))[1:3] AS examples_ar
     FROM private.catalog_services service
     LEFT JOIN private.catalog_departments department
       ON lower(department.name_en) = lower(service.department)
     WHERE service.status = 'active'
     GROUP BY service.department, department.name_ar
     ORDER BY count(*) DESC, COALESCE(service.department, 'General services')`
  );

  return {
    ok: true,
    totalDepartments: result.rows.length,
    departments: result.rows.map((row) => ({
      name: input.language === 'ar' ? row.department_ar : row.department_en,
      serviceCount: Number(row.service_count),
      examples: input.language === 'ar' ? row.examples_ar : row.examples_en,
    })),
    tracking: { catalogVersion: getActiveCatalogVersion() },
  };
};

export type OfferEligibilityEvaluation =
  | { status: 'eligible'; missingFields: [] }
  | { status: 'ineligible'; missingFields: [] }
  | { status: 'needs_input'; missingFields: Array<'paymentType' | 'servicePrice'> };

interface OfferLookup {
  eligible: OfferRecord[];
  missingFields: Array<'paymentType' | 'servicePrice'>;
}

interface OfferScope {
  service?: ServiceRecord;
  category?: string;
  department?: string;
  paymentType: PaymentType;
  price?: PriceCandidate;
}

export const inferConsultationRank = (query: string, explicitRank?: string): string | undefined => {
  return canonicalDoctorRank(explicitRank ?? query);
};

export const inferDepartmentFromText = (query: string): string | undefined => {
  const text = query.toLocaleLowerCase();
  if (
    /family medicine|general practice|general medicine|family doctor|طب الأسرة|طب الاسرة|طبيب عام/u.test(
      text
    )
  )
    return 'Family Medicine & General Practice';
  if (/pediatric|paediatric|child|kids|أطفال|اطفال|طفل/u.test(text)) return 'Pediatrics';
  if (/dermatolog|skin|جلدية|جلديه|بشرة|بشره/u.test(text)) return 'Dermatology & Aesthetics';
  if (/orthopedic|orthopaedic|bone|joint|عظام|مفصل|مفاصل/u.test(text))
    return 'Orthopedics & Physiotherapy';
  if (/ob\/?gyn|gynecology|obstetric|pregnan|نساء|ولادة|ولاده|حمل/u.test(text))
    return 'Obstetrics & Gynecology (OB/GYN)';
  if (/dental|dentist|tooth|teeth|أسنان|اسنان|سن|ضرس/u.test(text)) return 'Dental Clinic';
  return undefined;
};

export const inferCategoryFromText = (query: string): string | undefined => {
  const text = query.toLocaleLowerCase();
  if (/\b(?:lab|laboratory|blood\s+test|urine\s+test)s?\b|مختبر|تحاليل|تحليل/u.test(text))
    return 'laboratory';
  if (/\b(?:x-?ray|imaging|ultrasound|scan)s?\b|أشعة|اشعة|تصوير|سونار/u.test(text))
    return 'imaging';
  if (/\b(?:physiotherapy|physical\s+therapy|physio)\b|علاج\s+طبيعي/u.test(text))
    return 'physiotherapy';
  if (/\b(?:dental|dentistry|dentist|tooth|teeth)\b|أسنان|اسنان|ضرس/u.test(text)) return 'dental';
  if (/\b(?:aesthetic|cosmetic|beauty|laser|botox|filler)s?\b|تجميل|ليزر|بوتوكس|فيلر/u.test(text))
    return 'aesthetic';
  if (/\b(?:package|bundle)s?\b|باقة|باقات/u.test(text)) return 'package';
  if (/\b(?:consultation|consult|appointment|checkup|visit)s?\b|استشارة|استشاره|كشف/u.test(text))
    return 'consultation';
  if (/\b(?:nursing|wound\s+dressing|vital\s+signs)\b|تمريض|غيار\s+جرح|علامات\s+حيوية/u.test(text))
    return 'nursing';
  if (
    /\b(?:injection|infusion|iv\s+fluid|medication\s+administration)s?\b|حقن|حقنة|محلول|إعطاء\s+دواء/u.test(
      text
    )
  )
    return 'medication_administration';
  if (/\b(?:device|equipment|rental)s?\b|جهاز|أجهزة|اجهزة|تأجير/u.test(text)) return 'device';
  if (/\b(?:certificate|report|form|administrative)\b|شهادة|تقرير|نموذج|إداري/u.test(text))
    return 'administrative';
  if (/\b(?:diagnostic|screening)\b|تشخيص|فحص\s+تشخيصي/u.test(text)) return 'diagnostic';
  if (/\b(?:procedure|treatment)\b|إجراء|اجراء|علاج/u.test(text)) return 'procedure';
  return undefined;
};

interface CatalogDepartmentRecord {
  name_en: string;
  name_ar: string;
  relevance: number;
}

export const resolveCatalogDepartmentFromText = async (
  query: string
): Promise<string | undefined> => {
  const result = await pool.query<CatalogDepartmentRecord>(
    `SELECT name_en, name_ar,
       CASE
         WHEN lower(trim(name_en)) = lower(trim($1)) OR trim(name_ar) = trim($1) THEN 0
         WHEN lower($1) LIKE '%' || lower(name_en) || '%' OR $1 LIKE '%' || name_ar || '%' THEN 1
         ELSE 2
       END AS relevance
     FROM private.catalog_departments
     WHERE lower(trim(name_en)) = lower(trim($1))
        OR trim(name_ar) = trim($1)
        OR lower($1) LIKE '%' || lower(name_en) || '%'
        OR $1 LIKE '%' || name_ar || '%'
     ORDER BY relevance, length(name_en), name_en
     LIMIT 3`,
    [query.trim()]
  );
  if (!result.rowCount) return undefined;
  const best = result.rows[0];
  const equallyRelevant = result.rows.filter(
    (row) => Number(row.relevance) === Number(best.relevance)
  );
  return equallyRelevant.length === 1 ? best.name_en : undefined;
};

const resolveAgeGroup = (ageGroup?: AgeGroup, ageYears?: number): AgeGroup | undefined =>
  ageGroup ?? (ageYears === undefined ? undefined : ageYears < 18 ? 'pediatric' : 'adult');

const withinAgeRange = (
  ageYears: number | undefined,
  minAge: number | string | null | undefined,
  maxAge: number | string | null | undefined
): boolean =>
  ageYears === undefined ||
  ((minAge === null || minAge === undefined || ageYears >= Number(minAge)) &&
    (maxAge === null || maxAge === undefined || ageYears <= Number(maxAge)));

const candidateAgeMatches = (candidate: PriceCandidate, context: PriceContext): boolean => {
  if (
    !withinAgeRange(
      context.ageYears,
      candidate.variant_min_age_years,
      candidate.variant_max_age_years
    )
  ) {
    return false;
  }
  if (!context.ageGroup) return true;
  const hasAgeApplicability =
    candidate.variant_adult !== null || candidate.variant_pediatric !== null;
  if (!hasAgeApplicability) return true;
  return context.ageGroup === 'pediatric'
    ? candidate.variant_pediatric === true
    : candidate.variant_adult === true;
};

const candidateScopeMatches = (candidate: PriceCandidate, context: PriceContext): boolean => {
  if (!candidate.scope_type || candidate.scope_type === 'service') return true;
  if (candidate.scope_type === 'doctor')
    return Boolean(context.doctorId && candidate.variant_doctor_id === context.doctorId);
  if (candidate.scope_type === 'department') {
    return Boolean(
      context.department &&
      candidate.variant_department?.toLowerCase() === context.department.toLowerCase()
    );
  }
  if (candidate.scope_type === 'rank') {
    const candidateRank = normalizeDoctorRankKey(candidate.variant_rank);
    const contextRank = normalizeDoctorRankKey(context.rank);
    return Boolean(candidateRank && contextRank && candidateRank === contextRank);
  }
  if (candidate.scope_type === 'age') {
    if (!context.ageGroup) return false;
    return context.ageGroup === 'pediatric'
      ? candidate.variant_pediatric === true
      : candidate.variant_adult === true;
  }
  return false;
};

const candidateMatches = (candidate: PriceCandidate, context: PriceContext): boolean =>
  candidateAgeMatches(candidate, context) && candidateScopeMatches(candidate, context);

const precedence = (candidate: PriceCandidate): number => {
  if (candidate.scope_type === 'doctor') return 1;
  if (candidate.scope_type === 'department') return 2;
  if (candidate.scope_type === 'rank') return 3;
  if (candidate.scope_type === 'age') return 4;
  return 5;
};

export const selectPriceCandidates = (
  candidates: PriceCandidate[],
  context: PriceContext
): {
  selected?: PriceCandidate;
  options?: PriceCandidate[];
  ambiguous?: PriceCandidate[];
  ageIneligible?: boolean;
} => {
  if (!context.rank && !context.doctorId) {
    const hasScopedSpecificPrice = candidates.some(
      (candidate) =>
        (candidate.scope_type === 'doctor' || candidate.scope_type === 'department') &&
        candidateScopeMatches(candidate, context)
    );
    const rankOptions = candidates.filter(
      (candidate) => candidate.scope_type === 'rank' && candidateAgeMatches(candidate, context)
    );
    if (!hasScopedSpecificPrice && rankOptions.length > 1) {
      return {
        options: rankOptions.sort((a, b) => Number(a.amount_min ?? 0) - Number(b.amount_min ?? 0)),
      };
    }
  }
  const matching = candidates.filter((candidate) => candidateMatches(candidate, context));
  const ranked = [...matching].sort((a, b) => precedence(a) - precedence(b));
  const selected = ranked[0];
  const blocked = candidates
    .filter(
      (candidate) =>
        candidateScopeMatches(candidate, context) && !candidateAgeMatches(candidate, context)
    )
    .sort((a, b) => precedence(a) - precedence(b))[0];
  if (blocked && (!selected || precedence(blocked) < precedence(selected)))
    return { ageIneligible: true };
  if (selected) {
    const equallySpecific = ranked.filter(
      (candidate) => precedence(candidate) === precedence(selected)
    );
    if (equallySpecific.length > 1) return { ambiguous: equallySpecific };
  }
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
  requiredConsumables:
    language === 'ar' ? price.required_consumables_ar : price.required_consumables_en,
  approvalStatus: price.approval_status,
  benchmarkUsed: false,
});

export const evaluateOfferEligibility = (
  offer: OfferRecord,
  paymentType: PaymentType,
  price?: PriceCandidate
): OfferEligibilityEvaluation => {
  const parsed = offerEligibilitySchema.safeParse(offer.eligibility);
  if (!parsed.success) return { status: 'ineligible', missingFields: [] };
  const eligibility = parsed.data;
  const expectedPayment = eligibility.payment_type;
  const paymentRestricted = expectedPayment !== undefined || eligibility.insurance !== undefined;
  if (paymentType === 'unknown' && paymentRestricted) {
    return { status: 'needs_input', missingFields: ['paymentType'] };
  }
  if (expectedPayment === 'cash' && paymentType !== 'cash')
    return { status: 'ineligible', missingFields: [] };
  if (expectedPayment === 'self_pay' && !['cash', 'self_pay'].includes(paymentType))
    return { status: 'ineligible', missingFields: [] };
  if (eligibility.insurance === true && paymentType !== 'insurance')
    return { status: 'ineligible', missingFields: [] };
  if (eligibility.insurance === false && !['cash', 'self_pay'].includes(paymentType))
    return { status: 'ineligible', missingFields: [] };
  const minimum = eligibility.minimum_price ?? 0;
  if (minimum > 0 && price?.amount_min === null)
    return { status: 'needs_input', missingFields: ['servicePrice'] };
  if (minimum > 0 && price === undefined)
    return { status: 'needs_input', missingFields: ['servicePrice'] };
  if (minimum > 0 && Number(price?.amount_min) < minimum)
    return { status: 'ineligible', missingFields: [] };
  return { status: 'eligible', missingFields: [] };
};

export const offerIsEligible = (
  offer: OfferRecord,
  paymentType: PaymentType,
  price?: PriceCandidate
): boolean => evaluateOfferEligibility(offer, paymentType, price).status === 'eligible';

const stripDoctorTitle = (doctorName: string): string =>
  doctorName
    .trim()
    .replace(
      /^(?:(?:dr\.?|doctor)\s+|(?:(?:الدكتورة|الدكتور|دكتورة|دكتور)\s+|د(?:\.\s*|\s+)))+/iu,
      ''
    )
    .trim();

const findDoctor = async (doctorName: string): Promise<DoctorLookup> => {
  const normalizedName = stripDoctorTitle(doctorName) || doctorName.trim();
  const result = await pool.query<DoctorContext>(
    `SELECT doctors.id, doctors.name, profiles.name_ar, doctors.department, doctors.rank,
            CASE
              WHEN lower(doctors.name) IN (
                     lower($1), lower($2), lower('Dr. ' || $2), lower('Dr ' || $2),
                     lower('Doctor ' || $2)
                   )
                OR profiles.name_ar IN (
                     $1, $2, 'د. ' || $2, 'د ' || $2, 'دكتور ' || $2, 'دكتورة ' || $2
                   )
              THEN 0 ELSE 1
            END AS relevance
     FROM public.doctors doctors
     JOIN private.doctor_profiles profiles ON profiles.doctor_id = doctors.id
     WHERE profiles.status = 'active'
       AND (
         lower(doctors.name) = lower($1)
         OR lower(doctors.name) LIKE '%' || lower($2) || '%'
         OR profiles.name_ar = $1
         OR profiles.name_ar LIKE '%' || $2 || '%'
       )
     ORDER BY relevance, doctors.name, doctors.id
     LIMIT 4`,
    [doctorName.trim(), normalizedName]
  );
  if (!result.rowCount) return { status: 'not_found', candidates: [] };
  const exact = result.rows.filter((candidate) => Number(candidate.relevance) === 0);
  if (exact.length === 1) return { status: 'matched', doctor: exact[0], candidates: exact };
  if (exact.length > 1) return { status: 'ambiguous', candidates: exact };
  if (result.rowCount > 1) return { status: 'ambiguous', candidates: result.rows };
  return { status: 'matched', doctor: result.rows[0], candidates: result.rows };
};

const findServices = async (query: string, serviceId?: string): Promise<ServiceRecord[]> => {
  const result = await pool.query<ServiceRecord>(
    `WITH ranked_services AS (
       SELECT s.*,
         CASE
           WHEN lower(s.code) = lower($1) OR lower(s.name_en) = lower($1) OR s.name_ar = $1 THEN 0
           WHEN lower($1) LIKE '%' || lower(s.name_en) || '%' OR $1 LIKE '%' || s.name_ar || '%' THEN 1
           WHEN EXISTS (SELECT 1 FROM unnest(s.search_aliases_en) a WHERE lower(a) = lower($1))
             OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_ar) a WHERE a = $1) THEN 2
           WHEN EXISTS (SELECT 1 FROM unnest(s.search_aliases_en) a WHERE length(trim(a)) >= 2 AND lower($1) LIKE '%' || lower(a) || '%')
             OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_ar) a WHERE length(trim(a)) >= 2 AND $1 LIKE '%' || a || '%') THEN 3
           WHEN lower(s.name_en) LIKE '%' || lower($1) || '%' OR s.name_ar LIKE '%' || $1 || '%' THEN 4
           ELSE 5
         END AS relevance
       FROM private.catalog_services s
       WHERE s.status IN ('active', 'inactive')
         AND (
           ($2::uuid IS NOT NULL AND s.id = $2)
           OR ($2::uuid IS NULL AND (
             lower(s.code) = lower($1)
             OR lower(s.name_en) LIKE '%' || lower($1) || '%'
             OR lower($1) LIKE '%' || lower(s.name_en) || '%'
             OR s.name_ar LIKE '%' || $1 || '%'
             OR $1 LIKE '%' || s.name_ar || '%'
             OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_en) a WHERE lower($1) LIKE '%' || lower(a) || '%' OR lower(a) LIKE '%' || lower($1) || '%')
             OR EXISTS (SELECT 1 FROM unnest(s.search_aliases_ar) a WHERE $1 LIKE '%' || a || '%' OR a LIKE '%' || $1 || '%')
           ))
         )
     )
     SELECT *
     FROM ranked_services
     ORDER BY CASE WHEN id = $2 THEN -1 ELSE relevance END,
       CASE status WHEN 'active' THEN 0 ELSE 1 END, length(name_en), code
     LIMIT 6`,
    [query.trim(), serviceId ?? null]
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
     LEFT JOIN private.service_variants v
       ON v.id = p.variant_id
      AND v.service_id = p.service_id
      AND v.status = 'active'
     WHERE p.service_id = $1
       AND (p.variant_id IS NULL OR v.id IS NOT NULL)
       AND p.source_kind = 'clinic'
       AND p.approval_status = 'approved'
       AND p.effective_from <= (now() AT TIME ZONE $2)::date
       AND (p.effective_to IS NULL OR p.effective_to >= (now() AT TIME ZONE $2)::date)
     ORDER BY p.version DESC, p.id`,
    [serviceId, CLINIC_TIME_ZONE]
  );
  return result.rows;
};

const getOffers = async (scope: OfferScope): Promise<OfferLookup> => {
  const result = await pool.query<OfferRecord>(
    `SELECT offer.id, offer.code, offer.name_en, offer.name_ar,
       offer.description_en, offer.description_ar, offer.discount_type,
       offer.discount_value, offer.eligibility, offer.priority
     FROM private.offers offer
     LEFT JOIN private.catalog_services scoped_service ON scoped_service.id = offer.service_id
     WHERE offer.status = 'active'
       AND offer.starts_at <= now()
       AND (offer.ends_at IS NULL OR offer.ends_at >= now())
       AND (offer.service_id IS NULL OR scoped_service.status = 'active')
       AND (
         (offer.service_id IS NULL AND offer.category IS NULL AND offer.department IS NULL)
         OR ($1::uuid IS NULL AND $2::text IS NULL AND $3::text IS NULL)
         OR ($1::uuid IS NOT NULL AND offer.service_id = $1)
         OR ($2::text IS NOT NULL AND offer.service_id IS NULL
             AND offer.category = $2 AND offer.department IS NULL)
         OR ($3::text IS NOT NULL AND offer.service_id IS NULL
             AND offer.category IS NULL AND lower(offer.department) = lower($3))
         OR ($1::uuid IS NULL AND offer.service_id IS NOT NULL
             AND ($2::text IS NULL OR scoped_service.category = $2)
             AND ($3::text IS NULL OR lower(scoped_service.department) = lower($3)))
       )
     ORDER BY offer.priority ASC, offer.starts_at DESC, offer.id`,
    [scope.service?.id ?? null, scope.category ?? null, scope.department ?? null]
  );
  const evaluated = result.rows.map((offer) => ({
    offer,
    evaluation: evaluateOfferEligibility(offer, scope.paymentType, scope.price),
  }));
  const eligible = evaluated
    .filter(({ evaluation }) => evaluation.status === 'eligible')
    .map(({ offer }) => offer);
  const missingFields = [
    ...new Set(
      evaluated.flatMap(({ evaluation }) =>
        evaluation.status === 'needs_input' ? evaluation.missingFields : []
      )
    ),
  ];
  return { eligible, missingFields };
};

const offerPayload = (offer: OfferRecord, language: Language) => ({
  offerId: offer.id,
  code: offer.code,
  name: language === 'ar' ? offer.name_ar : offer.name_en,
  description: language === 'ar' ? offer.description_ar : offer.description_en,
  discountType: offer.discount_type,
  discountValue: offer.discount_value === null ? null : Number(offer.discount_value),
});

const genericOfferIntent = (query: string): boolean => {
  const normalized = query
    .toLocaleLowerCase()
    .replace(
      /\b(?:what|which|are|is|there|do|you|have|any|current|available|active|today|now|clinic|your|the|in|for|please|show|me|offers?|promotions?|promos?|discounts?|deals?)\b/giu,
      ' '
    )
    .replace(
      /(?:ما|ماذا|هل|يوجد|توجد|عندكم|لديكم|أي|اي|حالية|حاليًا|حاليا|متاحة|متاح|اليوم|الآن|الان|في|على|من|فضلاً|فضلا|أرني|ارني|عروض?|خصومات?|تخفيضات?)/gu,
      ' '
    )
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return normalized.length === 0;
};

const broadOfferScope = async (input: ServiceResolutionQuery) => {
  const staticDepartment = input.department ?? inferDepartmentFromText(input.query);
  const department = staticDepartment ?? (await resolveCatalogDepartmentFromText(input.query));
  return {
    category: inferCategoryFromText(input.query),
    department,
  };
};

const resolveOffersWithoutService = async (
  input: ServiceResolutionQuery,
  scope: { category?: string; department?: string }
) => {
  const lookup = await getOffers({
    category: scope.category,
    department: scope.department,
    paymentType: input.paymentType ?? 'unknown',
  });
  const offers = lookup.eligible.slice(0, 5);
  const missingFields = lookup.missingFields;
  const needsPayment = missingFields.includes('paymentType');
  const needsServicePrice = missingFields.includes('servicePrice');
  const matchStatus = offers.length
    ? 'offers'
    : missingFields.length
      ? 'offer_needs_input'
      : 'offers_not_found';
  const message =
    input.language === 'ar'
      ? offers.length
        ? 'وجدت عروضاً نشطة ومؤهلة ضمن النطاق المطلوب.'
        : needsPayment
          ? 'أحتاج إلى معرفة ما إذا كان الدفع نقدياً أو ذاتياً أم عن طريق التأمين للتحقق من العرض المؤهل.'
          : needsServicePrice
            ? 'أحتاج إلى تحديد الخدمة وسعرها المعتمد للتحقق من أهلية العرض.'
            : 'لم أجد عرضاً نشطاً ومؤهلاً ضمن النطاق المطلوب.'
      : offers.length
        ? 'Active eligible offers were found for the requested scope.'
        : needsPayment
          ? 'I need to know whether you will pay cash/self-pay or use insurance to verify the eligible offer.'
          : needsServicePrice
            ? 'I need the service and its approved price to verify offer eligibility.'
            : 'No active eligible offer was found for the requested scope.';
  return {
    ok: true,
    matchStatus,
    scope,
    message,
    service: null,
    price: null,
    priceOptions: [],
    offer: offers[0] ? offerPayload(offers[0], input.language) : null,
    offers: offers.map((offer) => offerPayload(offer, input.language)),
    offerEligibility: {
      status: offers.length ? 'eligible' : missingFields.length ? 'needs_input' : 'not_found',
      missingFields: offers.length ? [] : missingFields,
    },
    tracking: {
      offerIds: offers.map((offer) => offer.id),
      benchmarkUsed: false,
      catalogVersion: getActiveCatalogVersion(),
    },
  };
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
  /** Trusted persisted selection; never expose this field in the model tool schema. */
  serviceId?: string;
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
    [serviceId]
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
    [serviceId]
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
      `SELECT to_regclass('private.service_scheduling')::text AS table_name`
    );
    schedulingTableAvailable = Boolean(table.rows[0]?.table_name);
  }
  if (!schedulingTableAvailable) {
    return {
      durationMinutes: 30,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      bookingMode: 'assessment' as const,
      source: 'fallback' as const,
    };
  }
  const result = await pool.query<{
    duration_minutes: number;
    buffer_before_minutes: number;
    buffer_after_minutes: number;
    booking_mode: 'procedure' | 'assessment';
  }>(
    `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes, booking_mode
     FROM private.service_scheduling WHERE service_id = $1`,
    [serviceId]
  );
  const row = result.rows[0];
  return row
    ? {
        durationMinutes: row.duration_minutes,
        bufferBeforeMinutes: row.buffer_before_minutes,
        bufferAfterMinutes: row.buffer_after_minutes,
        bookingMode: row.booking_mode,
        source: 'database' as const,
      }
    : {
        durationMinutes: 30,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        bookingMode: 'assessment' as const,
        source: 'fallback' as const,
      };
};

export const resolveService = async (input: ServiceResolutionQuery) => {
  const services = await findServices(input.query, input.serviceId);
  if (!services.length) {
    if (input.includeOffers === true) {
      const scope = await broadOfferScope(input);
      if (scope.category || scope.department || genericOfferIntent(input.query)) {
        return resolveOffersWithoutService(input, scope);
      }
    }
    return {
      ok: true,
      matchStatus: 'not_found',
      message:
        input.language === 'ar'
          ? 'لم أجد هذه الخدمة في الكتالوج الحالي، لذلك لا يمكنني تأكيد سعرها. يمكن للاستقبال التحقق منها.'
          : 'This service was not found in the current catalog, so its price cannot be confirmed. Reception can verify it.',
      price: null,
      priceOptions: [],
      offer: null,
      tracking: { benchmarkUsed: false, catalogVersion: getActiveCatalogVersion() },
    };
  }

  const best = services[0];
  const tied = services.filter((service) => service.relevance === best.relevance);
  if (
    !input.serviceId &&
    input.includeOffers === true &&
    (genericOfferIntent(input.query) || best.relevance >= 2)
  ) {
    const scope = await broadOfferScope(input);
    if (genericOfferIntent(input.query) || scope.category || scope.department) {
      return resolveOffersWithoutService(input, scope);
    }
  }
  if (tied.length > 1) {
    if (input.includeOffers === true) {
      const scope = await broadOfferScope(input);
      if (scope.category || scope.department || genericOfferIntent(input.query)) {
        return resolveOffersWithoutService(input, scope);
      }
    }
    return {
      ok: true,
      matchStatus: 'ambiguous',
      candidates: tied.map((service) => ({
        serviceId: service.id,
        code: service.code,
        name: input.language === 'ar' ? service.name_ar : service.name_en,
      })),
      message:
        input.language === 'ar'
          ? 'وجدت أكثر من خدمة مطابقة. يرجى تحديد الخدمة المقصودة قبل عرض أي سعر.'
          : 'More than one service matches. Please identify the intended service before any price is shown.',
      price: null,
      priceOptions: [],
      offer: null,
      tracking: { benchmarkUsed: false, catalogVersion: getActiveCatalogVersion() },
    };
  }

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
    const subject =
      input.ageYears === undefined
        ? input.language === 'ar'
          ? 'لهذه الفئة العمرية'
          : 'for this age group'
        : input.language === 'ar'
          ? 'بالنسبة إلى هذا العمر'
          : `for age ${input.ageYears}`;
    return {
      ok: true,
      matchStatus: 'age_ineligible',
      ...base,
      message:
        input.language === 'ar'
          ? `${subject}، هذه الخدمة غير مدرجة كخدمة متاحة. يمكن للاستقبال التحقق منها أو المساعدة في اختيار خدمة مناسبة للعمر.`
          : `This service is not listed as available ${subject}. Reception can verify it or help identify an age-appropriate service.`,
      price: null,
      priceOptions: [],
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
      message:
        input.language === 'ar'
          ? 'هذه الخدمة وسعرها غير مؤكدين حالياً. يمكن للاستقبال التحقق من توفرها.'
          : 'This service and its price are not currently confirmed. Reception can verify availability.',
      price: null,
      priceOptions: [],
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

  const ageApplicable =
    withinAgeRange(input.ageYears, service.min_age_years, service.max_age_years) &&
    (ageGroup === undefined ||
      (ageGroup === 'pediatric' ? service.pediatric_applicable : service.adult_applicable));
  if (!ageApplicable) return ageIneligibleResponse();

  const [variants, packageComponents, scheduling] = await Promise.all([
    getServiceVariants(service.id, input.language),
    service.category === 'package'
      ? getPackageComponents(service.id, input.language)
      : Promise.resolve([]),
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

  const doctorLookup = input.doctorName ? await findDoctor(input.doctorName) : undefined;
  if (doctorLookup && doctorLookup.status !== 'matched') {
    return {
      ok: true,
      matchStatus: doctorLookup.status === 'ambiguous' ? 'doctor_ambiguous' : 'doctor_not_found',
      ...base,
      variants,
      packageComponents,
      scheduling,
      doctorCandidates: doctorLookup.candidates.map((candidate) => ({
        doctorId: candidate.id,
        name:
          input.language === 'ar' && candidate.name_ar?.trim() ? candidate.name_ar : candidate.name,
        department: candidate.department,
        rank: candidate.rank,
      })),
      message:
        input.language === 'ar'
          ? doctorLookup.status === 'ambiguous'
            ? 'وجدت أكثر من طبيب بهذا الاسم. يرجى تحديد الطبيب قبل عرض السعر.'
            : 'لم أجد الطبيب المحدد، لذلك لن أعرض سعراً قد يخص طبيباً آخر.'
          : doctorLookup.status === 'ambiguous'
            ? 'More than one doctor matches that name. Please identify the doctor before a price is shown.'
            : 'The specified doctor was not found, so a price for another doctor will not be shown.',
      price: null,
      priceOptions: [],
      offer: null,
      tracking: {
        serviceId: service.id,
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }

  const doctor = doctorLookup?.doctor;
  const rank = inferConsultationRank(input.query, input.doctorRank ?? doctor?.rank);
  const statedDepartment =
    input.department ??
    doctor?.department ??
    (input.serviceId ? undefined : inferDepartmentFromText(input.query));
  const catalogDepartment =
    statedDepartment || input.serviceId
      ? undefined
      : await resolveCatalogDepartmentFromText(input.query);
  const resolvedDepartment =
    statedDepartment ?? catalogDepartment ?? service.department ?? undefined;

  const prices = await getPrices(service.id);
  const selected = selectPriceCandidates(prices, {
    doctorId: doctor?.id,
    department: resolvedDepartment,
    rank,
    ageGroup,
    ageYears: input.ageYears,
  });
  if (selected.ageIneligible) return ageIneligibleResponse();
  if (selected.ambiguous) {
    return {
      ok: true,
      matchStatus: 'price_ambiguous',
      ...base,
      variants,
      packageComponents,
      scheduling,
      message:
        input.language === 'ar'
          ? 'وجدت أكثر من سعر معتمد بالأولوية نفسها. لن أعرض سعراً حتى يراجع الاستقبال بيانات التسعير.'
          : 'More than one equally specific approved price was found. No price will be shown until reception reviews the pricing data.',
      price: null,
      priceOptions: [],
      offer: null,
      tracking: {
        serviceId: service.id,
        priceVersionIds: selected.ambiguous.map((price) => price.id),
        approvalStatus: 'ambiguous',
        benchmarkUsed: false,
        safetyLevel: service.safety_level,
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }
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
      message:
        input.language === 'ar'
          ? 'لا يوجد سعر مؤكد ومدرج حالياً. يمكن للاستقبال التحقق منه.'
          : 'No confirmed price is currently listed. Reception can verify it.',
      price: null,
      priceOptions: [],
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
  const offerLookup =
    input.includeOffers === true
      ? await getOffers({
          service,
          category: service.category,
          department: resolvedDepartment,
          paymentType: input.paymentType ?? 'unknown',
          price,
        })
      : { eligible: [], missingFields: [] };
  const offer = offerLookup.eligible[0];
  const quoteRequired = price.price_type === 'quote_required';
  return {
    ok: true,
    matchStatus: quoteRequired ? 'quote_required' : 'priced',
    ...base,
    price: pricePayload(price, input.language),
    variants,
    packageComponents,
    scheduling,
    offer: offer ? offerPayload(offer, input.language) : null,
    offerEligibility: {
      status: offer ? 'eligible' : offerLookup.missingFields.length ? 'needs_input' : 'not_found',
      missingFields: offerLookup.missingFields,
    },
    message: quoteRequired
      ? input.language === 'ar'
        ? 'تتطلب هذه الخدمة عرض سعر مؤكداً من الاستقبال، ولا يوجد مبلغ معتمد لعرضه حالياً.'
        : 'This service requires a confirmed quote from reception; no approved amount is currently available to show.'
      : undefined,
    tracking: {
      serviceId: service.id,
      priceVersionId: price.id,
      offerId: offer?.id,
      approvalStatus: price.approval_status,
      benchmarkUsed: false,
      safetyLevel: service.safety_level,
      catalogVersion: getActiveCatalogVersion(),
    },
    responseOrder: [
      'price',
      'inclusions',
      'possible_additional_services',
      'one_offer',
      'availability_or_booking',
    ],
  };
};

export const getServiceSalesOptions = async (input: ServiceSalesQuery) =>
  resolveService({
    ...input,
    includePricing: true,
    includeOffers: true,
  });
