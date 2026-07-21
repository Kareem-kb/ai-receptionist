import { pool } from '@/platform/database/pool.js';
import {
  CLINIC_CITY,
  CLINIC_TIME_ZONE,
  CLINIC_UTC_OFFSET,
} from '@/platform/time/clinic-time.js';
import { DEFAULT_CLINIC_NAME } from './clinic.constants.js';

export type ClinicOperationsTopic = 'all' | 'hours' | 'location' | 'parking' | 'booking_policy';

interface ClinicSettingsRow {
  clinic_name: string;
  timezone: string;
  booking_horizon_days: number;
  slot_interval_minutes: number;
  default_assessment_minutes: number;
  phone: string;
  address_en: string;
  address_ar: string;
  map_url: string;
  parking_en: string;
  parking_ar: string;
  working_hours: Record<string, unknown>;
  break_rules: Record<string, unknown>;
}

const fallbackSettings: ClinicSettingsRow = {
  clinic_name: DEFAULT_CLINIC_NAME,
  timezone: CLINIC_TIME_ZONE,
  booking_horizon_days: 120,
  slot_interval_minutes: 30,
  default_assessment_minutes: 30,
  phone: '+966 12 555 0100',
  address_en: 'Building 45, Prince Sultan Road, Al-Zahra District, Jeddah',
  address_ar: 'مبنى 45، طريق الأمير سلطان، حي الزهراء، جدة',
  map_url: 'https://maps.google.com/?q=Building+45,+Prince+Sultan+Road,+Al+Zahra+District,+Jeddah',
  parking_en: 'Free underground parking is available through Al-Batarji Street. Valet availability and charges require reception confirmation.',
  parking_ar: 'يتوفر موقف مجاني تحت الأرض عبر شارع البترجي. خدمة صف السيارات ورسومها تحتاج إلى تأكيد من الاستقبال.',
  working_hours: {
    sunday_thursday: { open: '08:00', close: '22:00' },
    friday: null,
    saturday: { open: '10:00', close: '18:00' },
  },
  break_rules: { daily: [{ start: '12:00', end: '13:00' }] },
};

let operationsTableAvailable: boolean | undefined;

const hasOperationsTable = async (): Promise<boolean> => {
  if (operationsTableAvailable !== undefined) return operationsTableAvailable;
  const result = await pool.query<{ table_name: string | null }>(
    `SELECT to_regclass('private.clinic_settings')::text AS table_name`,
  );
  operationsTableAvailable = Boolean(result.rows[0]?.table_name);
  return operationsTableAvailable;
};

export const getClinicSettings = async (): Promise<{ settings: ClinicSettingsRow; source: 'database' | 'fallback' }> => {
  if (!(await hasOperationsTable())) return { settings: fallbackSettings, source: 'fallback' };
  const result = await pool.query<ClinicSettingsRow>(
    `SELECT clinic_name, timezone, booking_horizon_days, slot_interval_minutes,
       default_assessment_minutes, phone, address_en, address_ar, map_url,
       parking_en, parking_ar, working_hours, break_rules
     FROM private.clinic_settings
     WHERE id = 'default'
     LIMIT 1`,
  );
  return result.rows[0]
    ? { settings: result.rows[0], source: 'database' }
    : { settings: fallbackSettings, source: 'fallback' };
};

export const getClinicOperations = async (input: { topic: ClinicOperationsTopic; language: 'en' | 'ar' }) => {
  const { settings, source } = await getClinicSettings();
  const base = {
    ok: true,
    topic: input.topic,
    clinicName: settings.clinic_name,
    timezone: `${CLINIC_CITY} time (UTC${CLINIC_UTC_OFFSET})`,
    source,
    authoritativeFor: ['hours', 'location', 'parking', 'booking_policy'],
  };
  const hours = {
    workingHours: settings.working_hours,
    breakRules: settings.break_rules,
  };
  const location = {
    phone: settings.phone,
    address: input.language === 'ar' ? settings.address_ar : settings.address_en,
    mapUrl: settings.map_url,
  };
  const parking = {
    parking: input.language === 'ar' ? settings.parking_ar : settings.parking_en,
  };
  const bookingPolicy = {
    bookingHorizonDays: settings.booking_horizon_days,
    slotIntervalMinutes: settings.slot_interval_minutes,
    defaultAssessmentMinutes: settings.default_assessment_minutes,
  };
  return {
    ...base,
    ...(input.topic === 'all' || input.topic === 'hours' ? hours : {}),
    ...(input.topic === 'all' || input.topic === 'location' ? location : {}),
    ...(input.topic === 'all' || input.topic === 'parking' ? parking : {}),
    ...(input.topic === 'all' || input.topic === 'booking_policy' ? bookingPolicy : {}),
  };
};
