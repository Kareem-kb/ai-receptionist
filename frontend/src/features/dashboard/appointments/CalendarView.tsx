import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, Stethoscope } from 'lucide-react';
import type { AppointmentStatus, CreateAppointmentInput, DashboardAppointment, DashboardDoctor } from '@/features/dashboard/appointments/appointments.types';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/tabs';
import { getFormattingLocale } from '@/i18n';

interface CalendarPageProps {
  appointments: DashboardAppointment[];
  doctors: DashboardDoctor[];
  timeZone: string;
  onCreate: (input: CreateAppointmentInput) => Promise<DashboardAppointment>;
  onReschedule: (appointmentId: string, input: CreateAppointmentInput) => Promise<DashboardAppointment>;
  onStatusChange: (appointmentId: string, status: Extract<AppointmentStatus, 'cancelled' | 'completed' | 'no_show'>) => Promise<void>;
}

type CalendarView = 'day' | 'week' | 'month';

const weekdayOrder = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const addDays = (date: Date, amount: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};

const createClinicClock = (timeZone: string) => {
  const dayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const clinicWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  });
  const getDayKey = (date: Date) => dayKeyFormatter.format(date);
  const getYearMonth = (date: Date) => getDayKey(date).slice(0, 7);
  const addMonths = (date: Date, amount: number) => {
    const [year, month, day] = getDayKey(date).split('-').map(Number);
    const targetMonth = new Date(Date.UTC(year, month - 1 + amount, 1, 12));
    const lastDay = new Date(
      Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)
    ).getUTCDate();
    return new Date(
      Date.UTC(
        targetMonth.getUTCFullYear(),
        targetMonth.getUTCMonth(),
        Math.min(day, lastDay),
        12
      )
    );
  };
  const startOfWeek = (date: Date) => {
    const offset = Math.max(0, weekdayOrder.indexOf(clinicWeekdayFormatter.format(date)));
    return addDays(date, -offset);
  };
  const getHour = (date: Date) =>
    Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour: '2-digit',
        hour12: false,
      }).format(date)
    );
  const getMinutes = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    return (
      Number(parts.find((part) => part.type === 'hour')?.value ?? 0) * 60 +
      Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
    );
  };
  const getTimeValue = (value: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(value));
    return `${parts.find((part) => part.type === 'hour')?.value}:${parts.find((part) => part.type === 'minute')?.value}`;
  };
  const formatTime = (value: string, locale: string) =>
    new Date(value).toLocaleTimeString(locale, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    });
  const formatDate = (
    date: Date,
    locale: string,
    options: Intl.DateTimeFormatOptions
  ) => date.toLocaleDateString(locale, { ...options, timeZone });
  return {
    addMonths,
    formatDate,
    formatTime,
    getDayKey,
    getHour,
    getMinutes,
    getTimeValue,
    getYearMonth,
    startOfWeek,
  };
};

type ClinicClock = ReturnType<typeof createClinicClock>;

