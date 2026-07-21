import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Input } from './input';
import { Textarea } from './textarea';

describe('shared ASCII digit input validation', () => {
  it('does not forward text input changes containing non-ASCII digits', () => {
    const onChange = vi.fn();
    render(<Input aria-label="service name" onChange={onChange} />);
    const input = screen.getByLabelText('service name') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'خدمة ٢' } });

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('خدمة ');
    expect(input.validationMessage).toContain('0–9');
  });

  it('does not forward textarea changes containing non-ASCII digits', () => {
    const onChange = vi.fn();
    render(<Textarea aria-label="description" onChange={onChange} />);
    const textarea = screen.getByLabelText('description') as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: 'الطابق ۳' } });

    expect(onChange).not.toHaveBeenCalled();
    expect(textarea.value).toBe('الطابق ');
    expect(textarea.validationMessage).toContain('0–9');
  });

  it('forces numeric native controls to use an English input locale', () => {
    render(<Input aria-label="amount" type="number" />);
    expect(screen.getByLabelText('amount').getAttribute('lang')).toBe('en');
  });
});
