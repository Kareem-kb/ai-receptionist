import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"

import { asciiDigitValidationMessage, containsNonAsciiDigits, removeNonAsciiDigits } from "@/shared/lib/ascii-digits"
import { cn } from "@/shared/lib/utils"

function Input({ className, type, lang, dir, onBeforeInput, onChange, ...props }: React.ComponentProps<"input">) {
  const usesNumericKeyboard = ['number', 'date', 'time', 'datetime-local', 'tel'].includes(type ?? '')

  const handleBeforeInput: React.InputEventHandler<HTMLInputElement> = (event) => {
    const insertedText = event.data
    if (insertedText && containsNonAsciiDigits(insertedText)) {
      event.preventDefault()
      event.currentTarget.setCustomValidity(asciiDigitValidationMessage())
      event.currentTarget.reportValidity()
      return
    }
    event.currentTarget.setCustomValidity('')
    onBeforeInput?.(event)
  }

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    if (containsNonAsciiDigits(event.currentTarget.value)) {
      event.currentTarget.value = removeNonAsciiDigits(event.currentTarget.value)
      event.currentTarget.setCustomValidity(asciiDigitValidationMessage())
      event.currentTarget.reportValidity()
      return
    }
    event.currentTarget.setCustomValidity('')
    onChange?.(event)
  }

  return (
    <InputPrimitive
      type={type}
      lang={lang ?? (usesNumericKeyboard ? 'en' : undefined)}
      dir={dir ?? (usesNumericKeyboard ? 'ltr' : 'auto')}
      onBeforeInput={handleBeforeInput}
      onChange={handleChange}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-input/30 px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
