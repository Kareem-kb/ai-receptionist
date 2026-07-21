import type { CatalogBundle, PriceRow } from './catalog.import-schema.js';
import { containsNonAsciiDigits } from '@/platform/validation/ascii-digits.js';

export interface CatalogValidationIssue {
  code: string;
  entity: string;
  detail: string;
}

const currentPrice = (price: PriceRow, asOf: string): boolean =>
  price.source_kind === 'clinic' &&
  price.approval_status === 'approved' &&
  price.effective_from <= asOf &&
  (!price.effective_to || price.effective_to >= asOf);

const duplicates = (values: string[]): string[] => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
};

const collectNonAsciiDigitPaths = (
  value: unknown,
  path: string,
  paths: string[]
): void => {
  if (typeof value === 'string') {
    if (containsNonAsciiDigits(value)) paths.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNonAsciiDigitPaths(item, `${path}[${index}]`, paths));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, nestedValue] of Object.entries(value)) {
    collectNonAsciiDigitPaths(nestedValue, `${path}.${key}`, paths);
  }
};

export const validateCatalog = (
  catalog: CatalogBundle,
  asOf = new Date().toISOString().slice(0, 10)
): CatalogValidationIssue[] => {
  const issues: CatalogValidationIssue[] = [];
  const nonAsciiDigitPaths: string[] = [];
  collectNonAsciiDigitPaths(catalog, 'catalog', nonAsciiDigitPaths);
  for (const path of nonAsciiDigitPaths) {
    issues.push({
      code: 'non_ascii_digits',
      entity: path,
      detail: 'Catalog text must use Western digits 0-9 only.',
    });
  }
  const serviceCodes = new Set(catalog.services.map((service) => service.code));
  const variantCodes = new Set(catalog.variants.map((variant) => variant.code));
  const serviceByCode = new Map(catalog.services.map((service) => [service.code, service]));

  for (const code of duplicates(catalog.services.map((service) => service.code))) {
    issues.push({
      code: 'duplicate_service_code',
      entity: code,
      detail: 'Service code must be unique.',
    });
  }
  for (const code of duplicates(catalog.variants.map((variant) => variant.code))) {
    issues.push({
      code: 'duplicate_variant_code',
      entity: code,
      detail: 'Variant code must be unique.',
    });
  }
  for (const code of duplicates(catalog.offers.map((offer) => offer.code))) {
    issues.push({
      code: 'duplicate_offer_code',
      entity: code,
      detail: 'Offer code must be unique.',
    });
  }

  for (const service of catalog.services) {
    const approved = catalog.prices.some(
      (price) => price.service_code === service.code && currentPrice(price, asOf)
    );
    if (service.status === 'active' && !approved) {
      issues.push({
        code: 'active_service_missing_price',
        entity: service.code,
        detail:
          'Active services require a current approved clinic price or an approved included/quote_required entry.',
      });
    }
    if (
      (service.prescription_required || service.physician_order_required) &&
      (service.safety_level !== 'clinician_directed' ||
        !service.safety_notes_en ||
        !service.safety_notes_ar)
    ) {
      issues.push({
        code: 'missing_safety_metadata',
        entity: service.code,
        detail:
          'Prescription/order-required service lacks bilingual clinician-directed safety metadata.',
      });
    }
    if (
      service.min_age_years !== undefined &&
      service.max_age_years !== undefined &&
      service.max_age_years < service.min_age_years
    ) {
      issues.push({
        code: 'invalid_service_age_range',
        entity: service.code,
        detail: 'max_age_years must be greater than or equal to min_age_years.',
      });
    }
  }

  for (const variant of catalog.variants) {
    if (!serviceCodes.has(variant.service_code)) {
      issues.push({
        code: 'unknown_variant_service',
        entity: variant.code,
        detail: variant.service_code,
      });
    }
    if (
      variant.min_age_years !== undefined &&
      variant.max_age_years !== undefined &&
      variant.max_age_years < variant.min_age_years
    ) {
      issues.push({
        code: 'invalid_variant_age_range',
        entity: variant.code,
        detail: 'max_age_years must be greater than or equal to min_age_years.',
      });
    }
  }

  for (const price of catalog.prices) {
    if (!serviceCodes.has(price.service_code)) {
      issues.push({
        code: 'unknown_price_service',
        entity: price.service_code,
        detail: 'Price references an unknown service.',
      });
    }
    if (price.variant_code && !variantCodes.has(price.variant_code)) {
      issues.push({
        code: 'unknown_price_variant',
        entity: price.variant_code,
        detail: 'Price references an unknown variant.',
      });
    }
    const numeric =
      price.price_type === 'fixed' ||
      price.price_type === 'range' ||
      price.price_type === 'starting_at';
    if (numeric && price.amount_min === undefined) {
      issues.push({
        code: 'missing_amount',
        entity: price.service_code,
        detail: `${price.price_type} requires amount_min.`,
      });
    }
    if (price.price_type === 'fixed' && price.amount_min !== price.amount_max) {
      issues.push({
        code: 'invalid_fixed_price',
        entity: price.service_code,
        detail: 'Fixed price requires equal min/max.',
      });
    }
    if (
      price.price_type === 'range' &&
      (price.amount_max === undefined ||
        price.amount_min === undefined ||
        price.amount_max < price.amount_min)
    ) {
      issues.push({
        code: 'invalid_range',
        entity: price.service_code,
        detail: 'Range maximum must be >= minimum.',
      });
    }
    if (price.effective_to && price.effective_to < price.effective_from) {
      issues.push({
        code: 'invalid_effective_dates',
        entity: price.service_code,
        detail: 'effective_to precedes effective_from.',
      });
    }
    if (price.source_kind === 'benchmark') {
      const sources = price.source_links.split(';').filter(Boolean);
      if (price.approval_status === 'approved') {
        issues.push({
          code: 'approved_benchmark',
          entity: price.service_code,
          detail: 'Benchmarks can never be approved clinic prices.',
        });
      }
      if (!price.research_date || sources.length < 3) {
        issues.push({
          code: 'weak_benchmark',
          entity: price.service_code,
          detail: 'Benchmark requires research date and at least three source links.',
        });
      }
    }
  }

  const currentPriceKeys = new Map<string, number>();
  for (const price of catalog.prices.filter((row) => currentPrice(row, asOf))) {
    const key = `${price.service_code}/${price.variant_code ?? 'base'}`;
    currentPriceKeys.set(key, (currentPriceKeys.get(key) ?? 0) + 1);
  }
  for (const [key, count] of currentPriceKeys) {
    if (count > 1) {
      issues.push({
        code: 'overlapping_current_prices',
        entity: key,
        detail: 'Only one approved current clinic price is allowed per service variant.',
      });
    }
  }

  for (const component of catalog.packageComponents) {
    const packageService = serviceByCode.get(component.package_code);
    const componentService = serviceByCode.get(component.component_code);
    if (!packageService || packageService.category !== 'package') {
      issues.push({
        code: 'invalid_package',
        entity: component.package_code,
        detail: 'Unknown service or not category=package.',
      });
    }
    if (!componentService) {
      issues.push({
        code: 'unknown_package_component',
        entity: component.component_code,
        detail: 'Unknown component.',
      });
    } else if (packageService?.status === 'active' && componentService.status !== 'active') {
      issues.push({
        code: 'inactive_package_component',
        entity: component.package_code,
        detail: component.component_code,
      });
    }
  }

  const now = new Date(`${asOf}T00:00:00Z`);
  for (const offer of catalog.offers) {
    if (offer.status === 'active' && offer.ends_at && new Date(offer.ends_at) < now) {
      issues.push({ code: 'expired_active_offer', entity: offer.code, detail: offer.ends_at });
    }
    if (offer.service_code && !serviceCodes.has(offer.service_code)) {
      issues.push({
        code: 'unknown_offer_service',
        entity: offer.code,
        detail: offer.service_code,
      });
    }
    const linkedService = offer.service_code ? serviceByCode.get(offer.service_code) : undefined;
    if (offer.status === 'active' && linkedService && linkedService.status !== 'active') {
      issues.push({
        code: 'active_offer_inactive_service',
        entity: offer.code,
        detail: `Active offer targets non-active service ${offer.service_code}.`,
      });
    }
  }

  return issues;
};
