import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  catalogOfferSchema,
  catalogPriceCreateSchema,
  catalogServiceCreateSchema,
  catalogServiceUpdateSchema,
} from '../catalog.schemas.js';
import { requireAdmin, requireClinicalApprover } from '@/platform/auth/auth.middleware.js';

const service = {
  nphiesCode: null, loincCode: null, nameEn: 'Test service', nameAr: 'خدمة تجريبية',
  descriptionEn: '', descriptionAr: '', category: 'laboratory', department: 'Laboratory', unit: 'test',
  adultApplicable: true, pediatricApplicable: true, minAgeYears: null, maxAgeYears: null,
  assessmentRequired: false, prescriptionRequired: false, physicianOrderRequired: false,
  safetyLevel: 'routine', safetyNotesEn: '', safetyNotesAr: '', status: 'draft', reviewDate: '2027-01-01',
};

describe('catalog dashboard validation', () => {
  it('requires new services to begin outside active status', () => {
    expect(catalogServiceCreateSchema.safeParse({ code: 'LAB.TEST', service: { ...service, status: 'active' } }).success).toBe(false);
    expect(catalogServiceCreateSchema.safeParse({ code: 'LAB.TEST', service }).success).toBe(true);
  });

  it('requires clinician-directed bilingual safety metadata for ordered services', () => {
    expect(catalogServiceUpdateSchema.safeParse({
      ...service, physicianOrderRequired: true, safetyLevel: 'routine', safetyNotesEn: '', safetyNotesAr: '',
    }).success).toBe(false);
  });

  it('rejects mutable-price shortcuts and invalid approved schedules', () => {
    const base = {
      variantId: null, priceType: 'fixed', amountMin: 100, amountMax: 100,
      insuranceNoteEn: '', insuranceNoteAr: '', inclusionsEn: [], inclusionsAr: [],
      exclusionsEn: [], exclusionsAr: [], requiredConsumablesEn: [], requiredConsumablesAr: [],
      effectiveFrom: '2026-07-16', effectiveTo: null, approvalStatus: 'approved', reviewDate: '2027-01-01',
    };
    expect(catalogPriceCreateSchema.safeParse({ ...base, amountMax: 101 }).success).toBe(false);
    expect(catalogPriceCreateSchema.safeParse({ ...base, reviewDate: null }).success).toBe(false);
    expect(catalogPriceCreateSchema.safeParse(base).success).toBe(true);
  });

  it('rejects expired offers marked active', () => {
    expect(catalogOfferSchema.safeParse({
      code: 'OFFER.TEST', nameEn: 'Test offer', nameAr: 'عرض تجريبي',
      descriptionEn: 'Description', descriptionAr: 'الوصف', serviceId: null,
      category: null, department: null, discountType: 'informational', discountValue: null,
      eligibility: {}, startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-02-01T00:00:00Z',
      priority: 100, status: 'active', reviewDate: '2027-01-01',
    }).success).toBe(false);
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
    requireAdmin({ user: { app_metadata: { role: 'staff' } } } as unknown as Request, response(), next);
    expect(next).not.toHaveBeenCalled();
    requireAdmin({ user: { app_metadata: { role: 'admin' } } } as unknown as Request, response(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('keeps care-guidance approval clinician-gated', () => {
    const next = vi.fn() as NextFunction;
    requireClinicalApprover({ user: { app_metadata: { role: 'admin' } } } as unknown as Request, response(), next);
    expect(next).not.toHaveBeenCalled();
    requireClinicalApprover({ user: { app_metadata: { role: 'clinician' } } } as unknown as Request, response(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
