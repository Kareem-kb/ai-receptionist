import { beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { loadCatalogBundle } from './catalog.loader.js';
import { offerRowSchema, type CatalogBundle } from './catalog.import-schema.js';
import { validateCatalog } from './catalog.validation.js';
import { DOCTOR_DEFINITIONS } from '@/features/appointments/clinic-directory.js';
import { DEFAULT_CLINIC_NAME } from '@/features/clinic/clinic.constants.js';

const directory = new URL('../../../../catalog/outpatient-v1', import.meta.url).pathname;
let catalog: CatalogBundle;
const knowledgeBaseFiles = await Promise.all([
  'clinic.md',
  'services.md',
  'doctors.md',
].map(async (filename) => ({
  filename,
  content: await readFile(new URL(`../../../../resources/knowledge-base/${filename}`, import.meta.url), 'utf8'),
})));

beforeAll(async () => {
  catalog = await loadCatalogBundle(directory);
});

describe('outpatient catalog validation', () => {
  it('passes the version-controlled catalog', () => {
    expect(validateCatalog(catalog, '2026-07-14')).toEqual([]);
  });

  it('has bilingual names and current approved pricing status for every active item', () => {
    for (const service of catalog.services.filter((row) => row.status === 'active')) {
      expect(service.name_en, service.code).not.toBe('');
      expect(service.name_ar, service.code).toMatch(/\p{Script=Arabic}/u);
      expect(
        catalog.prices.some((price) =>
          price.service_code === service.code
          && price.source_kind === 'clinic'
          && price.approval_status === 'approved'
          && price.effective_from <= '2026-07-14'
          && (!price.effective_to || price.effective_to >= '2026-07-14'))
      , service.code).toBe(true);
    }
  });

  it('keeps mock-clinic facility and doctor names aligned across structured sources', () => {
    const scheduledDoctorNames = DOCTOR_DEFINITIONS.map((doctor) => doctor.name).sort();
    const catalogDoctorNames = catalog.doctorProfiles.map((doctor) => doctor.doctor_name).sort();
    expect(catalogDoctorNames).toEqual(scheduledDoctorNames);

    for (const variant of catalog.variants.filter((row) => row.doctor_name)) {
      expect(scheduledDoctorNames, variant.code).toContain(variant.doctor_name);
    }

    const services = knowledgeBaseFiles.find((file) => file.filename === 'services.md')!.content;
    expect(services).toContain(`**Facility:** ${DEFAULT_CLINIC_NAME}`);
  });

  it('rejects an active service with no approved current clinic price', () => {
    const broken: CatalogBundle = {
      ...catalog,
      services: catalog.services.map((service) => service.code === 'LAB.CBC' ? { ...service, status: 'active' } : service),
      prices: catalog.prices.filter((price) => price.service_code !== 'LAB.CBC' || price.source_kind === 'benchmark'),
    };
    expect(validateCatalog(broken, '2026-07-14')).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'active_service_missing_price', entity: 'LAB.CBC' }),
    ]));
  });

  it('rejects expired active offers', () => {
    const broken: CatalogBundle = {
      ...catalog,
      offers: catalog.offers.map((offer, index) => index === 0
        ? { ...offer, status: 'active', ends_at: '2026-01-01T00:00:00+03:00' }
        : offer),
    };
    expect(validateCatalog(broken, '2026-07-14')).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'expired_active_offer' }),
    ]));
  });

  it('rejects malformed offer eligibility before reaching PostgreSQL', () => {
    expect(offerRowSchema.safeParse({
      ...catalog.offers[0],
      eligibility_json: 'not-json',
    }).success).toBe(false);
  });

  it('rejects overlapping approved current prices for the same service variant', () => {
    const original = catalog.prices.find((price) =>
      price.source_kind === 'clinic' && price.approval_status === 'approved')!;
    const broken: CatalogBundle = {
      ...catalog,
      prices: [...catalog.prices, { ...original, version: original.version + 100 }],
    };
    expect(validateCatalog(broken, '2026-07-14')).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'overlapping_current_prices',
        entity: `${original.service_code}/${original.variant_code ?? 'base'}`,
      }),
    ]));
  });

  it('rejects invalid service and variant age ranges before import', () => {
    const broken: CatalogBundle = {
      ...catalog,
      services: catalog.services.map((service, index) => index === 0
        ? { ...service, min_age_years: 18, max_age_years: 12 }
        : service),
      variants: catalog.variants.map((variant, index) => index === 0
        ? { ...variant, min_age_years: 10, max_age_years: 5 }
        : variant),
    };
    expect(validateCatalog(broken, '2026-07-14')).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'invalid_service_age_range' }),
      expect.objectContaining({ code: 'invalid_variant_age_range' }),
    ]));
  });

  it('keeps benchmark sources non-quotable and backed by three public observations', () => {
    const benchmarks = catalog.prices.filter((price) => price.source_kind === 'benchmark');
    expect(benchmarks.length).toBeGreaterThan(0);
    for (const price of benchmarks) {
      expect(price.approval_status).toBe('draft');
      expect(price.source_links.split(';')).toHaveLength(3);
      expect(price.research_date).toBe('2026-07-14');
    }
  });

  it('keeps clinician guidance gated until approval', () => {
    expect(catalog.careGuidance).toHaveLength(5);
    expect(catalog.careGuidance.every((card) => card.status === 'draft')).toBe(true);
  });
});

describe('knowledge-base pricing authority', () => {
  it('keeps numeric clinic prices and the obsolete examination disclaimer out of RAG documents', () => {
    for (const file of knowledgeBaseFiles) {
      expect(file.content, file.filename).not.toMatch(/\b\d[\d,.]*\s*SAR\b/iu);
      expect(file.content, file.filename).not.toMatch(/(?:doctor|clinical examination).*(?:determin|decid).*(?:price|fee)/iu);
    }
  });

  it('directs service-price questions to the structured sales tool', () => {
    const services = knowledgeBaseFiles.find((file) => file.filename === 'services.md')!.content;
    expect(services).toContain('resolve_service');
    expect(services).toContain('This document is not a source of medical advice or red-flag instructions.');
  });
});
