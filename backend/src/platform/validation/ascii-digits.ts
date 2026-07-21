import type { NextFunction, Request, Response } from 'express';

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

export const toAsciiDigits = (value: string): string =>
  value.replace(/[٠-٩۰-۹]/g, (digit) => arabicDecimalDigitMap[digit] ?? digit);

export const findNonAsciiDigitPath = (value: unknown, path = 'body'): string | null => {
  if (typeof value === 'string') return containsNonAsciiDigits(value) ? path : null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const match = findNonAsciiDigitPath(value[index], `${path}[${index}]`);
      if (match) return match;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  for (const [key, nestedValue] of Object.entries(value)) {
    const match = findNonAsciiDigitPath(nestedValue, `${path}.${key}`);
    if (match) return match;
  }
  return null;
};

export const rejectNonAsciiDigits = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const field = findNonAsciiDigitPath(req.body);
  if (!field) {
    next();
    return;
  }
  res.status(400).json({
    code: 'non_ascii_digits',
    error: 'Use digits 0-9 only.',
    field,
  });
};

