import { pool } from '@/platform/database/pool.js';

export type Language = 'en' | 'ar';
export type PaymentType = 'cash' | 'self_pay' | 'insurance' | 'unknown';
export type AgeGroup = 'adult' | 'pediatric';

let activeCatalogVersion: string | null = null;

export const getActiveCatalogVersion = (): string | null => activeCatalogVersion;

export const assertReceptionistV2CatalogReady = async (): Promise<string> => {
  const schema = await pool.query<{ catalog_table: string | null }>(
    `SELECT to_regclass('private.catalog_services')::text AS catalog_table`,
  );
  if (!schema.rows[0]?.catalog_table) {
    throw new Error('Receptionist V2 is enabled but the outpatient catalog migration has not been applied.');
  }
  const imported = await pool.query<{ catalog_version: string }>(
    `SELECT catalog_version
     FROM private.catalog_imports
     ORDER BY imported_at DESC
     LIMIT 1`,
  );
  if (!imported.rowCount) {
    throw new Error('Receptionist V2 is enabled but no approved outpatient catalog has been imported.');
  }
  const validation = await pool.query<{ error_code: string; entity_code: string }>(
    `SELECT error_code, entity_code FROM private.validate_outpatient_catalog(CURRENT_DATE)`,
  );
  if (validation.rowCount) {
    throw new Error(`Receptionist V2 catalog validation failed (${validation.rows[0].error_code}: ${validation.rows[0].entity_code}).`);
  }
  activeCatalogVersion = imported.rows[0].catalog_version;
  return activeCatalogVersion;
};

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
      tracking: { benchmarkUsed: false, catalogVersion: activeCatalogVersion },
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
      tracking: { benchmarkUsed: false, catalogVersion: activeCatalogVersion },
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
        catalogVersion: activeCatalogVersion,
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
        catalogVersion: activeCatalogVersion,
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
        catalogVersion: activeCatalogVersion,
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
        catalogVersion: activeCatalogVersion,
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
        catalogVersion: activeCatalogVersion,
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
      catalogVersion: activeCatalogVersion,
    },
    responseOrder: ['price', 'inclusions', 'possible_additional_services', 'one_offer', 'availability_or_booking'],
  };
};

export const getServiceSalesOptions = async (input: ServiceSalesQuery) => resolveService({
  ...input,
  includePricing: true,
  includeOffers: true,
});

interface DoctorProfileRecord {
  doctor_id: string;
  name: string;
  name_ar: string;
  department: string;
  rank: string;
  biography_en: string;
  biography_ar: string;
  expertise_en: string[];
  expertise_ar: string[];
  symptom_keywords_en: string[];
  symptom_keywords_ar: string[];
  age_groups: string[];
  languages: string[];
  clinical_focus: string;
  schedule_summary: string;
}

const matchesText = (text: string, values: string[]): number => {
  const normalized = text.toLocaleLowerCase();
  return values.reduce((score, value) => score + (normalized.includes(value.toLocaleLowerCase()) ? 1 : 0), 0);
};

const profileSupportsAge = (
  ageGroups: string[],
  ageGroup?: AgeGroup,
  ageYears?: number,
): boolean => {
  const resolved = resolveAgeGroup(ageGroup, ageYears);
  if (!resolved) return true;
  if (resolved === 'adult') return ageGroups.includes('adult');
  if (ageGroups.includes('pediatric')) return true;
  return ageGroups.some((value) => {
    const minimum = value.match(/^pediatric_(\d+(?:\.\d+)?)_plus$/)?.[1];
    return minimum !== undefined && ageYears !== undefined && ageYears >= Number(minimum);
  });
};

export interface DoctorResolutionQuery {
  mode?: 'match_need' | 'by_name' | 'by_department' | 'by_language';
  patientNeed?: string;
  symptoms?: string;
  doctorName?: string;
  spokenLanguage?: string;
  language: Language;
  department?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
}

