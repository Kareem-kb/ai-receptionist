import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardLayout from './DashboardLayout';

vi.mock('./DashboardSidebar', () => ({ default: () => null }));
vi.mock('@/shared/ui/sidebar', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => children,
  SidebarInset: ({ children }: { children: ReactNode }) => children,
  SidebarTrigger: () => null,
}));
vi.mock('@/shared/ui/separator', () => ({ Separator: () => null }));
vi.mock('@/i18n/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));
vi.mock('@/features/dashboard/overview/OverviewView', () => ({ default: () => <div>Overview</div> }));
vi.mock('@/features/dashboard/appointments/CalendarView', () => ({ default: () => <div>Calendar</div> }));
vi.mock('@/features/dashboard/insights/InsightsView', () => ({ default: () => <div>Insights</div> }));
vi.mock('@/features/dashboard/catalog/CatalogView', () => ({ default: () => <div>Catalog</div> }));
vi.mock('@/features/dashboard/settings/SettingsCatalogView', () => ({ default: () => <div>Settings catalog</div> }));
vi.mock('@/features/dashboard/admin-users/AdminUsersPage', () => ({ default: () => <div>Admin users page</div> }));

const session = {
  access_token: 'test-access-token',
  user: { email: 'admin@clinic.test', app_metadata: { role: 'admin' } },
} as unknown as Session;
let dashboardRole: 'owner' | 'administrator' | 'manager' = 'administrator';
const responseFor = (url: string) => {
  if (url.includes('/me')) return { id: 'person-1', displayName: 'User', personType: 'administrator', role: dashboardRole };
  if (url.includes('/context')) return { businessName: 'Naseem Jeddah Medical Center', timeZone: 'Asia/Riyadh' };
  if (url.includes('/overview')) return { kpis: {}, recentAppointments: [], doctorStats: [] };
  if (url.includes('/calendar')) return { appointments: [], doctors: [] };
  if (url.includes('/catalog')) return { profile: null, openingHours: [], closures: [], categories: [], services: [], promotions: [], promotionServices: [], serviceComponents: [], people: [], personServices: [], personWorkingHours: [], knowledgeDocuments: [], clinicalRules: [] };
  return { range: {}, ai: {}, funnel: {}, cost: {}, appointments: {}, daily_activity: [], channel_breakdown: [], intent_breakdown: [], tool_breakdown: [], department_activity: [], health: {} };
};

describe('Dashboard request scheduling', () => {
  beforeEach(() => {
    dashboardRole = 'administrator';
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => ({
      ok: true,
      json: async () => responseFor(String(input)),
    })));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ['/dashboard', '/api/dashboard/overview'],
    ['/dashboard/calendar', '/api/dashboard/calendar'],
    ['/dashboard/insights', '/api/dashboard/insights?'],
    ['/dashboard/catalog', '/api/dashboard/catalog'],
    ['/dashboard/settings', '/api/dashboard/catalog'],
  ])('fetches only %s and refreshes after 30 seconds', async (path, endpoint) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/dashboard/*" element={<DashboardLayout session={session} />} />
        </Routes>
      </MemoryRouter>,
    );

    for (let index = 0; index < 3; index += 1) {
      await act(async () => {
        await vi.dynamicImportSettled();
        await Promise.resolve();
      });
    }
    const expectedInitialCalls = 3;
    expect(fetch).toHaveBeenCalledTimes(expectedInitialCalls);
    expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining(endpoint), expect.any(Object));

    await act(async () => vi.advanceTimersByTime(29_999));
    expect(fetch).toHaveBeenCalledTimes(expectedInitialCalls);

    await act(async () => vi.advanceTimersByTime(1));
    expect(fetch).toHaveBeenCalledTimes(expectedInitialCalls + 1);
  });

  it('redirects the previous administrator URL to the access settings section', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/admin-users']}>
        <Routes>
          <Route path="/dashboard/*" element={<DashboardLayout session={session} />} />
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.dynamicImportSettled();
      await Promise.resolve();
    });
    expect(screen.getByText('Admin users page')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/dashboard/me', expect.any(Object));
  });

  it('does not open access settings for a manager role', async () => {
    dashboardRole = 'manager';
    render(
      <MemoryRouter initialEntries={['/dashboard/settings/access']}>
        <Routes>
          <Route path="/dashboard/*" element={<DashboardLayout session={session} />} />
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.dynamicImportSettled();
      await Promise.resolve();
    });

    expect(screen.queryByText('Admin users page')).not.toBeInTheDocument();
    expect(screen.getByText('Settings catalog')).toBeInTheDocument();
  });
});
