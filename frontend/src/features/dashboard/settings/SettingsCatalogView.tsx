import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';
import {
  deleteCategory,
  replaceClosures,
  replaceOpeningHours,
  saveCategory,
  updateProfile,
} from '@/features/dashboard/catalog/catalog.api';
import type { CatalogDashboardData } from '@/features/dashboard/catalog/catalog.types';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { Skeleton } from '@/shared/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { Textarea } from '@/shared/ui/textarea';

interface SettingsCatalogViewProps {
  data: CatalogDashboardData | null;
  loading: boolean;
  error: boolean;
  accessToken: string;
  onReload: () => Promise<void>;
}

type RunMutation = (action: () => Promise<unknown>) => Promise<boolean>;

const controlClass =
  'h-8 w-full rounded-lg border border-input bg-input/30 px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';
const optional = (value: string) => value.trim() || null;
const timeValue = (value: string) => value.slice(0, 5);
// IANA timezone data is supplied by the browser's internationalization runtime.
// This stays current with the user's device without an external request or a manually
// maintained list, while the fallback keeps the clinic's existing timezone selectable.
const timeZones = Intl.supportedValuesOf?.('timeZone') ?? ['Asia/Riyadh', 'UTC'];
const timeZoneLabel = (timeZone: string) => {
  const offset = new Intl.DateTimeFormat('en', {
    timeZone,
    timeZoneName: 'longOffset',
  }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  return `${timeZone} — ${offset}`;
};

function Field({
  label,
  children,
  className = '',
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      <CardDescription>{description}</CardDescription>
    </CardHeader>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function ClinicProfileSection({
  data,
  accessToken,
  run,
}: {
  data: CatalogDashboardData;
  accessToken: string;
  run: RunMutation;
}) {
  const { t } = useTranslation();
  const [profile, setProfile] = useState(data.profile);

  useEffect(() => setProfile(data.profile), [data.profile]);

  return (
    <Card>
      <SectionHeading
        title={t('catalogCurrent.business')}
        description={t('catalogCurrent.businessDescription')}
      />
      <CardContent>
        {profile ? (
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() =>
                updateProfile(accessToken, {
                  businessType: profile.business_type,
                  name: profile.name,
                  currency: profile.currency,
                  defaultLanguage: 'en',
                  timezone: profile.timezone,
                  phone: profile.phone,
                  addressText: profile.address_text,
                  mapUrl: profile.map_url,
                  parkingText: profile.parking_text,
                  bookingHorizonDays: profile.booking_horizon_days,
                  slotIntervalMinutes: profile.slot_interval_minutes,
                }),
              );
            }}
          >
            <Field label={t('catalogCurrent.businessName')}>
              <Input
                value={profile.name}
                onChange={(event) => setProfile({ ...profile, name: event.target.value })}
                required
              />
            </Field>
            <Field label={t('catalogCurrent.businessType')}>
              <Input
                value={profile.business_type}
                onChange={(event) =>
                  setProfile({ ...profile, business_type: event.target.value })
                }
                required
              />
            </Field>
            <Field label={t('catalogCurrent.currency')}>
              <Input
                value={profile.currency}
                maxLength={3}
                onChange={(event) =>
                  setProfile({ ...profile, currency: event.target.value.toUpperCase() })
                }
                required
              />
            </Field>
            <Field label={t('catalogCurrent.timezone')}>
              <Select
                value={profile.timezone}
                onValueChange={(timezone) => {
                  if (timezone) setProfile({ ...profile, timezone });
                }}
              >
                <SelectTrigger className="h-8 w-full" aria-label={t('catalogCurrent.timezone')} dir="ltr">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timeZones.map((timezone) => (
                    <SelectItem key={timezone} value={timezone} dir="ltr">
                      {timeZoneLabel(timezone)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t('catalogCurrent.phone')}>
              <Input
                value={profile.phone ?? ''}
                onChange={(event) => setProfile({ ...profile, phone: optional(event.target.value) })}
              />
            </Field>
            <Field label={t('catalogCurrent.address')}>
              <Input
                value={profile.address_text ?? ''}
                onChange={(event) =>
                  setProfile({ ...profile, address_text: optional(event.target.value) })
                }
              />
            </Field>
            <Field label={t('catalogCurrent.mapUrl')}>
              <Input
                type="url"
                value={profile.map_url ?? ''}
                onChange={(event) =>
                  setProfile({ ...profile, map_url: optional(event.target.value) })
                }
              />
            </Field>
            <Field label={t('catalogCurrent.parking')} className="md:col-span-2">
              <Textarea
                value={profile.parking_text ?? ''}
                onChange={(event) =>
                  setProfile({ ...profile, parking_text: optional(event.target.value) })
                }
              />
            </Field>
            <Field label={t('catalogCurrent.bookingHorizon')}>
              <Input
                type="number"
                min={1}
                max={730}
                value={profile.booking_horizon_days}
                onChange={(event) =>
                  setProfile({ ...profile, booking_horizon_days: Number(event.target.value) })
                }
              />
            </Field>
            <Field label={t('catalogCurrent.slotInterval')}>
              <Input
                type="number"
                min={1}
                max={240}
                value={profile.slot_interval_minutes}
                onChange={(event) =>
                  setProfile({ ...profile, slot_interval_minutes: Number(event.target.value) })
                }
              />
            </Field>
            <div className="md:col-span-2">
              <Button type="submit">
                <Save />
                {t('catalogCurrent.saveProfile')}
              </Button>
            </div>
          </form>
        ) : (
          <EmptyState>{t('catalogCurrent.noProfile')}</EmptyState>
        )}
      </CardContent>
    </Card>
  );
}

function ScheduleSection({
  data,
  accessToken,
  run,
}: {
  data: CatalogDashboardData;
  accessToken: string;
  run: RunMutation;
}) {
  const { t } = useTranslation();
  const [hours, setHours] = useState(
    data.openingHours.map((row) => ({
      dayOfWeek: row.day_of_week,
      startLocal: timeValue(row.start_local),
      endLocal: timeValue(row.end_local),
    })),
  );
  const [closures, setClosures] = useState(
    data.closures.map((row) => ({ closedOn: row.closed_on, reason: row.reason ?? '' })),
  );

  useEffect(() => {
    setHours(
      data.openingHours.map((row) => ({
        dayOfWeek: row.day_of_week,
        startLocal: timeValue(row.start_local),
        endLocal: timeValue(row.end_local),
      })),
    );
    setClosures(
      data.closures.map((row) => ({ closedOn: row.closed_on, reason: row.reason ?? '' })),
    );
  }, [data.closures, data.openingHours]);

  return (
    <div className="grid gap-6">
      <Card>
        <SectionHeading
          title={t('catalogCurrent.openingHours')}
          description={t('catalogCurrent.openingHoursDescription')}
        />
        <CardContent className="space-y-3">
          {hours.map((row, index) => (
            <div
              className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
              key={`${index}-${row.dayOfWeek}`}
            >
              <select
                aria-label={t('settings.day')}
                className={controlClass}
                value={row.dayOfWeek}
                onChange={(event) =>
                  setHours(
                    hours.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, dayOfWeek: Number(event.target.value) }
                        : item,
                    ),
                  )
                }
              >
                {Array.from({ length: 7 }, (_, day) => (
                  <option value={day} key={day}>
                    {t(`catalogCurrent.days.${day}`)}
                  </option>
                ))}
              </select>
              <Input
                aria-label={t('settings.opensAt')}
                type="time"
                value={row.startLocal}
                onChange={(event) =>
                  setHours(
                    hours.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, startLocal: event.target.value } : item,
                    ),
                  )
                }
              />
              <Input
                aria-label={t('settings.closesAt')}
                type="time"
                value={row.endLocal}
                onChange={(event) =>
                  setHours(
                    hours.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, endLocal: event.target.value } : item,
                    ),
                  )
                }
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('catalogCurrent.remove')}
                onClick={() => setHours(hours.filter((_, itemIndex) => itemIndex !== index))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setHours([
                  ...hours,
                  { dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' },
                ])
              }
            >
              <Plus />
              {t('catalogCurrent.addHours')}
            </Button>
            <Button
              type="button"
              onClick={() => void run(() => replaceOpeningHours(accessToken, hours))}
            >
              <Save />
              {t('catalogCurrent.saveHours')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <SectionHeading
          title={t('catalogCurrent.closures')}
          description={t('catalogCurrent.closuresDescription')}
        />
        <CardContent className="space-y-3">
          {closures.map((row, index) => (
            <div
              className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]"
              key={`${index}-${row.closedOn}`}
            >
              <Input
                aria-label={t('settings.closureDate')}
                type="date"
                value={row.closedOn}
                onChange={(event) =>
                  setClosures(
                    closures.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, closedOn: event.target.value } : item,
                    ),
                  )
                }
              />
              <Input
                placeholder={t('catalogCurrent.reason')}
                value={row.reason}
                onChange={(event) =>
                  setClosures(
                    closures.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, reason: event.target.value } : item,
                    ),
                  )
                }
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('catalogCurrent.remove')}
                onClick={() =>
                  setClosures(closures.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setClosures([...closures, { closedOn: '', reason: '' }])}
            >
              <Plus />
              {t('catalogCurrent.addClosure')}
            </Button>
            <Button
              type="button"
              onClick={() =>
                void run(() =>
                  replaceClosures(
                    accessToken,
                    closures.map((row) => ({
                      closedOn: row.closedOn,
                      reason: optional(row.reason),
                    })),
                  ),
                )
              }
            >
              <Save />
              {t('catalogCurrent.saveClosures')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function CategoriesSection({
  data,
  accessToken,
  run,
}: {
  data: CatalogDashboardData;
  accessToken: string;
  run: RunMutation;
}) {
  const { t } = useTranslation();
  const [categoryName, setCategoryName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const reset = () => {
    setCategoryName('');
    setEditingId(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(() => saveCategory(accessToken, categoryName, editingId ?? undefined));
    if (saved) reset();
  };

  return (
    <Card>
      <SectionHeading
        title={t('catalogCurrent.categories')}
        description={t('catalogCurrent.categoriesDescription')}
      />
      <CardContent className="space-y-4">
        <form className="flex flex-wrap gap-2" onSubmit={(event) => void submit(event)}>
          <Input
            className="min-w-56 flex-1"
            required
            value={categoryName}
            onChange={(event) => setCategoryName(event.target.value)}
            placeholder={t('catalogCurrent.categoryName')}
          />
          <Button type="submit">
            {editingId ? <Save /> : <Plus />}
            {editingId ? t('settings.saveCategory') : t('catalogCurrent.add')}
          </Button>
          {editingId ? (
            <Button type="button" variant="outline" onClick={reset}>
              {t('common.cancel')}
            </Button>
          ) : null}
        </form>

        {data.categories.length ? (
          <div className="divide-y rounded-md border">
            {data.categories.map((category) => (
              <div className="flex items-center gap-3 p-3" key={category.id}>
                <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
                  {category.name}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingId(category.id);
                    setCategoryName(category.name);
                  }}
                >
                  <Pencil />
                  {t('catalogCurrent.edit')}
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={`${t('catalogCurrent.remove')} ${category.name}`}
                  onClick={() => void run(() => deleteCategory(accessToken, category.id))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState>{t('settings.noCategories')}</EmptyState>
        )}
      </CardContent>
    </Card>
  );
}

export default function SettingsCatalogView({
  data,
  loading,
  error,
  accessToken,
  onReload,
}: SettingsCatalogViewProps) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const run: RunMutation = async (action) => {
    setSaving(true);
    setMutationError(null);
    try {
      await action();
      await onReload();
      return true;
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : t('catalogCurrent.saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton className="h-28 w-full" key={index} />
        ))}
      </div>
    );
  }
  if (error && !data) {
    return (
      <ResourceErrorState
        title={t('settings.unavailable')}
        description={t('settings.unavailableDescription')}
        onRetry={() => void onReload()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-4" aria-busy={saving}>
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={() => void onReload()}>
          <RefreshCw />
          {t('catalogCurrent.refresh')}
        </Button>
      </div>
      {mutationError ? (
        <p
          className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
          role="alert"
        >
          {mutationError}
        </p>
      ) : null}
      <ClinicProfileSection data={data} accessToken={accessToken} run={run} />
      <ScheduleSection data={data} accessToken={accessToken} run={run} />
      <CategoriesSection data={data} accessToken={accessToken} run={run} />
    </div>
  );
}
