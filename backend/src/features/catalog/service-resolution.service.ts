import { pool } from '@/platform/database/pool.js';
import type { Language } from './catalog-runtime.js';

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
  promotions: Array<{
    promotionId: string;
    title: string;
    description: string | null;
    discountType: 'percentage' | 'fixed';
    discountValue: number | string;
    startsAt: string | null;
    endsAt: string | null;
  }>;
  package_components: Array<{
    serviceId: string;
    title: string;
    keywords: string[];
    quantity: number | string;
  }>;
  clinical_rules: Array<{
    ruleId: string;
    ruleType: 'preparation' | 'eligibility' | 'restriction' | 'aftercare' | 'warning';
    ruleText: string | null;
    ruleData: Record<string, unknown>;
  }>;
}

interface ActivePromotionRow {
  promotion_id: string;
  title: string;
  description: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number | string;
  currency: string;
  services: Array<{
    serviceId: string;
    title: string;
    keywords: string[];
  }>;
}

const containsArabic = (value: string): boolean => /\p{Script=Arabic}/u.test(value);

const categoryArabicNames = new Map<string, string>([
  ['family medicine', 'طب الأسرة'],
  ['pediatrics', 'طب الأطفال'],
  ['dermatology', 'الجلدية'],
  ['internal medicine', 'الباطنية'],
  ['care packages', 'الباقات العلاجية'],
  ['dental', 'الأسنان'],
  ['laboratory', 'المختبر'],
  ['general care', 'الرعاية العامة'],
]);

const localizeCategoryName = (name: string, language: Language): string => {
  if (language === 'en' || containsArabic(name)) return name;
  return categoryArabicNames.get(name.trim().toLocaleLowerCase()) ?? 'خدمات أخرى';
};

// A department hint may echo an Arabic label a prior tool result localized for
// the patient's language. The catalog's own category names are English, so an
// Arabic guess is translated back before it is used to narrow a search.
const englishCategoryNameByArabicLabel = new Map<string, string>(
  Array.from(categoryArabicNames.entries()).map(([english, arabic]) => [arabic, english])
);

const normalizeDepartmentHint = (department: string | undefined): string | undefined => {
  const trimmed = department?.trim();
  if (!trimmed) return undefined;
  return englishCategoryNameByArabicLabel.get(trimmed) ?? trimmed;
};

const localizeServiceTitle = (
  title: string,
  keywords: readonly string[],
  language: Language
): string => {
  if (language === 'en' || containsArabic(title)) return title;
  const arabicAliases = keywords.filter(containsArabic);
  const normalizedTitle = title.toLocaleLowerCase();
  const preferredPattern = normalizedTitle.includes('consultation')
    ? /استشار/u
    : normalizedTitle.includes('follow-up') || normalizedTitle.includes('follow up')
      ? /متابعة/u
      : normalizedTitle.includes('package')
        ? /باقة/u
        : undefined;
  return (
    (preferredPattern ? arabicAliases.find((alias) => preferredPattern.test(alias)) : undefined) ??
    arabicAliases[0] ??
    'الخدمة المطلوبة'
  );
};

const localizePromotionTitle = (title: string, language: Language): string =>
  language === 'ar' && !containsArabic(title) ? 'عرض معتمد' : title;

const localizeOptionalText = (value: string | null, language: Language): string | null =>
  language === 'ar' && value && !containsArabic(value) ? null : value;

export interface ServiceResolutionQuery {
  query: string;
  language: Language;
  serviceId?: string;
  department?: string;
  includePricing?: boolean;
  includeOffers?: boolean;
}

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
  query: string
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
    [query.trim()]
  );
  if (result.rows.length !== 1) return undefined;
  return result.rows[0].name;
};

