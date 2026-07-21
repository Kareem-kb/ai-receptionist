import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CatalogDashboardData,
  CatalogOffer,
  CatalogPriceVersion,
} from '@/features/dashboard/catalog/catalog.types';
import {
  clinicDateTimeInputValue,
  clinicDateTimeToIso,
  normalizeDoctorLanguageList,
} from './catalog-form.utils';
import CatalogPage from './CatalogView';

const priceVersion = (
  overrides: Partial<CatalogPriceVersion> = {}
): CatalogPriceVersion => ({
  id: 'price-1',
  serviceId: 'service-1',
  variantId: null,
  variantCode: null,
  variantNameEn: null,
  variantNameAr: null,
  version: 1,
  priceType: 'fixed',
  amountMin: 125,
  amountMax: 125,
  currency: 'SAR',
  insuranceNoteEn: '',
  insuranceNoteAr: '',
  inclusionsEn: [],
  inclusionsAr: [],
  exclusionsEn: [],
  exclusionsAr: [],
  requiredConsumablesEn: [],
  requiredConsumablesAr: [],
  effectiveFrom: '2026-07-01',
  effectiveTo: null,
  sourceKind: 'clinic',
  source: 'dashboard',
  approvalStatus: 'draft',
  approver: null,
  reviewDate: null,
  isCurrent: false,
  ...overrides,
});

const offer = (overrides: Partial<CatalogOffer> = {}): CatalogOffer => ({
  id: 'offer-1',
  code: 'OFFER.TEST',
  nameEn: 'Test offer',
  nameAr: 'عرض تجريبي',
  descriptionEn: 'Test offer description',
  descriptionAr: 'وصف العرض التجريبي',
  serviceId: null,
  category: null,
  department: null,
  discountType: 'informational',
  discountValue: null,
  eligibility: {},
  startsAt: '2020-01-01T00:00:00.000Z',
  endsAt: null,
  priority: 100,
  status: 'draft',
  isEffective: false,
  approver: null,
  reviewDate: '2027-01-01',
  ...overrides,
});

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
    searchAliasesEn: [], searchAliasesAr: [],
    source: 'test', approver: 'admin', reviewDate: '2027-01-01', updatedAt: '2026-07-14T00:00:00Z',
    variants: [], priceVersions: [], packageComponents: [],
  }],
  offers: [],
  doctorProfiles: [],
  careGuidance: [{
    id: 'guidance-1', code: 'GUIDE.TEST', topicEn: 'Test guidance', topicAr: 'إرشاد',
    symptomKeywordsEn: ['test'], symptomKeywordsAr: ['اختبار'],
    redFlagsEn: ['red flag'], redFlagsAr: ['علامة خطورة'],
    comfortGuidanceEn: ['rest'], comfortGuidanceAr: ['الراحة'],
    recommendedDepartment: null, safetyLevel: 'urgent', escalationEn: 'Escalate', escalationAr: 'تصعيد',
    status: 'draft', clinicalApprover: null, reviewDate: null,
  }],
  recentChanges: [],
});

