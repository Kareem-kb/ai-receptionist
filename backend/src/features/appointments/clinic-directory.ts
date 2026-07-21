import {
  CLINIC_TIME_ZONE,
  getClinicDateParts,
  normalizeArabicText,
} from '@/platform/time/clinic-time.js';

export interface ScheduleWindow {
  dow: number;
  startMinutes: number;
  endMinutes: number;
}

export interface DepartmentDefinition {
  name: string;
  aliases: string[];
}

export interface DoctorDefinition {
  name: string;
  department: string;
  aliases: string[];
  schedule: ScheduleWindow[];
}

export interface ResolutionResult<T> {
  status: 'none' | 'single' | 'ambiguous';
  match?: T;
  matches: T[];
}

export const DEPARTMENT_DEFINITIONS: DepartmentDefinition[] = [
  {
    name: 'Family Medicine & General Practice',
    aliases: [
      'family medicine',
      'general practice',
      'general medicine',
      'gp',
      'family',
      'general',
      'طب الاسره',
      'طب الاسرة',
      'طبيب عام',
      'ممارس عام',
      'عياده عامه',
      'عيادة عامة',
    ],
  },
  {
    name: 'Pediatrics',
    aliases: [
      'pediatrics',
      'paediatrics',
      'pediatric',
      'children',
      'kids',
      'اطفال',
      'الاطفال',
      'طفل',
    ],
  },
  {
    name: 'Obstetrics & Gynecology (OB/GYN)',
    aliases: [
      'ob/gyn',
      'obgyn',
      'obstetrics',
      'gynecology',
      'gynaecology',
      'women',
      'pregnancy',
      'نساء',
      'نسا',
      'ولاده',
      'ولادة',
      'حمل',
      'حوامل',
    ],
  },
  {
    name: 'Dermatology & Aesthetics',
    aliases: [
      'dermatology',
      'derm',
      'skin',
      'aesthetic',
      'aesthetics',
      'laser',
      'جلديه',
      'جلدية',
      'تجميل',
      'بشره',
      'بشرة',
      'ليزر',
      'بوتوكس',
      'فيلر',
    ],
  },
  {
    name: 'Orthopedics & Physiotherapy',
    aliases: [
      'orthopedics',
      'orthopaedics',
      'ortho',
      'physiotherapy',
      'physio',
      'bone',
      'joint',
      'bones',
      'عظام',
      'عظم',
      'مفاصل',
      'مفصل',
      'علاج طبيعي',
      'طبيعي',
    ],
  },
  {
    name: 'Dental Clinic',
    aliases: [
      'dental',
      'dentist',
      'dentistry',
      'teeth',
      'tooth',
      'اسنان',
      'الاسنان',
      'أسنان',
      'الأسنان',
      'سن',
      'ضرس',
      'ضروس',
    ],
  },
];

export const DOCTOR_DEFINITIONS: DoctorDefinition[] = [
  {
    name: 'Dr. Khalid Al-Faisal',
    department: 'Family Medicine & General Practice',
    aliases: ['khalid', 'khalid al faisal', 'khalid al-faisal', 'خالد', 'خالد الفيصل', 'الفيصل'],
    schedule: [
      { dow: 0, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 1, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 2, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 3, startMinutes: 9 * 60, endMinutes: 17 * 60 },
    ],
  },
  {
    name: 'Dr. Sarah Othman',
    department: 'Family Medicine & General Practice',
    aliases: ['sarah', 'sarah othman', 'ساره', 'سارة', 'ساره عثمان', 'سارة عثمان', 'عثمان'],
    schedule: [
      { dow: 1, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 2, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 3, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 4, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 6, startMinutes: 10 * 60, endMinutes: 18 * 60 },
    ],
  },
  {
    name: 'Dr. Mohammed Al-Dosari',
    department: 'Pediatrics',
    aliases: [
      'mohammed',
      'mohammed al dosari',
      'mohammed al-dosari',
      'محمد',
      'محمد الدوسري',
      'الدوسري',
    ],
    schedule: [
      { dow: 0, startMinutes: 10 * 60, endMinutes: 18 * 60 },
      { dow: 2, startMinutes: 10 * 60, endMinutes: 18 * 60 },
      { dow: 4, startMinutes: 10 * 60, endMinutes: 18 * 60 },
    ],
  },
  {
    name: 'Dr. Laila Mahmoud',
    department: 'Pediatrics',
    aliases: ['laila', 'laila mahmoud', 'ليلى', 'ليلي', 'ليلى محمود', 'ليلي محمود', 'محمود'],
    schedule: [
      { dow: 0, startMinutes: 13 * 60, endMinutes: 21 * 60 },
      { dow: 1, startMinutes: 13 * 60, endMinutes: 21 * 60 },
      { dow: 2, startMinutes: 13 * 60, endMinutes: 21 * 60 },
      { dow: 3, startMinutes: 13 * 60, endMinutes: 21 * 60 },
      { dow: 4, startMinutes: 13 * 60, endMinutes: 21 * 60 },
    ],
  },
  {
    name: 'Dr. Rania El-Sayed',
    department: 'Obstetrics & Gynecology (OB/GYN)',
    aliases: ['rania', 'rania el sayed', 'rania el-sayed', 'رانيا', 'رانيا السيد', 'السيد'],
    schedule: [
      { dow: 0, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 1, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 2, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 3, startMinutes: 9 * 60, endMinutes: 17 * 60 },
      { dow: 6, startMinutes: 10 * 60, endMinutes: 14 * 60 },
    ],
  },
  {
    name: 'Dr. Noura Al-Juhani',
    department: 'Dermatology & Aesthetics',
    aliases: [
      'noura',
      'noura al juhani',
      'noura al-juhani',
      'نوره',
      'نورة',
      'نوره الجهني',
      'نورة الجهني',
      'الجهني',
    ],
    schedule: [
      { dow: 1, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 2, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 3, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 4, startMinutes: 14 * 60, endMinutes: 22 * 60 },
    ],
  },
  {
    name: 'Dr. Tariq Abdullah',
    department: 'Orthopedics & Physiotherapy',
    aliases: ['tariq', 'tariq abdullah', 'طارق', 'طارق عبدالله', 'طارق عبد الله', 'عبدالله'],
    schedule: [
      { dow: 0, startMinutes: 16 * 60, endMinutes: 22 * 60 },
      { dow: 2, startMinutes: 16 * 60, endMinutes: 22 * 60 },
      { dow: 3, startMinutes: 16 * 60, endMinutes: 22 * 60 },
    ],
  },
  {
    name: 'Dr. Fadi Haddad',
    department: 'Dental Clinic',
    aliases: ['fadi', 'fadi haddad', 'فادي', 'فادي حداد', 'حداد'],
    schedule: [
      { dow: 0, startMinutes: 10 * 60 + 30, endMinutes: 18 * 60 },
      { dow: 1, startMinutes: 10 * 60 + 30, endMinutes: 18 * 60 },
      { dow: 2, startMinutes: 10 * 60 + 30, endMinutes: 18 * 60 },
      { dow: 3, startMinutes: 10 * 60 + 30, endMinutes: 18 * 60 },
      { dow: 4, startMinutes: 10 * 60 + 30, endMinutes: 18 * 60 },
    ],
  },
  {
    name: 'Dr. Yasmin Tariq',
    department: 'Dental Clinic',
    aliases: ['yasmin', 'yasmin tariq', 'ياسمين', 'ياسمين طارق'],
    schedule: [
      { dow: 1, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 2, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 3, startMinutes: 14 * 60, endMinutes: 22 * 60 },
      { dow: 6, startMinutes: 10 * 60, endMinutes: 18 * 60 },
    ],
  },
];

