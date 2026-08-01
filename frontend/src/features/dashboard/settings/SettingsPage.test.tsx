import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import SettingsPage from './SettingsPage';

vi.mock('./SettingsCatalogPage', () => ({
  default: () => <div>Clinic, schedule, and category settings</div>,
}));
vi.mock('@/features/dashboard/admin-users/AdminUsersPage', () => ({
  default: () => <div>Users and authentication settings</div>,
}));

const session = { access_token: 'token' } as Session;

describe('settings page', () => {
  it('shows all settings together for an administrator', () => {
    render(
      <SettingsPage session={session} onUpdated={vi.fn()} canManageAdmins />,
    );

    expect(screen.getByText('Clinic, schedule, and category settings')).toBeInTheDocument();
    expect(screen.getByText('Users and authentication settings')).toBeInTheDocument();
  });

  it('hides user management from staff while keeping other settings', () => {
    render(
      <SettingsPage session={session} onUpdated={vi.fn()} canManageAdmins={false} />,
    );

    expect(screen.getByText('Clinic, schedule, and category settings')).toBeInTheDocument();
    expect(screen.queryByText('Users and authentication settings')).not.toBeInTheDocument();
  });
});
