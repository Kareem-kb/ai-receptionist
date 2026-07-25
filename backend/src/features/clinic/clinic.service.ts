import { pool } from '@/platform/database/pool.js';

export type ClinicOperationsTopic =
  | 'all'
  | 'hours'
  | 'location'
  | 'parking'
  | 'booking_policy';

export const getClinicSettings = async () => {
  const [profile, openingHours, closures] = await Promise.all([
    pool.query('SELECT * FROM business.profile WHERE id = 1'),
    pool.query(
      `SELECT day_of_week, start_local, end_local
         FROM scheduling.opening_hours
        ORDER BY day_of_week, start_local`,
    ),
    pool.query(
      `SELECT closed_on, reason
         FROM scheduling.closures
        WHERE closed_on >= CURRENT_DATE
        ORDER BY closed_on
        LIMIT 30`,
    ),
  ]);
  if (!profile.rowCount) throw new Error('business.profile is not configured.');
  return {
    settings: {
      ...profile.rows[0],
      openingHours: openingHours.rows,
      upcomingClosures: closures.rows,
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
