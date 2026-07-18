import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from './LoginPage';

const { resetPasswordForEmail } = vi.hoisted(() => ({ resetPasswordForEmail: vi.fn() }));

vi.mock('@/shared/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: vi.fn(),
      resetPasswordForEmail,
    },
  },
}));

describe('LoginPage', () => {
  beforeEach(() => {
    resetPasswordForEmail.mockReset();
    resetPasswordForEmail.mockResolvedValue({ error: null });
  });

  it('provides login without a registration action', () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeInTheDocument();
    expect(screen.queryByText(/sign up|register|create account/i)).not.toBeInTheDocument();
  });

  it('sends a password-recovery link for a valid staff email', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await user.type(screen.getByLabelText('Email address'), 'staff@clinic.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(resetPasswordForEmail).toHaveBeenCalledWith('staff@clinic.test', {
      redirectTo: 'http://localhost:3000/reset-password',
    });
    expect(await screen.findByText(/If an account exists/)).toBeInTheDocument();
  });
});
