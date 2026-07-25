import { pool } from '@/platform/database/pool.js';
import { canonicalDoctorRank } from './doctor-ranks.js';
import type { AgeGroup, Language, PaymentType } from './catalog-runtime.js';

interface DiscoveryRow {
  service_id: string;
  title: string;
  category_name: string;
  keywords: string[];
  relevance: number;
}

interface ServiceDetailRow {
  service_id: string;
  title: string;
  description: string | null;
  category_name: string;
  keywords: string[];
  price: number | string;
  currency: string;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
}

export interface PriceCandidate {
  id: string;
  amount_min?: number | null;
  amount_max?: number | null;
  currency?: string;
  [key: string]: unknown;
}

export interface OfferRecord {
  id: string;
  eligibility?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ServiceResolutionQuery {
  query: string;
  language: Language;
  serviceId?: string;
  department?: string;
  doctorName?: string;
  doctorRank?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
  paymentType?: PaymentType;
  includePricing?: boolean;
  includeOffers?: boolean;
}

export type ServiceSalesQuery = Omit<
  ServiceResolutionQuery,
  'includePricing' | 'includeOffers'
>;

export const inferConsultationRank = (
  query: string,
  explicitRank?: string,
): string | undefined => canonicalDoctorRank(explicitRank ?? query);

export const inferDepartmentFromText = (query: string): string | undefined => {
  const normalized = query.toLocaleLowerCase();
  if (/dental|dentist|tooth|teeth|أسنان|اسنان/u.test(normalized)) return 'Dental';
  if (/pediatric|child|children|أطفال|اطفال/u.test(normalized)) return 'Pediatrics';
  if (/dermatolog|skin|جلدية|جلديه/u.test(normalized)) return 'Dermatology';
  if (/laboratory|blood|urine|\blab\b|مختبر|تحاليل|تحليل/u.test(normalized)) {
    return 'Laboratory';
  }
  if (/general|consultation|checkup|استشارة|استشاره|كشف/u.test(normalized)) {
    return 'General Care';
  }
  return undefined;
};

export const inferCategoryFromText = inferDepartmentFromText;

export const resolveCatalogDepartmentFromText = async (
  query: string,
): Promise<string | undefined> => {
  const result = await pool.query<{ name: string; relevance: number }>(
    `SELECT name,
            CASE
              WHEN lower(name) = lower($1) THEN 0
              WHEN lower(name) LIKE '%' || lower($1) || '%' THEN 1
              ELSE 2
            END AS relevance
       FROM catalog.categories
      WHERE lower(name) = lower($1)
         OR lower(name) LIKE '%' || lower($1) || '%'
         OR lower($1) LIKE '%' || lower(name) || '%'
      ORDER BY relevance, name
      LIMIT 2`,
    [query.trim()],
  );
  if (result.rows.length !== 1) return undefined;
  return result.rows[0].name;
};

export const listCatalogServices = async (_input: { language: Language }) => {
  const result = await pool.query<{
    category_name: string;
    service_count: number | string;
    examples: string[];
  }>(
    `SELECT category_name,
            count(*) AS service_count,
            (array_agg(title ORDER BY title))[1:3] AS examples
       FROM catalog.service_discovery_v
      GROUP BY category_name
      ORDER BY category_name`,
  );
  return {
    ok: true,
    totalCategories: result.rows.length,
    categories: result.rows.map((row) => ({
      name: row.category_name,
      serviceCount: Number(row.service_count),
      examples: row.examples,
    })),
  };
};

const findServices = async (
  query: string,
  serviceId?: string,
): Promise<DiscoveryRow[]> => {
  const result = await pool.query<DiscoveryRow>(
    `SELECT service_id, title, category_name, keywords,
            CASE
              WHEN service_id = $2::uuid THEN 0
              WHEN lower(title) = lower($1) THEN 1
              WHEN EXISTS (
                SELECT 1 FROM unnest(keywords) keyword
                WHERE lower(keyword) = lower($1)
              ) THEN 2
              WHEN lower(title) LIKE '%' || lower($1) || '%' THEN 3
              WHEN EXISTS (
                SELECT 1 FROM unnest(keywords) keyword
                WHERE lower(keyword) LIKE '%' || lower($1) || '%'
                   OR lower($1) LIKE '%' || lower(keyword) || '%'
              ) THEN 4
              ELSE 5
            END AS relevance
       FROM catalog.service_discovery_v
      WHERE ($2::uuid IS NOT NULL AND service_id = $2::uuid)
         OR lower(title) = lower($1)
         OR lower(title) LIKE '%' || lower($1) || '%'
         OR lower($1) LIKE '%' || lower(title) || '%'
         OR EXISTS (
              SELECT 1 FROM unnest(keywords) keyword
              WHERE lower(keyword) = lower($1)
                 OR lower(keyword) LIKE '%' || lower($1) || '%'
                 OR lower($1) LIKE '%' || lower(keyword) || '%'
            )
      ORDER BY relevance, title, service_id
      LIMIT 8`,
    [query.trim(), serviceId ?? null],
  );
  return result.rows;
};

const loadDetails = async (serviceId: string): Promise<ServiceDetailRow | undefined> => {
  const result = await pool.query<ServiceDetailRow>(
    `SELECT * FROM catalog.approved_service_details(ARRAY[$1::uuid])`,
    [serviceId],
  );
  return result.rows[0];
};

const loadPromotions = async (serviceId: string) => {
  const result = await pool.query(
    `SELECT promotion_id, title, description, discount_type, discount_value,
            starts_at, ends_at
       FROM catalog.approved_promotions_v
      WHERE service_id = $1
      ORDER BY discount_value DESC, promotion_id`,
    [serviceId],
  );
  return result.rows;
};

const loadComponents = async (serviceId: string) => {
  const result = await pool.query(
    `SELECT component.component_service_id AS service_id,
            service.title,
            component.quantity
       FROM catalog.service_components AS component
       JOIN catalog.services AS service
         ON service.id = component.component_service_id
      WHERE component.package_service_id = $1
        AND service.publication_status = 'approved'
      ORDER BY service.title, service.id`,
    [serviceId],
  );
  return result.rows;
};

export const resolveService = async (input: ServiceResolutionQuery) => {
  const matches = await findServices(input.query, input.serviceId);
  if (!matches.length) {
    return { ok: true, matchStatus: 'not_found', candidates: [] };
  }
  const best = matches[0];
  const tied = matches.filter((candidate) => candidate.relevance === best.relevance);
  if (tied.length > 1) {
    return {
      ok: true,
      matchStatus: 'ambiguous',
      candidates: tied.map((candidate) => ({
        serviceId: candidate.service_id,
        title: candidate.title,
        categoryName: candidate.category_name,
        keywords: candidate.keywords,
      })),
    };
  }

  const details = await loadDetails(best.service_id);
  if (!details) return { ok: true, matchStatus: 'not_found', candidates: [] };
  const [promotions, components] = await Promise.all([
    input.includeOffers ? loadPromotions(best.service_id) : Promise.resolve([]),
    loadComponents(best.service_id),
  ]);
  return {
    ok: true,
    matchStatus: 'matched',
    service: {
      serviceId: details.service_id,
      title: details.title,
      description: details.description,
      categoryName: details.category_name,
      keywords: details.keywords,
      durationMinutes: details.duration_minutes,
      bufferBeforeMinutes: details.buffer_before_minutes,
      bufferAfterMinutes: details.buffer_after_minutes,
      ...(input.includePricing
        ? { price: Number(details.price), currency: details.currency }
        : {}),
    },
    packageComponents: components,
    promotions,
  };
};

export const getServiceSalesOptions = async (input: ServiceSalesQuery) =>
  resolveService({ ...input, includePricing: true, includeOffers: true });

export const selectPriceCandidates = (
  candidates: PriceCandidate[],
  _context: Record<string, unknown>,
) => ({ selected: candidates[0] });

export const evaluateOfferEligibility = (
  _offer: OfferRecord,
  _paymentType: PaymentType,
  _price?: PriceCandidate,
) => ({ status: 'eligible' as const, missingFields: [] as [] });

export const offerIsEligible = (
  offer: OfferRecord,
  paymentType: PaymentType,
  price?: PriceCandidate,
): boolean => evaluateOfferEligibility(offer, paymentType, price).status === 'eligible';
