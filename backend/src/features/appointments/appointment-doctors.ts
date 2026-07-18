import { pool } from "@/platform/database/pool.js";
import { formatDoctorChoices, resolveDepartment, resolveDoctor } from "./clinic-directory.js";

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
export const findDoctorRowsForName = async (doctorName: string): Promise<DoctorLookup> => {
  const resolvedDoctor = resolveDoctor(doctorName);

  if (resolvedDoctor.status === 'ambiguous') {
    return {
      rows: [],
      error: `Doctor name is ambiguous. Matching doctors: ${formatDoctorChoices(resolvedDoctor.matches)}. Ask the patient to choose one.`,
    };
  }

  if (resolvedDoctor.status === 'single') {
    if (!resolvedDoctor.match) {
      return { rows: [], error: `No doctor matched "${doctorName}".` };
    }

    const result = await pool.query<DoctorRow>(
      'SELECT id, name, department, rank FROM doctors WHERE name = $1',
      [resolvedDoctor.match.name]
    );

    return { rows: result.rows };
  }

  const result = await pool.query<DoctorRow>(
    'SELECT id, name, department, rank FROM doctors WHERE name ILIKE $1 ORDER BY name ASC',
    [`%${doctorName}%`]
  );

  if (result.rows.length > 1) {
    return {
      rows: [],
      error: `Doctor name is ambiguous. Matching doctors: ${result.rows
        .map((doctor) => `${doctor.name} (${doctor.department})`)
        .join(', ')}. Ask the patient to choose one.`,
    };
  }

  return { rows: result.rows };
};

export const findSingleDoctorForBooking = async (
  doctorId?: string,
  doctorName?: string
): Promise<DoctorRow> => {
  if (doctorId) {
    const result = await pool.query<DoctorRow>(
      'SELECT id, name, department, rank FROM doctors WHERE id = $1',
      [doctorId]
    );

    if (result.rows.length === 0) {
      throw new Error(`Could not find a doctor matching ID: ${doctorId}. Please check availability again.`);
    }

    return result.rows[0];
  }

  if (!doctorName) {
    throw new Error('Missing doctorId or doctorName. Please check availability again before booking.');
  }

  const lookup = await findDoctorRowsForName(doctorName);
  if (lookup.error) throw new Error(lookup.error);
  if (lookup.rows.length === 0) {
    throw new Error(`Could not find a doctor matching the name: ${doctorName}. Please check availability again.`);
  }

  return lookup.rows[0];
};

export const resolveDepartmentName = (department?: string): string | undefined => {
  if (!department) return undefined;

  const resolvedDepartment = resolveDepartment(department);
  if (resolvedDepartment.status === 'single' && resolvedDepartment.match) {
    return resolvedDepartment.match.name;
  }

  return department;
};