const aliasMatches = (input: string, alias: string): boolean => {
  const normalizedAlias = normalizeArabicText(alias);
  if (!normalizedAlias) return false;

  if (normalizedAlias.includes(' ')) return input.includes(normalizedAlias);
  if (normalizedAlias.length <= 3) return input.split(' ').includes(normalizedAlias);

  return input.includes(normalizedAlias);
};

const resolveFromAliases = <T extends { aliases: string[]; name: string }>(
  input: string | undefined,
  definitions: T[]
): ResolutionResult<T> => {
  if (!input) return { status: 'none', matches: [] };

  const normalized = normalizeArabicText(input);
  if (!normalized) return { status: 'none', matches: [] };

  const exactMatches = definitions.filter((definition) =>
    [definition.name, ...definition.aliases].some(
      (alias) => normalizeArabicText(alias) === normalized
    )
  );
  if (exactMatches.length === 1) {
    return { status: 'single', match: exactMatches[0], matches: exactMatches };
  }
  if (exactMatches.length > 1) return { status: 'ambiguous', matches: exactMatches };

  const matches = definitions.filter((definition) =>
    [definition.name, ...definition.aliases].some((alias) => aliasMatches(normalized, alias))
  );

  if (matches.length === 0) return { status: 'none', matches };
  if (matches.length === 1) return { status: 'single', match: matches[0], matches };

  return { status: 'ambiguous', matches };
};

export const resolveDepartment = (
  input: string | undefined
): ResolutionResult<DepartmentDefinition> => resolveFromAliases(input, DEPARTMENT_DEFINITIONS);

export const resolveDoctor = (input: string | undefined): ResolutionResult<DoctorDefinition> =>
  resolveFromAliases(input, DOCTOR_DEFINITIONS);

export const formatDoctorChoices = (doctors: DoctorDefinition[]): string =>
  doctors.map((doctor) => `${doctor.name} (${doctor.department})`).join(', ');

const sqlLiteral = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export const buildDoctorScheduleFilterSql = (
  doctorNameExpression: string,
  slotExpression: string
): string => {
  const slotDow = `EXTRACT(DOW FROM ${slotExpression} AT TIME ZONE '${CLINIC_TIME_ZONE}')`;
  const slotMinutes = `(EXTRACT(HOUR FROM ${slotExpression} AT TIME ZONE '${CLINIC_TIME_ZONE}') * 60 + EXTRACT(MINUTE FROM ${slotExpression} AT TIME ZONE '${CLINIC_TIME_ZONE}'))`;

  return DOCTOR_DEFINITIONS.map((doctor) => {
    const windows = doctor.schedule
      .map(
        (window) =>
          `(${slotDow} = ${window.dow} AND ${slotMinutes} >= ${window.startMinutes} AND ${slotMinutes} < ${window.endMinutes})`
      )
      .join(' OR ');

    return `(${doctorNameExpression} = ${sqlLiteral(doctor.name)} AND (${windows}))`;
  }).join(' OR ');
};

export const isDoctorScheduledAt = (doctorName: string, value: string | Date): boolean => {
  const doctor = DOCTOR_DEFINITIONS.find((definition) => definition.name === doctorName);
  if (!doctor) return false;

  const parts = getClinicDateParts(value instanceof Date ? value : new Date(value));
  const totalMinutes = parts.hour * 60 + parts.minute;

  return doctor.schedule.some(
    (window) =>
      window.dow === parts.dow &&
      totalMinutes >= window.startMinutes &&
      totalMinutes < window.endMinutes
  );
};
