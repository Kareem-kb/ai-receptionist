import { pool } from '@/platform/database/pool.js';

export type ClinicOperationsTopic = 'all' | 'hours' | 'location' | 'parking' | 'booking_policy';

interface OpeningHourRow {
  day_of_week: number;
  start_local: string;
  end_local: string;
}

interface ClosureRow {
  closed_on: string;
  reason: string | null;
}

export interface ClinicSettings {
  business_type: string;
  name: string;
  currency: string;
  default_language: string;
  timezone: string;
  phone: string | null;
  address_text: string | null;
  map_url: string | null;
  parking_text: string | null;
  booking_horizon_days: number;
  slot_interval_minutes: number;
  updated_at: Date;
  openingHours: OpeningHourRow[];
  upcomingClosures: ClosureRow[];
}

interface ClinicProfileRow extends Omit<ClinicSettings, 'openingHours' | 'upcomingClosures'> {
  opening_hours: OpeningHourRow[];
  upcoming_closures: ClosureRow[];
}

//
// Only those three admin routes write this data, so the TTL is a fallback for the
// common case where nobody is editing rather than the path an edit takes.
const DEFAULT_CLINIC_CACHE_TTL_MS = 5 * 60_000;

const clinicCacheTtlMs = (): number => {
  const configured = Number(process.env.CLINIC_CACHE_TTL_SECONDS);
  return Number.isFinite(configured) && configured >= 0
    ? configured * 1000
    : DEFAULT_CLINIC_CACHE_TTL_MS;
};

let clinicSettingsCache: { settings: ClinicSettings; expiresAt: number } | undefined;

/** Drops the cached profile so a freshly saved admin change is served immediately. */
export const invalidateClinicProfileCache = (): void => {
  clinicSettingsCache = undefined;
};

const loadClinicSettings = async (): Promise<ClinicSettings> => {
  const profile = await pool.query<ClinicProfileRow>(
    `SELECT
       profile.business_type,
       profile.name,
       profile.currency,
       profile.default_language,
       profile.timezone,
       profile.phone,
       profile.address_text,
       profile.map_url,
       profile.parking_text,
       profile.booking_horizon_days,
       profile.slot_interval_minutes,
       profile.updated_at,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object(
             'day_of_week', hours.day_of_week,
             'start_local', hours.start_local,
             'end_local', hours.end_local
           )
           ORDER BY hours.day_of_week, hours.start_local
         )
         FROM scheduling.opening_hours AS hours
       ), '[]'::jsonb) AS opening_hours,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object(
             'closed_on', closure.closed_on,
             'reason', closure.reason
           )
           ORDER BY closure.closed_on
         )
         FROM (
           SELECT closed_on, reason
           FROM scheduling.closures
           WHERE closed_on >= CURRENT_DATE
           ORDER BY closed_on
           LIMIT 30
         ) AS closure
       ), '[]'::jsonb) AS upcoming_closures
     FROM business.profile AS profile
     WHERE profile.id = 1`
  );
  if (!profile.rowCount) throw new Error('business.profile is not configured.');
  const {
    opening_hours: openingHours,
    upcoming_closures: upcomingClosures,
    ...settings
  } = profile.rows[0];
  return {
    ...settings,
    openingHours,
    upcomingClosures,
  };
};

export const getClinicSettings = async () => {
  const cached = clinicSettingsCache;
  if (cached && cached.expiresAt > Date.now()) {
    return { settings: cached.settings, source: 'database' as const };
  }
  const settings = await loadClinicSettings();
  clinicSettingsCache = { settings, expiresAt: Date.now() + clinicCacheTtlMs() };
  return { settings, source: 'database' as const };
};

export const getClinicIdentity = async () => {
  const { settings } = await getClinicSettings();
  return {
    name: settings.name,
    timezone: settings.timezone,
  };
};

export const getClinicOperations = async (input: {
  topic: ClinicOperationsTopic;
  language: 'en' | 'ar';
}) => {
  const { settings } = await getClinicSettings();
  const common = {
    ok: true,
    topic: input.topic,
    timezone: settings.timezone,
  };
  if (input.topic === 'hours') {
    return {
      ...common,
      openingHours: settings.openingHours,
      upcomingClosures: settings.upcomingClosures,
    };
  }
  if (input.topic === 'location') {
    return {
      ...common,
      address: settings.address_text,
      mapUrl: settings.map_url,
    };
  }
  if (input.topic === 'parking') return { ...common, parking: settings.parking_text };
  if (input.topic === 'booking_policy') {
    return {
      ...common,
      bookingHorizonDays: settings.booking_horizon_days,
      slotIntervalMinutes: settings.slot_interval_minutes,
    };
  }
  return { ...common, ...settings };
};
