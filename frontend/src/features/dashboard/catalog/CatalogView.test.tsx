import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogDashboardData } from './catalog.types';
import {
  clinicDateTimeInputValue,
  clinicDateTimeToIso,
  normalizeDoctorLanguageList,
} from './catalog-form.utils';
import CatalogView from './CatalogView';

const serviceId = '11111111-1111-4111-8111-111111111111';
const categoryId = '22222222-2222-4222-8222-222222222222';

const data: CatalogDashboardData = {
  profile: {
    id: 1,
    business_type: 'clinic',
    name: 'AI Clinic',
    currency: 'SAR',
    default_language: 'en',
    timezone: 'Asia/Riyadh',
    phone: null,
    address_text: null,
    map_url: null,
    parking_text: null,
    booking_horizon_days: 60,
    slot_interval_minutes: 15,
    updated_at: '2026-07-01T00:00:00.000Z',
  },
  openingHours: [{ day_of_week: 0, start_local: '09:00:00', end_local: '17:00:00' }],
  closures: [],
  categories: [{
    id: categoryId,
    name: 'General Care',
    created_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
  }],
  services: [{
    id: serviceId,
    category_id: categoryId,
    title: 'General consultation',
    description: 'Standard consultation',
    keywords: ['consultation'],
    price: '150.00',
    duration_minutes: 30,
    buffer_before_minutes: 0,
    buffer_after_minutes: 0,
    publication_status: 'approved',
    created_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
  }],
  promotions: [],
  promotionServices: [],
  serviceComponents: [],
  people: [],
  personServices: [],
  personWorkingHours: [],
  clinicalRules: [],
};

describe('current catalog view', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the current fixed-price contract without legacy pricing concepts', () => {
    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
        canManageCatalog
      />,
    );

    expect(screen.getAllByText('General consultation').length).toBeGreaterThan(0);
    expect(screen.getByText(/150\.00 SAR/)).toBeInTheDocument();
    expect(screen.queryByText('Price history')).not.toBeInTheDocument();
    expect(screen.queryByText('Age groups')).not.toBeInTheDocument();
    expect(screen.queryByText('Insurance')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Category name')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Clinic' })).not.toBeInTheDocument();
  });

  it('hides catalog mutation controls when the viewer cannot manage the catalog', () => {
    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
        canManageCatalog={false}
      />,
    );

    expect(screen.getByText(/General consultation/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it('updates a service and its package components using current endpoints', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/components')) {
        return new Response(JSON.stringify({ components: [] }), { status: 200 });
      }
      return new Response(JSON.stringify(data.services[0]), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onReload = vi.fn().mockResolvedValue(undefined);

    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={onReload}
        canManageCatalog
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/dashboard/catalog/services/${serviceId}`,
        expect.objectContaining({ method: 'PATCH' }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/dashboard/catalog/packages/${serviceId}/components`,
        expect.objectContaining({ method: 'PUT' }),
      );
    });
    expect(onReload).toHaveBeenCalled();
  });

  it('associates each field label with its control', () => {
    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
        canManageCatalog
      />,
    );

    // getByLabelText only resolves a label wired to a real control via htmlFor/id.
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
    expect(screen.getByLabelText('Fixed price (SAR)')).toBeInTheDocument();
    expect(screen.getByLabelText('Duration (minutes)')).toBeInTheDocument();
    expect(screen.getByLabelText('Publication status')).toBeInTheDocument();
  });

  it('requires confirmation before deleting a service', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
        canManageCatalog
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains catalog fields and each clinical rule type', () => {
    render(
      <CatalogView
        data={data}
        loading={false}
        error={false}
        accessToken="token"
        onReload={vi.fn().mockResolvedValue(undefined)}
        canManageCatalog
      />,
    );

    expect(screen.getByText('The exact approved price the AI is allowed to quote.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Clinical rules' }));

    const preparationOption = screen.getByRole('option', {
      name: 'Preparation — What the patient should do before the service.',
    });
    expect(screen.getByText('What the patient should do before the service.')).toBeInTheDocument();

    const ruleTypeSelect = preparationOption.closest('select');
    expect(ruleTypeSelect).not.toBeNull();
    fireEvent.change(ruleTypeSelect as HTMLSelectElement, { target: { value: 'warning' } });

    expect(
      screen.getByText('Important safety information the patient must know.'),
    ).toBeInTheDocument();
  });
});

describe('catalog form utilities', () => {
  it('normalizes supported doctor language names', () => {
    expect(normalizeDoctorLanguageList(['ar', 'English', 'english'])).toEqual([
      'Arabic',
      'English',
    ]);
  });

  it('round-trips clinic local datetimes', () => {
    const input = '2026-07-20T09:30';
    expect(clinicDateTimeInputValue(clinicDateTimeToIso(input))).toBe(input);
  });
});
