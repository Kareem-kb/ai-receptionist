import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import Sidebar from './DashboardSidebar';
import { SidebarProvider } from '@/shared/ui/sidebar';
import { TooltipProvider } from '@/shared/ui/tooltip';

describe('Sidebar Component', () => {
  it('renders navigation links', () => {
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
            <Sidebar session={{ user: { email: 'admin@clinic.test', app_metadata: { role: 'admin' } } } as unknown as Session} />
          </SidebarProvider>
        </TooltipProvider>
      </BrowserRouter>
    );

    // Check if the simplified logo is present
    expect(screen.getByRole('img', { name: /AI Clinic/i })).toBeInTheDocument();

    // Check if main navigation links are present
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Calendar')).toBeInTheDocument();
    expect(screen.getByText('Catalog')).toBeInTheDocument();
    expect(screen.getByText('Admin users')).toBeInTheDocument();
    
    // Check if the staff profile control is present
    expect(screen.getByText('Clinic Admin')).toBeInTheDocument();

    // Log out is always visible instead of being hidden in the profile menu
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });
});
