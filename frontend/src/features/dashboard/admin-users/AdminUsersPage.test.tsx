import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminUsersPage from './AdminUsersPage';

const session = {
  access_token: 'dashboard-token',
  user: { id: 'admin-user' },
} as unknown as Session;

describe('AdminUsersPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the dashboard users returned by the protected API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      users: [
        {
          id: 'admin-user',
          email: 'admin@clinic.com',
          role: 'owner',
          createdAt: '2026-01-01T10:00:00.000Z',
          lastSignInAt: '2026-07-20T10:00:00.000Z',
          status: 'active',
        },
        {
          id: 'manager-user',
          email: 'manager@clinic.com',
          role: 'manager',
          createdAt: '2026-02-01T10:00:00.000Z',
          lastSignInAt: null,
          status: 'never_signed_in',
        },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage session={session} />);

    expect(await screen.findByText('admin@clinic.com')).toBeInTheDocument();
    expect(screen.getByText('manager@clinic.com')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Never signed in')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/admin-users', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer dashboard-token' }),
    }));
  });
});
