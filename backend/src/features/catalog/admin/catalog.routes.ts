import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { z } from 'zod';
import {
  authenticatedPerson,
  requireCatalogAccess,
} from '@/platform/auth/auth.middleware.js';
import { pool } from '@/platform/database/pool.js';
import { withTransaction } from '@/platform/database/transaction.js';
import { embedKnowledgeDocuments } from '@/platform/database/vector-store.js';

export const catalogDashboardRouter = Router();

const idSchema = z.string().uuid();
const publicationStatus = z.enum(['draft', 'approved']);
const categoryInput = z.object({ name: z.string().trim().min(1).max(120) });
const serviceInput = z.object({
  categoryId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  keywords: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  price: z.coerce.number().nonnegative().max(9999999999),
  durationMinutes: z.coerce.number().int().positive().max(1440),
  bufferBeforeMinutes: z.coerce.number().int().nonnegative().max(1440).default(0),
  bufferAfterMinutes: z.coerce.number().int().nonnegative().max(1440).default(0),
  publicationStatus: publicationStatus.default('draft'),
});
const promotionInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  discountType: z.enum(['percentage', 'fixed']),
  discountValue: z.coerce.number().nonnegative(),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
  publicationStatus: publicationStatus.default('draft'),
  serviceIds: z.array(z.string().uuid()).min(1),
});
const personInput = z.object({
  personType: z.enum([
    'administrator',
    'staff',
    'doctor',
    'lab_technician',
    'stylist',
    'technician',
    'other',
  ]),
  displayName: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).nullable().optional(),
  spokenLanguages: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  isBookable: z.boolean().default(false),
  professionalData: z
    .object({
      display_name_ar: z.string().trim().max(160).nullable().optional(),
      department: z.string().trim().max(160).nullable().optional(),
      specialty: z.string().trim().max(160).nullable().optional(),
      rank: z.string().trim().max(120).nullable().optional(),
      expertise_en: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
      expertise_ar: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
    })
    .strict()
    .default({}),
  serviceIds: z.array(z.string().uuid()).default([]),
});
const clinicalRuleInput = z.object({
  serviceId: z.string().uuid(),
  ruleType: z.enum(['preparation', 'eligibility', 'restriction', 'aftercare', 'warning']),
  ruleText: z.string().trim().max(4000).nullable().optional(),
  ruleData: z.record(z.string(), z.unknown()).default({}),
  publicationStatus: publicationStatus.default('draft'),
});
const knowledgeDocumentInput = z.object({
  documentType: z.string().trim().min(1).max(120),
  serviceId: z.string().uuid().nullable().optional(),
  personId: z.string().uuid().nullable().optional(),
  sourceContent: z.string().trim().min(1).max(100_000),
  publicationStatus: publicationStatus.default('draft'),
});
const businessProfileInput = z.object({
  businessType: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/),
  defaultLanguage: z.literal('en'),
  timezone: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).nullable().optional(),
  whatsappAccountId: z.string().trim().max(200).nullable().optional(),
  addressText: z.string().trim().max(2000).nullable().optional(),
  mapUrl: z.string().url().max(2000).nullable().optional(),
  parkingText: z.string().trim().max(2000).nullable().optional(),
  bookingHorizonDays: z.coerce.number().int().positive().max(730),
  slotIntervalMinutes: z.coerce.number().int().positive().max(240),
});
const workingHoursInput = z
  .array(
    z.object({
      dayOfWeek: z.coerce.number().int().min(0).max(6),
      startLocal: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      endLocal: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    })
  )
  .max(50);
const closureInput = z
  .array(
    z.object({
      closedOn: z.string().date(),
      reason: z.string().trim().max(500).nullable().optional(),
    })
  )
  .max(730);

const hasDuplicateOpeningHours = (rows: z.infer<typeof workingHoursInput>) =>
  new Set(rows.map((row) => `${row.dayOfWeek}:${row.startLocal}:${row.endLocal}`)).size !==
  rows.length;
const hasDuplicateClosures = (rows: z.infer<typeof closureInput>) =>
  new Set(rows.map((row) => row.closedOn)).size !== rows.length;

