import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { Skeleton } from '@/shared/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs';
import { Textarea } from '@/shared/ui/textarea';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';
import {
  clinicDateTimeInputValue,
  clinicDateTimeToIso,
  normalizeDoctorLanguageList,
} from './catalog-form.utils';
import {
  deleteCategory,
  deleteClinicalRule,
  deleteKnowledgeDocument,
  deleteService,
  replaceClosures,
  replaceOpeningHours,
  replacePackageComponents,
  replacePersonWorkingHours,
  saveCategory,
  saveClinicalRule,
  saveKnowledgeDocument,
  savePerson,
  savePromotion,
  saveService,
  updateProfile,
} from './catalog.api';
import type {
  CatalogDashboardData,
  CatalogPerson,
  CatalogPromotion,
  CatalogService,
  ClinicalRule,
  KnowledgeDocument,
  PersonInput,
  PersonType,
  ProfessionalData,
  PublicationStatus,
  RuleType,
} from './catalog.types';

interface CatalogViewProps {
  data: CatalogDashboardData | null;
  loading: boolean;
  error: boolean;
  accessToken: string;
  onReload: () => Promise<void>;
}

type RunMutation = (action: () => Promise<unknown>) => Promise<boolean>;

const controlClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';
const splitList = (value: string) =>
  [...new Set(value.split(/[,،\n]/u).map((item) => item.trim()).filter(Boolean))];
const optional = (value: string) => value.trim() || null;
const timeValue = (value: string) => value.slice(0, 5);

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

function StatusSelect({
  value,
  onChange,
}: {
  value: PublicationStatus;
  onChange: (value: PublicationStatus) => void;
}) {
  const { t } = useTranslation();
  return (
    <select
      className={controlClass}
      value={value}
      onChange={(event) => onChange(event.target.value as PublicationStatus)}
    >
      <option value="draft">{t('catalogCurrent.draft')}</option>
      <option value="approved">{t('catalogCurrent.approved')}</option>
    </select>
  );
}

function SectionHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      <CardDescription>{description}</CardDescription>
    </CardHeader>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">{children}</p>;
}

