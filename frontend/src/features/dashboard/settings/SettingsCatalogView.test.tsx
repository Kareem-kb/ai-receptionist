import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogDashboardData } from '@/features/dashboard/catalog/catalog.types';
import SettingsCatalogView from './SettingsCatalogView';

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
  categories: [
    {
      id: categoryId,
      name: 'General Care',
      created_at: '2026-07-01T00:00:00.000Z',
      updated_at: '2026-07-01T00:00:00.000Z',
    },
  ],
  services: [],
  promotions: [],
  promotionServices: [],
  serviceComponents: [],
  people: [],
  personServices: [],
  personWorkingHours: [],
  clinicalRules: [],
};

const commonProps = {
  data,
  loading: false,
  error: false,
  accessToken: 'token',
  onReload: vi.fn().mockResolvedValue(undefined),
  canManageCatalog: true,
  dataVersion: 0,
};

describe('settings catalog view', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    commonProps.onReload.mockClear();
  });

  it('shows clinic, schedule, and category settings on the same page', () => {
    render(<SettingsCatalogView {...commonProps} />);

    expect(screen.getByDisplayValue('AI Clinic')).toBeInTheDocument();
    expect(screen.getByText('Opening hours')).toBeInTheDocument();
    expect(screen.getByText('Closure dates')).toBeInTheDocument();
    expect(screen.getByText('Categories')).toBeInTheDocument();
  });

  it('hides settings mutation controls when the viewer cannot manage the catalog', () => {
    render(<SettingsCatalogView {...commonProps} canManageCatalog={false} />);

    expect(screen.getByText('AI Clinic')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save category' })).not.toBeInTheDocument();
  });

  it('renames a service category through the existing catalog endpoint', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ...data.categories[0], name: 'Primary Care' }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<SettingsCatalogView {...commonProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByPlaceholderText('Category name');
    fireEvent.change(input, { target: { value: 'Primary Care' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save category' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/dashboard/catalog/categories/${categoryId}`,
        expect.objectContaining({ method: 'PATCH' }),
      );
    });
    expect(commonProps.onReload).toHaveBeenCalled();
  });
});