const issue = (error: z.ZodError) => error.issues[0]?.message ?? 'Invalid request';
const actorId = (request: Parameters<typeof authenticatedPerson>[0]) =>
  authenticatedPerson(request)?.id;

catalogDashboardRouter.get('/catalog', requireCatalogAccess, async (_req, res) => {
  try {
    const [
      profile,
      openingHours,
      closures,
      categories,
      services,
      promotions,
      promotionServices,
      components,
      people,
      qualifications,
      personWorkingHours,
      knowledgeDocuments,
      clinicalRules,
    ] = await Promise.all([
      pool.query(
        `SELECT id, business_type, name, currency, default_language, timezone,
                phone, whatsapp_account_id, address_text, map_url, parking_text,
                booking_horizon_days, slot_interval_minutes, updated_at
           FROM business.profile
          WHERE id = 1`
      ),
      pool.query(
        `SELECT day_of_week, start_local, end_local
           FROM scheduling.opening_hours
          ORDER BY day_of_week, start_local`
      ),
      pool.query(
        `SELECT to_char(closed_on, 'YYYY-MM-DD') AS closed_on,
                reason, created_at
           FROM scheduling.closures
          ORDER BY closed_on`
      ),
      pool.query(
        `SELECT id, name, created_at, updated_at
           FROM catalog.categories
          ORDER BY name, id`
      ),
      pool.query(
        `SELECT id, category_id, title, description, keywords, price,
                duration_minutes, buffer_before_minutes, buffer_after_minutes,
                publication_status, created_at, updated_at
           FROM catalog.services
          ORDER BY title, id`
      ),
      pool.query(
        `SELECT id, title, description, discount_type, discount_value,
                starts_at, ends_at, publication_status, created_at, updated_at
           FROM catalog.promotions
          ORDER BY title, id`
      ),
      pool.query(
        `SELECT promotion_id, service_id
           FROM catalog.promotion_services
          ORDER BY promotion_id, service_id`
      ),
      pool.query(
        `SELECT package_service_id, component_service_id, quantity
           FROM catalog.service_components
          ORDER BY package_service_id, component_service_id`
      ),
      pool.query(
        `SELECT id, auth_user_id, person_type, display_name, description,
                spoken_languages, is_bookable, professional_data, created_at, updated_at
           FROM business.people
          ORDER BY display_name, id`
      ),
      pool.query(
        `SELECT person_id, service_id
           FROM scheduling.person_services
          ORDER BY person_id, service_id`
      ),
      pool.query(
        `SELECT person_id, day_of_week, start_local, end_local
           FROM scheduling.person_working_hours
          ORDER BY person_id, day_of_week, start_local`
      ),
      pool.query(
        `SELECT id, document_type, service_id, person_id, source_content,
                content_hash, publication_status, created_at, updated_at
           FROM knowledge.documents
          ORDER BY updated_at DESC, id`
      ),
      pool.query(
        `SELECT id, service_id, rule_type, rule_text, rule_data,
                publication_status, created_at, updated_at
           FROM clinical.service_rules
          ORDER BY updated_at DESC, id`
      ),
    ]);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      profile: profile.rows[0] ?? null,
      openingHours: openingHours.rows,
      closures: closures.rows,
      categories: categories.rows,
      services: services.rows,
      promotions: promotions.rows,
      promotionServices: promotionServices.rows,
      serviceComponents: components.rows,
      people: people.rows,
      personServices: qualifications.rows,
      personWorkingHours: personWorkingHours.rows,
      knowledgeDocuments: knowledgeDocuments.rows,
      clinicalRules: clinicalRules.rows,
    });
  } catch (error) {
    console.error('Failed to load simplified catalog:', error);
    res.status(500).json({ error: 'Failed to load catalog' });
  }
});

