import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export interface Appointment {
  id: string;
  patient_name: string;
  patient_phone: string;
  start_time: string;
  status: string;
  visit_reason: string;
  doctor_name: string;
}

interface RecentAppointmentsTableProps {
  appointments: Appointment[];
}

export default function RecentAppointmentsTable({ appointments }: RecentAppointmentsTableProps) {
  const getStatusBadge = (status: string) => {
    switch (status.toLowerCase()) {
      case 'confirmed':
        return <Badge className="bg-teal-100 text-teal-800 hover:bg-teal-100 border-none">Confirmed</Badge>;
      case 'cancelled':
      case 'canceled':
        return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 border-none">Cancelled</Badge>;
      case 'rescheduled':
        return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border-none">Rescheduled</Badge>;
      case 'pending':
      default:
        return <Badge variant="outline" className="text-yellow-700 border-yellow-300">Pending</Badge>;
    }
  };

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Recent Appointments Changes</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Patient</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead>Date & Time</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Status</TableHead>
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
                  {new Date(apt.start_time).toLocaleString()}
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
                  No recent appointments found.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
