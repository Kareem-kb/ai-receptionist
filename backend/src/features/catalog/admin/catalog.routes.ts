import { Router, type Request, type Response } from 'express';
import { pool } from '@/platform/database/pool.js';
import { getClinicYmd } from '@/platform/time/clinic-time.js';
import {
  authenticatedRole,
  authenticatedUser,
  requireCatalogAccess,
} from '@/platform/auth/auth.middleware.js';
import { catalogCommandsRouter } from './catalog.commands.js';

export const catalogDashboardRouter = Router();

const loadCatalog = async (req: Request, res: Response) => {
  try {
    const clinicDate = getClinicYmd();
    const [
      services,
      variants,
      prices,
      components,
      offers,
      doctors,
      guidance,
      departments,
      changes,
      imported,
      validation,
    ] = await Promise.all([
      pool.query(`SELECT id, code, nphies_code AS "nphiesCode", loinc_code AS "loincCode",
        name_en AS "nameEn", name_ar AS "nameAr", description_en AS "descriptionEn",
        description_ar AS "descriptionAr", category, department, unit,
        adult_applicable AS "adultApplicable", pediatric_applicable AS "pediatricApplicable",
        min_age_years::float8 AS "minAgeYears", max_age_years::float8 AS "maxAgeYears",
        assessment_required AS "assessmentRequired", prescription_required AS "prescriptionRequired",
        physician_order_required AS "physicianOrderRequired", safety_level AS "safetyLevel",
        safety_notes_en AS "safetyNotesEn", safety_notes_ar AS "safetyNotesAr",
        search_aliases_en AS "searchAliasesEn", search_aliases_ar AS "searchAliasesAr",
        status, source, approver, review_date::text AS "reviewDate", updated_at AS "updatedAt"
        FROM private.catalog_services ORDER BY category, name_en`),
      pool.query(`SELECT id, service_id AS "serviceId", code, scope_type AS "scopeType",
        doctor_id AS "doctorId", department, doctor_rank AS "doctorRank",
        adult_applicable AS "adultApplicable", pediatric_applicable AS "pediatricApplicable",
        min_age_years::float8 AS "minAgeYears", max_age_years::float8 AS "maxAgeYears",
        name_en AS "nameEn", name_ar AS "nameAr", status
        FROM private.service_variants ORDER BY service_id, code`),
      pool.query(
        `SELECT p.id, p.service_id AS "serviceId", p.variant_id AS "variantId",
        v.code AS "variantCode", v.name_en AS "variantNameEn", v.name_ar AS "variantNameAr",
        p.version, p.price_type AS "priceType", p.amount_min::float8 AS "amountMin",
        p.amount_max::float8 AS "amountMax", p.currency, p.insurance_note_en AS "insuranceNoteEn",
        p.insurance_note_ar AS "insuranceNoteAr", p.inclusions_en AS "inclusionsEn",
        p.inclusions_ar AS "inclusionsAr", p.exclusions_en AS "exclusionsEn",
        p.exclusions_ar AS "exclusionsAr", p.required_consumables_en AS "requiredConsumablesEn",
        p.required_consumables_ar AS "requiredConsumablesAr", p.effective_from::text AS "effectiveFrom",
        p.effective_to::text AS "effectiveTo", p.source_kind AS "sourceKind", p.source,
        p.approval_status AS "approvalStatus", p.approver, p.review_date::text AS "reviewDate",
        p.created_at AS "createdAt",
        (price_service.status = 'active'
          AND p.approval_status = 'approved' AND p.source_kind = 'clinic'
          AND (p.variant_id IS NULL OR v.status = 'active')
          AND p.effective_from <= $1::date AND (p.effective_to IS NULL OR p.effective_to >= $1::date)) AS "isCurrent"
        FROM private.service_price_versions p
        JOIN private.catalog_services price_service ON price_service.id = p.service_id
        LEFT JOIN private.service_variants v ON v.id = p.variant_id AND v.service_id = p.service_id
        ORDER BY p.service_id, p.version DESC`,
        [clinicDate]
      ),
      pool.query(`SELECT pc.package_service_id AS "packageServiceId", pc.component_service_id AS "serviceId",
        s.code AS "serviceCode", s.name_en AS "serviceNameEn", s.name_ar AS "serviceNameAr",
        pc.quantity::float8, pc.notes_en AS "notesEn", pc.notes_ar AS "notesAr"
        FROM private.package_components pc
        JOIN private.catalog_services s ON s.id = pc.component_service_id
        ORDER BY pc.package_service_id, s.name_en`),
      pool.query(`SELECT offer.id, offer.code, offer.name_en AS "nameEn",
        offer.name_ar AS "nameAr", offer.description_en AS "descriptionEn",
        offer.description_ar AS "descriptionAr", offer.service_id AS "serviceId",
        offer.category, offer.department, offer.discount_type AS "discountType",
        offer.discount_value::float8 AS "discountValue", offer.eligibility,
        offer.starts_at AS "startsAt", offer.ends_at AS "endsAt", offer.priority,
        offer.status, offer.approver, offer.review_date::text AS "reviewDate",
        offer.updated_at AS "updatedAt",
        CASE
          WHEN offer.status <> 'active' THEN offer.status
          WHEN offer.starts_at > now() THEN 'scheduled'
          WHEN offer.ends_at IS NOT NULL AND offer.ends_at < now() THEN 'expired'
          WHEN offer.service_id IS NOT NULL AND service.status IS DISTINCT FROM 'active'
            THEN 'ineffective'
          ELSE 'effective'
        END AS "effectiveState",
        (offer.status='active' AND offer.starts_at <= now()
          AND (offer.ends_at IS NULL OR offer.ends_at >= now())
          AND (offer.service_id IS NULL OR service.status='active')) AS "isEffective"
        FROM private.offers offer
        LEFT JOIN private.catalog_services service ON service.id=offer.service_id
        ORDER BY offer.priority, offer.starts_at DESC`),
      pool.query(`SELECT p.doctor_id AS "doctorId", d.name, p.name_ar AS "nameAr", d.department,
        d.rank, d.languages, d.clinical_focus AS "clinicalFocus",
        d.schedule_summary AS "scheduleSummary",
        p.biography_en AS "biographyEn", p.biography_ar AS "biographyAr",
        p.expertise_en AS "expertiseEn", p.expertise_ar AS "expertiseAr",
        p.symptom_keywords_en AS "symptomKeywordsEn", p.symptom_keywords_ar AS "symptomKeywordsAr",
        p.age_groups AS "ageGroups", p.status, p.approver, p.review_date::text AS "reviewDate",
        p.updated_at AS "updatedAt" FROM private.doctor_profiles p
        JOIN public.doctors d ON d.id = p.doctor_id ORDER BY d.department, d.name`),
      pool.query(`SELECT id, code, topic_en AS "topicEn", topic_ar AS "topicAr",
        symptom_keywords_en AS "symptomKeywordsEn", symptom_keywords_ar AS "symptomKeywordsAr",
        red_flags_en AS "redFlagsEn", red_flags_ar AS "redFlagsAr",
        comfort_guidance_en AS "comfortGuidanceEn", comfort_guidance_ar AS "comfortGuidanceAr",
        recommended_department AS "recommendedDepartment", safety_level AS "safetyLevel",
        escalation_en AS "escalationEn", escalation_ar AS "escalationAr",
        status, source, clinical_approver AS "clinicalApprover", review_date::text AS "reviewDate",
        updated_at AS "updatedAt" FROM private.care_guidance_cards ORDER BY topic_en`),
      pool.query(`SELECT id, name_en AS "nameEn", name_ar AS "nameAr",
        created_at AS "createdAt", updated_at AS "updatedAt"
        FROM private.catalog_departments ORDER BY name_en`),
      pool.query(`SELECT id, entity_type AS "entityType", entity_id AS "entityId",
        entity_code AS "entityCode", action, actor_role AS "actorRole", actor_email AS "actorEmail",
        before_data AS "beforeData", after_data AS "afterData", notes, created_at AS "createdAt"
        FROM private.catalog_change_events ORDER BY created_at DESC LIMIT 100`),
      pool.query(`SELECT catalog_version AS "catalogVersion", imported_at AS "importedAt"
        FROM private.catalog_imports ORDER BY imported_at DESC LIMIT 1`),
      pool.query(
        `SELECT error_code AS code, entity_code AS entity, detail
        FROM private.validate_outpatient_catalog($1::date)`,
        [clinicDate]
      ),
    ]);

    const variantsByService = new Map<string, unknown[]>();
    for (const variant of variants.rows) {
      const serviceId = String(variant.serviceId);
      variantsByService.set(serviceId, [...(variantsByService.get(serviceId) ?? []), variant]);
    }
    const pricesByService = new Map<string, unknown[]>();
    for (const price of prices.rows) {
      const serviceId = String(price.serviceId);
      pricesByService.set(serviceId, [...(pricesByService.get(serviceId) ?? []), price]);
    }
    const componentsByPackage = new Map<string, unknown[]>();
    for (const component of components.rows) {
      const packageId = String(component.packageServiceId);
      componentsByPackage.set(packageId, [
        ...(componentsByPackage.get(packageId) ?? []),
        component,
      ]);
    }

    const role = authenticatedRole(req);
    const user = authenticatedUser(req);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      access: {
        role,
        canManage: role === 'admin',
        canApproveGuidance:
          role === 'clinician' ||
          (role === 'admin' && user?.app_metadata?.clinical_approver === true),
      },
      summary: {
        ...(imported.rows[0] ?? { catalogVersion: null, importedAt: null }),
        services: services.rows.length,
        activeServices: services.rows.filter((service) => service.status === 'active').length,
        approvedCurrentPrices: prices.rows.filter((price) => price.isCurrent).length,
        activeOffers: offers.rows.filter((offer) => offer.isEffective === true).length,
        pendingGuidance: guidance.rows.filter((card) => card.status === 'draft').length,
        approvedGuidance: guidance.rows.filter((card) => card.status === 'approved').length,
        careGuidanceReady: guidance.rows.some((card) => card.status === 'approved'),
        careGuidanceStatus: guidance.rows.some((card) => card.status === 'approved')
          ? 'clinician_approved_guidance_available'
          : 'pending_clinician_approval_using_conservative_fallback',
        validationIssues: validation.rows,
      },
      services: services.rows.map((service) => ({
        ...service,
        variants: variantsByService.get(String(service.id)) ?? [],
        priceVersions: pricesByService.get(String(service.id)) ?? [],
        packageComponents: componentsByPackage.get(String(service.id)) ?? [],
      })),
      offers: offers.rows,
      doctorProfiles: doctors.rows,
      careGuidance: guidance.rows,
      departments: departments.rows,
      recentChanges: changes.rows,
    });
  } catch (error) {
    console.error('Failed to load catalog dashboard:', error);
    res.status(500).json({ error: 'Failed to load catalog management data.' });
  }
};

catalogDashboardRouter.get('/catalog', requireCatalogAccess, loadCatalog);

catalogDashboardRouter.use(catalogCommandsRouter);