catalogDashboardRouter.patch('/catalog/profile', requireCatalogAccess, async (req, res) => {
  const parsed = businessProfileInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  const value = parsed.data;
  try {
    const result = await withTransaction(
      (client) =>
        client.query(
          `UPDATE business.profile
         SET business_type=$1,
             name=$2,
             currency=$3,
             default_language=$4,
             timezone=$5,
             phone=$6,
             whatsapp_account_id=$7,
             address_text=$8,
             map_url=$9,
             parking_text=$10,
             booking_horizon_days=$11,
             slot_interval_minutes=$12
         WHERE id=1
         RETURNING *`,
          [
            value.businessType,
            value.name,
            value.currency,
            value.defaultLanguage,
            value.timezone,
            value.phone ?? null,
            value.whatsappAccountId ?? null,
            value.addressText ?? null,
            value.mapUrl ?? null,
            value.parkingText ?? null,
            value.bookingHorizonDays,
            value.slotIntervalMinutes,
          ]
        ),
      actorId(req)
    );
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Failed to update business profile:', error);
    res.status(409).json({ error: 'Business profile could not be updated' });
  }
});

catalogDashboardRouter.put('/catalog/opening-hours', requireCatalogAccess, async (req, res) => {
  const parsed = workingHoursInput.safeParse(req.body?.openingHours);
  if (
    !parsed.success ||
    parsed.data.some((row) => row.startLocal >= row.endLocal) ||
    hasDuplicateOpeningHours(parsed.data)
  ) {
    return void res.status(400).json({ error: 'Invalid opening hours' });
  }
  try {
    const result = await withTransaction(async (client) => {
      await client.query('DELETE FROM scheduling.opening_hours');
      if (parsed.data.length) {
        await client.query(
          `INSERT INTO scheduling.opening_hours (day_of_week, start_local, end_local)
           SELECT input.day_of_week, input.start_local, input.end_local
             FROM unnest(
               $1::smallint[],
               $2::time[],
               $3::time[]
             ) AS input(day_of_week, start_local, end_local)`,
          [
            parsed.data.map((row) => row.dayOfWeek),
            parsed.data.map((row) => row.startLocal),
            parsed.data.map((row) => row.endLocal),
          ]
        );
      }
      return client.query(
        `SELECT day_of_week, start_local, end_local
           FROM scheduling.opening_hours
          ORDER BY day_of_week, start_local`
      );
    }, actorId(req));
    res.json({ openingHours: result.rows });
  } catch (error) {
    console.error('Failed to save opening hours:', error);
    res.status(409).json({ error: 'Opening hours could not be saved' });
  }
});

catalogDashboardRouter.put('/catalog/closures', requireCatalogAccess, async (req, res) => {
  const parsed = closureInput.safeParse(req.body?.closures);
  if (!parsed.success || hasDuplicateClosures(parsed.data)) {
    return void res.status(400).json({ error: 'Invalid closure dates' });
  }
  try {
    const result = await withTransaction(async (client) => {
      await client.query('DELETE FROM scheduling.closures');
      if (parsed.data.length) {
        await client.query(
          `INSERT INTO scheduling.closures (closed_on, reason)
           SELECT input.closed_on, input.reason
             FROM unnest(
               $1::date[],
               $2::text[]
             ) AS input(closed_on, reason)`,
          [
            parsed.data.map((row) => row.closedOn),
            parsed.data.map((row) => row.reason ?? null),
          ]
        );
      }
      return client.query(
        `SELECT to_char(closed_on, 'YYYY-MM-DD') AS closed_on,
                reason, created_at
           FROM scheduling.closures
          ORDER BY closed_on`
      );
    }, actorId(req));
    res.json({ closures: result.rows });
  } catch (error) {
    console.error('Failed to save closure dates:', error);
    res.status(409).json({ error: 'Closure dates could not be saved' });
  }
});