describe('CatalogPage permissions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it('keeps retirement out of ordinary service editing and locks retired service actions', () => {
    const activeCatalog = data('admin');
    const { unmount } = render(
      <CatalogPage
        data={activeCatalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Status' }));
    expect(screen.queryByRole('option', { name: 'Retired' })).not.toBeInTheDocument();
    unmount();

    const retiredCatalog = data('admin');
    retiredCatalog.services[0].status = 'retired';
    render(
      <CatalogPage
        data={retiredCatalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New price/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retire service' })).not.toBeInTheDocument();
  });

  it('renders price-version history and submits the existing approval transition', async () => {
    const catalog = data('admin');
    catalog.services[0].priceVersions = [
      priceVersion({ id: 'price-draft', version: 2 }),
      priceVersion({
        id: 'price-current',
        approvalStatus: 'approved',
        approver: 'admin@example.com',
        reviewDate: '2027-07-01',
        isCurrent: true,
      }),
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'approved' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onReload = vi.fn().mockResolvedValue(undefined);

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={onReload}
      />
    );

    expect(screen.getByText('Price-version history')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retire' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dashboard/catalog/prices/price-draft/status',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.any(String),
        })
      )
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      approvalStatus: 'approved',
      reviewDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(onReload).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Retire' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/dashboard/catalog/prices/price-current/status'
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      approvalStatus: 'retired',
      reviewDate: '2027-07-01',
    });
  });

  it('shows price history without approval actions to clinical reviewers', () => {
    const catalog = data('clinician');
    catalog.services[0].priceVersions = [priceVersion()];

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retire' })).not.toBeInTheDocument();
  });

  it('creates a service pricing variant from the admin dashboard', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'created', id: 'variant-1' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onReload = vi.fn().mockResolvedValue(undefined);

    render(
      <CatalogPage
        data={data('admin')}
        loading={false}
        error={false}
        accessToken="token"
        onReload={onReload}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add variant' }));
    fireEvent.change(screen.getByLabelText('Internal code'), {
      target: { value: 'LAB.TEST.ADULT' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dashboard/catalog/services/service-1/variants',
        expect.objectContaining({ method: 'POST', body: expect.any(String) })
      )
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(
      expect.objectContaining({
        code: 'LAB.TEST.ADULT',
        scopeType: 'age',
        doctorId: null,
        department: null,
        doctorRank: null,
        adultApplicable: true,
        pediatricApplicable: false,
        status: 'active',
      })
    );
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('preserves explicit false and true age applicability when editing a variant label', async () => {
    const catalog = data('admin');
    catalog.services[0].variants = [
      {
        id: 'variant-pediatric',
        serviceId: 'service-1',
        code: 'LAB.TEST.PEDIATRIC',
        scopeType: 'department',
        doctorId: null,
        department: 'Pediatrics',
        doctorRank: null,
        adultApplicable: false,
        pediatricApplicable: true,
        minAgeYears: 0,
        maxAgeYears: 17.99,
        nameEn: 'Pediatric test',
        nameAr: 'فحص أطفال',
        status: 'active',
      },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'updated' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit variant' }));
    fireEvent.change(screen.getByLabelText('English name'), {
      target: { value: 'Updated pediatric test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(
      expect.objectContaining({
        code: 'LAB.TEST.PEDIATRIC',
        adultApplicable: false,
        pediatricApplicable: true,
        nameEn: 'Updated pediatric test',
      })
    );
  });

  it('copies one fixed amount into both backend price bounds', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'created' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CatalogPage
        data={data('admin')}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /New price/i }));
    fireEvent.change(screen.getByLabelText('Fixed amount'), { target: { value: '275' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create version' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(
      expect.objectContaining({ priceType: 'fixed', amountMin: 275, amountMax: 275 })
    );
  });

  it('shows catalog-wide audit events, including non-service changes', () => {
    const catalog = data('admin');
    catalog.recentChanges = [
      {
        id: 'audit-offer-1',
        entityType: 'offer',
        entityId: 'offer-1',
        entityCode: 'OFFER.CASH',
        action: 'offer_created',
        actorRole: 'admin',
        actorEmail: 'admin@example.com',
        beforeData: null,
        afterData: null,
        notes: null,
        createdAt: '2026-07-21T10:00:00.000Z',
      },
    ];

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Audit history' }));
    expect(screen.getByText('OFFER.CASH')).toBeInTheDocument();
    expect(screen.getByText('Offer created')).toBeInTheDocument();
  });

  it('labels and disables inactive and retired offer service targets', () => {
    const catalog = data('admin');
    catalog.offers = [offer({ serviceId: 'service-1' })];
    catalog.services.push(
      {
        ...catalog.services[0],
        id: 'service-inactive',
        code: 'LAB.INACTIVE',
        nameEn: 'Inactive laboratory service',
        nameAr: 'خدمة مختبر غير نشطة',
        status: 'inactive',
      },
      {
        ...catalog.services[0],
        id: 'service-retired',
        code: 'LAB.RETIRED',
        nameEn: 'Retired laboratory service',
        nameAr: 'خدمة مختبر موقوفة',
        status: 'retired',
      }
    );

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Offers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Service' }));

    expect(
      screen.getByRole('option', { name: 'Inactive laboratory service — Inactive' })
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', { name: 'Retired laboratory service — Retired' })
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('blocks activation when an offer targets a service that is not active', async () => {
    const catalog = data('admin');
    catalog.services[0].status = 'draft';
    catalog.offers = [
      offer({ serviceId: 'service-1', status: 'active', isEffective: false }),
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'updated' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Offers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Select an active service before activating this offer.'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the effective state of active offers instead of a raw active badge', () => {
    const catalog = data('admin');
    catalog.offers = [
      offer({
        id: 'offer-effective',
        code: 'OFFER.EFFECTIVE',
        nameEn: 'Effective offer',
        status: 'active',
        isEffective: true,
        endsAt: '2999-01-01T00:00:00.000Z',
      }),
      offer({
        id: 'offer-scheduled',
        code: 'OFFER.SCHEDULED',
        nameEn: 'Scheduled offer',
        status: 'active',
        startsAt: '2999-01-01T00:00:00.000Z',
      }),
      offer({
        id: 'offer-expired',
        code: 'OFFER.EXPIRED',
        nameEn: 'Expired offer',
        status: 'active',
        endsAt: '2020-02-01T00:00:00.000Z',
      }),
      offer({
        id: 'offer-ineffective',
        code: 'OFFER.INEFFECTIVE',
        nameEn: 'Ineffective offer',
        status: 'active',
        endsAt: '2999-01-01T00:00:00.000Z',
      }),
    ];

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Offers' }));

    expect(screen.getByText('Effective')).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('Ineffective')).toBeInTheDocument();
    expect(screen.queryByText('Active')).not.toBeInTheDocument();
  });

  it('groups offer fields by purpose and pairs the bilingual content', () => {
    const catalog = data('admin');
    catalog.offers = [offer()];

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Offers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const identity = screen.getByRole('group', { name: 'Offer identity and content' });
    expect(within(identity).getByLabelText('English name')).toHaveAttribute('dir', 'ltr');
    expect(within(identity).getByLabelText('Arabic name')).toHaveAttribute('dir', 'rtl');
    expect(within(identity).getByLabelText('English description')).toHaveAttribute(
      'dir',
      'ltr'
    );
    expect(within(identity).getByLabelText('Arabic description')).toHaveAttribute(
      'dir',
      'rtl'
    );
    expect(screen.getByRole('group', { name: 'Target and discount' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Schedule and activation' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Offer eligibility' })).toBeInTheDocument();
  });

  it('groups doctor fields by purpose and preserves each content language direction', () => {
    const catalog = data('admin');
    catalog.departments = [
      {
        id: 'department-dental',
        nameEn: 'Dental Clinic',
        nameAr: 'عيادة الأسنان',
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
    ];
    catalog.doctorProfiles = [
      {
        doctorId: 'doctor-1',
        name: 'Dr. Yasmin Tariq',
        nameAr: 'د. ياسمين طارق',
        department: 'Dental Clinic',
        rank: 'General Dentist',
        languages: ['Arabic', 'English'],
        clinicalFocus: 'General and cosmetic dentistry',
        scheduleSummary: 'Monday to Wednesday',
        biographyEn: 'General dentist.',
        biographyAr: 'طبيبة أسنان عامة.',
        expertiseEn: ['General dentistry'],
        expertiseAr: ['طب الأسنان العام'],
        symptomKeywordsEn: ['tooth pain'],
        symptomKeywordsAr: ['ألم الأسنان'],
        ageGroups: ['adult', 'pediatric_5_plus'],
        status: 'active',
        approver: 'admin@example.com',
        reviewDate: '2027-01-14',
      },
    ];

    render(
      <CatalogPage
        data={catalog}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Doctor routing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));

    const basicDetails = screen.getByRole('group', { name: 'Basic details' });
    expect(within(basicDetails).getByLabelText('English name')).toHaveAttribute('dir', 'ltr');
    expect(within(basicDetails).getByLabelText('Arabic name')).toHaveAttribute('dir', 'rtl');

    const routingDetails = screen.getByRole('group', { name: 'AI routing and schedule' });
    expect(within(routingDetails).getByLabelText('Clinical focus (English)')).toHaveAttribute(
      'dir',
      'ltr'
    );

    const bilingualProfile = screen.getByRole('group', {
      name: 'Bilingual patient profile',
    });
    expect(within(bilingualProfile).getByLabelText('English biography')).toHaveAttribute(
      'dir',
      'ltr'
    );
    expect(within(bilingualProfile).getByLabelText('Arabic biography')).toHaveAttribute(
      'dir',
      'rtl'
    );
  });
});

describe('catalog form normalization', () => {
  it('converts offer times to and from the Jeddah clinic wall clock', () => {
    expect(clinicDateTimeInputValue('2026-07-20T18:00:00.000Z')).toBe('2026-07-20T21:00');
    expect(clinicDateTimeToIso('2026-07-20T21:00')).toBe('2026-07-20T18:00:00.000Z');
  });

  it('canonicalizes and deduplicates structured doctor languages', () => {
    expect(normalizeDoctorLanguageList(['ar', 'العربيه', 'EN', 'English', 'Urdu'])).toEqual([
      'Arabic',
      'English',
      'Urdu',
    ]);
  });
});