const getClinicTimeSlots = (date: string, clock: ClinicClock, now: number) => {
  if (!date) return [];
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (weekday === 5) return [];
  const startMinutes = weekday === 6 ? 10 * 60 : 8 * 60;
  const endMinutes = weekday === 6 ? 17 * 60 + 30 : 21 * 60 + 30;
  const slots: string[] = [];
  for (let minutes = startMinutes; minutes <= endMinutes; minutes += 30) {
    if (minutes === 12 * 60 || minutes === 12 * 60 + 30) continue;
    if (date !== clock.getDayKey(new Date(now)) || minutes > clock.getMinutes(new Date(now))) {
      slots.push(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
    }
  }
  return slots;
};

// Wall-clock tick: time-slot availability depends on "now", so any memo built on
// it must also depend on this value or it will serve stale slots to an open dialog.
const clockTickMs = 60_000;

const formatTimeSlot = (time: string, locale: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(2020, 0, 1, hour, minute).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
};

const emptyAppointmentForm: CreateAppointmentInput = { doctorId: '', date: '', time: '', patientName: '', patientPhone: '', visitReason: '' };

export default function CalendarPage({ appointments, doctors, timeZone, onCreate, onReschedule, onStatusChange }: CalendarPageProps) {
  const { t, i18n } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [view, setView] = useState<CalendarView>('day');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [appointmentForm, setAppointmentForm] = useState<CreateAppointmentInput>(emptyAppointmentForm);
  const locale = getFormattingLocale(i18n.language);
  const isRtl = i18n.dir() === 'rtl';
  const clinicClock = useMemo(() => createClinicClock(timeZone), [timeZone]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), clockTickMs);
    return () => window.clearInterval(timer);
  }, []);
  const availableTimeSlots = useMemo(
    () => getClinicTimeSlots(appointmentForm.date, clinicClock, now),
    [appointmentForm.date, clinicClock, now]
  );

  const weekDays = useMemo(() => {
    const start = clinicClock.startOfWeek(cursorDate);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [clinicClock, cursorDate]);
  const monthDays = useMemo(() => {
    const [year, month] = clinicClock.getYearMonth(cursorDate).split('-').map(Number);
    const firstDay = new Date(Date.UTC(year, month - 1, 1, 12));
    const gridStart = addDays(firstDay, -firstDay.getUTCDay());
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  }, [clinicClock, cursorDate]);
  const maxBookingDate = useMemo(() => clinicClock.addMonths(new Date(), 4), [clinicClock]);
  const maxBookingDayKey = clinicClock.getDayKey(maxBookingDate);
  const visibleDayKeys = useMemo(() => new Set((view === 'day' ? [cursorDate] : view === 'week' ? weekDays : monthDays).map(clinicClock.getDayKey)), [clinicClock, cursorDate, monthDays, view, weekDays]);
  const displayed = useMemo(() => appointments.filter((appointment) => appointment.status === 'scheduled' && visibleDayKeys.has(clinicClock.getDayKey(new Date(appointment.start_time)))), [appointments, clinicClock, visibleDayKeys]);
  const selected = appointments.find((appointment) => appointment.id === selectedId) ?? null;
  const hours = Array.from({ length: 14 }, (_, index) => index + 8);

  const move = (direction: -1 | 1) => setCursorDate((current) => view === 'month' ? clinicClock.addMonths(current, direction) : addDays(current, direction * (view === 'day' ? 1 : 7)));
  const nextCursorDate = view === 'month' ? clinicClock.addMonths(cursorDate, 1) : addDays(cursorDate, view === 'day' ? 1 : 7);
  const canMoveForward = view === 'month' ? clinicClock.getYearMonth(nextCursorDate) <= clinicClock.getYearMonth(maxBookingDate) : clinicClock.getDayKey(nextCursorDate) <= maxBookingDayKey;

  const openAppointment = (id: string) => {
    setSelectedId(id);
    setActionError(null);
    setDetailsOpen(true);
  };

  const openCreate = () => {
    setEditingId(null);
    setAppointmentForm(emptyAppointmentForm);
    setFormError(null);
    setFormOpen(true);
  };

  const openReschedule = () => {
    if (!selected) return;
    setEditingId(selected.id);
    setAppointmentForm({
      doctorId: selected.doctor_id,
      date: clinicClock.getDayKey(new Date(selected.start_time)),
      time: clinicClock.getTimeValue(selected.start_time),
      patientName: selected.patient_name,
      patientPhone: selected.patient_phone,
      visitReason: selected.visit_reason,
    });
    setFormError(null);
    setDetailsOpen(false);
    setFormOpen(true);
  };

  const updateStatus = async () => {
    if (!selected) return;
    setUpdatingStatus(true);
    setActionError(null);
    try {
      await onStatusChange(selected.id, 'cancelled');
      setDetailsOpen(false);
      setSelectedId(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('calendar.updateFailed'));
    } finally {
      setUpdatingStatus(false);
    }
  };

  const updateForm = (field: keyof CreateAppointmentInput, value: string) => setAppointmentForm((current) => ({ ...current, [field]: value }));
  const updateAppointmentDate = (date: string) => setAppointmentForm((current) => ({ ...current, date, time: '' }));

  const submitAppointment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const normalizedForm = Object.fromEntries(Object.entries(appointmentForm).map(([key, value]) => [key, value.trim()])) as unknown as CreateAppointmentInput;
    if (Object.values(normalizedForm).some((value) => !value)) {
      setFormError(t('calendar.fillAllFields'));
      return;
    }
    if (!doctors.some((doctor) => doctor.id === normalizedForm.doctorId)) {
      setFormError(t('calendar.doctorUnavailable'));
      return;
    }
    if (!/^\+?[1-9]\d{7,14}$/.test(normalizedForm.patientPhone.replace(/[\s()-]/g, ''))) {
      setFormError(t('calendar.invalidPhone'));
      return;
    }
    if (normalizedForm.date < clinicClock.getDayKey(new Date()) || normalizedForm.date > maxBookingDayKey) {
      setFormError(t('calendar.invalidDate'));
      return;
    }
    if (!availableTimeSlots.includes(normalizedForm.time)) {
      setFormError(t('calendar.invalidTime'));
      return;
    }

    setSaving(true);
    try {
      const saved = editingId ? await onReschedule(editingId, normalizedForm) : await onCreate(normalizedForm);
      setFormOpen(false);
      setAppointmentForm(emptyAppointmentForm);
      setEditingId(null);
      setCursorDate(new Date(saved.start_time));
      setSelectedId(saved.id);
      setDetailsOpen(true);
    } catch (error) {
      const requestError = error as Error & { status?: number };
      setFormError(requestError.status === 409 ? t('calendar.slotUnavailable') : requestError.message);
    } finally {
      setSaving(false);
    }
  };

  const dateDescription = view === 'day'
    ? clinicClock.formatDate(cursorDate, locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : view === 'week'
      ? `${clinicClock.formatDate(weekDays[0], locale, { month: 'short', day: 'numeric' })} – ${clinicClock.formatDate(weekDays[6], locale, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : clinicClock.formatDate(cursorDate, locale, { month: 'long', year: 'numeric' });
  const viewLabel = t(`calendar.${view}`);
  const navigationViewLabel = i18n.language.startsWith('en') ? viewLabel.toLowerCase() : viewLabel;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="border-b">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 text-sm font-medium">{dateDescription} <span className="font-normal text-muted-foreground">· {t('common.clinicTime')}</span></p>
              <Button variant="outline" size="sm" onClick={() => setCursorDate(new Date())}>{t('calendar.today')}</Button>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon-sm" onClick={() => move(-1)} aria-label={t('calendar.previous', { view: navigationViewLabel })}>{isRtl ? <ChevronRight /> : <ChevronLeft />}</Button>
              <Tabs value={view} onValueChange={(value) => setView(value as CalendarView)}>
                <TabsList>
                  <TabsTrigger value="day">{t('calendar.day')}</TabsTrigger>
                  <TabsTrigger value="week">{t('calendar.week')}</TabsTrigger>
                  <TabsTrigger value="month">{t('calendar.month')}</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button variant="outline" size="icon-sm" disabled={!canMoveForward} onClick={() => move(1)} aria-label={t('calendar.next', { view: navigationViewLabel })}>{isRtl ? <ChevronLeft /> : <ChevronRight />}</Button>
            </div>
            <Button onClick={openCreate}><Plus data-icon="inline-start" />{t('calendar.create')}</Button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {view === 'day' ? (
            <div className="divide-y">
              {hours.map((hour) => {
                const hourAppointments = displayed.filter((appointment) => clinicClock.getHour(new Date(appointment.start_time)) === hour);
                return (
                  <div key={hour} className="grid min-h-20 grid-cols-[72px_minmax(0,1fr)]">
                    <div className="border-e bg-muted/30 px-2 py-3 text-center text-xs text-muted-foreground">{new Date(2020, 0, 1, hour).toLocaleTimeString(locale, { hour: 'numeric' })}</div>
                    <div className="grid gap-2 p-2 md:grid-cols-2 xl:grid-cols-4">
                      {hourAppointments.map((appointment) => <AppointmentButton key={appointment.id} appointment={appointment} onSelect={openAppointment} locale={locale} timeZone={timeZone} />)}
                    </div>
                  </div>
                );
              })}
              {displayed.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{t('calendar.noDayAppointments')}</p> : null}
            </div>
          ) : view === 'week' ? (
            <div className="overflow-x-auto">
              <div className="grid min-w-345 grid-cols-7 divide-x rtl:divide-x-reverse">
                {weekDays.map((day) => {
                  const dayAppointments = displayed.filter((appointment) => clinicClock.getDayKey(new Date(appointment.start_time)) === clinicClock.getDayKey(day));
                  const isToday = clinicClock.getDayKey(day) === clinicClock.getDayKey(new Date());
                  return (
                    <div key={clinicClock.getDayKey(day)} className="min-h-155">
                      <div className="border-b p-3 text-center">
                        <p className="text-xs text-muted-foreground">{clinicClock.formatDate(day, locale, { weekday: 'short' })}</p>
                        <p className={`mx-auto mt-1 flex size-8 items-center justify-center rounded-full text-sm font-medium ${isToday ? 'bg-primary text-primary-foreground' : ''}`}>{clinicClock.formatDate(day, locale, { day: 'numeric' })}</p>
                      </div>
                      <div className="space-y-2 p-2">
                        {dayAppointments.map((appointment) => <AppointmentButton key={appointment.id} appointment={appointment} onSelect={openAppointment} locale={locale} timeZone={timeZone} />)}
                        {dayAppointments.length === 0 ? <p className="py-4 text-center text-xs text-muted-foreground">{t('calendar.noAppointments')}</p> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="grid min-w-210 grid-cols-7 border-b bg-muted/30">
                {monthDays.slice(0, 7).map((day) => <div key={clinicClock.getDayKey(day)} className="p-2 text-center text-xs font-medium text-muted-foreground">{clinicClock.formatDate(day, locale, { weekday: 'short' })}</div>)}
              </div>
              <div className="grid min-w-210 grid-cols-7">
                {monthDays.map((day) => {
                  const dayKey = clinicClock.getDayKey(day);
                  const dayAppointments = displayed.filter((appointment) => clinicClock.getDayKey(new Date(appointment.start_time)) === dayKey);
                  const isOutsideMonth = clinicClock.getYearMonth(day) !== clinicClock.getYearMonth(cursorDate);
                  const isToday = dayKey === clinicClock.getDayKey(new Date());
                  return (
                    <div key={dayKey} className={`min-h-36 border-b border-e p-2 ${isOutsideMonth ? 'bg-muted/20 text-muted-foreground' : ''}`}>
                      <p className={`mb-2 flex size-7 items-center justify-center rounded-full text-xs font-medium ${isToday ? 'bg-primary text-primary-foreground' : ''}`}>{clinicClock.formatDate(day, locale, { day: 'numeric' })}</p>
                      <div className="space-y-1">{dayAppointments.map((appointment) => <MonthAppointmentButton key={appointment.id} appointment={appointment} onSelect={openAppointment} locale={locale} timeZone={timeZone} />)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={(open: boolean) => { setFormOpen(open); if (!open) setEditingId(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? t('calendar.rescheduleTitle') : t('calendar.createTitle')}</DialogTitle>
            <DialogDescription>{editingId ? t('calendar.rescheduleDescription') : t('calendar.createDescription')}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submitAppointment} noValidate>
            <div className="space-y-2">
              <Label htmlFor="appointment-doctor">{t('calendar.doctor')}</Label>
              <select
                id="appointment-doctor"
                className="h-8 w-full rounded-lg border border-input bg-input/30 px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={appointmentForm.doctorId}
                onChange={(event) => updateForm('doctorId', event.target.value)}
              >
                <option value="" disabled>{t('calendar.selectDoctor')}</option>
                {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.department}</option>)}
              </select>
            </div>
            <div className="space-y-2"><Label htmlFor="patient-name">{t('calendar.patientName')}</Label><Input id="patient-name" value={appointmentForm.patientName} onChange={(event) => updateForm('patientName', event.target.value)} autoComplete="name" maxLength={100} /></div>
            <div className="space-y-2"><Label htmlFor="patient-phone">{t('calendar.patientPhone')}</Label><Input id="patient-phone" type="tel" value={appointmentForm.patientPhone} onChange={(event) => updateForm('patientPhone', event.target.value)} placeholder="+966…" autoComplete="tel" maxLength={32} dir="ltr" /></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="appointment-date">{t('calendar.date')}</Label><Input id="appointment-date" type="date" min={clinicClock.getDayKey(new Date())} max={maxBookingDayKey} value={appointmentForm.date} onChange={(event) => updateAppointmentDate(event.target.value)} /></div>
              <div className="space-y-2">
                <Label htmlFor="appointment-time">{t('calendar.time')}</Label>
                <Select value={appointmentForm.time || null} onValueChange={(value) => updateForm('time', value ?? '')} disabled={!appointmentForm.date || availableTimeSlots.length === 0}>
                  <SelectTrigger id="appointment-time" className="w-full"><SelectValue placeholder={appointmentForm.date && availableTimeSlots.length === 0 ? t('calendar.clinicClosed') : t('calendar.selectTime')} /></SelectTrigger>
                  <SelectContent>{availableTimeSlots.map((time) => <SelectItem key={time} value={time}>{formatTimeSlot(time, locale)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2"><Label htmlFor="visit-reason">{t('calendar.reason')}</Label><Input id="visit-reason" value={appointmentForm.visitReason} onChange={(event) => updateForm('visitReason', event.target.value)} maxLength={500} /></div>
            {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
            <DialogFooter><Button type="submit" disabled={saving || doctors.length === 0}>{saving ? t('calendar.saving') : editingId ? t('calendar.saveChanges') : t('calendar.saveAppointment')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent>
          {selected ? (
            <>
              <DialogHeader>
                <div className="flex items-start justify-between gap-4 pe-8"><div><DialogTitle>{selected.patient_name}</DialogTitle><DialogDescription>{selected.patient_phone}</DialogDescription></div><StatusBadge status={selected.status} /></div>
              </DialogHeader>
              <div className="space-y-4 text-sm">
                <div className="flex items-start gap-3"><CalendarDays className="mt-0.5 size-4 text-muted-foreground" /><div><p className="font-medium">{new Date(selected.start_time).toLocaleDateString(locale, { timeZone, weekday: 'long', month: 'long', day: 'numeric' })}</p><p className="text-muted-foreground">{clinicClock.formatTime(selected.start_time, locale)}</p></div></div>
                <div className="flex items-start gap-3"><Stethoscope className="mt-0.5 size-4 text-muted-foreground" /><div><p className="text-xs text-muted-foreground">{t('calendar.doctor')}</p><p className="font-medium">{selected.doctor_name}</p></div></div>
                <div><p className="text-xs text-muted-foreground">{t('calendar.reason')}</p><p className="mt-1">{selected.visit_reason}</p></div>
                {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
              </div>
              <DialogFooter>
                <Button variant="destructive" disabled={updatingStatus} onClick={updateStatus}>{updatingStatus ? t('calendar.cancelling') : t('calendar.cancelAppointment')}</Button>
                <Button variant="outline" disabled={updatingStatus} onClick={openReschedule}>{t('calendar.reschedule')}</Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AppointmentButton({ appointment, onSelect, locale, timeZone }: { appointment: DashboardAppointment; onSelect: (id: string) => void; locale: string; timeZone: string }) {
  return (
    <button type="button" onClick={() => onSelect(appointment.id)} className="w-full rounded-lg border bg-card p-3 text-start shadow-xs transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{appointment.patient_name}</span><StatusBadge status={appointment.status} /></div>
      <p className="mt-1 truncate text-xs text-muted-foreground">{appointment.doctor_name}</p>
      <p className="mt-2 flex items-center gap-1 text-xs"><Clock3 className="size-3" />{new Date(appointment.start_time).toLocaleTimeString(locale, { timeZone, hour: 'numeric', minute: '2-digit' })}</p>
    </button>
  );
}

function MonthAppointmentButton({ appointment, onSelect, locale, timeZone }: { appointment: DashboardAppointment; onSelect: (id: string) => void; locale: string; timeZone: string }) {
  return (
    <button type="button" onClick={() => onSelect(appointment.id)} className="w-full rounded-md border bg-card px-2 py-1.5 text-start shadow-xs transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <p className="truncate text-xs font-medium">{new Date(appointment.start_time).toLocaleTimeString(locale, { timeZone, hour: 'numeric', minute: '2-digit' })} · {appointment.patient_name}</p>
      <p className="truncate text-[11px] text-muted-foreground">{appointment.doctor_name}</p>
    </button>
  );
}

function StatusBadge({ status }: { status: AppointmentStatus }) {
  const { t } = useTranslation();
  const className = status === 'scheduled' ? 'shrink-0 border-teal-300 bg-teal-50 text-teal-800' : 'shrink-0';
  const labelKey: Record<AppointmentStatus, string> = {
    scheduled: 'appointment',
    cancelled: 'cancelled',
    rescheduled: 'rescheduled',
    completed: 'completed',
    no_show: 'noShow',
  };
  return <Badge variant="outline" className={className}>{t(`status.${labelKey[status]}`)}</Badge>;
}