function ClinicSection({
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
    setProfile(data.profile);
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
  }, [data]);

  return (
    <div className="grid gap-6">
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
                    whatsappAccountId: profile.whatsapp_account_id,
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
                <Input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} required />
              </Field>
              <Field label={t('catalogCurrent.businessType')}>
                <Input value={profile.business_type} onChange={(event) => setProfile({ ...profile, business_type: event.target.value })} required />
              </Field>
              <Field label={t('catalogCurrent.currency')}>
                <Input value={profile.currency} maxLength={3} onChange={(event) => setProfile({ ...profile, currency: event.target.value.toUpperCase() })} required />
              </Field>
              <Field label={t('catalogCurrent.timezone')}>
                <Input value={profile.timezone} onChange={(event) => setProfile({ ...profile, timezone: event.target.value })} required />
              </Field>
              <Field label={t('catalogCurrent.phone')}>
                <Input value={profile.phone ?? ''} onChange={(event) => setProfile({ ...profile, phone: optional(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.whatsappAccount')}>
                <Input value={profile.whatsapp_account_id ?? ''} onChange={(event) => setProfile({ ...profile, whatsapp_account_id: optional(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.address')}>
                <Input value={profile.address_text ?? ''} onChange={(event) => setProfile({ ...profile, address_text: optional(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.mapUrl')}>
                <Input type="url" value={profile.map_url ?? ''} onChange={(event) => setProfile({ ...profile, map_url: optional(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.parking')} className="md:col-span-2">
                <Textarea value={profile.parking_text ?? ''} onChange={(event) => setProfile({ ...profile, parking_text: optional(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.bookingHorizon')}>
                <Input type="number" min={1} max={730} value={profile.booking_horizon_days} onChange={(event) => setProfile({ ...profile, booking_horizon_days: Number(event.target.value) })} />
              </Field>
              <Field label={t('catalogCurrent.slotInterval')}>
                <Input type="number" min={1} max={240} value={profile.slot_interval_minutes} onChange={(event) => setProfile({ ...profile, slot_interval_minutes: Number(event.target.value) })} />
              </Field>
              <div className="md:col-span-2">
                <Button type="submit"><Save />{t('catalogCurrent.saveProfile')}</Button>
              </div>
            </form>
          ) : (
            <EmptyState>{t('catalogCurrent.noProfile')}</EmptyState>
          )}
        </CardContent>
      </Card>

      <Card>
        <SectionHeading
          title={t('catalogCurrent.openingHours')}
          description={t('catalogCurrent.openingHoursDescription')}
        />
        <CardContent className="space-y-3">
          {hours.map((row, index) => (
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" key={`${index}-${row.dayOfWeek}`}>
              <select className={controlClass} value={row.dayOfWeek} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item))}>
                {Array.from({ length: 7 }, (_, day) => <option value={day} key={day}>{t(`catalogCurrent.days.${day}`)}</option>)}
              </select>
              <Input type="time" value={row.startLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, startLocal: event.target.value } : item))} />
              <Input type="time" value={row.endLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, endLocal: event.target.value } : item))} />
              <Button type="button" variant="outline" size="icon" aria-label={t('catalogCurrent.remove')} onClick={() => setHours(hours.filter((_, itemIndex) => itemIndex !== index))}><Trash2 /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setHours([...hours, { dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' }])}><Plus />{t('catalogCurrent.addHours')}</Button>
            <Button type="button" onClick={() => void run(() => replaceOpeningHours(accessToken, hours))}><Save />{t('catalogCurrent.saveHours')}</Button>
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
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]" key={`${index}-${row.closedOn}`}>
              <Input type="date" value={row.closedOn} onChange={(event) => setClosures(closures.map((item, itemIndex) => itemIndex === index ? { ...item, closedOn: event.target.value } : item))} />
              <Input placeholder={t('catalogCurrent.reason')} value={row.reason} onChange={(event) => setClosures(closures.map((item, itemIndex) => itemIndex === index ? { ...item, reason: event.target.value } : item))} />
              <Button type="button" variant="outline" size="icon" aria-label={t('catalogCurrent.remove')} onClick={() => setClosures(closures.filter((_, itemIndex) => itemIndex !== index))}><Trash2 /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setClosures([...closures, { closedOn: '', reason: '' }])}><Plus />{t('catalogCurrent.addClosure')}</Button>
            <Button type="button" onClick={() => void run(() => replaceClosures(accessToken, closures.map((row) => ({ closedOn: row.closedOn, reason: optional(row.reason) }))))}><Save />{t('catalogCurrent.saveClosures')}</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

const emptyService = {
  categoryId: '',
  title: '',
  description: '',
  keywords: '',
  price: '0',
  durationMinutes: '30',
  bufferBeforeMinutes: '0',
  bufferAfterMinutes: '0',
  publicationStatus: 'draft' as PublicationStatus,
};

function ServicesSection({ data, accessToken, run }: { data: CatalogDashboardData; accessToken: string; run: RunMutation }) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyService);
  const [categoryName, setCategoryName] = useState('');
  const [components, setComponents] = useState<Array<{ serviceId: string; quantity: number }>>([]);

  const edit = (service: CatalogService) => {
    setEditingId(service.id);
    setForm({
      categoryId: service.category_id,
      title: service.title,
      description: service.description ?? '',
      keywords: service.keywords.join(', '),
      price: String(service.price),
      durationMinutes: String(service.duration_minutes),
      bufferBeforeMinutes: String(service.buffer_before_minutes),
      bufferAfterMinutes: String(service.buffer_after_minutes),
      publicationStatus: service.publication_status,
    });
    setComponents(
      data.serviceComponents
        .filter((item) => item.package_service_id === service.id)
        .map((item) => ({ serviceId: item.component_service_id, quantity: Number(item.quantity) })),
    );
  };
  const reset = () => {
    setEditingId(null);
    setForm(emptyService);
    setComponents([]);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await saveService(accessToken, {
      categoryId: form.categoryId,
      title: form.title,
      description: optional(form.description),
      keywords: splitList(form.keywords),
      price: Number(form.price),
      durationMinutes: Number(form.durationMinutes),
      bufferBeforeMinutes: Number(form.bufferBeforeMinutes),
      bufferAfterMinutes: Number(form.bufferAfterMinutes),
      publicationStatus: form.publicationStatus,
    }, editingId ?? undefined);
    await replacePackageComponents(accessToken, saved.id, components);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
      <Card>
        <SectionHeading title={editingId ? t('catalogCurrent.editService') : t('catalogCurrent.addService')} description={t('catalogCurrent.serviceDescription')} />
        <CardContent>
          <form className="grid gap-3" onSubmit={(event) => void run(() => submit(event))}>
            <Field label={t('catalogCurrent.category')}>
              <select className={controlClass} required value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
                <option value="">{t('catalogCurrent.select')}</option>
                {data.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              </select>
            </Field>
            <Field label={t('catalogCurrent.title')}><Input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.description')}><Textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.keywords')}><Input value={form.keywords} onChange={(event) => setForm({ ...form, keywords: event.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`${t('catalogCurrent.price')} (${data.profile?.currency ?? ''})`}><Input type="number" min={0} step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.duration')}><Input type="number" min={1} value={form.durationMinutes} onChange={(event) => setForm({ ...form, durationMinutes: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.bufferBefore')}><Input type="number" min={0} value={form.bufferBeforeMinutes} onChange={(event) => setForm({ ...form, bufferBeforeMinutes: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.bufferAfter')}><Input type="number" min={0} value={form.bufferAfterMinutes} onChange={(event) => setForm({ ...form, bufferAfterMinutes: event.target.value })} /></Field>
            </div>
            <Field label={t('catalogCurrent.status')}><StatusSelect value={form.publicationStatus} onChange={(publicationStatus) => setForm({ ...form, publicationStatus })} /></Field>
            {editingId ? (
              <Field label={t('catalogCurrent.packageComponents')}>
                <div className="max-h-48 space-y-2 overflow-auto rounded-md border p-3">
                  {data.services.filter((service) => service.id !== editingId).map((service) => {
                    const selected = components.find((item) => item.serviceId === service.id);
                    return (
                      <div className="flex items-center gap-2" key={service.id}>
                        <input type="checkbox" checked={Boolean(selected)} onChange={(event) => setComponents(event.target.checked ? [...components, { serviceId: service.id, quantity: 1 }] : components.filter((item) => item.serviceId !== service.id))} />
                        <span className="min-w-0 flex-1 truncate text-sm">{service.title}</span>
                        {selected ? <Input className="w-24" type="number" min={0.01} step="0.01" value={selected.quantity} onChange={(event) => setComponents(components.map((item) => item.serviceId === service.id ? { ...item, quantity: Number(event.target.value) } : item))} /> : null}
                      </div>
                    );
                  })}
                </div>
              </Field>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit"><Save />{t('catalogCurrent.save')}</Button>
              {editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}
            </div>
          </form>
        </CardContent>
      </Card>
      <div className="space-y-6">
        <Card>
          <SectionHeading title={t('catalogCurrent.categories')} description={t('catalogCurrent.categoriesDescription')} />
          <CardContent className="space-y-3">
            <form className="flex gap-2" onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await saveCategory(accessToken, categoryName);
                setCategoryName('');
              });
            }}>
              <Input required value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder={t('catalogCurrent.categoryName')} />
              <Button type="submit"><Plus />{t('catalogCurrent.add')}</Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {data.categories.map((category) => (
                <Badge className="gap-1" variant="secondary" key={category.id}>
                  {category.name}
                  <button type="button" aria-label={`${t('catalogCurrent.remove')} ${category.name}`} onClick={() => void run(() => deleteCategory(accessToken, category.id))}>×</button>
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <SectionHeading title={t('catalogCurrent.services')} description={t('catalogCurrent.servicesDescription')} />
          <CardContent className="space-y-2">
            {data.services.length ? data.services.map((service) => (
              <div className="flex flex-wrap items-center gap-3 rounded-md border p-3" key={service.id}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium" dir="auto">{service.title}</p>
                  <p className="text-xs text-muted-foreground">{data.categories.find((category) => category.id === service.category_id)?.name} · {Number(service.price).toFixed(2)} {data.profile?.currency} · {service.duration_minutes} {t('catalogCurrent.minutes')}</p>
                </div>
                <Badge variant={service.publication_status === 'approved' ? 'default' : 'secondary'}>{t(`catalogCurrent.${service.publication_status}`)}</Badge>
                <Button type="button" size="sm" variant="outline" onClick={() => edit(service)}>{t('catalogCurrent.edit')}</Button>
                <Button type="button" size="icon" variant="outline" aria-label={`${t('catalogCurrent.remove')} ${service.title}`} onClick={() => void run(() => deleteService(accessToken, service.id))}><Trash2 /></Button>
              </div>
            )) : <EmptyState>{t('catalogCurrent.noServices')}</EmptyState>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const emptyPromotion = {
  title: '',
  description: '',
  discountType: 'percentage' as 'percentage' | 'fixed',
  discountValue: '0',
  startsAt: '',
  endsAt: '',
  publicationStatus: 'draft' as PublicationStatus,
  serviceIds: [] as string[],
};

function PromotionsSection({ data, accessToken, run }: { data: CatalogDashboardData; accessToken: string; run: RunMutation }) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyPromotion);
  const timeZone = data.profile?.timezone ?? 'Asia/Riyadh';
  const edit = (promotion: CatalogPromotion) => {
    setEditingId(promotion.id);
    setForm({
      title: promotion.title,
      description: promotion.description ?? '',
      discountType: promotion.discount_type,
      discountValue: String(promotion.discount_value),
      startsAt: clinicDateTimeInputValue(promotion.starts_at, timeZone),
      endsAt: clinicDateTimeInputValue(promotion.ends_at, timeZone),
      publicationStatus: promotion.publication_status,
      serviceIds: data.promotionServices.filter((item) => item.promotion_id === promotion.id).map((item) => item.service_id),
    });
  };
  const reset = () => { setEditingId(null); setForm(emptyPromotion); };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <SectionHeading title={editingId ? t('catalogCurrent.editPromotion') : t('catalogCurrent.addPromotion')} description={t('catalogCurrent.promotionDescription')} />
        <CardContent>
          <form className="grid gap-3" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await savePromotion(accessToken, {
                title: form.title,
                description: optional(form.description),
                discountType: form.discountType,
                discountValue: Number(form.discountValue),
                startsAt: form.startsAt ? clinicDateTimeToIso(form.startsAt, timeZone) : null,
                endsAt: form.endsAt ? clinicDateTimeToIso(form.endsAt, timeZone) : null,
                publicationStatus: form.publicationStatus,
                serviceIds: form.serviceIds,
              }, editingId ?? undefined);
              reset();
            });
          }}>
            <Field label={t('catalogCurrent.title')}><Input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.description')}><Textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('catalogCurrent.discountType')}>
                <select className={controlClass} value={form.discountType} onChange={(event) => setForm({ ...form, discountType: event.target.value as 'percentage' | 'fixed' })}>
                  <option value="percentage">{t('catalogCurrent.percentage')}</option>
                  <option value="fixed">{t('catalogCurrent.fixedAmount')}</option>
                </select>
              </Field>
              <Field label={t('catalogCurrent.discountValue')}><Input type="number" min={0} step="0.01" value={form.discountValue} onChange={(event) => setForm({ ...form, discountValue: event.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('catalogCurrent.startsAt')}><Input type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.endsAt')}><Input type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></Field>
            </div>
            <Field label={t('catalogCurrent.services')}>
              <div className="max-h-52 space-y-2 overflow-auto rounded-md border p-3">
                {data.services.map((service) => <label className="flex gap-2 text-sm" key={service.id}><input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={(event) => setForm({ ...form, serviceIds: event.target.checked ? [...form.serviceIds, service.id] : form.serviceIds.filter((id) => id !== service.id) })} /><span dir="auto">{service.title}</span></label>)}
              </div>
            </Field>
            <Field label={t('catalogCurrent.status')}><StatusSelect value={form.publicationStatus} onChange={(publicationStatus) => setForm({ ...form, publicationStatus })} /></Field>
            <div className="flex gap-2"><Button type="submit" disabled={!form.serviceIds.length}><Save />{t('catalogCurrent.save')}</Button>{editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.promotions')} description={t('catalogCurrent.promotionsDescription')} />
        <CardContent className="space-y-2">
          {data.promotions.length ? data.promotions.map((promotion) => (
            <button type="button" className="flex w-full items-center gap-3 rounded-md border p-3 text-start" key={promotion.id} onClick={() => edit(promotion)}>
              <span className="min-w-0 flex-1"><span className="block font-medium" dir="auto">{promotion.title}</span><span className="text-xs text-muted-foreground">{promotion.discount_type === 'percentage' ? `${promotion.discount_value}%` : `${promotion.discount_value} ${data.profile?.currency}`}</span></span>
              <Badge variant={promotion.publication_status === 'approved' ? 'default' : 'secondary'}>{t(`catalogCurrent.${promotion.publication_status}`)}</Badge>
            </button>
          )) : <EmptyState>{t('catalogCurrent.noPromotions')}</EmptyState>}
        </CardContent>
      </Card>
    </div>
  );
}

const emptyPerson: PersonInput = {
  personType: 'doctor',
  displayName: '',
  description: null,
  spokenLanguages: [],
  isBookable: true,
  professionalData: {},
  serviceIds: [],
};

function PeopleSection({ data, accessToken, run }: { data: CatalogDashboardData; accessToken: string; run: RunMutation }) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PersonInput>(emptyPerson);
  const [languages, setLanguages] = useState('');
  const [expertiseEn, setExpertiseEn] = useState('');
  const [expertiseAr, setExpertiseAr] = useState('');
  const [hours, setHours] = useState<Array<{ dayOfWeek: number; startLocal: string; endLocal: string }>>([]);
  const edit = (person: CatalogPerson) => {
    setEditingId(person.id);
    setForm({
      personType: person.person_type,
      displayName: person.display_name,
      description: person.description,
      spokenLanguages: person.spoken_languages,
      isBookable: person.is_bookable,
      professionalData: person.professional_data,
      serviceIds: data.personServices.filter((item) => item.person_id === person.id).map((item) => item.service_id),
    });
    setLanguages(person.spoken_languages.join(', '));
    setExpertiseEn(person.professional_data.expertise_en?.join(', ') ?? '');
    setExpertiseAr(person.professional_data.expertise_ar?.join('، ') ?? '');
    setHours(data.personWorkingHours.filter((item) => item.person_id === person.id).map((item) => ({ dayOfWeek: item.day_of_week, startLocal: timeValue(item.start_local), endLocal: timeValue(item.end_local) })));
  };
  const reset = () => {
    setEditingId(null);
    setForm(emptyPerson);
    setLanguages('');
    setExpertiseEn('');
    setExpertiseAr('');
    setHours([]);
  };
  const professional = form.professionalData;
  const setProfessional = (value: Partial<ProfessionalData>) => setForm({ ...form, professionalData: { ...professional, ...value } });
  const personTypes: PersonType[] = ['administrator', 'staff', 'doctor', 'lab_technician', 'stylist', 'technician', 'other'];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <SectionHeading title={editingId ? t('catalogCurrent.editPerson') : t('catalogCurrent.addPerson')} description={t('catalogCurrent.personDescription')} />
        <CardContent>
          <form className="grid gap-3" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const saved = await savePerson(accessToken, {
                ...form,
                description: optional(form.description ?? ''),
                spokenLanguages: normalizeDoctorLanguageList(splitList(languages)),
                professionalData: {
                  display_name_ar: optional(professional.display_name_ar ?? ''),
                  department: optional(professional.department ?? ''),
                  specialty: optional(professional.specialty ?? ''),
                  rank: optional(professional.rank ?? ''),
                  expertise_en: splitList(expertiseEn),
                  expertise_ar: splitList(expertiseAr),
                },
              }, editingId ?? undefined);
              await replacePersonWorkingHours(accessToken, saved.id, hours);
              reset();
            });
          }}>
            <Field label={t('catalogCurrent.personType')}><select className={controlClass} value={form.personType} onChange={(event) => setForm({ ...form, personType: event.target.value as PersonType })}>{personTypes.map((type) => <option value={type} key={type}>{t(`catalogCurrent.personTypes.${type}`)}</option>)}</select></Field>
            <Field label={t('catalogCurrent.displayName')}><Input required value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.displayNameAr')}><Input dir="rtl" value={professional.display_name_ar ?? ''} onChange={(event) => setProfessional({ display_name_ar: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.description')}><Textarea value={form.description ?? ''} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.languages')}><Input value={languages} onChange={(event) => setLanguages(event.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('catalogCurrent.department')}><Input value={professional.department ?? ''} onChange={(event) => setProfessional({ department: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.specialty')}><Input value={professional.specialty ?? ''} onChange={(event) => setProfessional({ specialty: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.rank')}><Input value={professional.rank ?? ''} onChange={(event) => setProfessional({ rank: event.target.value })} /></Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={form.isBookable} onChange={(event) => setForm({ ...form, isBookable: event.target.checked })} />{t('catalogCurrent.bookable')}</label>
            </div>
            <Field label={t('catalogCurrent.expertiseEn')}><Input value={expertiseEn} onChange={(event) => setExpertiseEn(event.target.value)} /></Field>
            <Field label={t('catalogCurrent.expertiseAr')}><Input dir="rtl" value={expertiseAr} onChange={(event) => setExpertiseAr(event.target.value)} /></Field>
            <Field label={t('catalogCurrent.approvedServices')}><div className="max-h-44 space-y-2 overflow-auto rounded-md border p-3">{data.services.map((service) => <label className="flex gap-2 text-sm" key={service.id}><input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={(event) => setForm({ ...form, serviceIds: event.target.checked ? [...form.serviceIds, service.id] : form.serviceIds.filter((id) => id !== service.id) })} /><span dir="auto">{service.title}</span></label>)}</div></Field>
            <Field label={t('catalogCurrent.workingHours')}>
              <div className="space-y-2">
                {hours.map((row, index) => <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2" key={index}><select className={controlClass} value={row.dayOfWeek} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item))}>{Array.from({ length: 7 }, (_, day) => <option value={day} key={day}>{t(`catalogCurrent.days.${day}`)}</option>)}</select><Input type="time" value={row.startLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, startLocal: event.target.value } : item))} /><Input type="time" value={row.endLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, endLocal: event.target.value } : item))} /><Button type="button" size="icon" variant="outline" onClick={() => setHours(hours.filter((_, itemIndex) => itemIndex !== index))}><Trash2 /></Button></div>)}
                <Button type="button" variant="outline" onClick={() => setHours([...hours, { dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' }])}><Plus />{t('catalogCurrent.addHours')}</Button>
              </div>
            </Field>
            <div className="flex gap-2"><Button type="submit"><Save />{t('catalogCurrent.save')}</Button>{editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.people')} description={t('catalogCurrent.peopleDescription')} />
        <CardContent className="space-y-2">{data.people.length ? data.people.map((person) => <button type="button" className="flex w-full items-center gap-3 rounded-md border p-3 text-start" key={person.id} onClick={() => edit(person)}><span className="min-w-0 flex-1"><span className="block font-medium" dir="auto">{person.display_name}</span><span className="text-xs text-muted-foreground">{t(`catalogCurrent.personTypes.${person.person_type}`)} · {person.professional_data.department ?? person.professional_data.specialty ?? '—'}</span></span>{person.is_bookable ? <Badge>{t('catalogCurrent.bookable')}</Badge> : null}</button>) : <EmptyState>{t('catalogCurrent.noPeople')}</EmptyState>}</CardContent>
      </Card>
    </div>
  );
}

function ClinicalRulesSection({ data, accessToken, run }: { data: CatalogDashboardData; accessToken: string; run: RunMutation }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<ClinicalRule | null>(null);
  const [serviceId, setServiceId] = useState('');
  const [ruleType, setRuleType] = useState<RuleType>('preparation');
  const [ruleText, setRuleText] = useState('');
  const [status, setStatus] = useState<PublicationStatus>('draft');
  const reset = () => { setEditing(null); setServiceId(''); setRuleType('preparation'); setRuleText(''); setStatus('draft'); };
  const edit = (rule: ClinicalRule) => { setEditing(rule); setServiceId(rule.service_id); setRuleType(rule.rule_type); setRuleText(rule.rule_text ?? ''); setStatus(rule.publication_status); };
  const ruleTypes: RuleType[] = ['preparation', 'eligibility', 'restriction', 'aftercare', 'warning'];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <SectionHeading title={editing ? t('catalogCurrent.editRule') : t('catalogCurrent.addRule')} description={t('catalogCurrent.ruleDescription')} />
        <CardContent><form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void run(async () => { await saveClinicalRule(accessToken, { serviceId, ruleType, ruleText: optional(ruleText), ruleData: editing?.rule_data ?? {}, publicationStatus: status }, editing?.id); reset(); }); }}>
          <Field label={t('catalogCurrent.service')}><select className={controlClass} required value={serviceId} onChange={(event) => setServiceId(event.target.value)}><option value="">{t('catalogCurrent.select')}</option>{data.services.map((service) => <option value={service.id} key={service.id}>{service.title}</option>)}</select></Field>
          <Field label={t('catalogCurrent.ruleType')}><select className={controlClass} value={ruleType} onChange={(event) => setRuleType(event.target.value as RuleType)}>{ruleTypes.map((type) => <option value={type} key={type}>{t(`catalogCurrent.ruleTypes.${type}`)}</option>)}</select></Field>
          <Field label={t('catalogCurrent.ruleText')}><Textarea required={!Object.keys(editing?.rule_data ?? {}).length} value={ruleText} onChange={(event) => setRuleText(event.target.value)} /></Field>
          <Field label={t('catalogCurrent.status')}><StatusSelect value={status} onChange={setStatus} /></Field>
          <div className="flex gap-2"><Button type="submit"><Save />{t('catalogCurrent.save')}</Button>{editing ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
        </form></CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.clinicalRules')} description={t('catalogCurrent.clinicalRulesDescription')} />
        <CardContent className="space-y-2">{data.clinicalRules.length ? data.clinicalRules.map((rule) => <div className="flex items-center gap-3 rounded-md border p-3" key={rule.id}><button type="button" className="min-w-0 flex-1 text-start" onClick={() => edit(rule)}><span className="block font-medium">{t(`catalogCurrent.ruleTypes.${rule.rule_type}`)}</span><span className="line-clamp-2 text-xs text-muted-foreground" dir="auto">{rule.rule_text ?? JSON.stringify(rule.rule_data)}</span></button><Badge variant={rule.publication_status === 'approved' ? 'default' : 'secondary'}>{t(`catalogCurrent.${rule.publication_status}`)}</Badge><Button type="button" size="icon" variant="outline" onClick={() => void run(() => deleteClinicalRule(accessToken, rule.id))}><Trash2 /></Button></div>) : <EmptyState>{t('catalogCurrent.noRules')}</EmptyState>}</CardContent>
      </Card>
    </div>
  );
}

function KnowledgeSection({ data, accessToken, run }: { data: CatalogDashboardData; accessToken: string; run: RunMutation }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<KnowledgeDocument | null>(null);
  const [documentType, setDocumentType] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [personId, setPersonId] = useState('');
  const [content, setContent] = useState('');
  const [status, setStatus] = useState<PublicationStatus>('draft');
  const reset = () => { setEditing(null); setDocumentType(''); setServiceId(''); setPersonId(''); setContent(''); setStatus('draft'); };
  const edit = (document: KnowledgeDocument) => { setEditing(document); setDocumentType(document.document_type); setServiceId(document.service_id ?? ''); setPersonId(document.person_id ?? ''); setContent(document.source_content); setStatus(document.publication_status); };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <SectionHeading title={editing ? t('catalogCurrent.editDocument') : t('catalogCurrent.addDocument')} description={t('catalogCurrent.knowledgeSaveWarning')} />
        <CardContent><form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void run(async () => { await saveKnowledgeDocument(accessToken, { documentType, serviceId: serviceId || null, personId: personId || null, sourceContent: content, publicationStatus: status }, editing?.id); reset(); }); }}>
          <Field label={t('catalogCurrent.documentType')}><Input required value={documentType} onChange={(event) => setDocumentType(event.target.value)} /></Field>
          <Field label={t('catalogCurrent.serviceOptional')}><select className={controlClass} value={serviceId} onChange={(event) => setServiceId(event.target.value)}><option value="">{t('catalogCurrent.none')}</option>{data.services.map((service) => <option value={service.id} key={service.id}>{service.title}</option>)}</select></Field>
          <Field label={t('catalogCurrent.personOptional')}><select className={controlClass} value={personId} onChange={(event) => setPersonId(event.target.value)}><option value="">{t('catalogCurrent.none')}</option>{data.people.map((person) => <option value={person.id} key={person.id}>{person.display_name}</option>)}</select></Field>
          <Field label={t('catalogCurrent.sourceContent')}><Textarea className="min-h-52" required value={content} onChange={(event) => setContent(event.target.value)} /></Field>
          <Field label={t('catalogCurrent.status')}><StatusSelect value={status} onChange={setStatus} /></Field>
          <div className="flex gap-2"><Button type="submit"><Save />{t('catalogCurrent.saveAndIndex')}</Button>{editing ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
        </form></CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.knowledge')} description={t('catalogCurrent.knowledgeDescription')} />
        <CardContent className="space-y-2">{data.knowledgeDocuments.length ? data.knowledgeDocuments.map((document) => <div className="flex items-center gap-3 rounded-md border p-3" key={document.id}><button type="button" className="min-w-0 flex-1 text-start" onClick={() => edit(document)}><span className="block font-medium" dir="auto">{document.document_type}</span><span className="line-clamp-2 text-xs text-muted-foreground" dir="auto">{document.source_content}</span></button><Badge variant={document.publication_status === 'approved' ? 'default' : 'secondary'}>{t(`catalogCurrent.${document.publication_status}`)}</Badge><Button type="button" size="icon" variant="outline" onClick={() => void run(() => deleteKnowledgeDocument(accessToken, document.id))}><Trash2 /></Button></div>) : <EmptyState>{t('catalogCurrent.noKnowledge')}</EmptyState>}</CardContent>
      </Card>
    </div>
  );
}

export default function CatalogView({
  data,
  loading,
  error,
  accessToken,
  onReload,
}: CatalogViewProps) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const summary = useMemo(() => data ? {
    services: data.services.filter((item) => item.publication_status === 'approved').length,
    promotions: data.promotions.filter((item) => item.publication_status === 'approved').length,
    people: data.people.filter((item) => item.is_bookable).length,
    rules: data.clinicalRules.filter((item) => item.publication_status === 'approved').length,
  } : null, [data]);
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

  if (loading && !data) return <div className="space-y-4">{Array.from({ length: 4 }, (_, index) => <Skeleton className="h-28 w-full" key={index} />)}</div>;
  if (error && !data) {
    return (
      <ResourceErrorState
        title={t('catalog.unavailable')}
        description={t('catalog.unavailableDescription')}
        onRetry={() => void onReload()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6" aria-busy={saving}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('catalogCurrent.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('catalogCurrent.description')}</p>
        </div>
        <Button type="button" variant="outline" onClick={() => void onReload()}><RefreshCw />{t('catalogCurrent.refresh')}</Button>
      </div>
      {summary ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(summary).map(([key, value]) => <Card key={key}><CardContent className="p-4"><p className="text-2xl font-semibold">{value}</p><p className="text-xs text-muted-foreground">{t(`catalogCurrent.summary.${key}`)}</p></CardContent></Card>)}</div> : null}
      {mutationError ? <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{mutationError}</p> : null}
      <Tabs defaultValue="services">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="services">{t('catalogCurrent.services')}</TabsTrigger>
          <TabsTrigger value="promotions">{t('catalogCurrent.promotions')}</TabsTrigger>
          <TabsTrigger value="people">{t('catalogCurrent.people')}</TabsTrigger>
          <TabsTrigger value="rules">{t('catalogCurrent.clinicalRules')}</TabsTrigger>
          <TabsTrigger value="knowledge">{t('catalogCurrent.knowledge')}</TabsTrigger>
          <TabsTrigger value="clinic">{t('catalogCurrent.clinic')}</TabsTrigger>
        </TabsList>
        <TabsContent value="services"><ServicesSection data={data} accessToken={accessToken} run={run} /></TabsContent>
        <TabsContent value="promotions"><PromotionsSection data={data} accessToken={accessToken} run={run} /></TabsContent>
        <TabsContent value="people"><PeopleSection data={data} accessToken={accessToken} run={run} /></TabsContent>
        <TabsContent value="rules"><ClinicalRulesSection data={data} accessToken={accessToken} run={run} /></TabsContent>
        <TabsContent value="knowledge"><KnowledgeSection data={data} accessToken={accessToken} run={run} /></TabsContent>
        <TabsContent value="clinic"><ClinicSection data={data} accessToken={accessToken} run={run} /></TabsContent>
      </Tabs>
    </div>
  );
}