export const listCatalogServices = async (input: { language: Language }) => {
  const result = await pool.query<{
    category_name: string;
    service_count: number | string;
    examples: Array<{ title: string; keywords: string[] }>;
  }>(
    `WITH ranked AS (
       SELECT category_name,
              title,
              keywords,
              row_number() OVER (PARTITION BY category_name ORDER BY title) AS example_rank,
              count(*) OVER (PARTITION BY category_name) AS service_count
         FROM catalog.service_discovery_v
     )
     SELECT category_name,
            max(service_count) AS service_count,
            jsonb_agg(
              jsonb_build_object('title', title, 'keywords', keywords)
              ORDER BY title
            ) FILTER (WHERE example_rank <= 3) AS examples
       FROM ranked
      GROUP BY category_name
      ORDER BY category_name`
  );
  return {
    ok: true,
    totalCategories: result.rows.length,
    categories: result.rows.map((row) => ({
      name: localizeCategoryName(row.category_name, input.language),
      serviceCount: Number(row.service_count),
      examples: row.examples.map((example) =>
        localizeServiceTitle(example.title, example.keywords, input.language)
      ),
    })),
  };
};

export const listActivePromotions = async (input: { language: Language }) => {
  const result = await pool.query<ActivePromotionRow>(
    `SELECT
       promotion.promotion_id,
       promotion.title,
       promotion.description,
       promotion.discount_type,
       promotion.discount_value,
       profile.currency,
       jsonb_agg(
         jsonb_build_object(
           'serviceId', service.id,
           'title', service.title,
           'keywords', service.keywords
         )
         ORDER BY service.title, service.id
       ) AS services
     FROM catalog.approved_promotions_v AS promotion
     JOIN catalog.services AS service
       ON service.id = promotion.service_id
     CROSS JOIN business.profile AS profile
     GROUP BY
       promotion.promotion_id,
       promotion.title,
       promotion.description,
       promotion.discount_type,
       promotion.discount_value,
       profile.currency
     ORDER BY promotion.title, promotion.promotion_id
     LIMIT 3`
  );
  return {
    ok: true,
    status: result.rows.length ? 'available' : 'none',
    currency: result.rows[0]?.currency ?? 'SAR',
    promotions: result.rows.map((promotion) => ({
      promotionId: promotion.promotion_id,
      title: localizePromotionTitle(promotion.title, input.language),
      description: localizeOptionalText(promotion.description, input.language),
      discountType: promotion.discount_type,
      discountValue: Number(promotion.discount_value),
      services: promotion.services.map(({ serviceId, title, keywords }) => ({
        serviceId,
        title: localizeServiceTitle(title, keywords, input.language),
      })),
    })),
  };
};

/**
 * A guessed department is only used to disambiguate a fuzzy match (relevance
 * 3-4). An exact ID, title, or keyword match (relevance 0-2) is never excluded
 * by it: a service can be correctly named ("Dermatology Care Package") while
 * living in an unrelated catalog category ("Care Packages"), so a reasonable
 * but schema-mismatched department guess must not veto an otherwise-confident
 * match.
 */
const findServices = async (
  query: string,
  serviceId?: string,
  department?: string
): Promise<DiscoveryRow[]> => {
  const result = await pool.query<DiscoveryRow>(
    `WITH scored AS (
       SELECT service_id, title, category_name, keywords,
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
        WHERE (
                ($2::uuid IS NOT NULL AND service_id = $2::uuid)
                OR lower(title) = lower($1)
                OR lower(title) LIKE '%' || lower($1) || '%'
                OR lower($1) LIKE '%' || lower(title) || '%'
                OR EXISTS (
                     SELECT 1 FROM unnest(keywords) keyword
                     WHERE lower(keyword) = lower($1)
                        OR lower(keyword) LIKE '%' || lower($1) || '%'
                        OR lower($1) LIKE '%' || lower(keyword) || '%'
                   )
              )
     )
     SELECT service_id, title, category_name, keywords, relevance
       FROM scored
      WHERE relevance <= 2
         OR $3::text IS NULL
         OR lower(category_name) = lower($3)
         OR lower(category_name) LIKE '%' || lower($3) || '%'
         OR lower($3) LIKE '%' || lower(category_name) || '%'
      ORDER BY relevance, title, service_id
      LIMIT 8`,
    [query.trim(), serviceId ?? null, normalizeDepartmentHint(department) ?? null]
  );
  return result.rows;
};

