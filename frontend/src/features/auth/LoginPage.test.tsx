import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import LoginPage from './LoginPage';

const { resetPasswordForEmail, signInWithPassword } = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  signInWithPassword: vi.fn(),
}));

vi.mock('@/shared/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword,
      resetPasswordForEmail,
    },
  },
}));

describe('LoginPage', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    resetPasswordForEmail.mockReset();
    resetPasswordForEmail.mockResolvedValue({ error: null });
    signInWithPassword.mockReset();
    signInWithPassword.mockResolvedValue({ error: null });
  });

  it('provides login without a registration action', () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    const signInButton = screen.getByRole('button', { name: /^Sign in$/ });

    expect(signInButton).toBeInTheDocument();
    expect(signInButton.querySelector('svg')).not.toBeInTheDocument();
    expect(screen.queryByText('Sign in to manage your AI clinic workspace.')).not.toBeInTheDocument();
    expect(screen.queryByText('Authorized clinic staff only')).not.toBeInTheDocument();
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

  it('uses automatic input direction and translates an existing error', async () => {
    signInWithPassword.mockResolvedValue({ error: new Error('Invalid credentials') });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    const emailInput = screen.getByLabelText('Email address');
    expect(emailInput).toHaveAttribute('dir', 'auto');

    fireEvent.change(emailInput, { target: { value: 'staff@clinic.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'incorrect' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not sign you in.');

    await act(async () => {
      await i18n.changeLanguage('ar');
    });

    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر تسجيل الدخول.');
  });
});
