import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, Stethoscope } from 'lucide-react';
import type { DashboardAppointment } from '@/types/dashboard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface CalendarPageProps {
  appointments: DashboardAppointment[];
}

type CalendarView = 'day' | 'week';

const CLINIC_TIME_ZONE = 'Asia/Riyadh';
const dayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLINIC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const weekdayOrder = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clinicWeekdayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TIME_ZONE, weekday: 'short' });

const getClinicDayKey = (date: Date) => dayKeyFormatter.format(date);

const addDays = (date: Date, amount: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};

const startOfClinicWeek = (date: Date) => {
  const weekday = clinicWeekdayFormatter.format(date);
  const offset = Math.max(0, weekdayOrder.indexOf(weekday));
  return addDays(date, -offset);
};

const getClinicHour = (date: Date) => Number(new Intl.DateTimeFormat('en-US', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  hour12: false,
}).format(date));

const formatClinicTime = (value: string, locale: string) => new Date(value).toLocaleTimeString(locale, {
  timeZone: CLINIC_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
});

const formatClinicDate = (date: Date, locale: string, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(locale, {
  ...options,
  timeZone: CLINIC_TIME_ZONE,
});

export default function CalendarPage({ appointments }: CalendarPageProps) {
  const { t, i18n } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<CalendarView>('day');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const locale = i18n.language.startsWith('ar') ? 'ar-SA' : 'en-US';
  const isRtl = i18n.dir() === 'rtl';
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);

  const weekDays = useMemo(() => {
    const start = startOfClinicWeek(cursorDate);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [cursorDate]);

  const visibleDayKeys = useMemo(
    () => new Set((view === 'day' ? [cursorDate] : weekDays).map(getClinicDayKey)),
    [cursorDate, view, weekDays],
  );

  const displayed = useMemo(
    () => appointments.filter((appointment) => visibleDayKeys.has(getClinicDayKey(new Date(appointment.start_time)))),
    [appointments, visibleDayKeys],
  );
  const selected = appointments.find((appointment) => appointment.id === selectedId) ?? displayed[0];
  const hours = Array.from({ length: 14 }, (_, index) => index + 8);

  const move = (direction: -1 | 1) => {
    setCursorDate((current) => addDays(current, direction * (view === 'day' ? 1 : 7)));
    setSelectedId(null);
  };

  const dateDescription = view === 'day'
    ? formatClinicDate(cursorDate, locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : `${formatClinicDate(weekDays[0], locale, { month: 'short', day: 'numeric' })} – ${formatClinicDate(weekDays[6], locale, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const viewLabel = t(`calendar.${view}`);
  const navigationViewLabel = i18n.language.startsWith('en') ? viewLabel.toLowerCase() : viewLabel;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <CardHeader className="border-b">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>{t('calendar.schedule')}</CardTitle>
              <CardDescription>{dateDescription} · {t('common.jeddahTime')}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="icon-sm" onClick={() => move(-1)} aria-label={t('calendar.previous', { view: navigationViewLabel })}>{isRtl ? <ChevronRight /> : <ChevronLeft />}</Button>
              <Button variant="outline" onClick={() => { setCursorDate(new Date()); setSelectedId(null); }}>{t('calendar.today')}</Button>
              <Button variant="outline" size="icon-sm" onClick={() => move(1)} aria-label={t('calendar.next', { view: navigationViewLabel })}>{isRtl ? <ChevronLeft /> : <ChevronRight />}</Button>
              <Tabs value={view} onValueChange={(value) => { setView(value as CalendarView); setSelectedId(null); }}>
                <TabsList>
                  <TabsTrigger value="day">{t('calendar.day')}</TabsTrigger>
                  <TabsTrigger value="week">{t('calendar.week')}</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {view === 'day' ? (
            <div className="divide-y">
              {hours.map((hour) => {
                const hourAppointments = displayed.filter((appointment) => getClinicHour(new Date(appointment.start_time)) === hour);
                return (
                  <div key={hour} className="grid min-h-20 grid-cols-[72px_minmax(0,1fr)]">
                    <div className="border-e bg-muted/30 px-2 py-3 text-center text-xs text-muted-foreground">
                      {new Date(2020, 0, 1, hour).toLocaleTimeString(locale, { hour: 'numeric' })}
                    </div>
                    <div className="grid gap-2 p-2 md:grid-cols-2 xl:grid-cols-3">
                      {hourAppointments.map((appointment) => (
                        <AppointmentButton key={appointment.id} appointment={appointment} onSelect={setSelectedId} locale={locale} />
                      ))}
                    </div>
                  </div>
                );
              })}
              {displayed.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{t('calendar.noDayAppointments')}</p> : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="grid min-w-[980px] grid-cols-7 divide-x rtl:divide-x-reverse">
                {weekDays.map((day) => {
                  const dayAppointments = displayed.filter((appointment) => getClinicDayKey(new Date(appointment.start_time)) === getClinicDayKey(day));
                  const isToday = getClinicDayKey(day) === getClinicDayKey(new Date());
                  return (
                    <div key={getClinicDayKey(day)} className="min-h-[620px]">
                      <div className="border-b p-3 text-center">
                        <p className="text-xs text-muted-foreground">{formatClinicDate(day, locale, { weekday: 'short' })}</p>
                        <p className={`mx-auto mt-1 flex size-8 items-center justify-center rounded-full text-sm font-medium ${isToday ? 'bg-primary text-primary-foreground' : ''}`}>{formatClinicDate(day, locale, { day: 'numeric' })}</p>
                      </div>
                      <div className="space-y-2 p-2">
                        {dayAppointments.map((appointment) => <AppointmentButton key={appointment.id} appointment={appointment} onSelect={setSelectedId} locale={locale} />)}
                        {dayAppointments.length === 0 ? <p className="py-4 text-center text-xs text-muted-foreground">{t('calendar.noAppointments')}</p> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Button className="w-full"><Plus data-icon="inline-start" /> {t('calendar.create')}</Button>
        {selected ? (
          <Card>
            <CardHeader><CardTitle>{selected.patient_name}</CardTitle><CardDescription>{selected.patient_phone}</CardDescription></CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="flex items-start gap-3"><CalendarDays className="mt-0.5 size-4 text-muted-foreground" /><div><p className="font-medium">{new Date(selected.start_time).toLocaleDateString(locale, { timeZone: CLINIC_TIME_ZONE, weekday: 'long', month: 'long', day: 'numeric' })}</p><p className="text-muted-foreground">{formatClinicTime(selected.start_time, locale)}</p></div></div>
              <div className="flex items-start gap-3"><Stethoscope className="mt-0.5 size-4 text-muted-foreground" /><div><p className="font-medium">{selected.doctor_name}</p><p className="text-muted-foreground">{selected.visit_reason}</p></div></div>
              <div className="grid grid-cols-2 gap-2 pt-2"><Button variant="outline">{t('calendar.reschedule')}</Button><Button variant="destructive">{t('calendar.cancel')}</Button></div>
            </CardContent>
          </Card>
        ) : null}
        <Card>
          <CardHeader><CardTitle>{t('calendar.atGlance', { view: viewLabel })}</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 text-center">
            <div className="rounded-lg bg-muted p-3"><p className="text-2xl font-semibold">{formatNumber(displayed.length)}</p><p className="text-xs text-muted-foreground">{t('calendar.appointments')}</p></div>
            <div className="rounded-lg bg-muted p-3"><p className="text-2xl font-semibold">{formatNumber(displayed.filter((item) => item.status === 'confirmed').length)}</p><p className="text-xs text-muted-foreground">{t('calendar.confirmed')}</p></div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function AppointmentButton({ appointment, onSelect, locale }: { appointment: DashboardAppointment; onSelect: (id: string) => void; locale: string }) {
  const { t } = useTranslation();
  const statusKey = `status.${appointment.status.toLowerCase()}`;

  return (
    <button type="button" onClick={() => onSelect(appointment.id)} className="w-full rounded-lg border bg-card p-3 text-start shadow-xs transition-colors hover:bg-muted">
      <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{appointment.patient_name}</span><Badge variant="outline" className="shrink-0">{t(statusKey, { defaultValue: appointment.status })}</Badge></div>
      <p className="mt-1 truncate text-xs text-muted-foreground">{appointment.doctor_name}</p>
      <p className="mt-2 flex items-center gap-1 text-xs"><Clock3 className="size-3" />{formatClinicTime(appointment.start_time, locale)}</p>
    </button>
  );
}
