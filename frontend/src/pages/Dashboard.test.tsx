import '@testing-library/jest-dom';
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';

vi.mock('../components/Sidebar', () => ({ default: () => null }));
vi.mock('@/components/dashboard/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/ui/sidebar', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => children,
  SidebarInset: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./dashboard/OverviewPage', () => ({ default: () => <div>Overview</div> }));
vi.mock('./dashboard/CalendarPage', () => ({ default: () => <div>Calendar</div> }));
vi.mock('./dashboard/InsightsPage', () => ({ default: () => <div>Insights</div> }));

const session = { access_token: 'test-access-token' } as Session;
const responseFor = (url: string) => {
  if (url.includes('/overview')) return { kpis: {}, recentAppointments: [], doctorStats: [] };
  if (url.includes('/calendar')) return { appointments: [], doctors: [] };
  return { range: {}, ai: {}, funnel: {}, cost: {}, appointments: {}, daily_activity: [], channel_breakdown: [], intent_breakdown: [], tool_breakdown: [], department_activity: [], health: {} };
};

describe('Dashboard request scheduling', () => {
  beforeEach(() => {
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
  ])('fetches only %s and refreshes after 30 seconds', async (path, endpoint) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/dashboard/*" element={<Dashboard session={session} />} />
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => { await Promise.resolve(); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining(endpoint), expect.any(Object));

    await act(async () => vi.advanceTimersByTime(29_999));
    expect(fetch).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTime(1));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
