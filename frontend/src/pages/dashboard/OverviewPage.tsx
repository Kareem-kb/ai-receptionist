import { Bot, CalendarCheck, CheckCircle2, CircleAlert, Inbox, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DashboardData } from '@/types/dashboard';
import DoctorWorkloadChart from '@/components/DoctorWorkloadChart';
import RecentAppointmentsTable from '@/components/RecentAppointmentsTable';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';

interface OverviewPageProps {
  data: DashboardData;
}

export default function OverviewPage({ data }: OverviewPageProps) {
  const { t, i18n } = useTranslation();
  const formatNumber = (value: number) => new Intl.NumberFormat(i18n.language).format(value);

  if (data.loading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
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
      badge: t('common.live'),
    },
    {
      label: t('overview.totalAppointments'),
      value: formatNumber(data.insights?.total_appointments ?? 0),
      detail: t('overview.currentlyConfirmed', { count: formatNumber(data.insights?.confirmed_appointments ?? 0) }),
      icon: Bot,
      badge: t('common.database'),
    },
    {
      label: t('overview.uniquePatients'),
      value: formatNumber(data.kpis?.uniquePatients ?? 0),
      detail: t('overview.distinctBookings'),
      icon: Users,
      badge: t('common.live'),
    },
    {
      label: t('overview.whatsappMessages'),
      value: formatNumber(data.insights?.total_webhooks ?? 0),
      detail: t('overview.chatThreads', { count: formatNumber(data.insights?.conversation_threads ?? 0) }),
      icon: Inbox,
      badge: t('common.live'),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Badge variant="outline" className="mb-3">
          {t('overview.badge')}
        </Badge>
        <h1 className="text-2xl font-semibold tracking-tight">{t('overview.greeting')}</h1>
        <p className="mt-1 text-muted-foreground">{t('overview.intro')}</p>
      </div>

      {data.hasError ? (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="text-amber-900">
            {t('overview.partialError', { sources: data.errors.map((source) => t(source)).join('، ') })}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => (
          <Card key={metric.label} className="bg-linear-to-t from-primary/5 to-card shadow-xs">
            <CardHeader>
              <CardDescription>{metric.label}</CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums">{metric.value}</CardTitle>
              <CardAction>
                <Badge variant="outline">{metric.badge}</Badge>
              </CardAction>
            </CardHeader>
            <CardFooter className="justify-between text-xs text-muted-foreground">
              <span>{metric.detail}</span>
              <metric.icon className="size-4" />
            </CardFooter>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,0.85fr)]">
        <DoctorWorkloadChart data={data.doctorStats} />
        <Card>
          <CardHeader>
            <CardTitle>{t('overview.automation')}</CardTitle>
            <CardDescription>{t('overview.automationDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>{t('overview.webhookSuccess')}</span>
                <span className="font-medium">{formatNumber(data.insights?.webhook_success_rate ?? 0)}%</span>
              </div>
              <Progress value={data.insights?.webhook_success_rate ?? 0} />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>{t('overview.chatBookingRate')}</span>
                <span className="font-medium">{formatNumber(data.insights?.chat_booking_rate ?? 0)}%</span>
              </div>
              <Progress value={data.insights?.chat_booking_rate ?? 0} />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>{t('overview.reminderCoverage')}</span>
                <span className="font-medium">{formatNumber(data.insights?.reminder_coverage ?? 0)}%</span>
              </div>
              <Progress value={data.insights?.reminder_coverage ?? 0} />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
        <RecentAppointmentsTable appointments={data.recentAppointments} />
        <Card>
          <CardHeader>
            <CardTitle>{t('overview.systemActivity')}</CardTitle>
            <CardDescription>{t('overview.systemDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {[
              { label: t('overview.processedMessages'), value: data.insights?.processed_webhooks ?? 0, icon: CheckCircle2 },
              { label: t('overview.pendingMessages'), value: data.insights?.pending_webhooks ?? 0, icon: Inbox },
              { label: t('overview.failedMessages'), value: data.insights?.failed_webhooks ?? 0, icon: CircleAlert },
              { label: t('overview.persistedConversations'), value: data.insights?.conversation_threads ?? 0, icon: Bot },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted"><item.icon className="size-4" /></div>
                <span className="flex-1 font-medium">{item.label}</span>
                <span className="text-lg font-semibold tabular-nums">{formatNumber(item.value)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
