import { pool } from '@/platform/database/pool.js';

export type ClinicOperationsTopic =
  | 'all'
  | 'hours'
  | 'location'
  | 'parking'
  | 'booking_policy';

export const getClinicIdentity = async () => {
  const profile = await pool.query<{ name: string; timezone: string }>(
    `SELECT name, timezone
     FROM business.profile
     WHERE id = 1`
  );
  if (!profile.rowCount) throw new Error('business.profile is not configured.');
  return {
    name: profile.rows[0].name,
    timezone: profile.rows[0].timezone,
  };
};

export const getClinicSettings = async () => {
  const profile = await pool.query(
    `SELECT
       profile.business_type,
       profile.name,
       profile.currency,
       profile.default_language,
       profile.timezone,
       profile.phone,
       profile.whatsapp_account_id,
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
  const { opening_hours: openingHours, upcoming_closures: upcomingClosures, ...settings } =
    profile.rows[0];
  return {
    settings: {
      ...settings,
      openingHours,
      upcomingClosures,
    },
    source: 'database' as const,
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
