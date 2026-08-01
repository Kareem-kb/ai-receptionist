import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import Sidebar from './DashboardSidebar';
import { SidebarProvider } from '@/shared/ui/sidebar';
import { TooltipProvider } from '@/shared/ui/tooltip';

const signOut = vi.hoisted(() => vi.fn());

vi.mock('@/shared/lib/supabase', () => ({
  supabase: { auth: { signOut } },
}));

describe('Sidebar Component', () => {
  beforeEach(() => {
    signOut.mockReset();
    signOut.mockResolvedValue({ error: null });
  });

  it('renders navigation links and logs out only the current session', async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });

    render(
      <BrowserRouter>
        <TooltipProvider>
          <SidebarProvider>
            <Sidebar
              session={{ user: { email: 'admin@clinic.test' } } as unknown as Session}
              role="admin"
              businessName="Naseem Jeddah Medical Center"
            />
          </SidebarProvider>
        </TooltipProvider>
      </BrowserRouter>
    );

    // Check if the simplified logo is present
    expect(screen.getByRole('img', { name: /Naseem Jeddah Medical Center/i })).toBeInTheDocument();

    // Check if main navigation links are present
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Calendar')).toBeInTheDocument();
    expect(screen.getByText('Catalog')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.queryByText('Admin users')).not.toBeInTheDocument();
    
    // Check if the staff profile control is present
    expect(screen.getByText('Clinic Admin')).toBeInTheDocument();

    // Log out is always visible instead of being hidden in the profile menu
    const logoutButton = screen.getByRole('button', { name: 'Log out' });
    expect(logoutButton).toBeInTheDocument();

    await user.click(logoutButton);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('keeps catalog and non-sensitive settings available to linked staff', () => {
    render(
      <BrowserRouter>
        <TooltipProvider>
          <SidebarProvider>
            <Sidebar
              session={{ user: { email: 'staff@clinic.test' } } as unknown as Session}
              role="staff"
              businessName="Naseem Jeddah Medical Center"
            />
          </SidebarProvider>
        </TooltipProvider>
      </BrowserRouter>,
    );

    expect(screen.getByText('Catalog')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.queryByText('Admin users')).not.toBeInTheDocument();
  });
});
