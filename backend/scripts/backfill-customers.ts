import * as dotenv from 'dotenv';
import { closePool, pool } from '@/platform/database/pool.js';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';

dotenv.config();

const normalizeExistingPhone = (value: string): string | null => {
  const digits = value.replace(/\D/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
};

const backfillCustomers = async () => {
  const appointments = await pool.query<{ patient_phone: string; patient_name: string | null }>(
    `SELECT patient_phone, MAX(patient_name) AS patient_name
     FROM public.appointments
     WHERE customer_id IS NULL
     GROUP BY patient_phone
     ORDER BY patient_phone`,
  );

  let linked = 0;
  let skipped = 0;
  for (const row of appointments.rows) {
    const phone = normalizeExistingPhone(row.patient_phone);
    if (!phone) {
      skipped += 1;
      continue;
    }
    const identity = await getOrCreateChannelIdentity({
      channel: 'whatsapp',
      channelAccountId: 'default',
      externalUserId: phone,
      verifiedByChannel: true,
    });
    if (!identity.customerId) throw new Error('Verified WhatsApp identity did not produce a customer.');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE private.customers
         SET display_name = COALESCE(display_name, $2), updated_at = now()
         WHERE id = $1`,
        [identity.customerId, row.patient_name],
      );
      const result = await client.query(
        `UPDATE public.appointments SET customer_id = $2
         WHERE patient_phone = $1 AND customer_id IS NULL`,
        [row.patient_phone, identity.customerId],
      );
      linked += result.rowCount ?? 0;
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  console.log(`Customer backfill complete: ${linked} appointments linked, ${skipped} invalid phone values skipped.`);
};

backfillCustomers()
  .catch((error) => {
    console.error('Customer backfill failed:', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  })
  .finally(closePool);
