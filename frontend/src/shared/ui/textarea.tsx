import * as React from 'react';
import {
  asciiDigitValidationMessage,
  containsNonAsciiDigits,
  removeNonAsciiDigits,
} from '@/shared/lib/ascii-digits';
import { cn } from '@/shared/lib/utils';

function Textarea({ className, dir, onBeforeInput, onChange, ...props }: React.ComponentProps<'textarea'>) {
  const handleBeforeInput: React.InputEventHandler<HTMLTextAreaElement> = (event) => {
    const insertedText = event.data;
    if (insertedText && containsNonAsciiDigits(insertedText)) {
      event.preventDefault();
      event.currentTarget.setCustomValidity(asciiDigitValidationMessage());
      event.currentTarget.reportValidity();
      return;
    }
    event.currentTarget.setCustomValidity('');
    onBeforeInput?.(event);
  };

  const handleChange: React.ChangeEventHandler<HTMLTextAreaElement> = (event) => {
    if (containsNonAsciiDigits(event.currentTarget.value)) {
      event.currentTarget.value = removeNonAsciiDigits(event.currentTarget.value);
      event.currentTarget.setCustomValidity(asciiDigitValidationMessage());
      event.currentTarget.reportValidity();
      return;
    }
    event.currentTarget.setCustomValidity('');
    onChange?.(event);
  };

  return (
    <textarea
      dir={dir ?? 'auto'}
      onBeforeInput={handleBeforeInput}
      onChange={handleChange}
      data-slot="textarea"
      className={cn(
        'h-24 w-full min-w-0 resize-none overflow-y-auto rounded-lg border border-input bg-input/30 px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',
        className
      )}
      {...props}
    />
  );
}

export { Textarea };
