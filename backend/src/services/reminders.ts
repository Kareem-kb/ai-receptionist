import cron from 'node-cron';
import { pool } from '../db/pool.js';
import { sendWhatsAppMessage } from './whatsapp.js';
import { CLINIC_TIME_ZONE } from '../utils/clinic-time.js';

export const startReminderService = () => {
  console.log('⏰ Starting automated WhatsApp reminder service...');

  // Run every hour at minute 0 (e.g., 10:00, 11:00, 12:00)
  cron.schedule('0 * * * *', async () => {
    console.log('[Reminders] Checking for upcoming appointments...');
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      // Find all confirmed appointments happening within the next 12 hours
      // that haven't received a reminder yet.
      const query = `
        SELECT a.id, a.patient_phone, a.patient_name, a.start_time, d.name as doctor_name 
        FROM appointments a
        JOIN doctors d ON a.doctor_id = d.id
        WHERE a.status = 'confirmed' 
          AND a.reminder_sent = FALSE 
          AND a.start_time > NOW() 
          AND a.start_time <= NOW() + INTERVAL '12 hours'
        FOR UPDATE SKIP LOCKED;
      `;
      
      const result = await client.query(query);

      if (result.rows.length === 0) {
        console.log('[Reminders] No new reminders to send right now.');
        await client.query('ROLLBACK');
        return;
      }

      for (const row of result.rows) {
        const timeStr = new Date(row.start_time).toLocaleString('en-US', { 
          timeZone: CLINIC_TIME_ZONE,
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });

        // The user's requested template
        const message = `Friendly reminder from East Jeddah General Hospital: You have an appointment with ${row.doctor_name} at ${timeStr}. Please arrive 15 minutes early!`;
        
        try {
          // 1. Send the WhatsApp message
          await sendWhatsAppMessage(row.patient_phone, message);
          
          // 2. Mark as sent in the database so we don't spam them on the next hourly run
          await client.query('UPDATE appointments SET reminder_sent = TRUE WHERE id = $1', [row.id]);
          console.log(`[Reminders] Successfully sent reminder to ${row.patient_phone} for appointment ${row.id}`);
        } catch (sendError) {
          console.error(`[Reminders] Failed to process reminder for appointment ${row.id}:`, sendError);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      if (client) await client.query('ROLLBACK');
      console.error('[Reminders] Error running reminder cron job:', error);
    } finally {
      if (client) client.release();
    }
  });
};