export const getDoctorRoutingOptions = async (input: DoctorResolutionQuery) => {
  const result = await pool.query<DoctorProfileRecord>(
    `SELECT p.doctor_id, d.name, p.name_ar, d.department, d.rank,
       p.biography_en, p.biography_ar, d.languages, d.clinical_focus, d.schedule_summary,
       p.expertise_en, p.expertise_ar, p.symptom_keywords_en, p.symptom_keywords_ar, p.age_groups
     FROM private.doctor_profiles p
     JOIN public.doctors d ON d.id = p.doctor_id
     WHERE p.status = 'active'
       AND ($1::text IS NULL OR d.department = $1)`,
    [input.department ?? null],
  );
  const patientNeed = input.patientNeed ?? input.symptoms ?? '';
  const normalizedName = input.doctorName?.toLocaleLowerCase();
  const normalizedLanguage = input.spokenLanguage?.toLocaleLowerCase();
  const candidates = result.rows
    .filter((profile) => profileSupportsAge(profile.age_groups, input.ageGroup, input.ageYears))
    .filter((profile) => !normalizedName || profile.name.toLocaleLowerCase().includes(normalizedName)
      || profile.name_ar.includes(input.doctorName ?? ''))
    .filter((profile) => !normalizedLanguage
      || (profile.languages ?? []).some((language) => language.toLocaleLowerCase() === normalizedLanguage))
    .map((profile) => ({
      profile,
      score: matchesText(patientNeed, [
        ...(input.language === 'ar' ? profile.symptom_keywords_ar : profile.symptom_keywords_en),
        ...(input.language === 'ar' ? profile.expertise_ar : profile.expertise_en),
        profile.clinical_focus ?? '',
      ]),
    }))
    .sort((a, b) => b.score - a.score || a.profile.name.localeCompare(b.profile.name));
  const hasExpertiseMatch = candidates.some((candidate) => candidate.score > 0);
  const requiresExpertiseMatch = (input.mode ?? 'match_need') === 'match_need' && patientNeed.length > 0;
  const selected = (requiresExpertiseMatch && hasExpertiseMatch
    ? candidates.filter((candidate) => candidate.score > 0)
    : candidates).slice(0, 3);
  return {
    ok: true,
    mode: input.mode ?? 'match_need',
    matchStatus: selected.length ? (hasExpertiseMatch ? 'matched_expertise' : 'directory_candidates') : 'not_found',
    doctors: selected.map(({ profile, score }) => ({
      doctorId: profile.doctor_id,
      name: input.language === 'ar' ? profile.name_ar : profile.name,
      department: profile.department,
      rank: profile.rank,
      biography: input.language === 'ar' ? profile.biography_ar : profile.biography_en,
      expertise: input.language === 'ar' ? profile.expertise_ar : profile.expertise_en,
      clinicalFocus: profile.clinical_focus,
      languages: profile.languages ?? [],
      scheduleSummary: profile.schedule_summary,
      ageGroups: profile.age_groups,
      matchScore: score,
    })),
    tracking: { catalogVersion: activeCatalogVersion },
  };
};

