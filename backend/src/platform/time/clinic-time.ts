import { toAsciiDigits } from '@/platform/validation/ascii-digits.js';

export const CLINIC_CITY = 'Jeddah';
// IANA does not define Asia/Jeddah; Saudi Arabia's canonical zone is Asia/Riyadh.
export const JEDDAH_IANA_TIME_ZONE = 'Asia/Riyadh';
export const DEFAULT_CLINIC_TIME_ZONE = JEDDAH_IANA_TIME_ZONE;

export type TimeOfDay = 'morning' | 'afternoon' | 'evening';

const weekdayToDow: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const weekdayAliases: Array<{ dow: number; aliases: string[] }> = [
  { dow: 0, aliases: ['sunday', 'sun', 'الاحد', 'يوم الاحد'] },
  { dow: 1, aliases: ['monday', 'mon', 'الاثنين', 'الاتنين', 'يوم الاثنين'] },
  { dow: 2, aliases: ['tuesday', 'tue', 'tues', 'الثلاثاء', 'يوم الثلاثاء'] },
  { dow: 3, aliases: ['wednesday', 'wed', 'الاربعاء', 'يوم الاربعاء'] },
  { dow: 4, aliases: ['thursday', 'thu', 'thur', 'الخميس', 'يوم الخميس'] },
  { dow: 5, aliases: ['friday', 'fri', 'الجمعه', 'الجمعة', 'يوم الجمعه', 'يوم الجمعة'] },
  { dow: 6, aliases: ['saturday', 'sat', 'السبت', 'يوم السبت'] },
];

export interface ClinicDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
  dow: number;
}

export const normalizeArabicDigits = (value: string): string =>
  toAsciiDigits(value);

export const normalizeArabicText = (value: string): string =>
  normalizeArabicDigits(value)
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}:./\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const getClinicDateParts = (
  date: Date = new Date(),
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): ClinicDateParts => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const part = (type: string): string => parts.find((item) => item.type === type)?.value ?? '';
  const weekday = part('weekday');

  return {
    year: Number(part('year')),
    month: Number(part('month')),
    day: Number(part('day')),
    hour: Number(part('hour')),
    minute: Number(part('minute')),
    second: Number(part('second')),
    weekday,
    dow: weekdayToDow[weekday],
  };
};

export const formatYmd = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

export const getClinicYmd = (
  date: Date = new Date(),
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): string => {
  const parts = getClinicDateParts(date, timeZone);
  return formatYmd(parts.year, parts.month, parts.day);
};

export const addDaysToYmd = (ymd: string, days: number): string => {
  const [year, month, day] = ymd.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));

  return formatYmd(result.getUTCFullYear(), result.getUTCMonth() + 1, result.getUTCDate());
};

const daysUntilWeekday = (currentDow: number, targetDow: number, includeToday: boolean): number => {
  let delta = (targetDow - currentDow + 7) % 7;
  if (!includeToday && delta === 0) delta = 7;
  return delta;
};