catalogDashboardRouter.put(
  '/catalog/people/:id/working-hours',
  requireCatalogAccess,
  async (req, res) => {
    const personId = idSchema.safeParse(req.params.id);
    const parsed = workingHoursInput.safeParse(req.body?.workingHours);
    if (!personId.success || !parsed.success) {
      return void res.status(400).json({ error: 'Invalid working hours' });
    }
    if (parsed.data.some((row) => row.startLocal >= row.endLocal)) {
      return void res.status(400).json({ error: 'Working-hour start must be before end' });
    }
    try {
      const result = await withTransaction(async (client) => {
        const person = await client.query('SELECT id FROM business.people WHERE id=$1 FOR UPDATE', [
          personId.data,
        ]);
        if (!person.rowCount) return null;
        await client.query('DELETE FROM scheduling.person_working_hours WHERE person_id=$1', [
          personId.data,
        ]);
        if (parsed.data.length) {
          await client.query(
            `INSERT INTO scheduling.person_working_hours (
               person_id, day_of_week, start_local, end_local
             )
             SELECT $1, input.day_of_week, input.start_local, input.end_local
             FROM unnest(
               $2::smallint[],
               $3::time[],
               $4::time[]
             ) AS input(day_of_week, start_local, end_local)`,
            [
              personId.data,
              parsed.data.map((row) => row.dayOfWeek),
              parsed.data.map((row) => row.startLocal),
              parsed.data.map((row) => row.endLocal),
            ]
          );
        }
        return client.query(
          `SELECT person_id, day_of_week, start_local, end_local
           FROM scheduling.person_working_hours
           WHERE person_id=$1
           ORDER BY day_of_week, start_local`,
          [personId.data]
        );
      }, actorId(req));
      if (!result) return void res.status(404).json({ error: 'Person not found' });
      res.json({ workingHours: result.rows });
    } catch (error) {
      console.error('Failed to save person working hours:', error);
      res.status(409).json({ error: 'Working hours could not be saved' });
    }
  }
);