const loadDetails = async (serviceId: string): Promise<ServiceDetailRow | undefined> => {
  const result = await pool.query<ServiceDetailRow>(
    `SELECT
       details.service_id,
       details.title,
       details.description,
       details.category_name,
       details.keywords,
       details.price,
       details.currency,
       details.duration_minutes,
       details.buffer_before_minutes,
       details.buffer_after_minutes,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object(
             'promotionId', promotion.promotion_id,
             'title', promotion.title,
             'description', promotion.description,
             'discountType', promotion.discount_type,
             'discountValue', promotion.discount_value,
             'startsAt', promotion.starts_at,
             'endsAt', promotion.ends_at
           )
           ORDER BY promotion.discount_value DESC, promotion.promotion_id
         )
         FROM catalog.approved_promotions_v AS promotion
         WHERE promotion.service_id = details.service_id
       ), '[]'::jsonb) AS promotions,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object(
             'serviceId', component.component_service_id,
             'title', component_service.title,
             'keywords', component_service.keywords,
             'quantity', component.quantity
           )
           ORDER BY component_service.title, component_service.id
         )
         FROM catalog.service_components AS component
         JOIN catalog.services AS component_service
           ON component_service.id = component.component_service_id
         WHERE component.package_service_id = details.service_id
           AND component_service.publication_status = 'approved'
       ), '[]'::jsonb) AS package_components,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object(
             'ruleId', rule.rule_id,
             'ruleType', rule.rule_type,
             'ruleText', rule.rule_text,
             'ruleData', rule.rule_data
           )
           ORDER BY rule.rule_type, rule.rule_id
         )
         FROM clinical.approved_service_rules_v AS rule
         WHERE rule.service_id = details.service_id
       ), '[]'::jsonb) AS clinical_rules
     FROM catalog.approved_service_details(ARRAY[$1::uuid]) AS details`,
    [serviceId]
  );
  return result.rows[0];
};

export const resolveService = async (input: ServiceResolutionQuery) => {
  const matches = await findServices(input.query, input.serviceId, input.department);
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
        title: localizeServiceTitle(candidate.title, candidate.keywords, input.language),
        categoryName: localizeCategoryName(candidate.category_name, input.language),
        keywords: candidate.keywords,
      })),
    };
  }

  const details = await loadDetails(best.service_id);
  if (!details) return { ok: true, matchStatus: 'not_found', candidates: [] };
  return {
    ok: true,
    matchStatus: 'matched',
    service: {
      serviceId: details.service_id,
      title: localizeServiceTitle(details.title, details.keywords, input.language),
      description: localizeOptionalText(details.description, input.language),
      categoryName: localizeCategoryName(details.category_name, input.language),
      keywords: details.keywords,
      durationMinutes: details.duration_minutes,
      bufferBeforeMinutes: details.buffer_before_minutes,
      bufferAfterMinutes: details.buffer_after_minutes,
      ...(input.includePricing ? { price: Number(details.price), currency: details.currency } : {}),
    },
    packageComponents: details.package_components.map((component) => ({
      serviceId: component.serviceId,
      title: localizeServiceTitle(component.title, component.keywords, input.language),
      quantity: Number(component.quantity),
    })),
    promotions: input.includeOffers
      ? details.promotions.map((promotion) => ({
          ...promotion,
          title: localizePromotionTitle(promotion.title, input.language),
          description: localizeOptionalText(promotion.description, input.language),
          discountValue: Number(promotion.discountValue),
        }))
      : [],
    clinicalRules: details.clinical_rules,
  };
};
