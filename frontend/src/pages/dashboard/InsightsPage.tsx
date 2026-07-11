import { Bot, CalendarCheck, CircleAlert, MessageCircleMore } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DashboardInsights } from '@/types/dashboard';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';

interface InsightsPageProps {
  insights: DashboardInsights | null;
  loading: boolean;
}

export default function InsightsPage({ insights, loading }: InsightsPageProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-SA' : 'en-US';
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);
  const formatPercent = (value: number) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value / 100);

  if (loading) {
    return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-40 rounded-xl" />)}</div>;
  }

  if (!insights) {
    return <Card><CardHeader><CardTitle>{t('insights.unavailable')}</CardTitle><CardDescription>{t('insights.unavailableDescription')}</CardDescription></CardHeader></Card>;
  }

  const cards = [
    { label: t('insights.whatsappMessages'), value: insights.total_webhooks, detail: t('insights.processed', { count: formatNumber(insights.processed_webhooks) }), icon: MessageCircleMore },
    { label: t('insights.conversationThreads'), value: insights.conversation_threads, detail: t('insights.producedBooking', { count: formatNumber(insights.booked_conversations) }), icon: Bot },
    { label: t('insights.totalAppointments'), value: insights.total_appointments, detail: t('insights.confirmed', { count: formatNumber(insights.confirmed_appointments) }), icon: CalendarCheck },
    { label: t('insights.failedMessages'), value: insights.failed_webhooks, detail: t('insights.pending', { count: formatNumber(insights.pending_webhooks) }), icon: CircleAlert },
  ];

  const trend = insights.daily_activity.map((item) => ({
    ...item,
    label: new Date(`${item.day}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' }),
  }));

  const funnel = [
    [t('insights.webhookSuccess'), insights.webhook_success_rate],
    [t('insights.appointmentConfirmation'), insights.appointment_confirmation_rate],
    [t('insights.chatBookingRate'), insights.chat_booking_rate],
    [t('insights.reminderCoverage'), insights.reminder_coverage],
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <Badge variant="outline" className="mb-3">{t('insights.badge')}</Badge>
        <h1 className="text-2xl font-semibold tracking-tight">{t('insights.title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('insights.description')}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <Card key={card.label} className="bg-linear-to-t from-primary/5 to-card shadow-xs">
            <CardHeader>
              <CardDescription>{card.label}</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{formatNumber(card.value)}</CardTitle>
              <CardAction><Badge variant="outline">{t('common.live')}</Badge></CardAction>
            </CardHeader>
            <CardFooter className="justify-between text-xs text-muted-foreground"><span>{card.detail}</span><card.icon className="size-4" /></CardFooter>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
        <Card>
          <CardHeader><CardTitle>{t('insights.chartTitle')}</CardTitle><CardDescription>{t('insights.chartDescription')}</CardDescription></CardHeader>
          <CardContent className="h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend}>
                <defs><linearGradient id="messages" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.25}/><stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0}/></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="label" axisLine={false} tickLine={false} />
                <YAxis axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={formatNumber} />
                <Tooltip />
                <Area type="monotone" dataKey="messages" name={t('insights.messages')} stroke="var(--color-primary)" fill="url(#messages)" strokeWidth={2} />
                <Area type="monotone" dataKey="bookings" name={t('insights.bookings')} stroke="var(--color-chart-2)" fill="transparent" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t('insights.measuredRates')}</CardTitle><CardDescription>{t('insights.measuredRatesDescription')}</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            {funnel.map(([label, value]) => (
              <div key={label} className="space-y-2"><div className="flex justify-between text-sm"><span>{label}</span><span className="font-medium">{formatPercent(value)}</span></div><Progress value={value} /></div>
            ))}
          </CardContent>
          <CardFooter className="text-sm">{t('insights.basedOn', { messages: formatNumber(insights.total_webhooks), threads: formatNumber(insights.conversation_threads) })}</CardFooter>
        </Card>
      </div>
    </div>
  );
}
