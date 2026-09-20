/**
 * Detects a request to book, cancel, reschedule, or list appointments — the
 * protected actions that require a verified identity on Instagram or website
 * chat. This exists because the model does not reliably surface the
 * verification requirement on its own: when it happens to find no available
 * slots for a booking request, it can answer that fact directly and never
 * mention verification at all, since from its perspective nothing was
 * actually booked yet. Detecting the intent up front, independent of whether
 * a slot happens to exist, closes that gap.
 */
const englishProtectedActionIntent =
  /\b(?:book|schedule|reserve)\b.{0,40}\b(?:appointment|consultation|visit|slot|booking)\b|\b(?:cancel|reschedule|change|move)\b.{0,40}\b(?:appointment|consultation|visit|booking)\b|\b(?:my|current|upcoming)\s+appointments?\b|\bappointments?\s+(?:do\s+i\s+have|i\s+have\s+booked|booked)\b/iu;
const arabicProtectedActionIntent =
  /(?:أحجز|احجز|حجز|أريد\s+حجز|اريد\s+حجز|أبغى\s+حجز|ابغى\s+حجز|ألغي|الغي|أغير|اغير|أعدل\s+موعد|اعدل\s+موعد)\s*.{0,20}(?:موعد|الموعد|حجز)|مواعيدي|موعدي/u;

export const hasProtectedActionIntent = (text: string): boolean =>
  englishProtectedActionIntent.test(text) || arabicProtectedActionIntent.test(text);
