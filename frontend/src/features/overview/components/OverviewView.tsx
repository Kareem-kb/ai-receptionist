import { CalendarCheck, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AppointmentStatus } from '@/features/appointments/appointments.types';
import type { DashboardData } from '../overview.types';
import DoctorWorkloadChart from './DoctorWorkloadChart';
import RecentAppointmentsTable from './RecentAppointmentsTable';
import { getFormattingLocale } from '@/shared/lib/locale';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/shared/ui/card';
import { Skeleton } from '@/shared/ui/skeleton';

interface OverviewPageProps {
  data: DashboardData;
  onStatusChange: (appointmentId: string, status: Extract<AppointmentStatus, 'cancelled' | 'completed' | 'no_show'>) => Promise<void>;
}

export default function OverviewPage({ data, onStatusChange }: OverviewPageProps) {
  const { t, i18n } = useTranslation();
  const formatNumber = (value: number) => new Intl.NumberFormat(getFormattingLocale(i18n.language)).format(value);

  if (data.loading) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 2 }).map((_, index) => (
          <Skeleton key={index} className="h-40 rounded-xl" />
        ))}
      </div>
    );
  }

  const metrics = [
    {
      label: t('overview.appointmentsToday'),
      value: formatNumber(data.kpis?.appointmentsToday ?? 0),
      detail: t('overview.liveScheduling'),
      icon: CalendarCheck,
    },
    {
      label: t('overview.uniquePatients'),
      value: formatNumber(data.kpis?.uniquePatients ?? 0),
      detail: t('overview.distinctBookings'),
      icon: Users,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {data.hasError ? (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="text-amber-900">
            {t('overview.partialError', { sources: data.errors.map((source) => t(source)).join('، ') })}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {metrics.map((metric) => (
          <Card key={metric.label} className="bg-linear-to-t from-primary/5 to-card shadow-xs">
            <CardHeader>
              <CardDescription>{metric.label}</CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums">{metric.value}</CardTitle>
            </CardHeader>
            <CardFooter className="justify-between text-xs text-muted-foreground">
              <span>{metric.detail}</span>
              <metric.icon className="size-4" />
            </CardFooter>
          </Card>
        ))}
      </div>

      <DoctorWorkloadChart data={data.doctorStats} />

      <RecentAppointmentsTable appointments={data.recentAppointments} onStatusChange={onStatusChange} />
    </div>
  );
}
