import { requestJson } from '@/shared/lib/http';
import type {
  BusinessProfile,
  CatalogCategory,
  CatalogDashboardData,
  CatalogPerson,
  CatalogPromotion,
  CatalogService,
  ClinicalRule,
  ClinicalRuleInput,
  Closure,
  KnowledgeDocument,
  KnowledgeDocumentInput,
  OpeningHour,
  PersonInput,
  PromotionInput,
  ServiceComponent,
  ServiceInput,
} from './catalog.types';

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const getCatalog = (accessToken: string, bypassCache = false) =>
  requestJson<CatalogDashboardData>('/api/dashboard/catalog', accessToken, {
    cache: bypassCache ? 'no-store' : 'default',
  });

export const updateProfile = (
  accessToken: string,
  body: {
    businessType: string;
    name: string;
    currency: string;
    defaultLanguage: 'en';
    timezone: string;
    phone: string | null;
    whatsappAccountId: string | null;
    addressText: string | null;
    mapUrl: string | null;
    parkingText: string | null;
    bookingHorizonDays: number;
    slotIntervalMinutes: number;
  },
) => requestJson<BusinessProfile>('/api/dashboard/catalog/profile', accessToken, json('PATCH', body));

export const replaceOpeningHours = (
  accessToken: string,
  openingHours: Array<{ dayOfWeek: number; startLocal: string; endLocal: string }>,
) =>
  requestJson<{ openingHours: OpeningHour[] }>(
    '/api/dashboard/catalog/opening-hours',
    accessToken,
    json('PUT', { openingHours }),
  );

export const replaceClosures = (
  accessToken: string,
  closures: Array<{ closedOn: string; reason: string | null }>,
) =>
  requestJson<{ closures: Closure[] }>(
    '/api/dashboard/catalog/closures',
    accessToken,
    json('PUT', { closures }),
  );

export const saveCategory = (accessToken: string, name: string, id?: string) =>
  requestJson<CatalogCategory>(
    id ? `/api/dashboard/catalog/categories/${id}` : '/api/dashboard/catalog/categories',
    accessToken,
    json(id ? 'PATCH' : 'POST', { name }),
  );

export const deleteCategory = (accessToken: string, id: string) =>
  requestJson<{ id: string }>(
    `/api/dashboard/catalog/categories/${id}`,
    accessToken,
    json('DELETE'),
  );

export const saveService = (accessToken: string, body: ServiceInput, id?: string) =>
  requestJson<CatalogService>(
    id ? `/api/dashboard/catalog/services/${id}` : '/api/dashboard/catalog/services',
    accessToken,
    json(id ? 'PATCH' : 'POST', body),
  );

export const deleteService = (accessToken: string, id: string) =>
  requestJson<{ id: string }>(
    `/api/dashboard/catalog/services/${id}`,
    accessToken,
    json('DELETE'),
  );

export const replacePackageComponents = (
  accessToken: string,
  id: string,
  components: Array<{ serviceId: string; quantity: number }>,
) =>
  requestJson<{ components: ServiceComponent[] }>(
    `/api/dashboard/catalog/packages/${id}/components`,
    accessToken,
    json('PUT', { components }),
  );

export const savePromotion = (accessToken: string, body: PromotionInput, id?: string) =>
  requestJson<CatalogPromotion & { serviceIds: string[] }>(
    id ? `/api/dashboard/catalog/promotions/${id}` : '/api/dashboard/catalog/promotions',
    accessToken,
    json(id ? 'PATCH' : 'POST', body),
  );

export const savePerson = (accessToken: string, body: PersonInput, id?: string) =>
  requestJson<CatalogPerson & { serviceIds: string[] }>(
    id ? `/api/dashboard/catalog/people/${id}` : '/api/dashboard/catalog/people',
    accessToken,
    json(id ? 'PATCH' : 'POST', body),
  );

export const replacePersonWorkingHours = (
  accessToken: string,
  id: string,
  workingHours: Array<{ dayOfWeek: number; startLocal: string; endLocal: string }>,
) =>
  requestJson<{ workingHours: OpeningHour[] }>(
    `/api/dashboard/catalog/people/${id}/working-hours`,
    accessToken,
    json('PUT', { workingHours }),
  );

export const saveClinicalRule = (
  accessToken: string,
  body: ClinicalRuleInput,
  id?: string,
) =>
  requestJson<ClinicalRule>(
    id ? `/api/dashboard/catalog/clinical-rules/${id}` : '/api/dashboard/catalog/clinical-rules',
    accessToken,
    json(id ? 'PATCH' : 'POST', body),
  );

export const deleteClinicalRule = (accessToken: string, id: string) =>
  requestJson<{ id: string }>(
    `/api/dashboard/catalog/clinical-rules/${id}`,
    accessToken,
    json('DELETE'),
  );

export const saveKnowledgeDocument = (
  accessToken: string,
  body: KnowledgeDocumentInput,
  id?: string,
) =>
  requestJson<KnowledgeDocument & { chunkCount: number }>(
    id
      ? `/api/dashboard/catalog/knowledge-documents/${id}`
      : '/api/dashboard/catalog/knowledge-documents',
    accessToken,
    json(id ? 'PATCH' : 'POST', body),
  );

export const deleteKnowledgeDocument = (accessToken: string, id: string) =>
  requestJson<{ id: string }>(
    `/api/dashboard/catalog/knowledge-documents/${id}`,
    accessToken,
    json('DELETE'),
  );
