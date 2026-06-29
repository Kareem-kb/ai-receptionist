import { Request, Response } from 'express';
import { pool } from '../db/pool.js';

// Helper to format JS Date into ICS UTC string: YYYYMMDDTHHMMSSZ
const formatIcsDate = (date: Date): string => {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
};

export const getCalendarEvent = async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const query = `
      SELECT a.id, a.start_time, a.end_time, a.visit_reason, d.name as doctor_name, d.department 
      FROM appointments a
      JOIN doctors d ON a.doctor_id = d.id
      WHERE a.id = $1
    `;
    const result = await pool.query(query, [id]);

    if (result.rows.length === 0) {
      return res.status(404).send('Appointment not found.');
    }

    const apt = result.rows[0];
    
    const nowIcs = formatIcsDate(new Date());
    const startIcs = formatIcsDate(new Date(apt.start_time));
    const endIcs = formatIcsDate(new Date(apt.end_time));

    let title = `${apt.department} Appointment`;
    if (apt.department.toLowerCase().includes('dental')) {
      title = 'Dental Appointment';
    }

    // Replace newlines with literal '\n' for ICS description
    const description = `Doctor: ${apt.doctor_name}\\nReason: ${apt.visit_reason}\\n\\nClinic Contact: +966 12 555 0100\\nLocation: https://maps.google.com/?q=Building+45,+Prince+Sultan+Road,+Al+Zahra+District,+Jeddah`;

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Jeddah Oasis Medical Clinic//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${apt.id}@jeddahoasis.com`,
      `DTSTAMP:${nowIcs}`,
      `DTSTART:${startIcs}`,
      `DTEND:${endIcs}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${description}`,
      `LOCATION:Building 45, Prince Sultan Road, Al Zahra District, Jeddah 23521, Saudi Arabia`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\\r\\n');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="appointment_${apt.id.split('-')[0]}.ics"`);
    
    res.send(icsContent);
  } catch (error) {
    console.error('Error generating calendar event:', error);
    res.status(500).send('Internal Server Error');
  }
};
