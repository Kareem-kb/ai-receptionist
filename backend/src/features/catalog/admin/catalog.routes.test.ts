import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  catalogDepartmentSchema,
  catalogOfferSchema,
  catalogPriceCreateSchema,
  catalogServiceCreateSchema,
  catalogServiceUpdateSchema,
  catalogVariantSchema,
  doctorUpdateSchema,
} from '../catalog.schemas.js';
import { requireAdmin, requireClinicalApprover } from '@/platform/auth/auth.middleware.js';
import { readFileSync } from 'node:fs';

const catalogRoutesSource = readFileSync(new URL('./catalog.routes.ts', import.meta.url), 'utf8');

const service = {
  nphiesCode: null,
  loincCode: null,
  nameEn: 'Test service',
  nameAr: 'خدمة تجريبية',
  descriptionEn: '',
  descriptionAr: '',
  category: 'laboratory',
  department: 'Laboratory',
  unit: 'test',
  adultApplicable: true,
  pediatricApplicable: true,
  minAgeYears: null,
  maxAgeYears: null,
  assessmentRequired: false,
  prescriptionRequired: false,
  physicianOrderRequired: false,
  safetyLevel: 'routine',
  safetyNotesEn: '',
  safetyNotesAr: '',
  searchAliasesEn: [],
  searchAliasesAr: [],
  status: 'draft',
  reviewDate: '2027-01-01',
};

