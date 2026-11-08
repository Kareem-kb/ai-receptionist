import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Badge } from '@/shared/ui/badge';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Button } from '@/shared/ui/button';
import { Card, CardContent } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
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
  deleteClinicalRule,
  deleteService,
  replacePackageComponents,
  replacePersonWorkingHours,
  saveClinicalRule,
  savePerson,
  savePromotion,
  saveService,
} from './catalog.api';
import { EmptyState, Field, SectionHeading } from './catalog-ui';
import { useCatalogMutation } from './catalog-mutation';
import { controlClass, optional, timeValue, type RunMutation } from './catalog-form.shared';
import type {
  CatalogDashboardData,
  CatalogPerson,
  CatalogPromotion,
  CatalogService,
  ClinicalRule,
  PersonInput,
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
  /** false for managers: every catalog mutation route is gated by the backend's requireAdmin. */
  canManageCatalog: boolean;
}

type CatalogTab = 'services' | 'promotions' | 'people' | 'rules';

const catalogGuidanceStorageKey = 'ai-receptionist.catalog-guidance.dismissed';
const splitList = (value: string) =>
  [...new Set(value.split(/[,،\n]/u).map((item) => item.trim()).filter(Boolean))];
function StatusSelect({
  value,
  onValueChange,
  ...props
}: {
  value: PublicationStatus;
  onValueChange: (value: PublicationStatus) => void;
} & Omit<React.ComponentProps<'select'>, 'onChange'>) {
  const { t } = useTranslation();
  return (
    <select
      {...props}
      className={controlClass}
      value={value}
      onChange={(event) => onValueChange(event.target.value as PublicationStatus)}
    >
      <option value="draft">{t('catalogCurrent.draft')}</option>
      <option value="approved">{t('catalogCurrent.approved')}</option>
    </select>
  );
}

function ReadOnlyNotice({ title, description, items }: { title: string; description: string; items: string[] }) {
  return (
    <Card>
      <SectionHeading title={title} description={description} />
      <CardContent className="space-y-2">
        {items.length ? items.map((item) => <p className="rounded-md border p-3 text-sm" key={item} dir="auto">{item}</p>) : <EmptyState>{title}</EmptyState>}
      </CardContent>
    </Card>
  );
}

