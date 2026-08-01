export type PublicationStatus = 'draft' | 'approved';
export type PersonType =
  | 'administrator'
  | 'staff'
  | 'doctor'
  | 'lab_technician'
  | 'stylist'
  | 'technician'
  | 'other';
export type RuleType = 'preparation' | 'eligibility' | 'restriction' | 'aftercare' | 'warning';

export interface BusinessProfile {
  id: number;
  business_type: string;
  name: string;
  currency: string;
  default_language: 'en';
  timezone: string;
  phone: string | null;
  whatsapp_account_id: string | null;
  address_text: string | null;
  map_url: string | null;
  parking_text: string | null;
  booking_horizon_days: number;
  slot_interval_minutes: number;
  updated_at: string;
}

export interface OpeningHour {
  day_of_week: number;
  start_local: string;
  end_local: string;
}

export interface Closure {
  closed_on: string;
  reason: string | null;
  created_at: string;
}

export interface CatalogCategory {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface CatalogService {
  id: string;
  category_id: string;
  title: string;
  description: string | null;
  keywords: string[];
  price: number | string;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  publication_status: PublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface CatalogPromotion {
  id: string;
  title: string;
  description: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number | string;
  starts_at: string | null;
  ends_at: string | null;
  publication_status: PublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface PromotionService {
  promotion_id: string;
  service_id: string;
}

export interface ServiceComponent {
  package_service_id: string;
  component_service_id: string;
  quantity: number | string;
}

export interface ProfessionalData {
  display_name_ar?: string | null;
  department?: string | null;
  specialty?: string | null;
  rank?: string | null;
  expertise_en?: string[];
  expertise_ar?: string[];
}

export interface CatalogPerson {
  id: string;
  auth_user_id: string | null;
  person_type: PersonType;
  display_name: string;
  description: string | null;
  spoken_languages: string[];
  is_bookable: boolean;
  professional_data: ProfessionalData;
  created_at: string;
  updated_at: string;
}

export interface PersonService {
  person_id: string;
  service_id: string;
}

export interface PersonWorkingHour extends OpeningHour {
  person_id: string;
}

export interface KnowledgeDocument {
  id: string;
  document_type: string;
  service_id: string | null;
  person_id: string | null;
  source_content: string;
  content_hash: string;
  publication_status: PublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface ClinicalRule {
  id: string;
  service_id: string;
  rule_type: RuleType;
  rule_text: string | null;
  rule_data: Record<string, unknown>;
  publication_status: PublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface CatalogDashboardData {
  profile: BusinessProfile | null;
  openingHours: OpeningHour[];
  closures: Closure[];
  categories: CatalogCategory[];
  services: CatalogService[];
  promotions: CatalogPromotion[];
  promotionServices: PromotionService[];
  serviceComponents: ServiceComponent[];
  people: CatalogPerson[];
  personServices: PersonService[];
  personWorkingHours: PersonWorkingHour[];
  knowledgeDocuments: KnowledgeDocument[];
  clinicalRules: ClinicalRule[];
}

export interface ServiceInput {
  categoryId: string;
  title: string;
  description: string | null;
  keywords: string[];
  price: number;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  publicationStatus: PublicationStatus;
}

export interface PromotionInput {
  title: string;
  description: string | null;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  startsAt: string | null;
  endsAt: string | null;
  publicationStatus: PublicationStatus;
  serviceIds: string[];
}

export interface PersonInput {
  personType: PersonType;
  displayName: string;
  description: string | null;
  spokenLanguages: string[];
  isBookable: boolean;
  professionalData: ProfessionalData;
  serviceIds: string[];
}

export interface ClinicalRuleInput {
  serviceId: string;
  ruleType: RuleType;
  ruleText: string | null;
  ruleData: Record<string, unknown>;
  publicationStatus: PublicationStatus;
}

export interface KnowledgeDocumentInput {
  documentType: string;
  serviceId: string | null;
  personId: string | null;
  sourceContent: string;
  publicationStatus: PublicationStatus;
}
