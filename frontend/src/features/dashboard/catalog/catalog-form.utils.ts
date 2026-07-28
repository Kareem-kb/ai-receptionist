import { JEDDAH_IANA_TIME_ZONE } from '@/shared/lib/clinic-time';
import { getFormattingLocale } from '@/i18n';

export const clinicTimeZone = JEDDAH_IANA_TIME_ZONE;

const canonicalDoctorLanguage = (value: string) => {
  const normalized = value.trim().toLocaleLowerCase('en');
  if (['ar', 'ara', 'arabic', 'العربية', 'العربيه', 'عربي'].includes(normalized)) {
    return 'Arabic';
  }
  if (
    ['en', 'eng', 'english', 'الإنجليزية', 'الانجليزية', 'الانجليزيه', 'إنجليزي', 'انجليزي'].includes(
      normalized
    )
  ) {
    return 'English';
  }
  return value.trim();
};

export const normalizeDoctorLanguageList = (values: string[]) => {
  const normalized = values.map(canonicalDoctorLanguage).filter(Boolean);
  return normalized.filter(
    (value, index) =>
      normalized.findIndex(
        (candidate) => candidate.toLocaleLowerCase('en') === value.toLocaleLowerCase('en')
      ) === index
  );
};

const dateTimeParts = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value ?? 0);
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
};

export const clinicDateTimeInputValue = (
  value: string | null | undefined,
  timeZone = clinicTimeZone
) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = dateTimeParts(date, timeZone);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
};

export const clinicDateTimeToIso = (
  value: string,
  timeZone = clinicTimeZone
): string => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) throw new RangeError('Invalid clinic date and time.');
  const [, year, month, day, hour, minute] = match.map(Number);
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute);
  let instant = desiredUtc;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const represented = dateTimeParts(new Date(instant), timeZone);
    const representedUtc = Date.UTC(
      represented.year,
      represented.month - 1,
      represented.day,
      represented.hour,
      represented.minute,
      represented.second
    );
    instant = desiredUtc - (representedUtc - instant);
  }
  return new Date(instant).toISOString();
};

export const formatClinicDateTime = (
  value: string,
  language: 'ar' | 'en',
  timeZone = clinicTimeZone
) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(getFormattingLocale(language), {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
};