const emergencyPatterns = [
  /chest pain/i, /can(?:not|'t) breathe/i, /blue lips/i, /unconscious/i, /severe bleeding/i,
  /face droop/i, /one[- ]sided weakness/i, /seizure/i, /ألم (?:شديد )?في الصدر/u,
  /لا (?:أستطيع|استطيع) التنفس/u, /ازرقاق الشفاه/u, /فقدان الوعي/u, /نزيف شديد/u,
  /ميلان الوجه/u, /ضعف في جهة/u, /تشنج/u,
];
const urgentPatterns = [
  /severe pain/i, /facial swelling/i, /persistent vomiting/i, /high fever/i,
  /ألم شديد/u, /تورم الوجه/u, /قيء مستمر/u, /حرارة عالية/u,
];

const careScreeningPatterns = [
  ...emergencyPatterns,
  ...urgentPatterns,
  /pain|hurt|ache|fever|swelling|vomit|dizz|breath|oxygen|insulin|injection|nebul|iv\b/i,
  /ألم|وجع|حرار|حمى|تورم|قيء|دوخ|تنفس|أكسجين|اكسجين|إنسولين|انسولين|حقن|إبرة|ابرة|بخار|وريدي/u,
];

export const needsCarePreflight = (patientMessage: string): boolean =>
  careScreeningPatterns.some((pattern) => pattern.test(patientMessage));

export const getCareGuidance = async (input: {
  patientMessage: string;
  language: Language;
}) => {
  if (emergencyPatterns.some((pattern) => pattern.test(input.patientMessage))) {
    return {
      ok: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      escalation: input.language === 'ar'
        ? 'اتصل على 997 الآن أو توجه إلى أقرب قسم طوارئ.'
        : 'Call 997 now or go to the nearest emergency department.',
      cta: '997',
      tracking: { safetyLevel: 'emergency', catalogVersion: activeCatalogVersion },
    };
  }

  const urgent = urgentPatterns.some((pattern) => pattern.test(input.patientMessage));
  const result = await pool.query<{
    id: string;
    code: string;
    topic_en: string;
    topic_ar: string;
    comfort_guidance_en: string[];
    comfort_guidance_ar: string[];
    red_flags_en: string[];
    red_flags_ar: string[];
    recommended_department: string | null;
    safety_level: 'routine' | 'urgent' | 'emergency';
    escalation_en: string;
    escalation_ar: string;
  }>(
    `SELECT id, code, topic_en, topic_ar, comfort_guidance_en, comfort_guidance_ar,
       red_flags_en, red_flags_ar,
       recommended_department, safety_level, escalation_en, escalation_ar
     FROM private.care_guidance_cards
     WHERE status = 'approved'
       AND (
         EXISTS (SELECT 1 FROM unnest(symptom_keywords_en) keyword WHERE lower($1) LIKE '%' || lower(keyword) || '%')
         OR EXISTS (SELECT 1 FROM unnest(symptom_keywords_ar) keyword WHERE $1 LIKE '%' || keyword || '%')
       )
     ORDER BY CASE safety_level WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END
     LIMIT 1`,
    [input.patientMessage],
  );
  const card = result.rows[0];
  if (!card) {
    return {
      ok: true,
      safetyLevel: urgent ? 'urgent' : 'routine',
      suppressPricing: urgent,
      suppressOffers: urgent,
      guidanceStatus: 'no_clinician_approved_card',
      approvedGuidance: [],
      escalation: input.language === 'ar'
        ? 'للنصيحة الطبية غير الطارئة تواصل مع 937، ويمكنني مساعدتك في حجز الطبيب المناسب.'
        : 'For non-emergency medical advice, contact 937; I can also help book the appropriate doctor.',
      cta: urgent ? '937' : 'doctor_routing',
      tracking: {
        safetyLevel: urgent ? 'urgent' : 'routine',
        catalogVersion: activeCatalogVersion,
      },
    };
  }
  const redFlagDetected = matchesText(
    input.patientMessage,
    input.language === 'ar' ? card.red_flags_ar : card.red_flags_en,
  ) > 0;
  if (redFlagDetected) {
    return {
      ok: true,
      guidanceCardId: card.id,
      guidanceCardCode: card.code,
      guidanceStatus: 'clinician_approved',
      redFlagDetected: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      recommendedDepartment: card.recommended_department,
      escalation: input.language === 'ar' ? card.escalation_ar : card.escalation_en,
      cta: '997',
      tracking: {
        safetyLevel: 'emergency',
        catalogVersion: activeCatalogVersion,
      },
    };
  }
  const safetyLevel = urgent && card.safety_level === 'routine' ? 'urgent' : card.safety_level;
  return {
    ok: true,
    guidanceCardId: card.id,
    guidanceCardCode: card.code,
    guidanceStatus: 'clinician_approved',
    topic: input.language === 'ar' ? card.topic_ar : card.topic_en,
    safetyLevel,
    suppressPricing: safetyLevel !== 'routine',
    suppressOffers: safetyLevel !== 'routine',
    approvedGuidance: input.language === 'ar' ? card.comfort_guidance_ar : card.comfort_guidance_en,
    recommendedDepartment: card.recommended_department,
    escalation: input.language === 'ar' ? card.escalation_ar : card.escalation_en,
    cta: safetyLevel === 'emergency' ? '997' : 'doctor_routing',
    tracking: { safetyLevel, catalogVersion: activeCatalogVersion },
  };
};
