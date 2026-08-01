import { pool } from '@/platform/database/pool.js';

export interface DoctorRow {
  id: string;
  name: string;
  department: string;
  rank?: string;
}

interface DoctorLookup {
  rows: DoctorRow[];
  error?: string;
}

const personProjection = `
  SELECT
    id,
    display_name AS name,
    COALESCE(professional_data->>'department', person_type) AS department,
    professional_data->>'rank' AS rank
  FROM business.people`;

export const findDoctorRowsForName = async (doctorName: string): Promise<DoctorLookup> => {
  const result = await pool.query<DoctorRow>(
    `${personProjection}
     WHERE is_bookable
       AND display_name ILIKE $1
     ORDER BY
       CASE WHEN lower(display_name) = lower($2) THEN 0 ELSE 1 END,
       display_name
     LIMIT 6`,
    [`%${doctorName.trim()}%`, doctorName.trim()],
  );

  if (result.rows.length > 1) {
    return {
      rows: [],
      error: `Doctor name is ambiguous. Matching people: ${result.rows
        .map((person) => `${person.name} (${person.department})`)
        .join(', ')}. Ask the patient to choose one.`,
    };
  }
  return { rows: result.rows };
};

export const findSingleDoctorForBooking = async (
  doctorId?: string,
  doctorName?: string,
): Promise<DoctorRow> => {
  if (doctorId) {
    const result = await pool.query<DoctorRow>(
      `${personProjection} WHERE id = $1 AND is_bookable`,
      [doctorId],
    );
    if (!result.rowCount) {
      throw new Error(
        `Could not find a bookable person matching ID: ${doctorId}. Check availability again.`,
      );
    }
    return result.rows[0];
  }

  if (!doctorName) {
    throw new Error('Missing doctorId or doctorName. Check availability again before booking.');
  }
  const lookup = await findDoctorRowsForName(doctorName);
  if (lookup.error) throw new Error(lookup.error);
  if (!lookup.rows.length) {
    throw new Error(`Could not find a bookable person matching: ${doctorName}.`);
  }
  return lookup.rows[0];
};

export const resolveDepartmentName = (department?: string): string | undefined =>
  department?.trim() || undefined;