catalogDashboardRouter.post('/catalog/categories', requireCatalogAccess, async (req, res) => {
  const parsed = categoryInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  try {
    const result = await withTransaction(
      (client) =>
        client.query(`INSERT INTO catalog.categories (name) VALUES ($1) RETURNING *`, [
          parsed.data.name,
        ]),
      actorId(req)
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Failed to create category:', error);
    res.status(409).json({ error: 'Category could not be created' });
  }
});

catalogDashboardRouter.patch('/catalog/categories/:id', requireCatalogAccess, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = categoryInput.safeParse(req.body);
  if (!id.success || !parsed.success)
    return void res.status(400).json({ error: 'Invalid category' });
  try {
    const result = await withTransaction(
      (client) =>
        client.query(`UPDATE catalog.categories SET name = $2 WHERE id = $1 RETURNING *`, [
          id.data,
          parsed.data.name,
        ]),
      actorId(req)
    );
    if (!result.rowCount) return void res.status(404).json({ error: 'Category not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Failed to update category:', error);
    res.status(409).json({ error: 'Category could not be updated' });
  }
});

catalogDashboardRouter.delete('/catalog/categories/:id', requireCatalogAccess, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid category ID' });
  try {
    const result = await withTransaction(
      (client) =>
        client.query('DELETE FROM catalog.categories WHERE id = $1 RETURNING id', [id.data]),
      actorId(req)
    );
    if (!result.rowCount) return void res.status(404).json({ error: 'Category not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Failed to delete category:', error);
    res.status(409).json({ error: 'Category is still used by a service' });
  }
});

const saveService = async (req: Request, res: Response, id?: string) => {
  const parsed = serviceInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  const values = parsed.data;
  try {
    const result = await withTransaction(
      (client) =>
        id
          ? client.query(
              `UPDATE catalog.services
              SET category_id = $2, title = $3, description = $4, keywords = $5,
                  price = $6, duration_minutes = $7, buffer_before_minutes = $8,
                  buffer_after_minutes = $9, publication_status = $10
            WHERE id = $1
            RETURNING *`,
              [
                id,
                values.categoryId,
                values.title,
                values.description ?? null,
                values.keywords,
                values.price,
                values.durationMinutes,
                values.bufferBeforeMinutes,
                values.bufferAfterMinutes,
                values.publicationStatus,
              ]
            )
          : client.query(
              `INSERT INTO catalog.services (
             category_id, title, description, keywords, price, duration_minutes,
             buffer_before_minutes, buffer_after_minutes, publication_status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING *`,
              [
                values.categoryId,
                values.title,
                values.description ?? null,
                values.keywords,
                values.price,
                values.durationMinutes,
                values.bufferBeforeMinutes,
                values.bufferAfterMinutes,
                values.publicationStatus,
              ]
            ),
      actorId(req)
    );
    if (id && !result.rowCount) return void res.status(404).json({ error: 'Service not found' });
    res.status(id ? 200 : 201).json(result.rows[0]);
  } catch (error) {
    console.error('Failed to save service:', error);
    res.status(409).json({ error: 'Service could not be saved' });
  }
};

catalogDashboardRouter.post(
  '/catalog/services',
  requireCatalogAccess,
  (req, res) => void saveService(req, res)
);
catalogDashboardRouter.patch('/catalog/services/:id', requireCatalogAccess, (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid service ID' });
  void saveService(req, res, id.data);
});
catalogDashboardRouter.delete('/catalog/services/:id', requireCatalogAccess, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid service ID' });
  try {
    const result = await withTransaction(
      (client) =>
        client.query('DELETE FROM catalog.services WHERE id = $1 RETURNING id', [id.data]),
      actorId(req)
    );
    if (!result.rowCount) return void res.status(404).json({ error: 'Service not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Failed to delete service:', error);
    res.status(409).json({ error: 'Service has dependent records and cannot be deleted' });
  }
});

catalogDashboardRouter.put(
  '/catalog/packages/:id/components',
  requireCatalogAccess,
  async (req, res) => {
    const packageId = idSchema.safeParse(req.params.id);
    const parsed = z
      .array(
        z.object({
          serviceId: z.string().uuid(),
          quantity: z.coerce.number().positive(),
        })
      )
      .safeParse(req.body?.components);
    if (!packageId.success || !parsed.success) {
      return void res.status(400).json({ error: 'Invalid package components' });
    }
    try {
      const components = await withTransaction(async (client) => {
        await client.query('DELETE FROM catalog.service_components WHERE package_service_id = $1', [
          packageId.data,
        ]);
        if (parsed.data.length) {
          await client.query(
            `INSERT INTO catalog.service_components (
             package_service_id, component_service_id, quantity
           )
           SELECT $1, input.service_id, input.quantity
           FROM unnest(
             $2::uuid[],
             $3::numeric[]
           ) AS input(service_id, quantity)`,
            [
              packageId.data,
              parsed.data.map((component) => component.serviceId),
              parsed.data.map((component) => component.quantity),
            ]
          );
        }
        return client.query(
          `SELECT package_service_id, component_service_id, quantity
             FROM catalog.service_components
            WHERE package_service_id = $1
            ORDER BY component_service_id`,
          [packageId.data]
        );
      }, actorId(req));
      res.json({ components: components.rows });
    } catch (error) {
      console.error('Failed to save package components:', error);
      res.status(409).json({ error: 'Package components could not be saved' });
    }
  }
);

const savePromotion = async (req: Request, res: Response, id?: string) => {
  const parsed = promotionInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  try {
    const promotion = await withTransaction(async (client) => {
      const result = id
        ? await client.query(
            `UPDATE catalog.promotions
              SET title=$2, description=$3, discount_type=$4, discount_value=$5,
                  starts_at=$6, ends_at=$7, publication_status=$8
            WHERE id=$1 RETURNING *`,
            [
              id,
              parsed.data.title,
              parsed.data.description ?? null,
              parsed.data.discountType,
              parsed.data.discountValue,
              parsed.data.startsAt ?? null,
              parsed.data.endsAt ?? null,
              parsed.data.publicationStatus,
            ]
          )
        : await client.query(
            `INSERT INTO catalog.promotions (
             title, description, discount_type, discount_value,
             starts_at, ends_at, publication_status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
            [
              parsed.data.title,
              parsed.data.description ?? null,
              parsed.data.discountType,
              parsed.data.discountValue,
              parsed.data.startsAt ?? null,
              parsed.data.endsAt ?? null,
              parsed.data.publicationStatus,
            ]
          );
      if (!result.rowCount) return null;
      const promotionId = result.rows[0].id;
      await client.query('DELETE FROM catalog.promotion_services WHERE promotion_id=$1', [
        promotionId,
      ]);
      await client.query(
        `INSERT INTO catalog.promotion_services (promotion_id, service_id)
         SELECT $1, service_id FROM unnest($2::uuid[]) AS requested(service_id)`,
        [promotionId, parsed.data.serviceIds]
      );
      return { ...result.rows[0], serviceIds: parsed.data.serviceIds };
    }, actorId(req));
    if (!promotion) return void res.status(404).json({ error: 'Promotion not found' });
    res.status(id ? 200 : 201).json(promotion);
  } catch (error) {
    console.error('Failed to save promotion:', error);
    res.status(409).json({ error: 'Promotion could not be saved' });
  }
};

catalogDashboardRouter.post(
  '/catalog/promotions',
  requireCatalogAccess,
  (req, res) => void savePromotion(req, res)
);
catalogDashboardRouter.patch('/catalog/promotions/:id', requireCatalogAccess, (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid promotion ID' });
  void savePromotion(req, res, id.data);
});

const savePerson = async (req: Request, res: Response, id?: string) => {
  const parsed = personInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  try {
    const person = await withTransaction(async (client) => {
      const result = id
        ? await client.query(
            `UPDATE business.people
              SET person_type=$2, display_name=$3, description=$4,
                  spoken_languages=$5, is_bookable=$6, professional_data=$7
            WHERE id=$1 RETURNING *`,
            [
              id,
              parsed.data.personType,
              parsed.data.displayName,
              parsed.data.description ?? null,
              parsed.data.spokenLanguages,
              parsed.data.isBookable,
              parsed.data.professionalData,
            ]
          )
        : await client.query(
            `INSERT INTO business.people (
             person_type, display_name, description, spoken_languages,
             is_bookable, professional_data
           ) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
            [
              parsed.data.personType,
              parsed.data.displayName,
              parsed.data.description ?? null,
              parsed.data.spokenLanguages,
              parsed.data.isBookable,
              parsed.data.professionalData,
            ]
          );
      if (!result.rowCount) return null;
      const personId = result.rows[0].id;
      await client.query('DELETE FROM scheduling.person_services WHERE person_id=$1', [personId]);
      if (parsed.data.serviceIds.length) {
        await client.query(
          `INSERT INTO scheduling.person_services (person_id, service_id)
           SELECT $1, service_id FROM unnest($2::uuid[]) AS requested(service_id)`,
          [personId, parsed.data.serviceIds]
        );
      }
      return { ...result.rows[0], serviceIds: parsed.data.serviceIds };
    }, actorId(req));
    if (!person) return void res.status(404).json({ error: 'Person not found' });
    res.status(id ? 200 : 201).json(person);
  } catch (error) {
    console.error('Failed to save person:', error);
    res.status(409).json({ error: 'Person could not be saved' });
  }
};

catalogDashboardRouter.post(
  '/catalog/people',
  requireCatalogAccess,
  (req, res) => void savePerson(req, res)
);
catalogDashboardRouter.patch('/catalog/people/:id', requireCatalogAccess, (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid person ID' });
  void savePerson(req, res, id.data);
});

const saveClinicalRule = async (req: Request, res: Response, id?: string) => {
  const parsed = clinicalRuleInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  try {
    const result = await withTransaction(
      (client) =>
        id
          ? client.query(
              `UPDATE clinical.service_rules
              SET service_id=$2, rule_type=$3, rule_text=$4,
                  rule_data=$5, publication_status=$6
            WHERE id=$1 RETURNING *`,
              [
                id,
                parsed.data.serviceId,
                parsed.data.ruleType,
                parsed.data.ruleText ?? null,
                parsed.data.ruleData,
                parsed.data.publicationStatus,
              ]
            )
          : client.query(
              `INSERT INTO clinical.service_rules (
             service_id, rule_type, rule_text, rule_data, publication_status
           ) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
              [
                parsed.data.serviceId,
                parsed.data.ruleType,
                parsed.data.ruleText ?? null,
                parsed.data.ruleData,
                parsed.data.publicationStatus,
              ]
            ),
      actorId(req)
    );
    if (id && !result.rowCount) return void res.status(404).json({ error: 'Rule not found' });
    res.status(id ? 200 : 201).json(result.rows[0]);
  } catch (error) {
    console.error('Failed to save clinical rule:', error);
    res.status(409).json({ error: 'Clinical rule could not be saved' });
  }
};

catalogDashboardRouter.post(
  '/catalog/clinical-rules',
  requireCatalogAccess,
  (req, res) => void saveClinicalRule(req, res)
);
catalogDashboardRouter.patch('/catalog/clinical-rules/:id', requireCatalogAccess, (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'Invalid rule ID' });
  void saveClinicalRule(req, res, id.data);
});

catalogDashboardRouter.delete(
  '/catalog/clinical-rules/:id',
  requireCatalogAccess,
  async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return void res.status(400).json({ error: 'Invalid rule ID' });
    const result = await withTransaction(
      (client) =>
        client.query('DELETE FROM clinical.service_rules WHERE id=$1 RETURNING id', [id.data]),
      actorId(req)
    );
    if (!result.rowCount) return void res.status(404).json({ error: 'Rule not found' });
    res.json(result.rows[0]);
  }
);

const saveKnowledgeDocument = async (req: Request, res: Response, id?: string) => {
  const parsed = knowledgeDocumentInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: issue(parsed.error) });
  try {
    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1000,
      chunkOverlap: 200,
    });
    const chunks = await splitter.splitText(parsed.data.sourceContent);
    const embeddings = await embedKnowledgeDocuments(chunks);
    const contentHash = createHash('sha256').update(parsed.data.sourceContent).digest('hex');
    const document = await withTransaction(async (client) => {
      const result = id
        ? await client.query(
            `UPDATE knowledge.documents
           SET document_type=$2,
               service_id=$3,
               person_id=$4,
               source_content=$5,
               content_hash=$6,
               publication_status=$7
           WHERE id=$1
           RETURNING *`,
            [
              id,
              parsed.data.documentType,
              parsed.data.serviceId ?? null,
              parsed.data.personId ?? null,
              parsed.data.sourceContent,
              contentHash,
              parsed.data.publicationStatus,
            ]
          )
        : await client.query(
            `INSERT INTO knowledge.documents (
             document_type,
             service_id,
             person_id,
             source_content,
             content_hash,
             publication_status
           ) VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING *`,
            [
              parsed.data.documentType,
              parsed.data.serviceId ?? null,
              parsed.data.personId ?? null,
              parsed.data.sourceContent,
              contentHash,
              parsed.data.publicationStatus,
            ]
          );
      if (!result.rowCount) return null;
      const documentId = result.rows[0].id;
      await client.query('DELETE FROM knowledge.document_chunks WHERE document_id=$1', [
        documentId,
      ]);
      if (chunks.length) {
        await client.query(
          `INSERT INTO knowledge.document_chunks (
             document_id,
             ordinal,
             content,
             embedding
           )
           SELECT $1,
                  input.ordinality::integer,
                  input.content,
                  input.embedding::extensions.vector
           FROM unnest(
             $2::text[],
             $3::text[]
           ) WITH ORDINALITY AS input(content, embedding, ordinality)`,
          [documentId, chunks, embeddings.map((embedding) => `[${embedding.join(',')}]`)]
        );
      }
      return { ...result.rows[0], chunkCount: chunks.length };
    }, actorId(req));
    if (!document) return void res.status(404).json({ error: 'Knowledge document not found' });
    res.status(id ? 200 : 201).json(document);
  } catch (error) {
    console.error('Failed to save knowledge document:', error);
    res.status(409).json({ error: 'Knowledge document could not be saved' });
  }
};

catalogDashboardRouter.post(
  '/catalog/knowledge-documents',
  requireCatalogAccess,
  (req, res) => void saveKnowledgeDocument(req, res)
);
catalogDashboardRouter.patch(
  '/catalog/knowledge-documents/:id',
  requireCatalogAccess,
  (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return void res.status(400).json({ error: 'Invalid document ID' });
    void saveKnowledgeDocument(req, res, id.data);
  }
);
catalogDashboardRouter.delete(
  '/catalog/knowledge-documents/:id',
  requireCatalogAccess,
  async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return void res.status(400).json({ error: 'Invalid document ID' });
    const result = await withTransaction(
      (client) =>
        client.query('DELETE FROM knowledge.documents WHERE id=$1 RETURNING id', [id.data]),
      actorId(req)
    );
    if (!result.rowCount) {
      return void res.status(404).json({ error: 'Knowledge document not found' });
    }
    res.json(result.rows[0]);
  }
);
