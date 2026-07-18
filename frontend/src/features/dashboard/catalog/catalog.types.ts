export type CatalogRole = 'admin' | 'staff' | 'clinician';
export type ServiceStatus = 'draft' | 'active' | 'inactive' | 'retired';
export type PriceType = 'fixed' | 'range' | 'starting_at' | 'included' | 'quote_required';
export type PriceApprovalStatus = 'draft' | 'approved' | 'retired';

export interface CatalogVariant {
  id: string;
  code: string;
  scopeType: 'service' | 'doctor' | 'department' | 'rank' | 'age';
  nameEn: string | null;
  nameAr: string | null;
  status: string;
}

export interface CatalogPriceVersion {
  id: string;
  serviceId: string;
  variantId: string | null;
  variantCode: string | null;
  variantNameEn: string | null;
  variantNameAr: string | null;
  version: number;
  priceType: PriceType;
  amountMin: number | null;
  amountMax: number | null;
  currency: 'SAR';
  insuranceNoteEn: string;
  insuranceNoteAr: string;
  inclusionsEn: string[];
  inclusionsAr: string[];
  exclusionsEn: string[];
  exclusionsAr: string[];
  requiredConsumablesEn: string[];
  requiredConsumablesAr: string[];
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceKind: 'clinic' | 'benchmark';
  source: string;
  approvalStatus: PriceApprovalStatus;
  approver: string | null;
  reviewDate: string | null;
  isCurrent: boolean;
}

export interface PackageComponent {
  packageServiceId: string;
  serviceId: string;
  serviceCode: string;
  serviceNameEn: string;
  serviceNameAr: string;
  quantity: number;
  notesEn: string;
  notesAr: string;
}

export interface CatalogService {
  id: string;
  code: string;
  nphiesCode: string | null;
  loincCode: string | null;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  category: string;
  department: string | null;
  unit: string;
  adultApplicable: boolean;
  pediatricApplicable: boolean;
  minAgeYears: number | null;
  maxAgeYears: number | null;
  assessmentRequired: boolean;
  prescriptionRequired: boolean;
  physicianOrderRequired: boolean;
  safetyLevel: string;
  safetyNotesEn: string;
  safetyNotesAr: string;
  status: ServiceStatus;
  source: string;
  approver: string | null;
  reviewDate: string | null;
  updatedAt: string;
  variants: CatalogVariant[];
  priceVersions: CatalogPriceVersion[];
  packageComponents: PackageComponent[];
}

export interface CatalogOffer {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  serviceId: string | null;
  category: string | null;
  department: string | null;
  discountType: 'percentage' | 'fixed_amount' | 'fixed_price' | 'informational';
  discountValue: number | null;
  eligibility: Record<string, unknown>;
  startsAt: string;
  endsAt: string | null;
  priority: number;
  status: 'draft' | 'active' | 'inactive' | 'expired';
  approver: string | null;
  reviewDate: string | null;
}

export interface CatalogDoctorProfile {
  doctorId: string;
  name: string;
  nameAr: string;
  department: string;
  rank: string;
  biographyEn: string;
  biographyAr: string;
  expertiseEn: string[];
  expertiseAr: string[];
  symptomKeywordsEn: string[];
  symptomKeywordsAr: string[];
  ageGroups: string[];
  status: 'active' | 'inactive';
  approver: string | null;
  reviewDate: string | null;
}

export interface CatalogGuidanceCard {
  id: string;
  code: string;
  topicEn: string;
  topicAr: string;
  redFlagsEn: string[];
  redFlagsAr: string[];
  comfortGuidanceEn: string[];
  comfortGuidanceAr: string[];
  recommendedDepartment: string | null;
  safetyLevel: 'routine' | 'urgent' | 'emergency';
  escalationEn: string;
  escalationAr: string;
  status: 'draft' | 'approved' | 'retired';
  clinicalApprover: string | null;
  reviewDate: string | null;
}

export interface CatalogChangeEvent {
  id: string;
  entityType: string;
  entityId: string | null;
  entityCode: string;
  action: string;
  actorRole: string;
  actorEmail: string | null;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  notes: string | null;
  createdAt: string;
}

export interface CatalogDashboardData {
  access: {
    role: CatalogRole;
    canManage: boolean;
    canApproveGuidance: boolean;
  };
  summary: {
    catalogVersion: string | null;
    importedAt: string | null;
    services: number;
    activeServices: number;
    approvedCurrentPrices: number;
    activeOffers: number;
    pendingGuidance: number;
    validationIssues: Array<{ code: string; entity: string; detail: string }>;
  };
  services: CatalogService[];
  offers: CatalogOffer[];
  doctorProfiles: CatalogDoctorProfile[];
  careGuidance: CatalogGuidanceCard[];
  recentChanges: CatalogChangeEvent[];
}