describe('catalog dashboard validation', () => {
  it('returns the server-derived effective state for every offer', () => {
    expect(catalogRoutesSource).toContain('END AS "effectiveState"');
    expect(catalogRoutesSource).toContain("THEN 'scheduled'");
    expect(catalogRoutesSource).toContain("THEN 'ineffective'");
  });

  it('requires bilingual department names', () => {
    expect(
      catalogDepartmentSchema.safeParse({ nameEn: 'Dental Clinic', nameAr: 'عيادة الأسنان' })
        .success
    ).toBe(true);
    expect(catalogDepartmentSchema.safeParse({ nameEn: 'Dental Clinic', nameAr: '' }).success).toBe(
      false
    );
  });

  it('requires new services to begin outside active status', () => {
    expect(
      catalogServiceCreateSchema.safeParse({
        code: 'LAB.TEST',
        service: { ...service, status: 'active' },
      }).success
    ).toBe(false);
    expect(catalogServiceCreateSchema.safeParse({ code: 'LAB.TEST', service }).success).toBe(true);
  });

  it('requires clinician-directed bilingual safety metadata for ordered services', () => {
    expect(
      catalogServiceUpdateSchema.safeParse({
        ...service,
        physicianOrderRequired: true,
        safetyLevel: 'routine',
        safetyNotesEn: '',
        safetyNotesAr: '',
      }).success
    ).toBe(false);
  });

  it('requires each variant scope to include its matching selector', () => {
    const variant = {
      code: 'LAB.TEST.ADULT',
      scopeType: 'age',
      doctorId: null,
      department: null,
      doctorRank: null,
      adultApplicable: true,
      pediatricApplicable: null,
      minAgeYears: 18,
      maxAgeYears: null,
      nameEn: 'Adult',
      nameAr: 'للبالغين',
      status: 'active',
    } as const;
    expect(catalogVariantSchema.safeParse(variant).success).toBe(true);
    expect(
      catalogVariantSchema.safeParse({
        ...variant,
        scopeType: 'doctor',
        adultApplicable: null,
        minAgeYears: null,
      }).success
    ).toBe(false);
    expect(catalogVariantSchema.safeParse({ ...variant, scopeType: 'service' }).success).toBe(
      false
    );
    expect(
      catalogVariantSchema.safeParse({
        ...variant,
        scopeType: 'department',
        department: 'Laboratory',
        adultApplicable: false,
        pediatricApplicable: null,
      }).success
    ).toBe(false);
  });

  it.each([
    ['General Dentist', 'General Practitioner'],
    ['general practitioner', 'General Practitioner'],
    ['GP', 'General Practitioner'],
    ['أخصائي', 'Specialist'],
    ['استشاري', 'Consultant'],
  ])('canonicalizes an equivalent doctor-rank route: %s', (doctorRank, expected) => {
    const parsed = catalogVariantSchema.parse({
      code: 'CONSULT.RANK',
      scopeType: 'rank',
      doctorId: null,
      department: null,
      doctorRank,
      adultApplicable: null,
      pediatricApplicable: null,
      minAgeYears: null,
      maxAgeYears: null,
      nameEn: null,
      nameAr: null,
      status: 'active',
    });

    expect(parsed.doctorRank).toBe(expected);
  });

  it('rejects a rank route the runtime cannot classify', () => {
    expect(
      catalogVariantSchema.safeParse({
        code: 'CONSULT.RANK',
        scopeType: 'rank',
        doctorId: null,
        department: null,
        doctorRank: 'Unmapped rank',
        adultApplicable: null,
        pediatricApplicable: null,
        minAgeYears: null,
        maxAgeYears: null,
        nameEn: null,
        nameAr: null,
        status: 'active',
      }).success
    ).toBe(false);
  });

  it('rejects mutable-price shortcuts and invalid approved schedules', () => {
    const base = {
      variantId: null,
      priceType: 'fixed',
      amountMin: 100,
      amountMax: 100,
      insuranceNoteEn: '',
      insuranceNoteAr: '',
      inclusionsEn: [],
      inclusionsAr: [],
      exclusionsEn: [],
      exclusionsAr: [],
      requiredConsumablesEn: [],
      requiredConsumablesAr: [],
      effectiveFrom: '2026-07-16',
      effectiveTo: null,
      approvalStatus: 'approved',
      reviewDate: '2027-01-01',
    };
    expect(catalogPriceCreateSchema.safeParse({ ...base, amountMax: 101 }).success).toBe(false);
    expect(catalogPriceCreateSchema.safeParse({ ...base, reviewDate: null }).success).toBe(false);
    expect(catalogPriceCreateSchema.safeParse(base).success).toBe(true);
  });

  it('accepts a naturally expired active offer so runtime can mark it ineffective', () => {
    expect(
      catalogOfferSchema.safeParse({
        code: 'OFFER.TEST',
        nameEn: 'Test offer',
        nameAr: 'عرض تجريبي',
        descriptionEn: 'Description',
        descriptionAr: 'الوصف',
        serviceId: null,
        category: null,
        department: null,
        discountType: 'informational',
        discountValue: null,
        eligibility: {},
        startsAt: '2020-01-01T00:00:00Z',
        endsAt: '2020-02-01T00:00:00Z',
        priority: 100,
        status: 'active',
        reviewDate: '2027-01-01',
      }).success
    ).toBe(true);
  });

  it('rejects zero and over-100 percentage discounts', () => {
    const offer = {
      code: 'OFFER.PERCENT',
      nameEn: 'Percent offer',
      nameAr: 'عرض نسبة',
      descriptionEn: 'Description',
      descriptionAr: 'الوصف',
      serviceId: null,
      category: null,
      department: null,
      discountType: 'percentage' as const,
      eligibility: {},
      startsAt: '2026-07-21T00:00:00Z',
      endsAt: null,
      priority: 100,
      status: 'draft' as const,
      reviewDate: '2027-01-01',
    };
    expect(catalogOfferSchema.safeParse({ ...offer, discountValue: 0 }).success).toBe(false);
    expect(catalogOfferSchema.safeParse({ ...offer, discountValue: 100 }).success).toBe(true);
    expect(catalogOfferSchema.safeParse({ ...offer, discountValue: 150 }).success).toBe(false);
  });

  it('accepts only offer eligibility rules supported by the runtime resolver', () => {
    const offer = {
      code: 'OFFER.TEST',
      nameEn: 'Test offer',
      nameAr: 'عرض تجريبي',
      descriptionEn: 'Test offer description',
      descriptionAr: 'وصف العرض التجريبي',
      serviceId: null,
      category: null,
      department: null,
      discountType: 'informational' as const,
      discountValue: null,
      startsAt: '2026-07-21T10:00:00+03:00',
      endsAt: null,
      priority: 1,
      status: 'draft' as const,
      reviewDate: null,
    };

    expect(
      catalogOfferSchema.safeParse({
        ...offer,
        eligibility: { payment_type: 'cash', insurance: false, minimum_price: 100 },
      }).success
    ).toBe(true);
    expect(
      catalogOfferSchema.safeParse({
        ...offer,
        eligibility: { minimumAge: 18, department: 'Dental Clinic' },
      }).success
    ).toBe(false);
    expect(
      catalogOfferSchema.safeParse({
        ...offer,
        eligibility: { payment_type: 'cash', insurance: true },
      }).success
    ).toBe(false);
    expect(
      catalogOfferSchema.safeParse({
        ...offer,
        serviceId: '6bd2f06e-7a02-41f4-8de3-1f2915952b58',
        category: 'laboratory',
        eligibility: {},
      }).success
    ).toBe(false);
  });

  it('normalizes common English and Arabic spoken-language aliases', () => {
    const parsed = doctorUpdateSchema.parse({
      name: 'Dr. Example',
      nameAr: 'د. مثال',
      department: 'Family Medicine & General Practice',
      rank: 'Consultant',
      languages: ['ar', 'العربيه', 'EN', 'الإنجليزية'],
      clinicalFocus: 'Primary care',
      scheduleSummary: 'Sunday to Thursday',
      biographyEn: '',
      biographyAr: '',
      expertiseEn: [],
      expertiseAr: [],
      symptomKeywordsEn: [],
      symptomKeywordsAr: [],
      ageGroups: ['adult'],
      status: 'active',
      reviewDate: null,
    });

    expect(parsed.languages).toEqual(['Arabic', 'English']);
  });
});

const response = () => {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { status, json } as unknown as Response;
};

describe('catalog dashboard authorization', () => {
  it('allows only admins to mutate commercial catalog records', () => {
    const next = vi.fn() as NextFunction;
    requireAdmin(
      { user: { app_metadata: { role: 'staff' } } } as unknown as Request,
      response(),
      next
    );
    expect(next).not.toHaveBeenCalled();
    requireAdmin(
      { user: { app_metadata: { role: 'admin' } } } as unknown as Request,
      response(),
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('keeps care-guidance approval clinician-gated', () => {
    const next = vi.fn() as NextFunction;
    requireClinicalApprover(
      { user: { app_metadata: { role: 'admin' } } } as unknown as Request,
      response(),
      next
    );
    expect(next).not.toHaveBeenCalled();
    requireClinicalApprover(
      { user: { app_metadata: { role: 'clinician' } } } as unknown as Request,
      response(),
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
  });
});
