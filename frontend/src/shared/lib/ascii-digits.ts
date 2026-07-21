const nonAsciiDecimalDigitPattern = /(?![0-9])\p{Decimal_Number}/u;

const arabicDecimalDigitMap: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export const containsNonAsciiDigits = (value: string): boolean =>
  nonAsciiDecimalDigitPattern.test(value);

export const removeNonAsciiDigits = (value: string): string =>
  value.replace(/(?![0-9])\p{Decimal_Number}/gu, '');

export const toAsciiDigits = (value: string): string =>
  value.replace(/[٠-٩۰-۹]/g, (digit) => arabicDecimalDigitMap[digit] ?? digit);

export const asciiDigitValidationMessage = (): string =>
  document.documentElement.lang === 'ar'
    ? 'استخدم الأرقام 0–9 فقط.'
    : 'Use digits 0–9 only.';
