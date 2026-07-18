import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogDashboardData } from '@/features/dashboard/catalog/catalog.types';
import CatalogPage from './CatalogView';

const data = (role: 'admin' | 'clinician'): CatalogDashboardData => ({
  access: { role, canManage: role === 'admin', canApproveGuidance: role === 'clinician' },
  summary: {
    catalogVersion: 'outpatient-v1.0.0', importedAt: '2026-07-14T00:00:00Z',
    services: 1, activeServices: 1, approvedCurrentPrices: 0,
    activeOffers: 0, pendingGuidance: 1, validationIssues: [],
  },
  services: [{
    id: 'service-1', code: 'LAB.TEST', nphiesCode: null, loincCode: null,
    nameEn: 'Laboratory test', nameAr: 'تحليل مختبر', descriptionEn: '', descriptionAr: '',
    category: 'laboratory', department: 'Laboratory', unit: 'test', adultApplicable: true,
    pediatricApplicable: true, minAgeYears: null, maxAgeYears: null,
    assessmentRequired: false, prescriptionRequired: false, physicianOrderRequired: false,
    safetyLevel: 'routine', safetyNotesEn: '', safetyNotesAr: '', status: 'active',
    source: 'test', approver: 'admin', reviewDate: '2027-01-01', updatedAt: '2026-07-14T00:00:00Z',
    variants: [], priceVersions: [], packageComponents: [],
  }],
  offers: [],
  doctorProfiles: [],
  careGuidance: [{
    id: 'guidance-1', code: 'GUIDE.TEST', topicEn: 'Test guidance', topicAr: 'إرشاد',
    redFlagsEn: ['red flag'], redFlagsAr: ['علامة خطورة'],
    comfortGuidanceEn: ['rest'], comfortGuidanceAr: ['الراحة'],
    recommendedDepartment: null, safetyLevel: 'urgent', escalationEn: 'Escalate', escalationAr: 'تصعيد',
    status: 'draft', clinicalApprover: null, reviewDate: null,
  }],
  recentChanges: [],
});

describe('CatalogPage permissions', () => {
  it('shows catalog editing controls to admins', () => {
    render(<CatalogPage data={data('admin')} loading={false} error={false} accessToken="token" onReload={vi.fn()} />);
    expect(screen.getByText('Laboratory test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New price/i })).toBeInTheDocument();
  });

  it('keeps catalog mutation controls hidden from clinical reviewers', () => {
    render(<CatalogPage data={data('clinician')} loading={false} error={false} accessToken="token" onReload={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New price/i })).not.toBeInTheDocument();
  });
});
