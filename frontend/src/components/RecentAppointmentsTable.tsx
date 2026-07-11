import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import type { DashboardAppointment } from '@/types/dashboard';
import { useTranslation } from 'react-i18next';

interface RecentAppointmentsTableProps {
  appointments: DashboardAppointment[];
}

export default function RecentAppointmentsTable({ appointments }: RecentAppointmentsTableProps) {
  const { t, i18n } = useTranslation();
  const getStatusBadge = (status: string) => {
    switch (status.toLowerCase()) {
      case 'confirmed':
        return <Badge className="border-none bg-teal-100 text-teal-800 hover:bg-teal-100">{t('status.confirmed')}</Badge>;
      case 'cancelled':
      case 'canceled':
        return <Badge className="border-none bg-red-100 text-red-800 hover:bg-red-100">{t('status.cancelled')}</Badge>;
      case 'rescheduled':
        return <Badge className="border-none bg-blue-100 text-blue-800 hover:bg-blue-100">{t('status.rescheduled')}</Badge>;
      case 'pending':
      default:
        return <Badge variant="outline" className="border-yellow-300 text-yellow-700">{t('status.pending')}</Badge>;
    }
  };

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>{t('appointmentsTable.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('appointmentsTable.patient')}</TableHead>
              <TableHead>{t('appointmentsTable.doctor')}</TableHead>
              <TableHead>{t('appointmentsTable.dateTime')}</TableHead>
              <TableHead>{t('appointmentsTable.reason')}</TableHead>
              <TableHead>{t('appointmentsTable.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {appointments.map((apt) => (
              <TableRow key={apt.id}>
                <TableCell className="font-medium">
                  {apt.patient_name}
                  <div className="text-xs text-muted-foreground">{apt.patient_phone}</div>
                </TableCell>
                <TableCell>{apt.doctor_name}</TableCell>
                <TableCell>
                  {new Date(apt.start_time).toLocaleString(i18n.language, { timeZone: 'Asia/Riyadh' })}
                </TableCell>
                <TableCell className="max-w-[200px] truncate" title={apt.visit_reason}>
                  {apt.visit_reason}
                </TableCell>
                <TableCell>{getStatusBadge(apt.status)}</TableCell>
              </TableRow>
            ))}
            {appointments.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground py-6">
                  {t('appointmentsTable.empty')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
