import { Request, Response } from 'express';
import { pool } from '@/platform/database/pool.js';
import crypto from 'crypto';

// Helper to format JS Date into ICS UTC string: YYYYMMDDTHHMMSSZ
const formatIcsDate = (date: Date): string => {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
};

export const getCalendarEvent = async (req: Request, res: Response) => {
  const { id } = req.params;
  const lang = req.query.lang === 'ar' ? 'ar' : 'en';
  const expires = req.query.expires as string;
  const sig = req.query.sig as string;
  const secret = process.env.CALENDAR_SIGNING_SECRET;

  if (!secret) {
    return res.status(500).send('Server configuration error: CALENDAR_SIGNING_SECRET is missing.');
  }

  if (!expires || !sig) {
    return res.status(403).send(lang === 'ar' ? 'رابط غير صالح.' : 'Invalid calendar link.');
  }

  const expiresTimestamp = parseInt(expires, 10);
  if (isNaN(expiresTimestamp) || Date.now() > expiresTimestamp) {
    return res.status(403).send(lang === 'ar' ? 'انتهت صلاحية الرابط.' : 'Calendar link has expired.');
  }

  const expectedSig = crypto.createHmac('sha256', secret).update(`${id}:${expires}`).digest('hex');
  if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'))) {
    return res.status(403).send(lang === 'ar' ? 'توقيع الرابط غير صالح.' : 'Invalid calendar link signature.');
  }

  try {
    const query = `
      SELECT a.id, a.start_time, a.end_time, a.visit_reason, a.patient_name, d.name as doctor_name, d.department 
      FROM appointments a
      JOIN doctors d ON a.doctor_id = d.id
      WHERE a.id = $1 AND a.status = 'scheduled'
    `;
    const result = await pool.query(query, [id]);

    if (result.rows.length === 0) {
      return res.status(404).send(lang === 'ar' ? 'الموعد غير موجود أو غير متاح.' : 'Appointment not found or unavailable.');
    }

    const apt = result.rows[0];
    
    const nowIcs = formatIcsDate(new Date());
    const startIcs = formatIcsDate(new Date(apt.start_time));
    const endIcs = formatIcsDate(new Date(apt.end_time));

    let title = `${apt.department} Appointment`;
    let titleAr = `موعد ${apt.department}`;
    
    if (apt.department.toLowerCase().includes('dental')) {
      title = 'Dental Appointment';
      titleAr = 'موعد أسنان';
    } else if (apt.department.toLowerCase().includes('family') || apt.department.toLowerCase().includes('general')) {
      titleAr = 'موعد طب الأسرة والطب العام';
    } else if (apt.department.toLowerCase().includes('pediatric')) {
      titleAr = 'موعد طب الأطفال';
    } else if (apt.department.toLowerCase().includes('obstetrics') || apt.department.toLowerCase().includes('ob/gyn')) {
      titleAr = 'موعد نساء وولادة';
    } else if (apt.department.toLowerCase().includes('dermatology') || apt.department.toLowerCase().includes('aesthetic')) {
      titleAr = 'موعد جلدية وتجميل';
    } else if (apt.department.toLowerCase().includes('orthopedic') || apt.department.toLowerCase().includes('physiotherapy')) {
      titleAr = 'موعد عظام وعلاج طبيعي';
    }

    // Replace newlines with literal '\n' for ICS description, and escape real newlines
    const cleanReason = (apt.visit_reason || '').replace(/[\r\n]+/g, ' ');
    const cleanPatient = (apt.patient_name || '').replace(/[\r\n]+/g, ' ');
    
    let description = `Patient: ${cleanPatient}\\nDoctor: ${apt.doctor_name}\\nReason: ${cleanReason}\\n\\nClinic Contact: +966 12 555 0100\\nLocation: https://maps.google.com/?q=Building+45,+Prince+Sultan+Road,+Al+Zahra+District,+Jeddah`;
    let locationStr = 'Building 45, Prince Sultan Road, Al Zahra District, Jeddah 23521, Saudi Arabia';
    let hospitalName = 'East Jeddah General Hospital';

    if (lang === 'ar') {
      title = titleAr;
      description = `المريض: ${cleanPatient}\\nالدكتور: ${apt.doctor_name}\\nالسبب: ${cleanReason}\\n\\nرقم المستشفى: +966 12 555 0100\\nالموقع: https://maps.google.com/?q=Building+45,+Prince+Sultan+Road,+Al+Zahra+District,+Jeddah`;
      locationStr = 'مبنى ٤٥، شارع الأمير سلطان، حي الزهراء، جدة ٢٣٥٢١، المملكة العربية السعودية';
      hospitalName = 'مستشفى شرق جدة العام';
    }

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      `PRODID:-//${hospitalName}//EN`,
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${apt.id}@jeddahoasis.com`,
      `DTSTAMP:${nowIcs}`,
      `DTSTART:${startIcs}`,
      `DTEND:${endIcs}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${description}`,
      `LOCATION:${locationStr}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="appointment_${apt.id.split('-')[0]}.ics"`);
    
    res.send(icsContent);
  } catch (error) {
    console.error('Error generating calendar event:', error);
    res.status(500).send('Internal Server Error');
  }
};
