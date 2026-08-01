import { DEFAULT_CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';

export type ReminderLanguage = 'en' | 'ar';

const getPart = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string =>
  parts.find((part) => part.type === type)?.value ?? '';

/**
 * Reminder templates already render the localized doctor title around this
 * parameter, so only the doctor's bare name should be sent to Meta.
 */
export const stripDoctorHonorific = (doctorName: string): string => {
  const normalized = doctorName.trim().replace(/\s+/gu, ' ');
  const stripped = normalized
    .replace(/^(?:(?:doctor|dr)\.?\s+|(?:الدكتور(?:ة)?|دكتور(?:ة)?|د\.|د(?=\s))\s*)+/iu, '')
    .trim();
  return stripped || normalized;
};

/**
 * The approved templates supply the preposition before the time parameter.
 * Formatting the time first avoids output such as "at Monday ... at 9:00 PM".
 */
export const formatReminderAppointmentTime = (
  appointmentTime: Date,
  language: ReminderLanguage,
  timeZone = DEFAULT_CLINIC_TIME_ZONE
): string => {
  const formatter = new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const parts = formatter.formatToParts(appointmentTime);
  const time =
    `${getPart(parts, 'hour')}:${getPart(parts, 'minute')} ${getPart(parts, 'dayPeriod')}`.trim();

  if (language === 'ar') {
    return `الساعة ${time} يوم ${getPart(parts, 'weekday')}، ${getPart(parts, 'day')} ${getPart(parts, 'month')} ${getPart(parts, 'year')}`;
  }
  return `${time} on ${getPart(parts, 'weekday')}, ${getPart(parts, 'month')} ${getPart(parts, 'day')}, ${getPart(parts, 'year')}`;
};
