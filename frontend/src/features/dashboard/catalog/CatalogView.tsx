import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, BookOpenCheck, CircleDollarSign, Plus, ShieldCheck, Stethoscope, type LucideIcon } from 'lucide-react';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { Skeleton } from '@/shared/ui/skeleton';
import { Label } from '@/shared/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table';
import ResourceErrorState from '@/features/dashboard/ResourceErrorState';
import type {
  CatalogDashboardData,
  CatalogDoctorProfile,
  CatalogOffer,
  CatalogPriceVersion,
  CatalogService,
  PackageComponent,
} from '@/features/dashboard/catalog/catalog.types';

interface CatalogPageProps {
  data: CatalogDashboardData | null;
  loading: boolean;
  error: boolean;
  accessToken: string;
  onReload: () => Promise<void>;
}

const categories = [
  'consultation', 'laboratory', 'imaging', 'diagnostic', 'nursing', 'procedure',
  'physiotherapy', 'dental', 'aesthetic', 'device', 'medication_administration',
  'package', 'administrative',
];
const statuses = ['draft', 'active', 'inactive', 'retired'];
const safetyLevels = ['routine', 'clinician_directed', 'urgent', 'emergency'];
const priceTypes = ['fixed', 'range', 'starting_at', 'included', 'quote_required'];
const offerStatuses = ['draft', 'active', 'inactive', 'expired'];
const discountTypes = ['percentage', 'fixed_amount', 'fixed_price', 'informational'];
const today = () => new Date().toISOString().slice(0, 10);
const nextReviewDate = () => {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return date.toISOString().slice(0, 10);
};
const splitList = (value: FormDataEntryValue | null) => String(value ?? '')
  .split(';').map((item) => item.trim()).filter(Boolean);
const nullableNumber = (value: FormDataEntryValue | null) => value === null || String(value).trim() === ''
  ? null
  : Number(value);
const localDateTime = (value: string | null | undefined) => value
  ? new Date(value).toISOString().slice(0, 16)
  : '';

function StateBadge({ value }: { value: string }) {
  const variant = ['active', 'approved'].includes(value)
    ? 'default'
    : ['draft', 'inactive'].includes(value) ? 'secondary' : 'outline';
  return <Badge variant={variant}>{value.replaceAll('_', ' ')}</Badge>;
}

function FormField({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      {children}
    </div>
  );
}

function TextAreaField({ label, name, defaultValue = '', rows = 3 }: { label: string; name: string; defaultValue?: string; rows?: number }) {
  return (
    <FormField label={label} name={name}>
      <textarea id={name} name={name} defaultValue={defaultValue} rows={rows} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/20" />
    </FormField>
  );
}

