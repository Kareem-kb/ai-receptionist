import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

describe('LanguageSwitcher', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('opens the language menu and switches to Arabic', async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage('en');
    render(<LanguageSwitcher />);

    await user.click(screen.getByRole('combobox', { name: 'Language' }));
    expect(screen.getByText('العربية')).toBeInTheDocument();

    await user.click(screen.getByText('العربية'));
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('combobox', { name: 'اللغة' })).toHaveTextContent('AR');
  });
});
