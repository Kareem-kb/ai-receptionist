import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AppointmentStatus, DashboardAppointment } from '@/types/dashboard';

interface RecentAppointmentsTableProps {
  appointments: DashboardAppointment[];
  onStatusChange: (appointmentId: string, status: Extract<AppointmentStatus, 'cancelled'>) => Promise<void>;
}

export default function RecentAppointmentsTable({ appointments, onStatusChange }: RecentAppointmentsTableProps) {
  const { t, i18n } = useTranslation();
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const updateStatus = async (appointmentId: string, status: 'cancelled') => {
    setUpdatingId(appointmentId);
    setActionError(null);
    try {
      await onStatusChange(appointmentId, status);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('appointmentsTable.updateFailed'));
    } finally {
      setUpdatingId(null);
    }
  };

  const getStatusBadge = (status: AppointmentStatus) => {
    switch (status) {
      case 'scheduled':
        return <Badge className="border-none bg-teal-100 text-teal-800 hover:bg-teal-100">{t('status.appointment')}</Badge>;
      case 'cancelled':
        return <Badge className="border-none bg-red-100 text-red-800 hover:bg-red-100">{t('status.cancelled')}</Badge>;
      case 'rescheduled':
        return <Badge className="border-none bg-blue-100 text-blue-800 hover:bg-blue-100">{t('status.rescheduled')}</Badge>;
    }
  };

  return (
    <Card className="w-full">
      <CardHeader><CardTitle>{t('appointmentsTable.title')}</CardTitle></CardHeader>
      <CardContent>
        {actionError ? <p role="alert" className="mb-3 text-sm text-destructive">{actionError}</p> : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('appointmentsTable.patient')}</TableHead>
              <TableHead>{t('appointmentsTable.doctor')}</TableHead>
              <TableHead>{t('appointmentsTable.dateTime')}</TableHead>
              <TableHead>{t('appointmentsTable.reason')}</TableHead>
              <TableHead>{t('appointmentsTable.status')}</TableHead>
              <TableHead>{t('appointmentsTable.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {appointments.map((appointment) => (
              <TableRow key={appointment.id}>
                <TableCell className="font-medium">
                  {appointment.patient_name}
                  <div className="text-xs text-muted-foreground">{appointment.patient_phone}</div>
                </TableCell>
                <TableCell>{appointment.doctor_name}</TableCell>
                <TableCell>{new Date(appointment.start_time).toLocaleString(i18n.language, { timeZone: 'Asia/Riyadh' })}</TableCell>
                <TableCell className="max-w-[200px] truncate" title={appointment.visit_reason}>{appointment.visit_reason}</TableCell>
                <TableCell>{getStatusBadge(appointment.status)}</TableCell>
                <TableCell>
                  {appointment.status === 'scheduled' ? (
                    <Button size="sm" variant="outline" disabled={updatingId === appointment.id} onClick={() => updateStatus(appointment.id, 'cancelled')}>{t('appointmentsTable.cancel')}</Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            {appointments.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted-foreground">{t('appointmentsTable.empty')}</TableCell></TableRow>
            ) : null}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