function ServiceDialog({
  open, service, saving, error, onClose, onSave,
}: {
  open: boolean;
  service: CatalogService | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown, id?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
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
      status: String(form.get('status') ?? ''),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    };
    await onSave(service ? details : { code: String(form.get('code') ?? ''), service: details }, service?.id);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{service ? t('catalog.editService') : t('catalog.addService')}</DialogTitle>
          <DialogDescription>{t('catalog.serviceEditorDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-2">
            {!service ? <FormField label={t('catalog.code')} name="code"><Input id="code" name="code" required placeholder="LAB.TEST.CODE" /></FormField> : null}
            <FormField label="NPHIES" name="nphiesCode"><Input id="nphiesCode" name="nphiesCode" defaultValue={service?.nphiesCode ?? ''} /></FormField>
            <FormField label="LOINC" name="loincCode"><Input id="loincCode" name="loincCode" defaultValue={service?.loincCode ?? ''} /></FormField>
            <FormField label={t('catalog.nameEn')} name="nameEn"><Input id="nameEn" name="nameEn" required defaultValue={service?.nameEn ?? ''} /></FormField>
            <FormField label={t('catalog.nameAr')} name="nameAr"><Input id="nameAr" name="nameAr" required dir="rtl" defaultValue={service?.nameAr ?? ''} /></FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField label={t('catalog.descriptionEn')} name="descriptionEn" defaultValue={service?.descriptionEn} />
            <TextAreaField label={t('catalog.descriptionAr')} name="descriptionAr" defaultValue={service?.descriptionAr} />
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <FormField label={t('catalog.category')} name="category"><select id="category" name="category" defaultValue={service?.category ?? 'consultation'} className="h-9 rounded-lg border bg-background px-3">{categories.map((value) => <option key={value}>{value}</option>)}</select></FormField>
            <FormField label={t('catalog.department')} name="department"><Input id="department" name="department" defaultValue={service?.department ?? ''} /></FormField>
            <FormField label={t('catalog.unit')} name="unit"><Input id="unit" name="unit" required defaultValue={service?.unit ?? 'service'} /></FormField>
            <FormField label={t('catalog.status')} name="status"><select id="status" name="status" defaultValue={service?.status ?? 'draft'} className="h-9 rounded-lg border bg-background px-3">{statuses.map((value) => <option key={value}>{value}</option>)}</select></FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <FormField label={t('catalog.minimumAge')} name="minAgeYears"><Input id="minAgeYears" name="minAgeYears" type="number" step="0.01" min="0" defaultValue={service?.minAgeYears ?? ''} /></FormField>
            <FormField label={t('catalog.maximumAge')} name="maxAgeYears"><Input id="maxAgeYears" name="maxAgeYears" type="number" step="0.01" min="0" defaultValue={service?.maxAgeYears ?? ''} /></FormField>
            <FormField label={t('catalog.safetyLevel')} name="safetyLevel"><select id="safetyLevel" name="safetyLevel" defaultValue={service?.safetyLevel ?? 'routine'} className="h-9 rounded-lg border bg-background px-3">{safetyLevels.map((value) => <option key={value}>{value}</option>)}</select></FormField>
            <FormField label={t('catalog.reviewDate')} name="reviewDate"><Input id="reviewDate" name="reviewDate" type="date" defaultValue={service?.reviewDate ?? nextReviewDate()} /></FormField>
          </div>
          <div className="flex flex-wrap gap-5 rounded-lg border p-3 text-sm">
            {[
              ['adultApplicable', t('catalog.adults'), service?.adultApplicable ?? true],
              ['pediatricApplicable', t('catalog.children'), service?.pediatricApplicable ?? false],
              ['assessmentRequired', t('catalog.assessmentRequired'), service?.assessmentRequired ?? false],
              ['prescriptionRequired', t('catalog.prescriptionRequired'), service?.prescriptionRequired ?? false],
              ['physicianOrderRequired', t('catalog.orderRequired'), service?.physicianOrderRequired ?? false],
            ].map(([name, label, checked]) => <label key={String(name)} className="flex items-center gap-2"><input name={String(name)} type="checkbox" defaultChecked={Boolean(checked)} />{String(label)}</label>)}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField label={t('catalog.safetyNotesEn')} name="safetyNotesEn" defaultValue={service?.safetyNotesEn} />
            <TextAreaField label={t('catalog.safetyNotesAr')} name="safetyNotesAr" defaultValue={service?.safetyNotesAr} />
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button><Button disabled={saving}>{saving ? t('catalog.saving') : t('catalog.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PriceDialog({ service, open, saving, error, onClose, onSave }: {
  service: CatalogService | null;
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  if (!service) return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onSave({
      variantId: String(form.get('variantId') ?? '') || null,
      priceType: String(form.get('priceType') ?? 'fixed'),
      amountMin: nullableNumber(form.get('amountMin')),
      amountMax: nullableNumber(form.get('amountMax')),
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
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader><DialogTitle>{t('catalog.newPriceVersion')}</DialogTitle><DialogDescription>{t('catalog.priceImmutableDescription')}</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-3">
            <FormField label={t('catalog.variant')} name="variantId"><select id="variantId" name="variantId" className="h-9 rounded-lg border bg-background px-3"><option value="">{t('catalog.baseService')}</option>{service.variants.filter((v) => v.status === 'active').map((variant) => <option value={variant.id} key={variant.id}>{variant.code}</option>)}</select></FormField>
            <FormField label={t('catalog.priceType')} name="priceType"><select id="priceType" name="priceType" className="h-9 rounded-lg border bg-background px-3">{priceTypes.map((value) => <option key={value}>{value}</option>)}</select></FormField>
            <FormField label={t('catalog.approvalStatus')} name="approvalStatus"><select id="approvalStatus" name="approvalStatus" className="h-9 rounded-lg border bg-background px-3"><option>draft</option><option>approved</option></select></FormField>
            <FormField label={t('catalog.amountMin')} name="amountMin"><Input id="amountMin" name="amountMin" type="number" min="0" step="0.01" /></FormField>
            <FormField label={t('catalog.amountMax')} name="amountMax"><Input id="amountMax" name="amountMax" type="number" min="0" step="0.01" /></FormField>
            <FormField label={t('catalog.reviewDate')} name="reviewDate"><Input id="reviewDate" name="reviewDate" type="date" defaultValue={nextReviewDate()} /></FormField>
            <FormField label={t('catalog.effectiveFrom')} name="effectiveFrom"><Input id="effectiveFrom" name="effectiveFrom" type="date" required defaultValue={today()} /></FormField>
            <FormField label={t('catalog.effectiveTo')} name="effectiveTo"><Input id="effectiveTo" name="effectiveTo" type="date" /></FormField>
          </div>
          <div className="grid gap-4 md:grid-cols-2"><TextAreaField label={t('catalog.insuranceEn')} name="insuranceNoteEn" /><TextAreaField label={t('catalog.insuranceAr')} name="insuranceNoteAr" /></div>
          <p className="text-xs text-muted-foreground">{t('catalog.semicolonHelp')}</p>
          <div className="grid gap-4 md:grid-cols-2"><TextAreaField label={t('catalog.inclusionsEn')} name="inclusionsEn" /><TextAreaField label={t('catalog.inclusionsAr')} name="inclusionsAr" /><TextAreaField label={t('catalog.exclusionsEn')} name="exclusionsEn" /><TextAreaField label={t('catalog.exclusionsAr')} name="exclusionsAr" /><TextAreaField label={t('catalog.consumablesEn')} name="requiredConsumablesEn" /><TextAreaField label={t('catalog.consumablesAr')} name="requiredConsumablesAr" /></div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button><Button disabled={saving}>{saving ? t('catalog.saving') : t('catalog.createPrice')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OfferDialog({ offer, services, open, saving, error, onClose, onSave }: {
  offer: CatalogOffer | null;
  services: CatalogService[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown, id?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => setFormError(null), [offer, open]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    let eligibility: Record<string, unknown> = {};
    try { eligibility = JSON.parse(String(form.get('eligibility') ?? '{}')) as Record<string, unknown>; }
    catch {
      setFormError(t('catalog.invalidEligibilityJson'));
      return;
    }
    const starts = String(form.get('startsAt') ?? '');
    const ends = String(form.get('endsAt') ?? '');
    await onSave({
      code: String(form.get('code') ?? ''), nameEn: String(form.get('nameEn') ?? ''), nameAr: String(form.get('nameAr') ?? ''),
      descriptionEn: String(form.get('descriptionEn') ?? ''), descriptionAr: String(form.get('descriptionAr') ?? ''),
      serviceId: String(form.get('serviceId') ?? '') || null, category: String(form.get('category') ?? '') || null,
      department: String(form.get('department') ?? '') || null, discountType: String(form.get('discountType') ?? ''),
      discountValue: nullableNumber(form.get('discountValue')), eligibility,
      startsAt: new Date(starts).toISOString(), endsAt: ends ? new Date(ends).toISOString() : null,
      priority: Number(form.get('priority') ?? 100), status: String(form.get('status') ?? 'draft'),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    }, offer?.id);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}><DialogContent className="max-w-4xl"><DialogHeader><DialogTitle>{offer ? t('catalog.editOffer') : t('catalog.addOffer')}</DialogTitle><DialogDescription>{t('catalog.offerDescription')}</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="grid gap-4"><div className="grid gap-4 md:grid-cols-3">
        <FormField label={t('catalog.code')} name="code"><Input id="code" name="code" required defaultValue={offer?.code ?? ''} /></FormField>
        <FormField label={t('catalog.nameEn')} name="nameEn"><Input id="nameEn" name="nameEn" required defaultValue={offer?.nameEn ?? ''} /></FormField>
        <FormField label={t('catalog.nameAr')} name="nameAr"><Input id="nameAr" name="nameAr" required dir="rtl" defaultValue={offer?.nameAr ?? ''} /></FormField>
      </div><div className="grid gap-4 md:grid-cols-2"><TextAreaField label={t('catalog.descriptionEn')} name="descriptionEn" defaultValue={offer?.descriptionEn} /><TextAreaField label={t('catalog.descriptionAr')} name="descriptionAr" defaultValue={offer?.descriptionAr} /></div>
      <div className="grid gap-4 md:grid-cols-4">
        <FormField label={t('catalog.service')} name="serviceId"><select id="serviceId" name="serviceId" defaultValue={offer?.serviceId ?? ''} className="h-9 rounded-lg border bg-background px-3"><option value="">{t('catalog.anyService')}</option>{services.map((service) => <option key={service.id} value={service.id}>{service.code}</option>)}</select></FormField>
        <FormField label={t('catalog.category')} name="category"><select id="category" name="category" defaultValue={offer?.category ?? ''} className="h-9 rounded-lg border bg-background px-3"><option value="">{t('catalog.anyCategory')}</option>{categories.map((value) => <option key={value}>{value}</option>)}</select></FormField>
        <FormField label={t('catalog.department')} name="department"><Input id="department" name="department" defaultValue={offer?.department ?? ''} /></FormField>
        <FormField label={t('catalog.status')} name="status"><select id="status" name="status" defaultValue={offer?.status ?? 'draft'} className="h-9 rounded-lg border bg-background px-3">{offerStatuses.map((value) => <option key={value}>{value}</option>)}</select></FormField>
        <FormField label={t('catalog.discountType')} name="discountType"><select id="discountType" name="discountType" defaultValue={offer?.discountType ?? 'informational'} className="h-9 rounded-lg border bg-background px-3">{discountTypes.map((value) => <option key={value}>{value}</option>)}</select></FormField>
        <FormField label={t('catalog.discountValue')} name="discountValue"><Input id="discountValue" name="discountValue" type="number" min="0" step="0.01" defaultValue={offer?.discountValue ?? ''} /></FormField>
        <FormField label={t('catalog.priority')} name="priority"><Input id="priority" name="priority" type="number" min="0" defaultValue={offer?.priority ?? 100} /></FormField>
        <FormField label={t('catalog.reviewDate')} name="reviewDate"><Input id="reviewDate" name="reviewDate" type="date" defaultValue={offer?.reviewDate ?? nextReviewDate()} /></FormField>
        <FormField label={t('catalog.startsAt')} name="startsAt"><Input id="startsAt" name="startsAt" type="datetime-local" required defaultValue={localDateTime(offer?.startsAt ?? new Date().toISOString())} /></FormField>
        <FormField label={t('catalog.endsAt')} name="endsAt"><Input id="endsAt" name="endsAt" type="datetime-local" defaultValue={localDateTime(offer?.endsAt)} /></FormField>
      </div><TextAreaField label={t('catalog.eligibilityJson')} name="eligibility" defaultValue={JSON.stringify(offer?.eligibility ?? {}, null, 2)} rows={5} />
      {error || formError ? <p role="alert" className="text-sm text-destructive">{error ?? formError}</p> : null}<DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button><Button disabled={saving}>{saving ? t('catalog.saving') : t('catalog.save')}</Button></DialogFooter></form>
    </DialogContent></Dialog>
  );
}

function DoctorDialog({ profile, open, saving, error, onClose, onSave }: {
  profile: CatalogDoctorProfile | null;
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  if (!profile) return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    await onSave({
      nameAr: String(form.get('nameAr') ?? ''), biographyEn: String(form.get('biographyEn') ?? ''), biographyAr: String(form.get('biographyAr') ?? ''),
      expertiseEn: splitList(form.get('expertiseEn')), expertiseAr: splitList(form.get('expertiseAr')),
      symptomKeywordsEn: splitList(form.get('symptomKeywordsEn')), symptomKeywordsAr: splitList(form.get('symptomKeywordsAr')),
      ageGroups: splitList(form.get('ageGroups')), status: String(form.get('status') ?? 'active'),
      reviewDate: String(form.get('reviewDate') ?? '') || null,
    });
  };
  return <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}><DialogContent className="max-w-4xl"><DialogHeader><DialogTitle>{t('catalog.editDoctorProfile')}</DialogTitle><DialogDescription>{profile.name} · {profile.department}</DialogDescription></DialogHeader><form onSubmit={submit} className="grid gap-4">
    <div className="grid gap-4 md:grid-cols-3"><FormField label={t('catalog.nameAr')} name="nameAr"><Input id="nameAr" name="nameAr" required defaultValue={profile.nameAr} /></FormField><FormField label={t('catalog.status')} name="status"><select id="status" name="status" defaultValue={profile.status} className="h-9 rounded-lg border bg-background px-3"><option>active</option><option>inactive</option></select></FormField><FormField label={t('catalog.reviewDate')} name="reviewDate"><Input id="reviewDate" name="reviewDate" type="date" defaultValue={profile.reviewDate ?? nextReviewDate()} /></FormField></div>
    <div className="grid gap-4 md:grid-cols-2"><TextAreaField label={t('catalog.biographyEn')} name="biographyEn" defaultValue={profile.biographyEn} /><TextAreaField label={t('catalog.biographyAr')} name="biographyAr" defaultValue={profile.biographyAr} /></div><p className="text-xs text-muted-foreground">{t('catalog.semicolonHelp')}</p>
    <div className="grid gap-4 md:grid-cols-2"><TextAreaField label={t('catalog.expertiseEn')} name="expertiseEn" defaultValue={profile.expertiseEn.join('; ')} /><TextAreaField label={t('catalog.expertiseAr')} name="expertiseAr" defaultValue={profile.expertiseAr.join('; ')} /><TextAreaField label={t('catalog.keywordsEn')} name="symptomKeywordsEn" defaultValue={profile.symptomKeywordsEn.join('; ')} /><TextAreaField label={t('catalog.keywordsAr')} name="symptomKeywordsAr" defaultValue={profile.symptomKeywordsAr.join('; ')} /></div>
    <TextAreaField label={t('catalog.ageGroups')} name="ageGroups" defaultValue={profile.ageGroups.join('; ')} rows={2} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}<DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button><Button disabled={saving}>{saving ? t('catalog.saving') : t('catalog.save')}</Button></DialogFooter></form></DialogContent></Dialog>;
}

function PackageDialog({ service, services, open, saving, error, onClose, onSave }: {
  service: CatalogService | null;
  services: CatalogService[];
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (components: Array<{ serviceId: string; quantity: number; notesEn: string; notesAr: string }>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [components, setComponents] = useState<PackageComponent[]>([]);
  useEffect(() => { setComponents(service?.packageComponents ?? []); }, [service]);
  if (!service) return null;
  const available = services.filter((candidate) => candidate.id !== service.id && candidate.status === 'active');
  const add = () => {
    const candidate = available.find((item) => !components.some((component) => component.serviceId === item.id));
    if (candidate) setComponents((current) => [...current, { packageServiceId: service.id, serviceId: candidate.id, serviceCode: candidate.code, serviceNameEn: candidate.nameEn, serviceNameAr: candidate.nameAr, quantity: 1, notesEn: '', notesAr: '' }]);
  };
  return <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{t('catalog.packageComponents')}</DialogTitle><DialogDescription>{service.nameEn}</DialogDescription></DialogHeader><div className="grid gap-3">
    {components.map((component, index) => <div key={`${component.serviceId}-${index}`} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[1fr_100px_auto]"><select value={component.serviceId} onChange={(event) => { const selected = services.find((item) => item.id === event.target.value)!; setComponents((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, serviceId: selected.id, serviceCode: selected.code, serviceNameEn: selected.nameEn, serviceNameAr: selected.nameAr } : item)); }} className="h-9 rounded-lg border bg-background px-3">{available.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.nameEn}</option>)}</select><Input type="number" min="0.01" step="0.01" value={component.quantity} onChange={(event) => setComponents((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: Number(event.target.value) } : item))} /><Button variant="outline" type="button" onClick={() => setComponents((current) => current.filter((_, itemIndex) => itemIndex !== index))}>{t('catalog.remove')}</Button></div>)}
    <Button type="button" variant="outline" onClick={add}><Plus />{t('catalog.addComponent')}</Button>{error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}</div><DialogFooter><Button variant="outline" onClick={onClose}>{t('common.close')}</Button><Button disabled={saving} onClick={() => void onSave(components.map((component) => ({ serviceId: component.serviceId, quantity: component.quantity, notesEn: component.notesEn, notesAr: component.notesAr })))}>{saving ? t('catalog.saving') : t('catalog.save')}</Button></DialogFooter></DialogContent></Dialog>;
}

export default function CatalogPage({ data, loading, error, accessToken, onReload }: CatalogPageProps) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [serviceDialog, setServiceDialog] = useState<'new' | 'edit' | null>(null);
  const [priceDialog, setPriceDialog] = useState(false);
  const [offerDialog, setOfferDialog] = useState<CatalogOffer | 'new' | null>(null);
  const [doctorDialog, setDoctorDialog] = useState<CatalogDoctorProfile | null>(null);
  const [packageDialog, setPackageDialog] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const filteredServices = useMemo(() => data?.services.filter((service) => {
    const value = search.toLocaleLowerCase();
    return !value || [service.code, service.nameEn, service.nameAr, service.department ?? '', service.category]
      .some((item) => item.toLocaleLowerCase().includes(value));
  }) ?? [], [data?.services, search]);
  useEffect(() => {
    if (!selectedId || !data?.services.some((service) => service.id === selectedId)) {
      setSelectedId(data?.services[0]?.id ?? null);
    }
  }, [data?.services, selectedId]);
  const selected = data?.services.find((service) => service.id === selectedId) ?? null;
  const language = i18n.language.startsWith('ar') ? 'ar' : 'en';

  const mutate = async (url: string, method: string, body: unknown) => {
    setSaving(true); setMutationError(null);
    try {
      const response = await fetch(url, { method, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null) as { error?: string; issues?: Array<{ detail: string }> } | null;
      if (!response.ok) throw new Error(payload?.issues?.[0]?.detail ?? payload?.error ?? t('catalog.saveFailed'));
      await onReload();
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t('catalog.saveFailed');
      setMutationError(message);
      return false;
    } finally { setSaving(false); }
  };

  if (loading && !data) return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5" aria-busy="true"><span className="sr-only" role="status">{t('common.loading')}</span>{Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-28 rounded-xl" />)}<Skeleton className="h-[520px] rounded-xl sm:col-span-2 xl:col-span-5" /></div>;
  if (!data) return <ResourceErrorState title={t('catalog.unavailable')} description={t('catalog.unavailableDescription')} onRetry={() => void onReload()} />;

  const closeDialogs = () => { setServiceDialog(null); setPriceDialog(false); setOfferDialog(null); setDoctorDialog(null); setPackageDialog(false); setMutationError(null); };
  const priceText = (price: CatalogPriceVersion) => price.priceType === 'fixed' ? `${price.amountMin} SAR` : price.priceType === 'range' ? `${price.amountMin}–${price.amountMax} SAR` : price.priceType === 'starting_at' ? `${price.amountMin}+ SAR` : price.priceType.replaceAll('_', ' ');
  const summaryMetrics: Array<{ label: string; value: number; Icon: LucideIcon }> = [
    { label: t('catalog.services'), value: data.summary.services, Icon: Stethoscope },
    { label: t('catalog.activeServices'), value: data.summary.activeServices, Icon: ShieldCheck },
    { label: t('catalog.currentPrices'), value: data.summary.approvedCurrentPrices, Icon: CircleDollarSign },
    { label: t('catalog.activeOffers'), value: data.summary.activeOffers, Icon: BookOpenCheck },
    { label: t('catalog.pendingGuidance'), value: data.summary.pendingGuidance, Icon: AlertTriangle },
  ];

  return <div className="grid gap-5">
    {error ? <Card role="alert" className="border-amber-200 bg-amber-50/50"><CardContent className="text-sm text-amber-900">{t('catalog.refreshFailed')}</CardContent></Card> : null}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {summaryMetrics.map(({ label, value, Icon }) => <Card key={label}><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div><Icon className="size-5 text-primary" /></CardContent></Card>)}
    </div>
    {data.summary.validationIssues.length ? <Card className="border-destructive/40"><CardHeader><CardTitle className="text-base text-destructive">{t('catalog.validationIssues')}</CardTitle></CardHeader><CardContent>{data.summary.validationIssues.map((issue) => <p key={`${issue.code}-${issue.entity}`} className="text-sm">{issue.entity}: {issue.detail}</p>)}</CardContent></Card> : null}
    <Tabs defaultValue="services">
      <TabsList className="max-w-full overflow-x-auto"><TabsTrigger value="services">{t('catalog.servicesAndPrices')}</TabsTrigger><TabsTrigger value="offers">{t('catalog.offers')}</TabsTrigger><TabsTrigger value="doctors">{t('catalog.doctors')}</TabsTrigger><TabsTrigger value="guidance">{t('catalog.careGuidance')}</TabsTrigger><TabsTrigger value="audit">{t('catalog.auditHistory')}</TabsTrigger></TabsList>
      <TabsContent value="services" className="mt-4"><div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <Card><CardHeader><div className="flex items-center justify-between gap-2"><CardTitle className="text-base">{t('catalog.catalogServices')}</CardTitle>{data.access.canManage ? <Button size="sm" onClick={() => setServiceDialog('new')}><Plus />{t('catalog.add')}</Button> : null}</div><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('catalog.search')} /></CardHeader><CardContent className="max-h-[680px] overflow-y-auto p-2">{filteredServices.map((service) => <button type="button" key={service.id} onClick={() => setSelectedId(service.id)} className={`mb-1 grid w-full gap-1 rounded-lg p-3 text-start ${selectedId === service.id ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}><div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{language === 'ar' ? service.nameAr : service.nameEn}</span><StateBadge value={service.status} /></div><span className="truncate text-xs text-muted-foreground">{service.code} · {service.category}</span></button>)}</CardContent></Card>
        {selected ? <div className="grid gap-4"><Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-3"><div><CardTitle>{language === 'ar' ? selected.nameAr : selected.nameEn}</CardTitle><CardDescription>{selected.code} · {selected.department ?? selected.category}</CardDescription></div>{data.access.canManage ? <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setServiceDialog('edit')}>{t('catalog.edit')}</Button><Button onClick={() => setPriceDialog(true)}><Plus />{t('catalog.newPrice')}</Button>{selected.category === 'package' ? <Button variant="outline" onClick={() => setPackageDialog(true)}>{t('catalog.components')}</Button> : null}</div> : null}</div></CardHeader><CardContent className="grid gap-3 text-sm md:grid-cols-3"><div><span className="text-muted-foreground">{t('catalog.age')}</span><p>{selected.adultApplicable ? t('catalog.adults') : ''}{selected.adultApplicable && selected.pediatricApplicable ? ' · ' : ''}{selected.pediatricApplicable ? t('catalog.children') : ''}{selected.minAgeYears !== null || selected.maxAgeYears !== null ? ` (${selected.minAgeYears ?? 0}–${selected.maxAgeYears ?? '∞'})` : ''}</p></div><div><span className="text-muted-foreground">{t('catalog.safety')}</span><p>{selected.safetyLevel}</p></div><div><span className="text-muted-foreground">{t('catalog.reviewDate')}</span><p>{selected.reviewDate ?? '—'}</p></div></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">{t('catalog.priceHistory')}</CardTitle><CardDescription>{t('catalog.priceHistoryDescription')}</CardDescription></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>{t('catalog.version')}</TableHead><TableHead>{t('catalog.variant')}</TableHead><TableHead>{t('catalog.price')}</TableHead><TableHead>{t('catalog.effective')}</TableHead><TableHead>{t('catalog.status')}</TableHead><TableHead>{t('catalog.actions')}</TableHead></TableRow></TableHeader><TableBody>{selected.priceVersions.map((price) => <TableRow key={price.id}><TableCell>v{price.version}</TableCell><TableCell>{price.variantCode ?? t('catalog.baseService')}</TableCell><TableCell>{price.sourceKind === 'benchmark' ? t('catalog.benchmark') : priceText(price)}</TableCell><TableCell>{price.effectiveFrom}{price.effectiveTo ? ` – ${price.effectiveTo}` : ''}</TableCell><TableCell><StateBadge value={price.approvalStatus} /></TableCell><TableCell><div className="flex gap-1">{data.access.canManage && price.sourceKind === 'clinic' && price.approvalStatus === 'draft' ? <Button size="sm" variant="outline" onClick={() => void mutate(`/api/dashboard/catalog/prices/${price.id}/status`, 'PATCH', { approvalStatus: 'approved', reviewDate: nextReviewDate() })}>{t('catalog.approve')}</Button> : null}{data.access.canManage && price.approvalStatus === 'approved' ? <Button size="sm" variant="ghost" onClick={() => void mutate(`/api/dashboard/catalog/prices/${price.id}/status`, 'PATCH', { approvalStatus: 'retired', reviewDate: null })}>{t('catalog.retire')}</Button> : null}</div></TableCell></TableRow>)}</TableBody></Table></CardContent></Card>
        {selected.category === 'package' ? <Card><CardHeader><CardTitle className="text-base">{t('catalog.packageComponents')}</CardTitle></CardHeader><CardContent>{selected.packageComponents.length ? selected.packageComponents.map((component) => <div key={component.serviceId} className="flex justify-between border-b py-2 text-sm"><span>{language === 'ar' ? component.serviceNameAr : component.serviceNameEn}</span><span>× {component.quantity}</span></div>) : <p className="text-sm text-muted-foreground">{t('catalog.noComponents')}</p>}</CardContent></Card> : null}</div> : null}
      </div></TabsContent>
      <TabsContent value="offers" className="mt-4"><Card><CardHeader><div className="flex items-center justify-between"><div><CardTitle>{t('catalog.offers')}</CardTitle><CardDescription>{t('catalog.offersDescription')}</CardDescription></div>{data.access.canManage ? <Button onClick={() => setOfferDialog('new')}><Plus />{t('catalog.addOffer')}</Button> : null}</div></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>{t('catalog.code')}</TableHead><TableHead>{t('catalog.name')}</TableHead><TableHead>{t('catalog.discount')}</TableHead><TableHead>{t('catalog.schedule')}</TableHead><TableHead>{t('catalog.status')}</TableHead><TableHead>{t('catalog.actions')}</TableHead></TableRow></TableHeader><TableBody>{data.offers.map((offer) => <TableRow key={offer.id}><TableCell>{offer.code}</TableCell><TableCell>{language === 'ar' ? offer.nameAr : offer.nameEn}</TableCell><TableCell>{offer.discountType}{offer.discountValue !== null ? ` · ${offer.discountValue}` : ''}</TableCell><TableCell>{new Date(offer.startsAt).toLocaleDateString()}{offer.endsAt ? ` – ${new Date(offer.endsAt).toLocaleDateString()}` : ''}</TableCell><TableCell><StateBadge value={offer.status} /></TableCell><TableCell>{data.access.canManage ? <Button size="sm" variant="outline" onClick={() => setOfferDialog(offer)}>{t('catalog.edit')}</Button> : null}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card></TabsContent>
      <TabsContent value="doctors" className="mt-4"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{data.doctorProfiles.map((profile) => <Card key={profile.doctorId}><CardHeader><div className="flex justify-between gap-2"><div><CardTitle className="text-base">{language === 'ar' ? profile.nameAr : profile.name}</CardTitle><CardDescription>{profile.department} · {profile.rank}</CardDescription></div><StateBadge value={profile.status} /></div></CardHeader><CardContent><p className="line-clamp-3 text-sm text-muted-foreground">{language === 'ar' ? profile.biographyAr : profile.biographyEn}</p>{data.access.canManage ? <Button className="mt-4" size="sm" variant="outline" onClick={() => setDoctorDialog(profile)}>{t('catalog.editProfile')}</Button> : null}</CardContent></Card>)}</div></TabsContent>
      <TabsContent value="guidance" className="mt-4"><div className="grid gap-3 md:grid-cols-2">{data.careGuidance.map((card) => <Card key={card.id}><CardHeader><div className="flex justify-between gap-2"><div><CardTitle className="text-base">{language === 'ar' ? card.topicAr : card.topicEn}</CardTitle><CardDescription>{card.code} · {card.safetyLevel}</CardDescription></div><StateBadge value={card.status} /></div></CardHeader><CardContent className="grid gap-3"><div><p className="text-xs font-medium text-muted-foreground">{t('catalog.redFlags')}</p><p className="text-sm">{(language === 'ar' ? card.redFlagsAr : card.redFlagsEn).join(' · ')}</p></div><div><p className="text-xs font-medium text-muted-foreground">{t('catalog.guidance')}</p><p className="text-sm">{(language === 'ar' ? card.comfortGuidanceAr : card.comfortGuidanceEn).join(' · ')}</p></div>{data.access.canApproveGuidance ? <div className="flex gap-2">{card.status === 'draft' ? <Button size="sm" disabled={saving} onClick={() => void mutate(`/api/dashboard/catalog/guidance/${card.id}/status`, 'PATCH', { status: 'approved', reviewDate: nextReviewDate() })}>{t('catalog.clinicalApprove')}</Button> : null}{card.status === 'approved' ? <Button size="sm" variant="outline" disabled={saving} onClick={() => void mutate(`/api/dashboard/catalog/guidance/${card.id}/status`, 'PATCH', { status: 'retired', reviewDate: nextReviewDate() })}>{t('catalog.retire')}</Button> : null}</div> : <p className="text-xs text-muted-foreground">{t('catalog.clinicianOnly')}</p>}</CardContent></Card>)}</div></TabsContent>
      <TabsContent value="audit" className="mt-4"><Card><CardHeader><CardTitle>{t('catalog.auditHistory')}</CardTitle><CardDescription>{t('catalog.auditDescription')}</CardDescription></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>{t('catalog.time')}</TableHead><TableHead>{t('catalog.entity')}</TableHead><TableHead>{t('catalog.action')}</TableHead><TableHead>{t('catalog.changedBy')}</TableHead></TableRow></TableHeader><TableBody>{data.recentChanges.map((change) => <TableRow key={change.id}><TableCell>{new Date(change.createdAt).toLocaleString()}</TableCell><TableCell>{change.entityCode}</TableCell><TableCell>{change.action.replaceAll('_', ' ')}</TableCell><TableCell>{change.actorEmail ?? change.actorRole}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card></TabsContent>
    </Tabs>
    {mutationError && !serviceDialog && !priceDialog && !offerDialog && !doctorDialog && !packageDialog ? <p role="alert" className="text-sm text-destructive">{mutationError}</p> : null}
    <ServiceDialog open={serviceDialog !== null} service={serviceDialog === 'edit' ? selected : null} saving={saving} error={mutationError} onClose={closeDialogs} onSave={async (body, id) => { if (await mutate(id ? `/api/dashboard/catalog/services/${id}` : '/api/dashboard/catalog/services', id ? 'PATCH' : 'POST', body)) closeDialogs(); }} />
    <PriceDialog service={selected} open={priceDialog} saving={saving} error={mutationError} onClose={closeDialogs} onSave={async (body) => { if (selected && await mutate(`/api/dashboard/catalog/services/${selected.id}/prices`, 'POST', body)) closeDialogs(); }} />
    <OfferDialog offer={offerDialog === 'new' ? null : offerDialog} services={data.services} open={offerDialog !== null} saving={saving} error={mutationError} onClose={closeDialogs} onSave={async (body, id) => { if (await mutate(id ? `/api/dashboard/catalog/offers/${id}` : '/api/dashboard/catalog/offers', id ? 'PATCH' : 'POST', body)) closeDialogs(); }} />
    <DoctorDialog profile={doctorDialog} open={doctorDialog !== null} saving={saving} error={mutationError} onClose={closeDialogs} onSave={async (body) => { if (doctorDialog && await mutate(`/api/dashboard/catalog/doctors/${doctorDialog.doctorId}`, 'PATCH', body)) closeDialogs(); }} />
    <PackageDialog service={selected} services={data.services} open={packageDialog} saving={saving} error={mutationError} onClose={closeDialogs} onSave={async (components) => { if (selected && await mutate(`/api/dashboard/catalog/packages/${selected.id}/components`, 'PUT', { components })) closeDialogs(); }} />
  </div>;
}