function CatalogGuidance({ tab, onAcknowledge }: { tab: CatalogTab; onAcknowledge: () => void }) {
  const { t } = useTranslation();
  return (
    <aside className="rounded-lg border border-border bg-primary/5 px-4 py-3 text-sm leading-relaxed text-foreground" role="status">
      <div className="flex items-center gap-3">
        <Info className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0 flex-1">{t(`catalogCurrent.guidance.${tab}.message`)}</p>
        <Button type="button" variant="ghost" size="sm" className="shrink-0 text-primary hover:text-primary" onClick={onAcknowledge}>{t('catalogCurrent.guidance.acknowledge')}</Button>
      </div>
    </aside>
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

function ServicesSection({ data, accessToken, run, saving, onRequestDelete }: { data: CatalogDashboardData; accessToken: string; run: RunMutation; saving: boolean; onRequestDelete: (label: string, action: () => Promise<unknown>) => void }) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyService);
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
    reset();
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
      <Card>
        <SectionHeading title={editingId ? t('catalogCurrent.editService') : t('catalogCurrent.addService')} description={t('catalogCurrent.serviceDescription')} />
        <CardContent>
          <form className="grid gap-3" onSubmit={(event) => void run(() => submit(event))}>
            <Field label={t('catalogCurrent.category')} description={t('catalogCurrent.fieldHelp.category')}>
              <select className={controlClass} required value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
                <option value="">{t('catalogCurrent.select')}</option>
                {data.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              </select>
            </Field>
            <Field label={t('catalogCurrent.title')}><Input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.description')}><Textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.keywords')} description={t('catalogCurrent.fieldHelp.keywords')}><Input value={form.keywords} onChange={(event) => setForm({ ...form, keywords: event.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`${t('catalogCurrent.price')} (${data.profile?.currency ?? ''})`} description={t('catalogCurrent.fieldHelp.price')}><Input type="number" min={0} step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.duration')} description={t('catalogCurrent.fieldHelp.duration')}><Input type="number" min={1} value={form.durationMinutes} onChange={(event) => setForm({ ...form, durationMinutes: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.bufferBefore')} description={t('catalogCurrent.fieldHelp.bufferBefore')}><Input type="number" min={0} value={form.bufferBeforeMinutes} onChange={(event) => setForm({ ...form, bufferBeforeMinutes: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.bufferAfter')} description={t('catalogCurrent.fieldHelp.bufferAfter')}><Input type="number" min={0} value={form.bufferAfterMinutes} onChange={(event) => setForm({ ...form, bufferAfterMinutes: event.target.value })} /></Field>
            </div>
            <Field label={t('catalogCurrent.status')} description={t(`catalogCurrent.fieldHelp.status.${form.publicationStatus}`)}><StatusSelect value={form.publicationStatus} onValueChange={(publicationStatus) => setForm({ ...form, publicationStatus })} /></Field>
            {editingId ? (
              <Field label={t('catalogCurrent.packageComponents')} description={t('catalogCurrent.fieldHelp.packageComponents')}>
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
              <Button type="submit" disabled={saving}><Save />{t('catalogCurrent.save')}</Button>
              {editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}
            </div>
          </form>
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
                <Button type="button" size="icon" variant="outline" aria-label={`${t('catalogCurrent.remove')} ${service.title}`} onClick={() => onRequestDelete(service.title, () => deleteService(accessToken, service.id))}><Trash2 /></Button>
              </div>
            )) : <EmptyState>{t('catalogCurrent.noServices')}</EmptyState>}
          </CardContent>
      </Card>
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

function PromotionsSection({ data, accessToken, run, saving }: { data: CatalogDashboardData; accessToken: string; run: RunMutation; saving: boolean;}) {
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
              <Field label={t('catalogCurrent.discountType')} description={t(`catalogCurrent.fieldHelp.discountType.${form.discountType}`)}>
                <select className={controlClass} value={form.discountType} onChange={(event) => setForm({ ...form, discountType: event.target.value as 'percentage' | 'fixed' })}>
                  <option value="percentage">{t('catalogCurrent.percentage')}</option>
                  <option value="fixed">{t('catalogCurrent.fixedAmount')}</option>
                </select>
              </Field>
              <Field label={t('catalogCurrent.discountValue')} description={t(`catalogCurrent.fieldHelp.discountValue.${form.discountType}`)}><Input type="number" min={0} step="0.01" value={form.discountValue} onChange={(event) => setForm({ ...form, discountValue: event.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('catalogCurrent.startsAt')} description={t('catalogCurrent.fieldHelp.startsAt')}><Input type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.endsAt')} description={t('catalogCurrent.fieldHelp.endsAt')}><Input type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></Field>
            </div>
            <Field label={t('catalogCurrent.services')} description={t('catalogCurrent.fieldHelp.promotionServices')}>
              <div className="max-h-52 space-y-2 overflow-auto rounded-md border p-3">
                {data.services.map((service) => <label className="flex gap-2 text-sm" key={service.id}><input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={(event) => setForm({ ...form, serviceIds: event.target.checked ? [...form.serviceIds, service.id] : form.serviceIds.filter((id) => id !== service.id) })} /><span dir="auto">{service.title}</span></label>)}
              </div>
            </Field>
            <Field label={t('catalogCurrent.status')} description={t(`catalogCurrent.fieldHelp.status.${form.publicationStatus}`)}><StatusSelect value={form.publicationStatus} onValueChange={(publicationStatus) => setForm({ ...form, publicationStatus })} /></Field>
            <div className="flex gap-2"><Button type="submit" disabled={saving || !form.serviceIds.length}><Save />{t('catalogCurrent.save')}</Button>{editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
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

function PeopleSection({ data, accessToken, run, saving }: { data: CatalogDashboardData; accessToken: string; run: RunMutation; saving: boolean;}) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PersonInput>(emptyPerson);
  const [languages, setLanguages] = useState('');
  const [expertiseEn, setExpertiseEn] = useState('');
  const [expertiseAr, setExpertiseAr] = useState('');
  // `key` is a client id, not the array index: index keys make React reuse the DOM of the
  // wrong row when one is removed mid-edit.
  const [hours, setHours] = useState<Array<{ id: string; dayOfWeek: number; startLocal: string; endLocal: string }>>([]);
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
    setHours(data.personWorkingHours.filter((item) => item.person_id === person.id).map((item) => ({ id: crypto.randomUUID(), dayOfWeek: item.day_of_week, startLocal: timeValue(item.start_local), endLocal: timeValue(item.end_local) })));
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
  const doctors = data.people.filter((person) => person.person_type === 'doctor');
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
                personType: 'doctor',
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
              await replacePersonWorkingHours(accessToken, saved.id, hours.map(({ id: _id, ...row }) => row));
              reset();
            });
          }}>
            <Field label={t('catalogCurrent.displayName')}><Input required value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.displayNameAr')}><Input dir="rtl" value={professional.display_name_ar ?? ''} onChange={(event) => setProfessional({ display_name_ar: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.description')}><Textarea value={form.description ?? ''} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label={t('catalogCurrent.languages')} description={t('catalogCurrent.fieldHelp.languages')}><Input value={languages} onChange={(event) => setLanguages(event.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('catalogCurrent.department')} description={t('catalogCurrent.fieldHelp.department')}><Input value={professional.department ?? ''} onChange={(event) => setProfessional({ department: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.specialty')} description={t('catalogCurrent.fieldHelp.specialty')}><Input value={professional.specialty ?? ''} onChange={(event) => setProfessional({ specialty: event.target.value })} /></Field>
              <Field label={t('catalogCurrent.rank')} description={t('catalogCurrent.fieldHelp.rank')}><Input value={professional.rank ?? ''} onChange={(event) => setProfessional({ rank: event.target.value })} /></Field>
              <div className="self-end pb-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isBookable} onChange={(event) => setForm({ ...form, isBookable: event.target.checked })} />{t('catalogCurrent.bookable')}</label>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('catalogCurrent.fieldHelp.bookable')}</p>
              </div>
            </div>
            <Field label={t('catalogCurrent.expertiseEn')} description={t('catalogCurrent.fieldHelp.expertise')}><Input value={expertiseEn} onChange={(event) => setExpertiseEn(event.target.value)} /></Field>
            <Field label={t('catalogCurrent.expertiseAr')} description={t('catalogCurrent.fieldHelp.expertise')}><Input dir="rtl" value={expertiseAr} onChange={(event) => setExpertiseAr(event.target.value)} /></Field>
            <Field label={t('catalogCurrent.approvedServices')} description={t('catalogCurrent.fieldHelp.approvedServices')}><div className="max-h-44 space-y-2 overflow-auto rounded-md border p-3">{data.services.map((service) => <label className="flex gap-2 text-sm" key={service.id}><input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={(event) => setForm({ ...form, serviceIds: event.target.checked ? [...form.serviceIds, service.id] : form.serviceIds.filter((id) => id !== service.id) })} /><span dir="auto">{service.title}</span></label>)}</div></Field>
            <Field label={t('catalogCurrent.workingHours')} description={t('catalogCurrent.fieldHelp.workingHours')}>
              <div className="space-y-2">
                {hours.map((row, index) => <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2" key={row.id}><select className={controlClass} value={row.dayOfWeek} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item))}>{Array.from({ length: 7 }, (_, day) => <option value={day} key={day}>{t(`catalogCurrent.days.${day}`)}</option>)}</select><Input type="time" value={row.startLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, startLocal: event.target.value } : item))} /><Input type="time" value={row.endLocal} onChange={(event) => setHours(hours.map((item, itemIndex) => itemIndex === index ? { ...item, endLocal: event.target.value } : item))} /><Button type="button" size="icon" variant="outline" onClick={() => setHours(hours.filter((_, itemIndex) => itemIndex !== index))}><Trash2 /></Button></div>)}
                <Button type="button" variant="outline" onClick={() => setHours([...hours, { id: crypto.randomUUID(), dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' }])}><Plus />{t('catalogCurrent.addHours')}</Button>
              </div>
            </Field>
            <div className="flex gap-2"><Button type="submit" disabled={saving}><Save />{t('catalogCurrent.save')}</Button>{editingId ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.people')} description={t('catalogCurrent.peopleDescription')} />
        <CardContent className="space-y-2">{doctors.length ? doctors.map((person) => <button type="button" className="flex w-full items-center gap-3 rounded-md border p-3 text-start" key={person.id} onClick={() => edit(person)}><span className="min-w-0 flex-1"><span className="block font-medium" dir="auto">{person.display_name}</span><span className="text-xs text-muted-foreground">{t('catalogCurrent.personTypes.doctor')} · {person.professional_data.department ?? person.professional_data.specialty ?? '—'}</span></span>{person.is_bookable ? <Badge>{t('catalogCurrent.bookable')}</Badge> : null}</button>) : <EmptyState>{t('catalogCurrent.noPeople')}</EmptyState>}</CardContent>
      </Card>
    </div>
  );
}

function ClinicalRulesSection({ data, accessToken, run, saving, onRequestDelete }: { data: CatalogDashboardData; accessToken: string; run: RunMutation; saving: boolean; onRequestDelete: (label: string, action: () => Promise<unknown>) => void }) {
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
          <Field label={t('catalogCurrent.service')} description={t('catalogCurrent.fieldHelp.ruleService')}><select className={controlClass} required value={serviceId} onChange={(event) => setServiceId(event.target.value)}><option value="">{t('catalogCurrent.select')}</option>{data.services.map((service) => <option value={service.id} key={service.id}>{service.title}</option>)}</select></Field>
          <Field label={t('catalogCurrent.ruleType')} description={t(`catalogCurrent.ruleTypeDescriptions.${ruleType}`)}><select className={controlClass} value={ruleType} onChange={(event) => setRuleType(event.target.value as RuleType)}>{ruleTypes.map((type) => <option value={type} key={type}>{t(`catalogCurrent.ruleTypes.${type}`)} — {t(`catalogCurrent.ruleTypeDescriptions.${type}`)}</option>)}</select></Field>
          <Field label={t('catalogCurrent.ruleText')} description={t('catalogCurrent.fieldHelp.ruleText')}><Textarea required={!Object.keys(editing?.rule_data ?? {}).length} value={ruleText} onChange={(event) => setRuleText(event.target.value)} /></Field>
          <Field label={t('catalogCurrent.status')} description={t(`catalogCurrent.fieldHelp.status.${status}`)}><StatusSelect value={status} onValueChange={setStatus} /></Field>
          <div className="flex gap-2"><Button type="submit" disabled={saving}><Save />{t('catalogCurrent.save')}</Button>{editing ? <Button type="button" variant="outline" onClick={reset}>{t('common.cancel')}</Button> : null}</div>
        </form></CardContent>
      </Card>
      <Card>
        <SectionHeading title={t('catalogCurrent.clinicalRules')} description={t('catalogCurrent.clinicalRulesDescription')} />
        <CardContent className="space-y-2">{data.clinicalRules.length ? data.clinicalRules.map((rule) => <div className="flex items-center gap-3 rounded-md border p-3" key={rule.id}><button type="button" className="min-w-0 flex-1 text-start" onClick={() => edit(rule)}><span className="block font-medium">{t(`catalogCurrent.ruleTypes.${rule.rule_type}`)}</span><span className="line-clamp-2 text-xs text-muted-foreground" dir="auto">{rule.rule_text ?? JSON.stringify(rule.rule_data)}</span></button><Badge variant={rule.publication_status === 'approved' ? 'default' : 'secondary'}>{t(`catalogCurrent.${rule.publication_status}`)}</Badge><Button type="button" size="icon" variant="outline" onClick={() => onRequestDelete(rule.rule_text ?? JSON.stringify(rule.rule_data), () => deleteClinicalRule(accessToken, rule.id))}><Trash2 /></Button></div>) : <EmptyState>{t('catalogCurrent.noRules')}</EmptyState>}</CardContent>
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
  canManageCatalog,
}: CatalogViewProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<CatalogTab>('services');
  const [guidanceDismissed, setGuidanceDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(catalogGuidanceStorageKey) === 'true';
    } catch {
      return false;
    }
  });
  const [pendingDelete, setPendingDelete] = useState<{ label: string; run: () => Promise<unknown> } | null>(null);
  const { run, saving, mutationError } = useCatalogMutation(onReload);
  const summary = useMemo(() => data ? {
    services: data.services.filter((item) => item.publication_status === 'approved').length,
    promotions: data.promotions.filter((item) => item.publication_status === 'approved').length,
    people: data.people.filter((item) => item.is_bookable).length,
    rules: data.clinicalRules.filter((item) => item.publication_status === 'approved').length,
  } : null, [data]);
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

  const dismissGuidance = () => {
    try {
      window.localStorage.setItem(catalogGuidanceStorageKey, 'true');
    } catch {
      // The guidance remains dismissible if browser storage is unavailable.
    }
    setGuidanceDismissed(true);
  };
  const restoreGuidance = () => {
    try {
      window.localStorage.removeItem(catalogGuidanceStorageKey);
    } catch {
      // The visible state can still be restored if browser storage is unavailable.
    }
    setGuidanceDismissed(false);
  };

  return (
    <div className="space-y-6" aria-busy={saving}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('catalogCurrent.pageTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('catalogCurrent.pageDescription')}</p>
        </div>
        <div className="flex items-center gap-2">
          {guidanceDismissed ? <Button type="button" variant="outline" onClick={restoreGuidance}>{t('catalogCurrent.guidance.show')}</Button> : null}
          <Button type="button" variant="outline" onClick={() => void onReload()}><RefreshCw />{t('catalogCurrent.refresh')}</Button>
        </div>
      </div>
      {summary ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(summary).map(([key, value]) => <Card key={key}><CardContent className="p-4"><p className="text-3xl font-semibold">{value}</p><p className="text-base font-medium text-muted-foreground">{t(`catalogCurrent.summary.${key}`)}</p></CardContent></Card>)}</div> : null}
      {mutationError ? <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{mutationError}</p> : null}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={t('catalogCurrent.remove')}
        description={t('catalogCurrent.removeConfirmation', { label: pendingDelete?.label ?? '' })}
        onOpenChange={(open) => { if (!open) setPendingDelete(null); }}
        onConfirm={async () => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) await run(target.run);
        }}
      />
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as CatalogTab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="services">{t('catalogCurrent.services')}</TabsTrigger>
          <TabsTrigger value="promotions">{t('catalogCurrent.promotions')}</TabsTrigger>
          <TabsTrigger value="people">{t('catalogCurrent.people')}</TabsTrigger>
          <TabsTrigger value="rules">{t('catalogCurrent.clinicalRules')}</TabsTrigger>
        </TabsList>
        {guidanceDismissed ? null : <CatalogGuidance tab={activeTab} onAcknowledge={dismissGuidance} />}
        <TabsContent value="services">{canManageCatalog ? <ServicesSection data={data} accessToken={accessToken} run={run} saving={saving} onRequestDelete={(label, action) => setPendingDelete({ label, run: action })} /> : <ReadOnlyNotice title={t('catalogCurrent.services')} description={t('catalogCurrent.servicesDescription')} items={data.services.map((service) => `${service.title} · ${Number(service.price).toFixed(2)} ${data.profile?.currency ?? ''}`)} />}</TabsContent>
        <TabsContent value="promotions">{canManageCatalog ? <PromotionsSection data={data} accessToken={accessToken} run={run} saving={saving} /> : <ReadOnlyNotice title={t('catalogCurrent.promotions')} description={t('catalogCurrent.promotionsDescription')} items={data.promotions.map((promotion) => promotion.title)} />}</TabsContent>
        <TabsContent value="people">{canManageCatalog ? <PeopleSection data={data} accessToken={accessToken} run={run} saving={saving} /> : <ReadOnlyNotice title={t('catalogCurrent.people')} description={t('catalogCurrent.peopleDescription')} items={data.people.filter((person) => person.person_type === 'doctor').map((person) => person.display_name)} />}</TabsContent>
        <TabsContent value="rules">{canManageCatalog ? <ClinicalRulesSection data={data} accessToken={accessToken} run={run} saving={saving} onRequestDelete={(label, action) => setPendingDelete({ label, run: action })} /> : <ReadOnlyNotice title={t('catalogCurrent.clinicalRules')} description={t('catalogCurrent.clinicalRulesDescription')} items={data.clinicalRules.map((rule) => rule.rule_text ?? JSON.stringify(rule.rule_data))} />}</TabsContent>
      </Tabs>
    </div>
  );
}
