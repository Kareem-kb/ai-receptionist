import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getFormattingLocale } from '@/i18n';
import {
  Boxes,
  History as HistoryIcon,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { Skeleton } from '@/shared/ui/skeleton';
import { Label } from '@/shared/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table';
import { Textarea } from '@/shared/ui/textarea';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';
import {
  clinicDateTimeInputValue,
  clinicDateTimeToIso,
  clinicTimeZone,
  formatClinicDateTime,
  normalizeDoctorLanguageList,
} from '@/features/dashboard/catalog/catalog-form.utils';
import type {
  CatalogDashboardData,
  CatalogChangeEvent,
  CatalogDepartment,
  CatalogDoctorProfile,
  CatalogGuidanceCard,
  CatalogOffer,
  CatalogOfferDisplayStatus,
  CatalogPriceVersion,
  CatalogService,
  CatalogVariant,
  PackageComponent,
  PriceType,
} from '@/features/dashboard/catalog/catalog.types';

interface CatalogPageProps {
  data: CatalogDashboardData | null;
  loading: boolean;
  error: boolean;
  accessToken: string;
  onReload: () => Promise<void>;
}

const categories = [
  'consultation',
  'laboratory',
  'imaging',
  'diagnostic',
  'nursing',
  'procedure',
  'physiotherapy',
  'dental',
  'aesthetic',
  'device',
  'medication_administration',
  'package',
  'administrative',
];
const editableServiceStatuses = ['draft', 'active', 'inactive'];
const safetyLevels = ['routine', 'clinician_directed', 'urgent', 'emergency'];
const priceTypes = ['fixed', 'range', 'starting_at', 'included', 'quote_required'];
const offerStatuses = ['draft', 'active', 'inactive', 'expired'];
const discountTypes = ['percentage', 'fixed_amount', 'fixed_price', 'informational'];
const emptySelectValue = '__none__';
const fallbackDepartments: CatalogDepartment[] = [
  ['Dental Clinic', 'عيادة الأسنان'],
  ['Dermatology & Aesthetics', 'الجلدية والتجميل'],
  ['Family Medicine & General Practice', 'طب الأسرة والممارسة العامة'],
  ['Imaging', 'الأشعة والتصوير'],
  ['Laboratory', 'المختبر'],
  ['Obstetrics & Gynecology (OB/GYN)', 'النساء والولادة'],
  ['Orthopedics & Physiotherapy', 'العظام والعلاج الطبيعي'],
  ['Pediatrics', 'طب الأطفال'],
  ['Reception', 'الاستقبال'],
  ['Treatment Room', 'غرفة العلاج'],
].map(([nameEn, nameAr]) => ({
  id: `fallback:${nameEn}`,
  nameEn,
  nameAr,
  createdAt: '',
  updatedAt: '',
}));
const clinicDateParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: clinicTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return { year: Number(part('year')), month: Number(part('month')), day: Number(part('day')) };
};
const dateInputValue = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const today = () => {
  const date = clinicDateParts();
  return dateInputValue(date.year, date.month, date.day);
};
const nextReviewDate = () => {
  const date = clinicDateParts();
  const nextYear = date.year + 1;
  const lastDay = new Date(Date.UTC(nextYear, date.month, 0)).getUTCDate();
  return dateInputValue(nextYear, date.month, Math.min(date.day, lastDay));
};
const splitList = (value: FormDataEntryValue | null) =>
  String(value ?? '')
    .split(/[;,،؛\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
const joinList = (items: string[] | undefined, language: 'ar' | 'en') =>
  items?.join(language === 'ar' ? '، ' : ', ') ?? '';
const nullableNumber = (value: FormDataEntryValue | null) =>
  value === null || String(value).trim() === '' ? null : Number(value);
const nullableSelect = (value: FormDataEntryValue | null) => {
  const normalized = String(value ?? '').trim();
  return !normalized || normalized === emptySelectValue ? null : normalized;
};
const nullableBooleanSelect = (value: FormDataEntryValue | null): boolean | null => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
};
const departmentDisplayName = (
  departments: CatalogDepartment[],
  value: string | null | undefined,
  language: 'ar' | 'en'
) => {
  if (!value) return '';
  const department = departments.find((item) => item.nameEn === value);
  return department ? (language === 'ar' ? department.nameAr : department.nameEn) : value;
};

const formatDateOnly = (value: string, language: 'ar' | 'en') => {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat(getFormattingLocale(language), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
};

const formatCatalogPrice = (price: CatalogPriceVersion, language: 'ar' | 'en') => {
  if (price.priceType === 'included' || price.priceType === 'quote_required') {
    return null;
  }
  const amount = (value: number | null) =>
    value === null
      ? ''
      : new Intl.NumberFormat(getFormattingLocale(language), {
          style: 'currency',
          currency: price.currency,
          currencyDisplay: 'code',
        }).format(value);
  if (price.priceType === 'range') {
    return `${amount(price.amountMin)} – ${amount(price.amountMax)}`;
  }
  return amount(price.amountMin);
};

const formatOfferDiscountValue = (
  offer: CatalogOffer,
  language: 'ar' | 'en'
) => {
  if (offer.discountValue === null) return null;
  const value = new Intl.NumberFormat(getFormattingLocale(language), {
    maximumFractionDigits: 2,
  }).format(offer.discountValue);
  if (offer.discountType === 'percentage') return `${value}%`;
  if (offer.discountType === 'fixed_amount' || offer.discountType === 'fixed_price') {
    return `SAR ${value}`;
  }
  return value;
};

const offerDisplayStatus = (
  offer: CatalogOffer,
  now = Date.now()
): CatalogOfferDisplayStatus => {
  if (offer.effectiveState) return offer.effectiveState;
  if (offer.status !== 'active') return offer.status;

  const startsAt = Date.parse(offer.startsAt);
  if (Number.isFinite(startsAt) && startsAt > now) return 'scheduled';

  const endsAt = offer.endsAt ? Date.parse(offer.endsAt) : null;
  if (endsAt !== null && Number.isFinite(endsAt) && endsAt < now) return 'expired';

  return offer.isEffective ? 'effective' : 'ineffective';
};

const snapshotBelongsToService = (snapshot: Record<string, unknown> | null, serviceId: string) => {
  if (!snapshot) return false;
  return ['id', 'service_id', 'serviceId', 'package_service_id', 'packageServiceId'].some(
    (key) => snapshot[key] === serviceId
  );
};

const changeBelongsToService = (change: CatalogChangeEvent, service: CatalogService) =>
  change.entityId === service.id ||
  change.entityCode === service.code ||
  change.entityCode.startsWith(`${service.code}/`) ||
  snapshotBelongsToService(change.beforeData, service.id) ||
  snapshotBelongsToService(change.afterData, service.id);

function StateBadge({ value }: { value: string }) {
  const { t } = useTranslation();
  const variant = ['active', 'approved', 'effective'].includes(value)
    ? 'default'
    : ['draft', 'inactive', 'scheduled'].includes(value)
      ? 'secondary'
      : 'outline';
  return (
    <Badge variant={variant}>
      {t(`catalog.statusLabels.${value}`, {
        defaultValue: value.replaceAll('_', ' '),
      })}
    </Badge>
  );
}

function FormField({
  label,
  name,
  children,
}: {
  label: string;
  name: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      {children}
    </div>
  );
}

interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

function SelectField({
  label,
  name,
  defaultValue,
  value,
  options,
  placeholder,
  onValueChange,
}: {
  label: string;
  name: string;
  defaultValue?: string | null;
  value?: string | null;
  options: SelectOption[];
  placeholder?: string;
  onValueChange?: (value: string | null) => void;
}) {
  return (
    <FormField label={label} name={name}>
      <Select
        name={name}
        {...(value === undefined ? { defaultValue: defaultValue || null } : { value })}
        items={options}
        onValueChange={onValueChange}
      >
        <SelectTrigger id={name} className="w-full">
          <SelectValue className="text-start" placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
}

function DepartmentField({
  name = 'department',
  label,
  defaultValue,
  departments,
  language,
  allowEmpty = false,
}: {
  name?: string;
  label: string;
  defaultValue?: string | null;
  departments: CatalogDepartment[];
  language: 'ar' | 'en';
  allowEmpty?: boolean;
}) {
  const { t } = useTranslation();
  const options = departments.map((department) => ({
    value: department.nameEn,
    label: language === 'ar' ? department.nameAr : department.nameEn,
  }));
  if (allowEmpty)
    options.unshift({
      value: emptySelectValue,
      label: t('catalog.noSpecificDepartment'),
    });
  return (
    <SelectField
      label={label}
      name={name}
      defaultValue={defaultValue || (allowEmpty ? emptySelectValue : null)}
      options={options}
    />
  );
}

function TextAreaField({
  label,
  name,
  defaultValue = '',
  rows = 3,
  dir,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  rows?: number;
  dir?: 'ltr' | 'rtl' | 'auto';
}) {
  const { t } = useTranslation();
  const hint = t(`catalog.textAreaGuidance.${name}.hint`);
  const example = t(`catalog.textAreaGuidance.${name}.example`);
  return (
    <FormField label={label} name={name}>
      <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      <Textarea
        id={name}
        name={name}
        defaultValue={defaultValue}
        rows={rows}
        placeholder={example}
        dir={dir ?? (name.endsWith('Ar') ? 'rtl' : undefined)}
      />
    </FormField>
  );
}

function ServiceDialog({
  open,
  service,
  departments,
  saving,
  error,
  onClose,
  onSave,
}: {
  open: boolean;
  service: CatalogService | null;
  departments: CatalogDepartment[];
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown, id?: string) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const details = {
      nphiesCode: String(form.get('nphiesCode') ?? '').trim() || null,
      loincCode: String(form.get('loincCode') ?? '').trim() || null,
      nameEn: String(form.get('nameEn') ?? ''),
      nameAr: String(form.get('nameAr') ?? ''),
      descriptionEn: String(form.get('descriptionEn') ?? ''),
      descriptionAr: String(form.get('descriptionAr') ?? ''),
      category: String(form.get('category') ?? ''),
      department: String(form.get('department') ?? '').trim() || null,
      unit: String(form.get('unit') ?? ''),
      adultApplicable: form.has('adultApplicable'),
      pediatricApplicable: form.has('pediatricApplicable'),
      minAgeYears: nullableNumber(form.get('minAgeYears')),
      maxAgeYears: nullableNumber(form.get('maxAgeYears')),
      assessmentRequired: form.has('assessmentRequired'),
      prescriptionRequired: form.has('prescriptionRequired'),
      physicianOrderRequired: form.has('physicianOrderRequired'),
      safetyLevel: String(form.get('safetyLevel') ?? ''),
      safetyNotesEn: String(form.get('safetyNotesEn') ?? ''),
      safetyNotesAr: String(form.get('safetyNotesAr') ?? ''),
      searchAliasesEn: splitList(form.get('searchAliasesEn')),
      searchAliasesAr: splitList(form.get('searchAliasesAr')),
      status: String(form.get('status') ?? ''),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    };
    await onSave(
      service ? details : { code: String(form.get('code') ?? ''), service: details },
      service?.id
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{service ? t('catalog.editService') : t('catalog.addService')}</DialogTitle>
          <DialogDescription>{t('catalog.serviceEditorDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-2">
            {!service ? (
              <FormField label={t('catalog.code')} name="code">
                <Input id="code" name="code" required placeholder="LAB.TEST.CODE" />
              </FormField>
            ) : null}
            <FormField label="NPHIES" name="nphiesCode">
              <Input id="nphiesCode" name="nphiesCode" defaultValue={service?.nphiesCode ?? ''} />
            </FormField>
            <FormField label="LOINC" name="loincCode">
              <Input id="loincCode" name="loincCode" defaultValue={service?.loincCode ?? ''} />
            </FormField>
            <FormField label={t('catalog.nameEn')} name="nameEn">
              <Input id="nameEn" name="nameEn" required defaultValue={service?.nameEn ?? ''} />
            </FormField>
            <FormField label={t('catalog.nameAr')} name="nameAr">
              <Input
                id="nameAr"
                name="nameAr"
                required
                dir="rtl"
                defaultValue={service?.nameAr ?? ''}
              />
            </FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.descriptionEn')}
              name="descriptionEn"
              defaultValue={service?.descriptionEn}
            />
            <TextAreaField
              label={t('catalog.descriptionAr')}
              name="descriptionAr"
              defaultValue={service?.descriptionAr}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.searchAliasesEn')}
              name="searchAliasesEn"
              defaultValue={joinList(service?.searchAliasesEn, 'en')}
            />
            <TextAreaField
              label={t('catalog.searchAliasesAr')}
              name="searchAliasesAr"
              defaultValue={joinList(service?.searchAliasesAr, 'ar')}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <SelectField
              label={t('catalog.category')}
              name="category"
              defaultValue={service?.category ?? 'consultation'}
              options={categories.map((value) => ({
                value,
                label: t(`catalog.categoryLabels.${value}`),
              }))}
            />
            <DepartmentField
              label={t('catalog.department')}
              defaultValue={service?.department}
              departments={departments}
              language={language}
            />
            <FormField label={t('catalog.unit')} name="unit">
              <Input id="unit" name="unit" required defaultValue={service?.unit ?? 'service'} />
            </FormField>
            <SelectField
              label={t('catalog.status')}
              name="status"
              defaultValue={service?.status ?? 'draft'}
              options={(service
                ? editableServiceStatuses
                : editableServiceStatuses.filter((value) => value !== 'active')
              ).map((value) => ({
                value,
                label: t(`catalog.statusLabels.${value}`),
              }))}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <FormField label={t('catalog.minimumAge')} name="minAgeYears">
              <Input
                id="minAgeYears"
                name="minAgeYears"
                type="number"
                step="0.01"
                min="0"
                defaultValue={service?.minAgeYears ?? ''}
              />
            </FormField>
            <FormField label={t('catalog.maximumAge')} name="maxAgeYears">
              <Input
                id="maxAgeYears"
                name="maxAgeYears"
                type="number"
                step="0.01"
                min="0"
                defaultValue={service?.maxAgeYears ?? ''}
              />
            </FormField>
            <SelectField
              label={t('catalog.safetyLevel')}
              name="safetyLevel"
              defaultValue={service?.safetyLevel ?? 'routine'}
              options={safetyLevels.map((value) => ({
                value,
                label: t(`catalog.serviceSafetyLevels.${value}`),
              }))}
            />
            <FormField label={t('catalog.reviewDate')} name="reviewDate">
              <Input
                id="reviewDate"
                name="reviewDate"
                type="date"
                defaultValue={service?.reviewDate ?? nextReviewDate()}
              />
            </FormField>
          </div>
          <fieldset className="grid gap-3 rounded-lg border p-3 text-sm">
            <legend className="px-1 font-medium">{t('catalog.eligibilityAndRequirements')}</legend>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t('catalog.eligibilityAndRequirementsHelp')}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-3">
              {[
                ['adultApplicable', t('catalog.adults'), service?.adultApplicable ?? true],
                [
                  'pediatricApplicable',
                  t('catalog.children'),
                  service?.pediatricApplicable ?? false,
                ],
                [
                  'assessmentRequired',
                  t('catalog.assessmentRequired'),
                  service?.assessmentRequired ?? false,
                ],
                [
                  'prescriptionRequired',
                  t('catalog.prescriptionRequired'),
                  service?.prescriptionRequired ?? false,
                ],
                [
                  'physicianOrderRequired',
                  t('catalog.orderRequired'),
                  service?.physicianOrderRequired ?? false,
                ],
              ].map(([name, label, checked]) => (
                <label key={String(name)} className="flex items-center gap-2">
                  <input name={String(name)} type="checkbox" defaultChecked={Boolean(checked)} />
                  {String(label)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.safetyNotesEn')}
              name="safetyNotesEn"
              defaultValue={service?.safetyNotesEn}
            />
            <TextAreaField
              label={t('catalog.safetyNotesAr')}
              name="safetyNotesAr"
              defaultValue={service?.safetyNotesAr}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : (
                t('catalog.save')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VariantDialog({
  service,
  variant,
  doctors,
  departments,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  service: CatalogService | null;
  variant: CatalogVariant | null;
  doctors: CatalogDoctorProfile[];
  departments: CatalogDepartment[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const defaultScopeType =
    variant?.scopeType && variant.scopeType !== 'service' ? variant.scopeType : 'age';
  const [scopeType, setScopeType] = useState<'doctor' | 'department' | 'rank' | 'age'>(
    defaultScopeType
  );
  useEffect(() => setScopeType(defaultScopeType), [defaultScopeType, open]);
  if (!service) return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onSave({
      code: String(form.get('code') ?? ''),
      scopeType,
      doctorId: scopeType === 'doctor' ? nullableSelect(form.get('doctorId')) : null,
      department: scopeType === 'department' ? nullableSelect(form.get('department')) : null,
      doctorRank: scopeType === 'rank' ? String(form.get('doctorRank') ?? '').trim() || null : null,
      adultApplicable: nullableBooleanSelect(form.get('adultApplicable')),
      pediatricApplicable: nullableBooleanSelect(form.get('pediatricApplicable')),
      minAgeYears: nullableNumber(form.get('minAgeYears')),
      maxAgeYears: nullableNumber(form.get('maxAgeYears')),
      nameEn: String(form.get('nameEn') ?? '').trim() || null,
      nameAr: String(form.get('nameAr') ?? '').trim() || null,
      status: String(form.get('status') ?? 'active'),
    });
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {variant ? t('catalog.editVariant') : t('catalog.addVariant')}
          </DialogTitle>
          <DialogDescription>
            {language === 'ar' ? service.nameAr : service.nameEn}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-3">
            <FormField label={t('catalog.code')} name="code">
              <Input
                id="code"
                name="code"
                required
                readOnly={variant !== null}
                aria-readonly={variant !== null}
                defaultValue={variant?.code ?? ''}
              />
            </FormField>
            <FormField label={t('catalog.nameEn')} name="nameEn">
              <Input id="nameEn" name="nameEn" defaultValue={variant?.nameEn ?? ''} />
            </FormField>
            <FormField label={t('catalog.nameAr')} name="nameAr">
              <Input id="nameAr" name="nameAr" dir="rtl" defaultValue={variant?.nameAr ?? ''} />
            </FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField
              label={t('catalog.variantScope')}
              name="scopeType"
              defaultValue={scopeType}
              value={scopeType}
              onValueChange={(value) => {
                if (
                  value === 'doctor' ||
                  value === 'department' ||
                  value === 'rank' ||
                  value === 'age'
                )
                  setScopeType(value);
              }}
              options={['doctor', 'department', 'rank', 'age'].map((value) => ({
                value,
                label: t(`catalog.variantScopeLabels.${value}`),
              }))}
            />
            <SelectField
              label={t('catalog.status')}
              name="status"
              defaultValue={variant?.status ?? 'active'}
              options={['active', 'inactive', 'retired'].map((value) => ({
                value,
                label: t(`catalog.statusLabels.${value}`),
              }))}
            />
          </div>
          {scopeType === 'doctor' ? (
            <SelectField
              label={t('catalog.doctor')}
              name="doctorId"
              defaultValue={variant?.doctorId}
              options={doctors.map((doctor) => ({
                value: doctor.doctorId,
                label: language === 'ar' ? doctor.nameAr : doctor.name,
              }))}
            />
          ) : null}
          {scopeType === 'department' ? (
            <DepartmentField
              label={t('catalog.department')}
              departments={departments}
              language={language}
              defaultValue={variant?.department}
            />
          ) : null}
          {scopeType === 'rank' ? (
            <FormField label={t('catalog.doctorRank')} name="doctorRank">
              <Input
                id="doctorRank"
                name="doctorRank"
                required
                defaultValue={variant?.doctorRank ?? ''}
              />
            </FormField>
          ) : null}
          <fieldset className="grid gap-3 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">{t('catalog.variantAgeRules')}</legend>
            <div className="grid gap-4 md:grid-cols-2">
              <SelectField
                label={t('catalog.adults')}
                name="adultApplicable"
                defaultValue={
                  variant === null
                    ? 'true'
                    : variant.adultApplicable === null || variant.adultApplicable === undefined
                    ? emptySelectValue
                    : String(variant.adultApplicable)
                }
                options={[
                  { value: emptySelectValue, label: t('catalog.applicabilityLabels.any') },
                  { value: 'true', label: t('catalog.applicabilityLabels.yes') },
                  { value: 'false', label: t('catalog.applicabilityLabels.no') },
                ]}
              />
              <SelectField
                label={t('catalog.children')}
                name="pediatricApplicable"
                defaultValue={
                  variant === null
                    ? 'false'
                    : variant.pediatricApplicable === null ||
                        variant.pediatricApplicable === undefined
                    ? emptySelectValue
                    : String(variant.pediatricApplicable)
                }
                options={[
                  { value: emptySelectValue, label: t('catalog.applicabilityLabels.any') },
                  { value: 'true', label: t('catalog.applicabilityLabels.yes') },
                  { value: 'false', label: t('catalog.applicabilityLabels.no') },
                ]}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label={t('catalog.minimumAge')} name="minAgeYears">
                <Input
                  id="variantMinAgeYears"
                  name="minAgeYears"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={variant?.minAgeYears ?? ''}
                />
              </FormField>
              <FormField label={t('catalog.maximumAge')} name="maxAgeYears">
                <Input
                  id="variantMaxAgeYears"
                  name="maxAgeYears"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={variant?.maxAgeYears ?? ''}
                />
              </FormField>
            </div>
          </fieldset>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? t('catalog.saving') : t('catalog.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PriceDialog({
  service,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  service: CatalogService | null;
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [priceType, setPriceType] = useState<PriceType>('fixed');
  useEffect(() => setPriceType('fixed'), [open, service?.id]);
  if (!service) return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const enteredMinimum = nullableNumber(form.get('amountMin'));
    const enteredMaximum = nullableNumber(form.get('amountMax'));
    const amountMin =
      priceType === 'included' || priceType === 'quote_required' ? null : enteredMinimum;
    const amountMax =
      priceType === 'fixed'
        ? enteredMinimum
        : priceType === 'range'
          ? enteredMaximum
          : null;
    await onSave({
      variantId: nullableSelect(form.get('variantId')),
      priceType,
      amountMin,
      amountMax,
      insuranceNoteEn: String(form.get('insuranceNoteEn') ?? ''),
      insuranceNoteAr: String(form.get('insuranceNoteAr') ?? ''),
      inclusionsEn: splitList(form.get('inclusionsEn')),
      inclusionsAr: splitList(form.get('inclusionsAr')),
      exclusionsEn: splitList(form.get('exclusionsEn')),
      exclusionsAr: splitList(form.get('exclusionsAr')),
      requiredConsumablesEn: splitList(form.get('requiredConsumablesEn')),
      requiredConsumablesAr: splitList(form.get('requiredConsumablesAr')),
      effectiveFrom: String(form.get('effectiveFrom') ?? ''),
      effectiveTo: String(form.get('effectiveTo') ?? '') || null,
      approvalStatus: String(form.get('approvalStatus') ?? 'draft'),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('catalog.newPriceVersion')}</DialogTitle>
          <DialogDescription>{t('catalog.priceImmutableDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField
              label={t('catalog.variant')}
              name="variantId"
              defaultValue={emptySelectValue}
              options={[
                { value: emptySelectValue, label: t('catalog.baseService') },
                ...service.variants
                  .filter((variant) => variant.status === 'active')
                  .map((variant) => ({
                    value: variant.id,
                    label: variant.nameEn ?? variant.code,
                  })),
              ]}
            />
            <SelectField
              label={t('catalog.priceType')}
              name="priceType"
              defaultValue={priceType}
              value={priceType}
              onValueChange={(value) => {
                if (
                  value === 'fixed' ||
                  value === 'range' ||
                  value === 'starting_at' ||
                  value === 'included' ||
                  value === 'quote_required'
                ) {
                  setPriceType(value);
                }
              }}
              options={priceTypes.map((value) => ({
                value,
                label: t(`catalog.priceTypeLabels.${value}`),
              }))}
            />
            <SelectField
              label={t('catalog.approvalStatus')}
              name="approvalStatus"
              defaultValue="draft"
              options={['draft', 'approved'].map((value) => ({
                value,
                label: t(`catalog.statusLabels.${value}`),
              }))}
            />
            {priceType === 'fixed' || priceType === 'starting_at' ? (
              <FormField
                label={
                  priceType === 'fixed'
                    ? t('catalog.fixedAmount')
                    : t('catalog.startingAmount')
                }
                name="amountMin"
              >
                <Input
                  id="amountMin"
                  name="amountMin"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                />
              </FormField>
            ) : null}
            {priceType === 'range' ? (
              <>
                <FormField label={t('catalog.amountMin')} name="amountMin">
                  <Input
                    id="amountMin"
                    name="amountMin"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                  />
                </FormField>
                <FormField label={t('catalog.amountMax')} name="amountMax">
                  <Input
                    id="amountMax"
                    name="amountMax"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                  />
                </FormField>
              </>
            ) : null}
            <FormField label={t('catalog.reviewDate')} name="reviewDate">
              <Input
                id="reviewDate"
                name="reviewDate"
                type="date"
                defaultValue={nextReviewDate()}
              />
            </FormField>
            <FormField label={t('catalog.effectiveFrom')} name="effectiveFrom">
              <Input
                id="effectiveFrom"
                name="effectiveFrom"
                type="date"
                required
                defaultValue={today()}
              />
            </FormField>
            <FormField label={t('catalog.effectiveTo')} name="effectiveTo">
              <Input id="effectiveTo" name="effectiveTo" type="date" />
            </FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField label={t('catalog.insuranceEn')} name="insuranceNoteEn" />
            <TextAreaField label={t('catalog.insuranceAr')} name="insuranceNoteAr" />
          </div>
          <p className="text-xs text-muted-foreground">{t('catalog.listSeparatorHelp')}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField label={t('catalog.inclusionsEn')} name="inclusionsEn" />
            <TextAreaField label={t('catalog.inclusionsAr')} name="inclusionsAr" />
            <TextAreaField label={t('catalog.exclusionsEn')} name="exclusionsEn" />
            <TextAreaField label={t('catalog.exclusionsAr')} name="exclusionsAr" />
            <TextAreaField label={t('catalog.consumablesEn')} name="requiredConsumablesEn" />
            <TextAreaField label={t('catalog.consumablesAr')} name="requiredConsumablesAr" />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : (
                t('catalog.createPrice')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OfferDialog({
  offer,
  services,
  departments,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  offer: CatalogOffer | null;
  services: CatalogService[];
  departments: CatalogDepartment[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown, id?: string) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [formError, setFormError] = useState<string | null>(null);
  const defaultTargetType: 'global' | 'service' | 'category' | 'department' = offer?.serviceId
    ? 'service'
    : offer?.category
      ? 'category'
      : offer?.department
        ? 'department'
        : 'global';
  const [targetType, setTargetType] = useState(defaultTargetType);
  const [discountType, setDiscountType] = useState<CatalogOffer['discountType']>(
    offer?.discountType ?? 'informational'
  );
  useEffect(() => {
    setFormError(null);
    setTargetType(defaultTargetType);
    setDiscountType(offer?.discountType ?? 'informational');
  }, [defaultTargetType, offer, open]);
  const offerEligibility = offer?.eligibility ?? {};
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const eligibility: Record<string, unknown> = {};
    const paymentType = nullableSelect(form.get('eligibilityPaymentType'));
    const insuranceRule = nullableSelect(form.get('eligibilityInsurance'));
    const minimumPrice = nullableNumber(form.get('eligibilityMinimumPrice'));
    if (paymentType) eligibility.payment_type = paymentType;
    if (insuranceRule) eligibility.insurance = insuranceRule === 'required';
    if (minimumPrice !== null) eligibility.minimum_price = minimumPrice;
    if (paymentType && insuranceRule === 'required') {
      setFormError(t('catalog.offerEligibilityConflict'));
      return;
    }
    const starts = String(form.get('startsAt') ?? '');
    const ends = String(form.get('endsAt') ?? '');
    const serviceId = targetType === 'service' ? nullableSelect(form.get('serviceId')) : null;
    const category = targetType === 'category' ? nullableSelect(form.get('category')) : null;
    const department =
      targetType === 'department' ? nullableSelect(form.get('department')) : null;
    const status = String(form.get('status') ?? 'draft') as CatalogOffer['status'];
    if (targetType !== 'global' && !serviceId && !category && !department) {
      setFormError(t('catalog.offerTargetRequired'));
      return;
    }
    if (
      status === 'active' &&
      serviceId &&
      services.find((service) => service.id === serviceId)?.status !== 'active'
    ) {
      setFormError(t('catalog.activeOfferRequiresActiveService'));
      return;
    }
    await onSave(
      {
        code: String(form.get('code') ?? ''),
        nameEn: String(form.get('nameEn') ?? ''),
        nameAr: String(form.get('nameAr') ?? ''),
        descriptionEn: String(form.get('descriptionEn') ?? ''),
        descriptionAr: String(form.get('descriptionAr') ?? ''),
        serviceId,
        category,
        department,
        discountType,
        discountValue:
          discountType === 'informational' ? null : nullableNumber(form.get('discountValue')),
        eligibility,
        startsAt: clinicDateTimeToIso(starts),
        endsAt: ends ? clinicDateTimeToIso(ends) : null,
        priority: Number(form.get('priority') ?? 100),
        status,
        reviewDate: String(form.get('reviewDate') ?? '') || null,
      },
      offer?.id
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{offer ? t('catalog.editOffer') : t('catalog.addOffer')}</DialogTitle>
          <DialogDescription>{t('catalog.offerDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.offerIdentityAndContent')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.offerIdentityAndContentDescription')}
            </p>
            <FormField label={t('catalog.code')} name="code">
              <Input
                id="code"
                name="code"
                required
                dir="ltr"
                readOnly={offer !== null}
                aria-readonly={offer !== null}
                defaultValue={offer?.code ?? ''}
              />
            </FormField>
            <div className="grid gap-4 md:grid-cols-2">
            <FormField label={t('catalog.nameEn')} name="nameEn">
              <Input
                id="nameEn"
                name="nameEn"
                required
                dir="ltr"
                defaultValue={offer?.nameEn ?? ''}
              />
            </FormField>
            <FormField label={t('catalog.nameAr')} name="nameAr">
              <Input
                id="nameAr"
                name="nameAr"
                required
                dir="rtl"
                defaultValue={offer?.nameAr ?? ''}
              />
            </FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.descriptionEn')}
              name="descriptionEn"
              dir="ltr"
              defaultValue={offer?.descriptionEn}
            />
            <TextAreaField
              label={t('catalog.descriptionAr')}
              name="descriptionAr"
              dir="rtl"
              defaultValue={offer?.descriptionAr}
            />
          </div>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.offerTargetAndDiscount')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.offerTargetAndDiscountDescription')}
            </p>
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField
              label={t('catalog.offerTarget')}
              name="targetType"
              value={targetType}
              onValueChange={(value) => {
                if (
                  value === 'global' ||
                  value === 'service' ||
                  value === 'category' ||
                  value === 'department'
                ) {
                  setTargetType(value);
                }
              }}
              options={['global', 'service', 'category', 'department'].map((value) => ({
                value,
                label: t(`catalog.offerTargetLabels.${value}`),
              }))}
            />
            {targetType === 'service' ? (
              <SelectField
                label={t('catalog.service')}
                name="serviceId"
                defaultValue={offer?.serviceId ?? null}
                options={services.map((service) => {
                  const name = language === 'ar' ? service.nameAr : service.nameEn;
                  return {
                    value: service.id,
                    label:
                      service.status === 'active'
                        ? name
                        : `${name} — ${t(`catalog.statusLabels.${service.status}`)}`,
                    disabled: service.status === 'inactive' || service.status === 'retired',
                  };
                })}
              />
            ) : null}
            {targetType === 'category' ? (
              <SelectField
                label={t('catalog.category')}
                name="category"
                defaultValue={offer?.category ?? null}
                options={categories.map((value) => ({
                  value,
                  label: t(`catalog.categoryLabels.${value}`),
                }))}
              />
            ) : null}
            {targetType === 'department' ? (
              <DepartmentField
                label={t('catalog.department')}
                defaultValue={offer?.department}
                departments={departments}
                language={language}
              />
            ) : null}
            <SelectField
              label={t('catalog.discountType')}
              name="discountType"
              value={discountType}
              onValueChange={(value) => {
                if (
                  value === 'percentage' ||
                  value === 'fixed_amount' ||
                  value === 'fixed_price' ||
                  value === 'informational'
                ) {
                  setDiscountType(value);
                }
              }}
              options={discountTypes.map((value) => ({
                value,
                label: t(`catalog.discountTypeLabels.${value}`),
              }))}
            />
            {discountType !== 'informational' ? (
              <FormField label={t('catalog.discountValue')} name="discountValue">
                <Input
                  id="discountValue"
                  name="discountValue"
                  type="number"
                  min={discountType === 'percentage' ? '0.01' : '0'}
                  max={discountType === 'percentage' ? '100' : undefined}
                  step="0.01"
                  required
                  defaultValue={offer?.discountValue ?? ''}
                />
              </FormField>
            ) : null}
          </div>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.offerScheduleAndStatus')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.offerScheduleAndStatusDescription')}
            </p>
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField
              label={t('catalog.status')}
              name="status"
              defaultValue={offer?.status ?? 'draft'}
              options={offerStatuses.map((value) => ({
                value,
                label: t(`catalog.statusLabels.${value}`),
              }))}
            />
            <FormField label={t('catalog.priority')} name="priority">
              <Input
                id="priority"
                name="priority"
                type="number"
                min="0"
                defaultValue={offer?.priority ?? 100}
              />
            </FormField>
            <FormField label={t('catalog.reviewDate')} name="reviewDate">
              <Input
                id="reviewDate"
                name="reviewDate"
                type="date"
                defaultValue={offer?.reviewDate ?? nextReviewDate()}
              />
            </FormField>
            <FormField label={t('catalog.startsAtClinic')} name="startsAt">
              <Input
                id="startsAt"
                name="startsAt"
                type="datetime-local"
                required
                defaultValue={clinicDateTimeInputValue(
                  offer?.startsAt ?? new Date().toISOString()
                )}
              />
            </FormField>
            <FormField label={t('catalog.endsAtClinic')} name="endsAt">
              <Input
                id="endsAt"
                name="endsAt"
                type="datetime-local"
                defaultValue={clinicDateTimeInputValue(offer?.endsAt)}
              />
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">{t('catalog.clinicTimeZoneHelp')}</p>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.offerEligibility')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.offerEligibilityDescription')}
            </p>
            <div className="grid gap-4 md:grid-cols-3">
            <SelectField
              label={t('catalog.offerPaymentType')}
              name="eligibilityPaymentType"
              defaultValue={
                typeof offerEligibility.payment_type === 'string'
                  ? offerEligibility.payment_type
                  : emptySelectValue
              }
              options={[
                { value: emptySelectValue, label: t('catalog.noRestriction') },
                { value: 'cash', label: t('catalog.paymentTypeLabels.cash') },
                { value: 'self_pay', label: t('catalog.paymentTypeLabels.self_pay') },
              ]}
            />
            <SelectField
              label={t('catalog.offerInsuranceRule')}
              name="eligibilityInsurance"
              defaultValue={
                offerEligibility.insurance === true
                  ? 'required'
                  : offerEligibility.insurance === false
                    ? 'excluded'
                    : emptySelectValue
              }
              options={[
                { value: emptySelectValue, label: t('catalog.noRestriction') },
                { value: 'required', label: t('catalog.insuranceRuleLabels.required') },
                { value: 'excluded', label: t('catalog.insuranceRuleLabels.excluded') },
              ]}
            />
            <FormField label={t('catalog.offerMinimumPrice')} name="eligibilityMinimumPrice">
              <Input
                id="eligibilityMinimumPrice"
                name="eligibilityMinimumPrice"
                type="number"
                min="0"
                step="0.01"
                defaultValue={
                  typeof offerEligibility.minimum_price === 'number'
                    ? offerEligibility.minimum_price
                    : ''
                }
              />
            </FormField>
            </div>
          </fieldset>
          {error || formError ? (
            <p role="alert" className="text-sm text-destructive">
              {error ?? formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : (
                t('catalog.save')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DoctorDialog({
  profile,
  departments,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  profile: CatalogDoctorProfile | 'new' | null;
  departments: CatalogDepartment[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => setFormError(null), [profile, open]);
  if (!profile) return null;
  const isNew = profile === 'new';
  const existing = isNew ? null : profile;
  const existingPediatricGroup = existing?.ageGroups.find((value) =>
    /^pediatric(?:_|$)/.test(value)
  );
  const existingPediatricMinimum = existingPediatricGroup?.match(
    /^pediatric_(\d+(?:\.\d+)?)_plus$/
  )?.[1];
  const normalizedExistingLanguages = normalizeDoctorLanguageList(existing?.languages ?? []);
  const otherExistingLanguages = normalizedExistingLanguages.filter(
    (value) => value !== 'Arabic' && value !== 'English'
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const selectedAgeGroups = form.getAll('ageGroup').map(String);
    const pediatricMinimum = nullableNumber(form.get('pediatricMinimumAge'));
    const ageGroups = selectedAgeGroups
      .filter((value) => value !== 'pediatric')
      .concat(
        selectedAgeGroups.includes('pediatric')
          ? [
              pediatricMinimum === null
                ? 'pediatric'
                : `pediatric_${pediatricMinimum}_plus`,
            ]
          : []
      );
    if (!ageGroups.length) {
      setFormError(t('catalog.selectDoctorAgeGroup'));
      return;
    }
    const languages = normalizeDoctorLanguageList([
      ...form.getAll('knownLanguage').map(String),
      ...splitList(form.get('otherLanguages')),
    ]);
    if (!languages.length) {
      setFormError(t('catalog.selectDoctorLanguage'));
      return;
    }
    const directoryBody = {
      name: String(form.get('name') ?? ''),
      department: String(form.get('department') ?? ''),
      rank: String(form.get('rank') ?? ''),
      languages,
      clinicalFocus: String(form.get('clinicalFocus') ?? ''),
      scheduleSummary: String(form.get('scheduleSummary') ?? ''),
    };
    const profileBody = {
      nameAr: String(form.get('nameAr') ?? ''),
      biographyEn: String(form.get('biographyEn') ?? ''),
      biographyAr: String(form.get('biographyAr') ?? ''),
      expertiseEn: splitList(form.get('expertiseEn')),
      expertiseAr: splitList(form.get('expertiseAr')),
      symptomKeywordsEn: splitList(form.get('symptomKeywordsEn')),
      symptomKeywordsAr: splitList(form.get('symptomKeywordsAr')),
      ageGroups,
      status: String(form.get('status') ?? 'active'),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    };
    await onSave(
      isNew
        ? {
            ...directoryBody,
            profile: profileBody,
          }
        : { ...directoryBody, ...profileBody }
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {isNew ? t('catalog.addDoctor') : t('catalog.editDoctorProfile')}
          </DialogTitle>
          <DialogDescription>
            {isNew ? (
              t('catalog.doctorEditorDescription')
            ) : (
              <>
                <span dir="auto">{existing?.name}</span> —{' '}
                {departmentDisplayName(departments, existing?.department, language)}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.doctorBasicDetails')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.doctorBasicDetailsDescription')}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label={t('catalog.doctorName')} name="name">
                <Input
                  id="name"
                  name="name"
                  required
                  dir="ltr"
                  defaultValue={existing?.name ?? ''}
                />
              </FormField>
              <FormField label={t('catalog.nameAr')} name="nameAr">
                <Input
                  id="nameAr"
                  name="nameAr"
                  required
                  dir="rtl"
                  defaultValue={existing?.nameAr ?? ''}
                />
              </FormField>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <DepartmentField
                label={t('catalog.department')}
                departments={departments}
                language={language}
                defaultValue={existing?.department}
              />
              <FormField label={t('catalog.doctorRank')} name="rank">
                <Input
                  id="rank"
                  name="rank"
                  required
                  dir="ltr"
                  defaultValue={existing?.rank ?? ''}
                />
              </FormField>
              <SelectField
                label={t('catalog.status')}
                name="status"
                defaultValue={existing?.status ?? 'active'}
                options={['active', 'inactive'].map((value) => ({
                  value,
                  label: t(`catalog.statusLabels.${value}`),
                }))}
              />
            </div>
            <fieldset className="grid gap-3 rounded-lg border bg-muted/20 p-3">
              <legend className="px-1 text-sm font-medium">{t('catalog.languages')}</legend>
              <div className="flex flex-wrap gap-5 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    name="knownLanguage"
                    type="checkbox"
                    value="Arabic"
                    defaultChecked={normalizedExistingLanguages.includes('Arabic')}
                  />
                  {t('catalog.languageLabels.arabic')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    name="knownLanguage"
                    type="checkbox"
                    value="English"
                    defaultChecked={normalizedExistingLanguages.includes('English')}
                  />
                  {t('catalog.languageLabels.english')}
                </label>
              </div>
              <FormField label={t('catalog.otherLanguages')} name="otherLanguages">
                <Input
                  id="otherLanguages"
                  name="otherLanguages"
                  dir="auto"
                  placeholder={t('catalog.otherLanguagesExample')}
                  defaultValue={joinList(otherExistingLanguages, language)}
                />
                <p className="text-xs text-muted-foreground">
                  {t('catalog.listSeparatorHelp')}
                </p>
              </FormField>
            </fieldset>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.doctorRoutingDetails')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.doctorRoutingDetailsDescription')}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.clinicalFocus')}
              name="clinicalFocus"
              dir="ltr"
              defaultValue={existing?.clinicalFocus ?? ''}
            />
            <TextAreaField
              label={t('catalog.scheduleSummary')}
              name="scheduleSummary"
              dir="ltr"
              defaultValue={existing?.scheduleSummary ?? ''}
            />
            </div>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.doctorBilingualProfile')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('catalog.doctorBilingualProfileDescription')}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <TextAreaField
                label={t('catalog.biographyEn')}
                name="biographyEn"
                dir="ltr"
                defaultValue={existing?.biographyEn ?? ''}
              />
              <TextAreaField
                label={t('catalog.biographyAr')}
                name="biographyAr"
                dir="rtl"
                defaultValue={existing?.biographyAr ?? ''}
              />
              <TextAreaField
                label={t('catalog.expertiseEn')}
                name="expertiseEn"
                dir="ltr"
                defaultValue={joinList(existing?.expertiseEn, 'en')}
              />
              <TextAreaField
                label={t('catalog.expertiseAr')}
                name="expertiseAr"
                dir="rtl"
                defaultValue={joinList(existing?.expertiseAr, 'ar')}
              />
              <TextAreaField
                label={t('catalog.keywordsEn')}
                name="symptomKeywordsEn"
                dir="ltr"
                defaultValue={joinList(existing?.symptomKeywordsEn, 'en')}
              />
              <TextAreaField
                label={t('catalog.keywordsAr')}
                name="symptomKeywordsAr"
                dir="rtl"
                defaultValue={joinList(existing?.symptomKeywordsAr, 'ar')}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t('catalog.listSeparatorHelp')}</p>
          </fieldset>
          <fieldset className="grid gap-4 rounded-xl border p-4">
            <legend className="px-2 font-heading text-base font-semibold">
              {t('catalog.doctorEligibilityAndReview')}
            </legend>
            <div className="flex flex-wrap gap-5">
              {(['adult', 'pediatric', 'neonatal'] as const).map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    name="ageGroup"
                    type="checkbox"
                    value={value}
                    defaultChecked={
                      value === 'pediatric'
                        ? Boolean(existingPediatricGroup)
                        : existing?.ageGroups.includes(value) ?? false
                    }
                  />
                  {t(`catalog.ageGroupLabels.${value}`)}
                </label>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label={t('catalog.pediatricMinimumAge')} name="pediatricMinimumAge">
                <Input
                  id="pediatricMinimumAge"
                  name="pediatricMinimumAge"
                  type="number"
                  min="0"
                  max="18"
                  step="0.01"
                  defaultValue={existingPediatricMinimum ?? ''}
                />
              </FormField>
              <FormField label={t('catalog.reviewDate')} name="reviewDate">
                <Input
                  id="reviewDate"
                  name="reviewDate"
                  type="date"
                  defaultValue={existing?.reviewDate ?? nextReviewDate()}
                />
              </FormField>
            </div>
          </fieldset>
          {error || formError ? (
            <p role="alert" className="text-sm text-destructive">
              {error ?? formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : isNew ? (
                t('catalog.addDoctor')
              ) : (
                t('catalog.save')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GuidanceDialog({
  guidance,
  departments,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  guidance: CatalogGuidanceCard | 'new' | null;
  departments: CatalogDepartment[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  if (!guidance) return null;
  const isNew = guidance === 'new';
  const existing = isNew ? null : guidance;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onSave({
      topicEn: String(form.get('topicEn') ?? ''),
      topicAr: String(form.get('topicAr') ?? ''),
      symptomKeywordsEn: splitList(form.get('guidanceSymptomKeywordsEn')),
      symptomKeywordsAr: splitList(form.get('guidanceSymptomKeywordsAr')),
      redFlagsEn: splitList(form.get('redFlagsEn')),
      redFlagsAr: splitList(form.get('redFlagsAr')),
      comfortGuidanceEn: splitList(form.get('comfortGuidanceEn')),
      comfortGuidanceAr: splitList(form.get('comfortGuidanceAr')),
      recommendedDepartment: nullableSelect(form.get('recommendedDepartment')),
      safetyLevel: String(form.get('guidanceSafetyLevel') ?? 'routine'),
      escalationEn: String(form.get('escalationEn') ?? ''),
      escalationAr: String(form.get('escalationAr') ?? ''),
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{isNew ? t('catalog.addGuidance') : t('catalog.editGuidance')}</DialogTitle>
          <DialogDescription>{t('catalog.guidanceEditorDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label={t('catalog.guidanceTopicEn')} name="topicEn">
              <Input id="topicEn" name="topicEn" required defaultValue={existing?.topicEn ?? ''} />
            </FormField>
            <FormField label={t('catalog.guidanceTopicAr')} name="topicAr">
              <Input
                id="topicAr"
                name="topicAr"
                required
                dir="rtl"
                defaultValue={existing?.topicAr ?? ''}
              />
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">{t('catalog.listSeparatorHelp')}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.keywordsEn')}
              name="guidanceSymptomKeywordsEn"
              defaultValue={joinList(existing?.symptomKeywordsEn, 'en')}
            />
            <TextAreaField
              label={t('catalog.keywordsAr')}
              name="guidanceSymptomKeywordsAr"
              defaultValue={joinList(existing?.symptomKeywordsAr, 'ar')}
            />
            <TextAreaField
              label={t('catalog.redFlagsEn')}
              name="redFlagsEn"
              defaultValue={joinList(existing?.redFlagsEn, 'en')}
            />
            <TextAreaField
              label={t('catalog.redFlagsAr')}
              name="redFlagsAr"
              defaultValue={joinList(existing?.redFlagsAr, 'ar')}
            />
            <TextAreaField
              label={t('catalog.comfortGuidanceEn')}
              name="comfortGuidanceEn"
              defaultValue={joinList(existing?.comfortGuidanceEn, 'en')}
            />
            <TextAreaField
              label={t('catalog.comfortGuidanceAr')}
              name="comfortGuidanceAr"
              defaultValue={joinList(existing?.comfortGuidanceAr, 'ar')}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <DepartmentField
              name="recommendedDepartment"
              label={t('catalog.recommendedDepartment')}
              defaultValue={existing?.recommendedDepartment}
              departments={departments}
              language={language}
              allowEmpty
            />
            <SelectField
              label={t('catalog.safetyLevel')}
              name="guidanceSafetyLevel"
              defaultValue={existing?.safetyLevel ?? 'routine'}
              options={['routine', 'urgent', 'emergency'].map((value) => ({
                value,
                label: t(`catalog.guidanceSafetyLevels.${value}`),
              }))}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('catalog.guidanceSafetyHelp')}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('catalog.escalationEn')}
              name="escalationEn"
              defaultValue={existing?.escalationEn ?? ''}
            />
            <TextAreaField
              label={t('catalog.escalationAr')}
              name="escalationAr"
              defaultValue={existing?.escalationAr ?? ''}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('catalog.guidanceImmediateHelp')}</p>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : isNew ? (
                t('catalog.addGuidance')
              ) : (
                t('catalog.save')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DepartmentDialog({
  department,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  department: CatalogDepartment | 'new' | null;
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: { nameEn: string; nameAr: string }, id?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  if (!department) return null;
  const existing = department === 'new' ? null : department;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onSave(
      {
        nameEn: String(form.get('departmentNameEn') ?? ''),
        nameAr: String(form.get('departmentNameAr') ?? ''),
      },
      existing?.id
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing ? t('catalog.editDepartment') : t('catalog.addDepartment')}
          </DialogTitle>
          <DialogDescription>{t('catalog.departmentEditorDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <FormField label={t('catalog.departmentNameEn')} name="departmentNameEn">
            <Input
              id="departmentNameEn"
              name="departmentNameEn"
              required
              defaultValue={existing?.nameEn ?? ''}
            />
          </FormField>
          <FormField label={t('catalog.departmentNameAr')} name="departmentNameAr">
            <Input
              id="departmentNameAr"
              name="departmentNameAr"
              required
              dir="rtl"
              defaultValue={existing?.nameAr ?? ''}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  {t('catalog.saving')}
                </>
              ) : (
                t('catalog.save')
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PackageDialog({
  service,
  services,
  open,
  saving,
  error,
  onClose,
  onSave,
}: {
  service: CatalogService | null;
  services: CatalogService[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (
    components: Array<{
      serviceId: string;
      quantity: number;
      notesEn: string;
      notesAr: string;
    }>
  ) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [components, setComponents] = useState<PackageComponent[]>([]);
  useEffect(() => {
    setComponents(service?.packageComponents ?? []);
  }, [service]);
  if (!service) return null;
  const available = services.filter(
    (candidate) => candidate.id !== service.id && candidate.status === 'active'
  );
  const add = () => {
    const candidate = available.find(
      (item) => !components.some((component) => component.serviceId === item.id)
    );
    if (candidate)
      setComponents((current) => [
        ...current,
        {
          packageServiceId: service.id,
          serviceId: candidate.id,
          serviceCode: candidate.code,
          serviceNameEn: candidate.nameEn,
          serviceNameAr: candidate.nameAr,
          quantity: 1,
          notesEn: '',
          notesAr: '',
        },
      ]);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('catalog.packageComponents')}</DialogTitle>
          <DialogDescription>{service.nameEn}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {components.map((component, index) => (
            <div
              key={`${component.serviceId}-${index}`}
              className="grid gap-2 rounded-lg border p-3 md:grid-cols-[1fr_100px_auto]"
            >
              <Select
                value={component.serviceId}
                onValueChange={(value) => {
                  const selectedService = services.find((item) => item.id === value);
                  if (!selectedService) return;
                  setComponents((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index
                        ? {
                            ...item,
                            serviceId: selectedService.id,
                            serviceCode: selectedService.code,
                            serviceNameEn: selectedService.nameEn,
                            serviceNameAr: selectedService.nameAr,
                          }
                        : item
                    )
                  );
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {available.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {language === 'ar' ? item.nameAr : item.nameEn} — {item.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={component.quantity}
                onChange={(event) =>
                  setComponents((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, quantity: Number(event.target.value) } : item
                    )
                  )
                }
              />
              <Button
                variant="outline"
                type="button"
                onClick={() =>
                  setComponents((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                {t('catalog.remove')}
              </Button>
              <div className="grid gap-3 md:col-span-3 md:grid-cols-2">
                <FormField
                  label={t('catalog.componentNotesEn')}
                  name={`component-${index}-notes-en`}
                >
                  <Textarea
                    id={`component-${index}-notes-en`}
                    value={component.notesEn}
                    onChange={(event) =>
                      setComponents((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, notesEn: event.target.value } : item
                        )
                      )
                    }
                  />
                </FormField>
                <FormField
                  label={t('catalog.componentNotesAr')}
                  name={`component-${index}-notes-ar`}
                >
                  <Textarea
                    id={`component-${index}-notes-ar`}
                    dir="rtl"
                    value={component.notesAr}
                    onChange={(event) =>
                      setComponents((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, notesAr: event.target.value } : item
                        )
                      )
                    }
                  />
                </FormField>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" onClick={add}>
            <Plus />
            {t('catalog.addComponent')}
          </Button>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button
            disabled={saving}
            onClick={() =>
              void onSave(
                components.map((component) => ({
                  serviceId: component.serviceId,
                  quantity: component.quantity,
                  notesEn: component.notesEn,
                  notesAr: component.notesAr,
                }))
              )
            }
          >
            {saving ? t('catalog.saving') : t('catalog.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PriceHistory({
  service,
  language,
  canManage,
  saving,
  onStatusChange,
}: {
  service: CatalogService;
  language: 'ar' | 'en';
  canManage: boolean;
  saving: boolean;
  onStatusChange: (
    price: CatalogPriceVersion,
    approvalStatus: 'approved' | 'retired'
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 overflow-hidden rounded-lg border">
      <div className="border-b bg-muted/30 px-3 py-2">
        <p className="text-sm font-medium">{t('catalog.priceHistory')}</p>
        <p className="text-xs text-muted-foreground">{t('catalog.priceHistoryDescription')}</p>
      </div>
      {service.priceVersions.length ? (
        <div className="overflow-x-auto">
          <Table className="min-w-[1080px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t('catalog.version')}</TableHead>
                <TableHead>{t('catalog.variant')}</TableHead>
                <TableHead>{t('catalog.price')}</TableHead>
                <TableHead>{t('catalog.priceDetails')}</TableHead>
                <TableHead>{t('catalog.effective')}</TableHead>
                <TableHead>{t('catalog.status')}</TableHead>
                {canManage ? <TableHead>{t('catalog.actions')}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {service.priceVersions.map((price) => {
                const amount = formatCatalogPrice(price, language);
                const canChangeStatus = canManage && price.sourceKind === 'clinic';
                const details = [
                  {
                    label: t('catalog.insurance'),
                    value: language === 'ar' ? price.insuranceNoteAr : price.insuranceNoteEn,
                  },
                  {
                    label: t('catalog.inclusions'),
                    value: joinList(
                      language === 'ar' ? price.inclusionsAr : price.inclusionsEn,
                      language
                    ),
                  },
                  {
                    label: t('catalog.exclusions'),
                    value: joinList(
                      language === 'ar' ? price.exclusionsAr : price.exclusionsEn,
                      language
                    ),
                  },
                  {
                    label: t('catalog.consumables'),
                    value: joinList(
                      language === 'ar'
                        ? price.requiredConsumablesAr
                        : price.requiredConsumablesEn,
                      language
                    ),
                  },
                ];
                return (
                  <TableRow key={price.id}>
                    <TableCell>v{price.version}</TableCell>
                    <TableCell>
                      <span dir="auto">
                        {(language === 'ar' ? price.variantNameAr : price.variantNameEn) ??
                          price.variantCode ??
                          t('catalog.baseService')}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <span>
                          {price.priceType === 'starting_at'
                            ? `${t('catalog.priceTypeLabels.starting_at')} ${amount ?? ''}`
                            : (amount ?? t(`catalog.priceTypeLabels.${price.priceType}`))}
                        </span>
                        {price.sourceKind === 'benchmark' ? (
                          <Badge variant="outline">{t('catalog.benchmark')}</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-64 align-top">
                      <dl className="grid gap-1.5 text-xs">
                        {details.map((detail) => (
                          <div key={detail.label}>
                            <dt className="font-medium text-foreground">{detail.label}</dt>
                            <dd className="text-muted-foreground" dir="auto">
                              {detail.value || t('catalog.noneSpecified')}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </TableCell>
                    <TableCell>
                      {formatDateOnly(price.effectiveFrom, language)} —{' '}
                      {price.effectiveTo
                        ? formatDateOnly(price.effectiveTo, language)
                        : t('catalog.openEnded')}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <StateBadge value={price.approvalStatus} />
                        {price.isCurrent ? <Badge variant="outline">{t('catalog.current')}</Badge> : null}
                      </div>
                    </TableCell>
                    {canManage ? (
                      <TableCell>
                        {canChangeStatus && price.approvalStatus === 'draft' ? (
                          <Button
                            size="sm"
                            disabled={saving}
                            onClick={() => void onStatusChange(price, 'approved')}
                          >
                            {t('catalog.approve')}
                          </Button>
                        ) : canChangeStatus && price.approvalStatus === 'approved' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={saving}
                            onClick={() => void onStatusChange(price, 'retired')}
                          >
                            {t('catalog.retire')}
                          </Button>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="px-3 py-4 text-sm text-muted-foreground">{t('catalog.noPriceVersions')}</p>
      )}
    </div>
  );
}

export default function CatalogPage({
  data,
  loading,
  error,
  accessToken,
  onReload,
}: CatalogPageProps) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [serviceDialog, setServiceDialog] = useState<'new' | 'edit' | null>(null);
  const [variantDialog, setVariantDialog] = useState<{
    service: CatalogService;
    variant: CatalogVariant | null;
  } | null>(null);
  const [priceDialog, setPriceDialog] = useState(false);
  const [offerDialog, setOfferDialog] = useState<CatalogOffer | 'new' | null>(null);
  const [doctorDialog, setDoctorDialog] = useState<CatalogDoctorProfile | 'new' | null>(null);
  const [guidanceDialog, setGuidanceDialog] = useState<CatalogGuidanceCard | 'new' | null>(null);
  const [departmentDialog, setDepartmentDialog] = useState<CatalogDepartment | 'new' | null>(null);
  const [packageDialog, setPackageDialog] = useState(false);
  const [historyService, setHistoryService] = useState<CatalogService | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogService | null>(null);
  const [deleteDoctorTarget, setDeleteDoctorTarget] = useState<CatalogDoctorProfile | null>(null);
  const [deleteGuidanceTarget, setDeleteGuidanceTarget] = useState<CatalogGuidanceCard | null>(
    null
  );
  const [deleteDepartmentTarget, setDeleteDepartmentTarget] = useState<CatalogDepartment | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const filteredServices = useMemo(
    () =>
      data?.services.filter((service) => {
        const value = search.toLocaleLowerCase();
        return (
          !value ||
          [
            service.code,
            service.nameEn,
            service.nameAr,
            service.department ?? '',
            service.category,
            ...service.searchAliasesEn,
            ...service.searchAliasesAr,
          ].some((item) => item.toLocaleLowerCase().includes(value))
        );
      }) ?? [],
    [data?.services, search]
  );
  const selected = data?.services.find((service) => service.id === selectedId) ?? null;
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const departments = useMemo(() => {
    const result = new Map<string, CatalogDepartment>();
    for (const department of fallbackDepartments) result.set(department.nameEn, department);
    for (const department of data?.departments ?? []) result.set(department.nameEn, department);
    const usedNames = [
      ...(data?.services.map((service) => service.department) ?? []),
      ...(data?.offers.map((offer) => offer.department) ?? []),
      ...(data?.doctorProfiles.map((profile) => profile.department) ?? []),
      ...(data?.careGuidance.map((guidance) => guidance.recommendedDepartment) ?? []),
    ];
    for (const name of usedNames) {
      if (name && !result.has(name))
        result.set(name, {
          id: `fallback:${name}`,
          nameEn: name,
          nameAr: name,
          createdAt: '',
          updatedAt: '',
        });
    }
    return [...result.values()].sort((a, b) =>
      language === 'ar'
        ? a.nameAr.localeCompare(b.nameAr, 'ar')
        : a.nameEn.localeCompare(b.nameEn, 'en')
    );
  }, [data, language]);
  const historyChanges = historyService
    ? (data?.recentChanges.filter((change) => changeBelongsToService(change, historyService)) ?? [])
    : [];

  const mutate = async (url: string, method: string, body?: unknown) => {
    setSaving(true);
    setMutationError(null);
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        issues?: Array<{ detail: string }>;
      } | null;
      const apiError = payload?.error;
      const localizedApiError = apiError?.startsWith('department_')
        ? t(`catalog.apiErrors.${apiError}`)
        : language === 'ar' && apiError && !/[\u0600-\u06ff]/u.test(apiError)
          ? undefined
          : apiError;
      const issueDetail = payload?.issues?.[0]?.detail;
      const localizedIssueDetail =
        language === 'ar' && issueDetail && !/[\u0600-\u06ff]/u.test(issueDetail)
          ? undefined
          : issueDetail;
      if (!response.ok)
        throw new Error(
          localizedIssueDetail ?? localizedApiError ?? t('catalog.saveFailed')
        );
      await onReload();
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t('catalog.saveFailed');
      setMutationError(message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5" aria-busy="true">
        <span className="sr-only" role="status">
          {t('common.loading')}
        </span>
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
        <Skeleton className="h-[520px] rounded-xl sm:col-span-2 xl:col-span-5" />
      </div>
    );
  if (!data)
    return (
      <ResourceErrorState
        title={t('catalog.unavailable')}
        description={t('catalog.unavailableDescription')}
        onRetry={() => void onReload()}
      />
    );

  const closeDialogs = () => {
    setServiceDialog(null);
    setVariantDialog(null);
    setPriceDialog(false);
    setOfferDialog(null);
    setDoctorDialog(null);
    setGuidanceDialog(null);
    setDepartmentDialog(null);
    setPackageDialog(false);
    setHistoryService(null);
    setDeleteTarget(null);
    setDeleteDoctorTarget(null);
    setDeleteGuidanceTarget(null);
    setDeleteDepartmentTarget(null);
    setMutationError(null);
  };
  const categoryLabel = (value: string) =>
    t(`catalog.categoryLabels.${value}`, {
      defaultValue: value.replaceAll('_', ' '),
    });
  const auditActionLabel = (value: string) =>
    t(`catalog.auditActions.${value}`, {
      defaultValue: value.replaceAll('_', ' '),
    });
  const summaryMetrics: Array<{ label: string; value: number }> = [
    { label: t('catalog.services'), value: data.summary.services },
    { label: t('catalog.activeServices'), value: data.summary.activeServices },
    {
      label: t('catalog.currentPrices'),
      value: data.summary.approvedCurrentPrices,
    },
    { label: t('catalog.activeOffers'), value: data.summary.activeOffers },
    { label: t('catalog.careGuidance'), value: data.careGuidance.length },
  ];

  return (
    <div className="grid gap-5">
      {error ? (
        <Card role="alert" className="border-amber-200 bg-amber-50/50">
          <CardContent className="text-sm text-amber-900">{t('catalog.refreshFailed')}</CardContent>
        </Card>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {summaryMetrics.map(({ label, value }) => (
          <Card key={label}>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="mt-1 text-3xl font-semibold">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      {data.summary.validationIssues.length ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-base text-destructive">
              {t('catalog.validationIssues')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.summary.validationIssues.map((issue) => (
              <p key={`${issue.code}-${issue.entity}`} className="text-sm">
                {issue.entity}: {issue.detail}
              </p>
            ))}
          </CardContent>
        </Card>
      ) : null}
      <Tabs defaultValue="services">
        <TabsList
          variant="line"
          className="no-scrollbar h-10 max-w-full justify-start overflow-x-auto overflow-y-hidden border-b border-border p-0 [&_[data-active]]:border-b-primary! [&_[data-active]]:text-primary!"
        >
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="services"
          >
            {t('catalog.servicesAndPrices')}
          </TabsTrigger>
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="offers"
          >
            {t('catalog.offers')}
          </TabsTrigger>
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="doctors"
          >
            {t('catalog.doctors')}
          </TabsTrigger>
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="guidance"
          >
            {t('catalog.careGuidance')}
          </TabsTrigger>
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="departments"
          >
            {t('catalog.departments')}
          </TabsTrigger>
          <TabsTrigger
            className="h-10 rounded-none border-x-0 border-t-0 border-b-2 px-3 after:hidden"
            value="audit"
          >
            {t('catalog.auditHistory')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="services" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">{t('catalog.catalogServices')}</CardTitle>
                {data.access.canManage ? (
                  <Button size="sm" onClick={() => setServiceDialog('new')}>
                    <Plus />
                    {t('catalog.add')}
                  </Button>
                ) : null}
              </div>
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('catalog.search')}
              />
            </CardHeader>
            <CardContent className="max-h-[680px] space-y-2 overflow-y-auto p-2">
              {filteredServices.map((service) => (
                <div
                  key={service.id}
                  className="rounded-lg p-3 transition-colors hover:bg-muted/50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 text-start">
                      <p className="truncate font-medium">
                        {language === 'ar' ? service.nameAr : service.nameEn}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {t('catalog.category')}: {categoryLabel(service.category)}
                      </p>
                    </div>
                    <StateBadge value={service.status} />
                  </div>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setHistoryService(service)}>
                      <HistoryIcon />
                      {t('catalog.history')}
                    </Button>
                    {data.access.canManage && service.status !== 'retired' ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedId(service.id);
                            setServiceDialog('edit');
                          }}
                        >
                          <Pencil />
                          {t('catalog.edit')}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedId(service.id);
                            setPriceDialog(true);
                          }}
                        >
                          <Plus />
                          {t('catalog.newPrice')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setVariantDialog({ service, variant: null })}
                        >
                          <Plus />
                          {t('catalog.addVariant')}
                        </Button>
                        {service.category === 'package' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedId(service.id);
                              setPackageDialog(true);
                            }}
                          >
                            <Boxes />
                            {t('catalog.components')}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setDeleteTarget(service)}
                        >
                          <Trash2 />
                          {t('catalog.confirmDelete')}
                        </Button>
                      </>
                    ) : null}
                  </div>
                  {service.variants.length ? (
                    <div className="mt-3 rounded-lg border bg-muted/20 p-3">
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        {t('catalog.variants')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {service.variants.map((variant) => (
                          <div
                            key={variant.id}
                            className="flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-xs"
                          >
                            <span dir="auto">
                              {(language === 'ar' ? variant.nameAr : variant.nameEn) ?? variant.code}
                            </span>
                            <Badge variant="outline">
                              {t(`catalog.variantScopeLabels.${variant.scopeType}`)}
                            </Badge>
                            <StateBadge value={variant.status} />
                            {data.access.canManage && service.status !== 'retired' ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t('catalog.editVariant')}
                                onClick={() => setVariantDialog({ service, variant })}
                              >
                                <Pencil />
                              </Button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <PriceHistory
                    service={service}
                    language={language}
                    canManage={data.access.canManage && service.status !== 'retired'}
                    saving={saving}
                    onStatusChange={async (price, approvalStatus) => {
                      await mutate(`/api/dashboard/catalog/prices/${price.id}/status`, 'PATCH', {
                        approvalStatus,
                        reviewDate:
                          approvalStatus === 'approved' ? nextReviewDate() : price.reviewDate,
                      });
                    }}
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="offers" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>{t('catalog.offers')}</CardTitle>
                  <CardDescription>{t('catalog.offersDescription')}</CardDescription>
                </div>
                {data.access.canManage ? (
                  <Button onClick={() => setOfferDialog('new')}>
                    <Plus />
                    {t('catalog.addOffer')}
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('catalog.code')}</TableHead>
                    <TableHead>{t('catalog.name')}</TableHead>
                    <TableHead>{t('catalog.discount')}</TableHead>
                    <TableHead>{t('catalog.schedule')}</TableHead>
                    <TableHead>{t('catalog.status')}</TableHead>
                    <TableHead>{t('catalog.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.offers.map((offer) => (
                    <TableRow key={offer.id}>
                      <TableCell>{offer.code}</TableCell>
                      <TableCell>{language === 'ar' ? offer.nameAr : offer.nameEn}</TableCell>
                      <TableCell>
                        {t(`catalog.discountTypeLabels.${offer.discountType}`)}
                        {formatOfferDiscountValue(offer, language)
                          ? ` — ${formatOfferDiscountValue(offer, language)}`
                          : ''}
                      </TableCell>
                      <TableCell>
                        {formatClinicDateTime(offer.startsAt, language)}
                        {offer.endsAt
                          ? ` — ${formatClinicDateTime(offer.endsAt, language)}`
                          : ''}
                      </TableCell>
                      <TableCell>
                        <StateBadge value={offerDisplayStatus(offer)} />
                      </TableCell>
                      <TableCell>
                        {data.access.canManage ? (
                          <Button size="sm" variant="outline" onClick={() => setOfferDialog(offer)}>
                            {t('catalog.edit')}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="doctors" className="mt-4">
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-heading text-lg font-semibold">{t('catalog.doctors')}</h3>
                <p className="text-sm text-muted-foreground">
                  {t('catalog.doctorRoutingDescription')}
                </p>
              </div>
              {data.access.canManage ? (
                <Button size="sm" onClick={() => setDoctorDialog('new')}>
                  <UserPlus />
                  {t('catalog.addDoctor')}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.doctorProfiles.map((profile) => (
                <Card key={profile.doctorId}>
                  <CardHeader>
                    <div className="flex justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">
                          {language === 'ar' ? profile.nameAr : profile.name}
                        </CardTitle>
                        <CardDescription className="flex flex-wrap gap-x-2">
                          <span>
                            {departmentDisplayName(departments, profile.department, language)}
                          </span>
                          <span aria-hidden="true">—</span>
                          <span dir="auto">{profile.rank}</span>
                        </CardDescription>
                      </div>
                      <StateBadge value={profile.status} />
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="line-clamp-3 text-sm text-muted-foreground">
                      {language === 'ar' ? profile.biographyAr : profile.biographyEn}
                    </p>
                    {data.access.canManage ? (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDoctorDialog(profile)}
                        >
                          <Pencil />
                          {t('catalog.editProfile')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setDeleteDoctorTarget(profile)}
                        >
                          <Trash2 />
                          {t('catalog.removeDoctor')}
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="guidance" className="mt-4">
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-heading text-lg font-semibold">{t('catalog.careGuidance')}</h3>
                <p className="text-sm text-muted-foreground">
                  {t('catalog.guidanceLibraryDescription')}
                </p>
              </div>
              {data.access.canManage ? (
                <Button size="sm" onClick={() => setGuidanceDialog('new')}>
                  <Plus />
                  {t('catalog.addGuidance')}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {data.careGuidance.map((card) => (
                <Card key={card.id}>
                  <CardHeader>
                    <div className="flex justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">
                          {language === 'ar' ? card.topicAr : card.topicEn}
                        </CardTitle>
                        <CardDescription className="flex flex-wrap gap-x-2">
                          <span>{t(`catalog.guidanceSafetyLevels.${card.safetyLevel}`)}</span>
                          {card.recommendedDepartment ? (
                            <>
                              <span aria-hidden="true">—</span>
                              <span>
                                {departmentDisplayName(
                                  departments,
                                  card.recommendedDepartment,
                                  language
                                )}
                              </span>
                            </>
                          ) : null}
                        </CardDescription>
                      </div>
                      <Badge variant="outline">{t(`catalog.statusLabels.${card.status}`)}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="grid gap-3">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">
                        {t('catalog.redFlags')}
                      </p>
                      <p className="text-sm">
                        {joinList(
                          language === 'ar' ? card.redFlagsAr : card.redFlagsEn,
                          language
                        ) || t('catalog.noneSpecified')}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">
                        {t('catalog.guidance')}
                      </p>
                      <p className="text-sm">
                        {joinList(
                          language === 'ar' ? card.comfortGuidanceAr : card.comfortGuidanceEn,
                          language
                        )}
                      </p>
                    </div>
                    {data.access.canManage || data.access.canApproveGuidance ? (
                      <div className="flex flex-wrap gap-2">
                        {data.access.canApproveGuidance && card.status === 'draft' ? (
                          <Button
                            size="sm"
                            disabled={saving}
                            onClick={() =>
                              void mutate(
                                `/api/dashboard/catalog/guidance/${card.id}/status`,
                                'PATCH',
                                { status: 'approved', reviewDate: nextReviewDate() }
                              )
                            }
                          >
                            {t('catalog.clinicalApprove')}
                          </Button>
                        ) : null}
                        {data.access.canApproveGuidance && card.status === 'approved' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={saving}
                            onClick={() =>
                              void mutate(
                                `/api/dashboard/catalog/guidance/${card.id}/status`,
                                'PATCH',
                                { status: 'retired', reviewDate: nextReviewDate() }
                              )
                            }
                          >
                            {t('catalog.retire')}
                          </Button>
                        ) : null}
                        {data.access.canManage ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setGuidanceDialog(card)}
                          >
                            <Pencil />
                            {t('catalog.edit')}
                          </Button>
                        ) : null}
                        {data.access.canManage && card.status !== 'approved' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setDeleteGuidanceTarget(card)}
                          >
                            <Trash2 />
                            {t('catalog.delete')}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="departments" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle>{t('catalog.departments')}</CardTitle>
                  <CardDescription>{t('catalog.departmentsDescription')}</CardDescription>
                </div>
                {data.access.canManage ? (
                  <Button size="sm" onClick={() => setDepartmentDialog('new')}>
                    <Plus />
                    {t('catalog.addDepartment')}
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('catalog.departmentNameEn')}</TableHead>
                    <TableHead>{t('catalog.departmentNameAr')}</TableHead>
                    {data.access.canManage ? <TableHead>{t('catalog.actions')}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.map((department) => (
                    <TableRow key={department.id}>
                      <TableCell dir="ltr">{department.nameEn}</TableCell>
                      <TableCell dir="rtl">{department.nameAr}</TableCell>
                      {data.access.canManage ? (
                        <TableCell>
                          {!department.id.startsWith('fallback:') ? (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDepartmentDialog(department)}
                              >
                                <Pencil />
                                {t('catalog.edit')}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setDeleteDepartmentTarget(department)}
                              >
                                <Trash2 />
                                {t('catalog.delete')}
                              </Button>
                            </div>
                          ) : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="audit" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>{t('catalog.auditHistory')}</CardTitle>
              <CardDescription>{t('catalog.auditDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              {data.recentChanges.length ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('catalog.time')}</TableHead>
                        <TableHead>{t('catalog.entity')}</TableHead>
                        <TableHead>{t('catalog.action')}</TableHead>
                        <TableHead>{t('catalog.changedBy')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.recentChanges.map((change) => (
                        <TableRow key={change.id}>
                          <TableCell className="whitespace-nowrap">
                            {new Date(change.createdAt).toLocaleString(getFormattingLocale(language))}
                          </TableCell>
                          <TableCell>
                            <div>
                              <p dir="auto" className="font-medium">
                                {change.entityCode}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {change.entityType.replaceAll('_', ' ')}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell>{auditActionLabel(change.action)}</TableCell>
                          <TableCell dir="auto">
                            {change.actorEmail ?? change.actorRole}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t('catalog.noAuditHistory')}</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      {mutationError &&
      !serviceDialog &&
      !variantDialog &&
      !priceDialog &&
      !offerDialog &&
      !doctorDialog &&
      !guidanceDialog &&
      !departmentDialog &&
      !packageDialog &&
      !historyService &&
      !deleteTarget &&
      !deleteDoctorTarget &&
      !deleteGuidanceTarget &&
      !deleteDepartmentTarget ? (
        <p role="alert" className="text-sm text-destructive">
          {mutationError}
        </p>
      ) : null}
      <ServiceDialog
        open={serviceDialog !== null}
        service={serviceDialog === 'edit' ? selected : null}
        departments={departments}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body, id) => {
          if (
            await mutate(
              id ? `/api/dashboard/catalog/services/${id}` : '/api/dashboard/catalog/services',
              id ? 'PATCH' : 'POST',
              body
            )
          )
            closeDialogs();
        }}
      />
      <VariantDialog
        service={variantDialog?.service ?? null}
        variant={variantDialog?.variant ?? null}
        doctors={data.doctorProfiles}
        departments={departments}
        open={variantDialog !== null}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body) => {
          if (!variantDialog) return;
          const path = variantDialog.variant
            ? `/api/dashboard/catalog/variants/${variantDialog.variant.id}`
            : `/api/dashboard/catalog/services/${variantDialog.service.id}/variants`;
          if (await mutate(path, variantDialog.variant ? 'PATCH' : 'POST', body)) closeDialogs();
        }}
      />
      <PriceDialog
        service={selected}
        open={priceDialog}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body) => {
          if (
            selected &&
            (await mutate(`/api/dashboard/catalog/services/${selected.id}/prices`, 'POST', body))
          )
            closeDialogs();
        }}
      />
      <OfferDialog
        offer={offerDialog === 'new' ? null : offerDialog}
        services={data.services}
        departments={departments}
        open={offerDialog !== null}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body, id) => {
          if (
            await mutate(
              id ? `/api/dashboard/catalog/offers/${id}` : '/api/dashboard/catalog/offers',
              id ? 'PATCH' : 'POST',
              body
            )
          )
            closeDialogs();
        }}
      />
      <DoctorDialog
        profile={doctorDialog}
        departments={departments}
        open={doctorDialog !== null}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body) => {
          const isNew = doctorDialog === 'new';
          const doctorId = typeof doctorDialog === 'object' ? doctorDialog?.doctorId : null;
          const path = isNew
            ? '/api/dashboard/catalog/doctors'
            : `/api/dashboard/catalog/doctors/${doctorId ?? ''}`;
          if (await mutate(path, isNew ? 'POST' : 'PATCH', body)) closeDialogs();
        }}
      />
      <GuidanceDialog
        guidance={guidanceDialog}
        departments={departments}
        open={guidanceDialog !== null}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body) => {
          const isNew = guidanceDialog === 'new';
          const guidanceId = typeof guidanceDialog === 'object' ? guidanceDialog?.id : null;
          const path = isNew
            ? '/api/dashboard/catalog/guidance'
            : `/api/dashboard/catalog/guidance/${guidanceId ?? ''}`;
          if (await mutate(path, isNew ? 'POST' : 'PATCH', body)) closeDialogs();
        }}
      />
      <DepartmentDialog
        department={departmentDialog}
        open={departmentDialog !== null}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (body, id) => {
          if (
            await mutate(
              id
                ? `/api/dashboard/catalog/departments/${id}`
                : '/api/dashboard/catalog/departments',
              id ? 'PATCH' : 'POST',
              body
            )
          )
            closeDialogs();
        }}
      />
      <PackageDialog
        service={selected}
        services={data.services}
        open={packageDialog}
        saving={saving}
        error={mutationError}
        onClose={closeDialogs}
        onSave={async (components) => {
          if (
            selected &&
            (await mutate(`/api/dashboard/catalog/packages/${selected.id}/components`, 'PUT', {
              components,
            }))
          )
            closeDialogs();
        }}
      />
      <Dialog
        open={historyService !== null}
        onOpenChange={(open) => {
          if (!open) closeDialogs();
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('catalog.serviceHistory')}</DialogTitle>
            <DialogDescription>
              {t('catalog.serviceHistoryDescription', {
                name: historyService
                  ? language === 'ar'
                    ? historyService.nameAr
                    : historyService.nameEn
                  : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[520px] overflow-y-auto">
            {historyChanges.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('catalog.time')}</TableHead>
                    <TableHead>{t('catalog.action')}</TableHead>
                    <TableHead>{t('catalog.changedBy')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {historyChanges.map((change) => (
                    <TableRow key={change.id}>
                      <TableCell className="whitespace-nowrap">
                        {new Date(change.createdAt).toLocaleString(getFormattingLocale(language))}
                      </TableCell>
                      <TableCell>{auditActionLabel(change.action)}</TableCell>
                      <TableCell>{change.actorEmail ?? change.actorRole}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {t('catalog.noServiceHistory')}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDialogs}>
              {t('common.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !saving) closeDialogs();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('catalog.deleteService')}</DialogTitle>
            <DialogDescription>
              {t('catalog.deleteServiceDescription', {
                name: deleteTarget
                  ? language === 'ar'
                    ? deleteTarget.nameAr
                    : deleteTarget.nameEn
                  : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('catalog.deleteServiceWarning')}</p>
          {mutationError ? (
            <p role="alert" className="text-sm text-destructive">
              {mutationError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={closeDialogs}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving || !deleteTarget}
              onClick={async () => {
                if (
                  deleteTarget &&
                  (await mutate(`/api/dashboard/catalog/services/${deleteTarget.id}`, 'DELETE'))
                ) {
                  setSelectedId(null);
                  closeDialogs();
                }
              }}
            >
              <Trash2 />
              {saving ? t('catalog.deleting') : t('catalog.confirmDelete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleteDoctorTarget !== null}
        onOpenChange={(open) => {
          if (!open && !saving) closeDialogs();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('catalog.removeDoctorTitle')}</DialogTitle>
            <DialogDescription>
              {t('catalog.removeDoctorDescription', {
                name: deleteDoctorTarget
                  ? language === 'ar'
                    ? deleteDoctorTarget.nameAr
                    : deleteDoctorTarget.name
                  : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('catalog.removeDoctorWarning')}</p>
          {mutationError ? (
            <p role="alert" className="text-sm text-destructive">
              {mutationError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={closeDialogs}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving || !deleteDoctorTarget}
              onClick={async () => {
                if (
                  deleteDoctorTarget &&
                  (await mutate(
                    `/api/dashboard/catalog/doctors/${deleteDoctorTarget.doctorId}`,
                    'DELETE'
                  ))
                )
                  closeDialogs();
              }}
            >
              <Trash2 />
              {saving ? t('catalog.removingDoctor') : t('catalog.confirmRemoveDoctor')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleteGuidanceTarget !== null}
        onOpenChange={(open) => {
          if (!open && !saving) closeDialogs();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('catalog.deleteGuidanceTitle')}</DialogTitle>
            <DialogDescription>
              {t('catalog.deleteGuidanceDescription', {
                name: deleteGuidanceTarget
                  ? language === 'ar'
                    ? deleteGuidanceTarget.topicAr
                    : deleteGuidanceTarget.topicEn
                  : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('catalog.deleteGuidanceWarning')}</p>
          {mutationError ? (
            <p role="alert" className="text-sm text-destructive">
              {mutationError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={closeDialogs}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving || !deleteGuidanceTarget}
              onClick={async () => {
                if (
                  deleteGuidanceTarget &&
                  (await mutate(
                    `/api/dashboard/catalog/guidance/${deleteGuidanceTarget.id}`,
                    'DELETE'
                  ))
                )
                  closeDialogs();
              }}
            >
              <Trash2 />
              {saving ? t('catalog.deleting') : t('catalog.confirmDeleteGuidance')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleteDepartmentTarget !== null}
        onOpenChange={(open) => {
          if (!open && !saving) closeDialogs();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('catalog.deleteDepartmentTitle')}</DialogTitle>
            <DialogDescription>
              {t('catalog.deleteDepartmentDescription', {
                name: deleteDepartmentTarget
                  ? departmentDisplayName(departments, deleteDepartmentTarget.nameEn, language)
                  : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('catalog.deleteDepartmentWarning')}</p>
          {mutationError ? (
            <p role="alert" className="text-sm text-destructive">
              {mutationError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={closeDialogs}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving || !deleteDepartmentTarget}
              onClick={async () => {
                if (
                  deleteDepartmentTarget &&
                  (await mutate(
                    `/api/dashboard/catalog/departments/${deleteDepartmentTarget.id}`,
                    'DELETE'
                  ))
                )
                  closeDialogs();
              }}
            >
              <Trash2 />
              {saving ? t('catalog.deleting') : t('catalog.confirmDeleteDepartment')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
