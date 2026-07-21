import { describe, expect, it } from 'vitest';
import { variantRowSchema } from './catalog.import-schema.js';

const variant = {
  service_code: 'CONSULTATION.OUTPATIENT',
  code: 'CONSULTATION.DEPT.PEDIATRICS',
  scope_type: 'department' as const,
  doctor_name: '',
  department: 'Pediatrics',
  doctor_rank: '',
  adult_applicable: 'false',
  pediatric_applicable: 'true',
  min_age_years: '0',
  max_age_years: '17.99',
  name_en: 'Pediatric consultation',
  name_ar: 'استشارة طب الأطفال',
  status: 'active' as const,
};

describe('catalog variant import schema', () => {
  it('accepts a scoped variant with its matching selector', () => {
    expect(variantRowSchema.safeParse(variant).success).toBe(true);
  });

  it('rejects missing and cross-scope selectors before opening an import transaction', () => {
    expect(variantRowSchema.safeParse({ ...variant, department: '' }).success).toBe(false);
    expect(variantRowSchema.safeParse({ ...variant, doctor_name: 'Dr. Example' }).success).toBe(
      false
    );
  });

  it('requires age-scoped variants to select at least one age group', () => {
    expect(
      variantRowSchema.safeParse({
        ...variant,
        code: 'CONSULTATION.AGE',
        scope_type: 'age',
        department: '',
        adult_applicable: '',
        pediatric_applicable: '',
      }).success
    ).toBe(false);
  });

  it('rejects redundant service scopes and unreachable optional age rules', () => {
    expect(
      variantRowSchema.safeParse({
        ...variant,
        scope_type: 'service',
        department: '',
      }).success
    ).toBe(false);
    expect(
      variantRowSchema.safeParse({
        ...variant,
        adult_applicable: 'false',
        pediatric_applicable: '',
      }).success
    ).toBe(false);
  });

  it('canonicalizes supported rank aliases and rejects unknown rank routes', () => {
    const rankVariant = {
      ...variant,
      code: 'CONSULTATION.RANK.GP',
      scope_type: 'rank' as const,
      department: '',
      doctor_rank: 'General Dentist',
    };

    expect(variantRowSchema.parse(rankVariant).doctor_rank).toBe('General Practitioner');
    expect(
      variantRowSchema.safeParse({ ...rankVariant, doctor_rank: 'Unmapped rank' }).success
    ).toBe(false);
  });
});