export const resolveClinicDateInput = (
  dateInput?: string,
  now: Date = new Date(),
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): string | undefined => {
  if (!dateInput) return undefined;

  const normalized = normalizeArabicText(dateInput);
  const isoMatch = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    // Reject impossible calendar dates. Returning one unchecked lets Postgres
    // silently roll 2026-02-31 over to 2026-03-03, so the patient is booked on
    // a different, real date than the one they asked for.
    const [, year, month, day] = isoMatch.map(Number);
    const asUtc = new Date(Date.UTC(year, month - 1, day));
    const roundTrips =
      asUtc.getUTCFullYear() === year &&
      asUtc.getUTCMonth() === month - 1 &&
      asUtc.getUTCDate() === day;
    if (!roundTrips) return undefined;
    return isoMatch[0];
  }

  const today = getClinicYmd(now, timeZone);
  const currentParts = getClinicDateParts(now, timeZone);

  if (
    /\bday after tomorrow\b/.test(normalized) ||
    /\bafter tomorrow\b/.test(normalized) ||
    normalized.includes('بعد بكره') ||
    normalized.includes('بعد بكر') ||
    normalized.includes('بعد غد')
  ) {
    return addDaysToYmd(today, 2);
  }

  if (
    /\btomorrow\b/.test(normalized) ||
    /\btmrw\b/.test(normalized) ||
    normalized.includes('بكره') ||
    normalized.includes('بكر') ||
    normalized.includes('غدا') ||
    normalized.includes('الغد')
  ) {
    return addDaysToYmd(today, 1);
  }

  if (
    /\btoday\b/.test(normalized) ||
    /\btonight\b/.test(normalized) ||
    normalized.includes('اليوم') ||
    normalized.includes('الليله') ||
    normalized.includes('الليلة')
  ) {
    return today;
  }

  const inDaysMatch =
    normalized.match(/\bin\s+(\d{1,2})\s+days?\b/) ??
    normalized.match(/بعد\s+(\d{1,2})\s+(?:يوم|ايام)/);
  if (inDaysMatch) {
    return addDaysToYmd(today, Number(inDaysMatch[1]));
  }

  const mentionsNextWeek =
    normalized.includes('next week') ||
    normalized.includes('الاسبوع القادم') ||
    normalized.includes('الاسبوع الجاي') ||
    normalized.includes('الاسبوع المقبل');
  const mentionsNext =
    /\bnext\b/.test(normalized) ||
    normalized.includes('القادم') ||
    normalized.includes('الجاي') ||
    normalized.includes('المقبل');

  for (const weekday of weekdayAliases) {
    if (weekday.aliases.some((alias) => normalized.includes(normalizeArabicText(alias)))) {
      const days = daysUntilWeekday(currentParts.dow, weekday.dow, !mentionsNext);
      return addDaysToYmd(today, days + (mentionsNextWeek ? 7 : 0));
    }
  }

  return undefined;
};

export const parseClinicExactTimeToMinutes = (
  exactTime: string,
  timeOfDay?: TimeOfDay
): number | null => {
  const normalized = normalizeArabicText(exactTime);
  const isPm =
    /\bpm\b/.test(normalized) ||
    normalized.includes('مساء') ||
    normalized.includes('مسا') ||
    normalized.includes('بعد الظهر') ||
    normalized.includes('العصر') ||
    normalized.includes('المغرب') ||
    normalized.includes('الليل') ||
    normalized.includes('ليلا') ||
    /(?:^|\s)م(?:\s|$)/.test(normalized);
  const isAm =
    /\bam\b/.test(normalized) ||
    normalized.includes('صباح') ||
    normalized.includes('الفجر') ||
    /(?:^|\s)ص(?:\s|$)/.test(normalized);
  const hasHalf = normalized.includes('ونص') || normalized.includes('نص') || /\bhalf\b/.test(normalized);

  // Prefer a time token that sits next to a meridiem marker. Falling back
  // to "the first number anywhere in the string" misreads "in 7 days at 3pm" as
  // 7pm, because it picks up the 7 and then sees the pm further along.
  const meridiemTimeMatch =
    normalized.match(
      /(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?\s*(?:h|hrs|hr|hour|hours)?\s*(am|pm)\b/u
    ) ?? normalized.match(/(?:^|\s)الساع[هة]\s*(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?/u);
  const timeMatch = meridiemTimeMatch ?? normalized.match(/(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?/);
  if (!timeMatch) return null;

  let hour = Number(timeMatch[1]);
  const minute = timeMatch[2] ? Number(timeMatch[2]) : hasHalf ? 30 : 0;

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  if (isAm || isPm) {
    if (hour < 1 || hour > 12) return null;
    if (isAm) {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else if ((timeOfDay === 'afternoon' || timeOfDay === 'evening') && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (timeOfDay === 'morning' && hour === 12) {
    hour = 0;
  }

  return hour * 60 + minute;
};

export const formatClinicTime = (
  value: string | Date,
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): string =>
  new Date(value).toLocaleTimeString('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  });

export const formatClinicDateTimeForPrompt = (
  date: Date = new Date(),
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): string => {
  const parts = getClinicDateParts(date, timeZone);
  const ymd = formatYmd(parts.year, parts.month, parts.day);
  const time = formatClinicTime(date, timeZone);

  return `${parts.weekday}, ${ymd}, ${time} ${CLINIC_CITY} time (${timeZone})`;
};
