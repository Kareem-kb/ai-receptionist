import { pool, closePool } from '@/platform/database/pool.js';
import { initializeCheckpointer } from '@/platform/database/checkpointer.js';
import fs from 'fs/promises';
import path from 'path';
import { importOutpatientCatalog } from '@/features/catalog/import/catalog.importer.js';

async function resetAndSeed() {
  console.log('⏳ Starting complete database reset...');
  try {
    // A brand-new Supabase project does not have the infrastructure tables
    // created lazily by LangGraph and PGVector. Create them before applying the
    // security bootstrap so the reset command works from an empty database.
    await initializeCheckpointer();
    await pool.query(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS public.clinic_documents (
        id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
        content TEXT,
        metadata JSONB,
        vector VECTOR
      );
    `);

    // Catalog imports are versioned and normally forward-only. A full local reset
    // intentionally removes them so the generated migration and importer can be
    // exercised from a clean state on every provisioning run.
    await pool.query(`
      DROP TABLE IF EXISTS private.package_components CASCADE;
      DROP TABLE IF EXISTS private.service_price_versions CASCADE;
      DROP TABLE IF EXISTS private.service_variants CASCADE;
      DROP TABLE IF EXISTS private.offers CASCADE;
      DROP TABLE IF EXISTS private.catalog_doctor_import_keys CASCADE;
      DROP TABLE IF EXISTS private.doctor_profiles CASCADE;
      DROP TABLE IF EXISTS private.care_guidance_cards CASCADE;
      DROP TABLE IF EXISTS private.catalog_change_events CASCADE;
      DROP TABLE IF EXISTS private.catalog_departments CASCADE;
      DROP TABLE IF EXISTS private.catalog_import_tombstones CASCADE;
      DROP TABLE IF EXISTS private.catalog_services CASCADE;
      DROP TABLE IF EXISTS private.catalog_imports CASCADE;
      DROP TABLE IF EXISTS private.usage_cost_events CASCADE;
      DROP TABLE IF EXISTS private.appointment_events CASCADE;
      DROP TABLE IF EXISTS private.channel_messages CASCADE;
      DROP TABLE IF EXISTS private.ai_tool_calls CASCADE;
      DROP TABLE IF EXISTS private.pending_appointment_actions CASCADE;
      DROP TABLE IF EXISTS private.ai_runs CASCADE;
      DROP TABLE IF EXISTS private.receptionist_workflows CASCADE;
      DROP TABLE IF EXISTS private.conversations CASCADE;
      DROP TABLE IF EXISTS private.identity_verification_challenges CASCADE;
      DROP TABLE IF EXISTS private.channel_identities CASCADE;
      DROP TABLE IF EXISTS private.customers CASCADE;
      DROP TABLE IF EXISTS private.daily_usage_rollups CASCADE;
      DROP FUNCTION IF EXISTS private.validate_outpatient_catalog(DATE);
      DROP FUNCTION IF EXISTS private.enforce_price_version_immutability();
      DROP FUNCTION IF EXISTS private.touch_catalog_updated_at();
    `);

    // 1. Truncate ALL tables
    console.log('🗑️  Clearing all tables (appointments, memory, clinic_documents, doctors)...');
    await pool.query(`
      DO $$
      BEGIN
        IF to_regclass('public.doctors') IS NOT NULL THEN
          TRUNCATE TABLE public.doctors CASCADE;
        END IF;
      END
      $$;

      TRUNCATE 
        checkpoints, 
        checkpoint_blobs, 
        checkpoint_writes, 
        checkpoint_migrations,
        clinic_documents
      CASCADE;
    `);

    // 2. Read the SQL schema file
    console.log('📖 Reading schema and doctor seed file...');
    const sqlPath = path.join(process.cwd(), 'supabase/bootstrap/001_clinic_schema.sql');
    const sqlContent = await fs.readFile(sqlPath, 'utf8');

    // 3. Execute the schema file
    // This will create tables if they don't exist (they do)
    // AND run the INSERT statement for the doctors.
    console.log('🌱 Seeding doctors...');
    await pool.query(sqlContent);

    // 4. Apply the new appointments schema migration
    console.log('🔄 Applying appointments schema refactoring (003)...');
    const sql003Path = path.join(process.cwd(), 'supabase/bootstrap/003_refactor_appointments.sql');
    const sql003Content = await fs.readFile(sql003Path, 'utf8');
    await pool.query(sql003Content);

    // 5. Apply security policies and extensions
    console.log('🔒 Applying security policies (004)...');
    const sql004Path = path.join(process.cwd(), 'supabase/bootstrap/004_security.sql');
    const sql004Content = await fs.readFile(sql004Path, 'utf8');
    await pool.query(sql004Content);

    // 6. Apply reminders schema update
    console.log('⏰ Applying reminders schema update (005)...');
    const sql005Path = path.join(process.cwd(), 'supabase/bootstrap/005_reminders.sql');
    const sql005Content = await fs.readFile(sql005Path, 'utf8');
    await pool.query(sql005Content);

    // 7. Apply webhook deduplication
    console.log('🔄 Applying webhook deduplication (006)...');
    const sql006Path = path.join(process.cwd(), 'supabase/bootstrap/006_webhook_dedup.sql');
    const sql006Content = await fs.readFile(sql006Path, 'utf8');
    await pool.query(sql006Content);

    // 8. Apply the appointment status lifecycle
    console.log('⌛ Applying appointment status workflow (007)...');
    const sql007Path = path.join(process.cwd(), 'supabase/bootstrap/007_appointment_status.sql');
    const sql007Content = await fs.readFile(sql007Path, 'utf8');
    await pool.query(sql007Content);

    // 9. Apply the four-calendar-month booking window
    console.log('📅 Applying four-month booking window (008)...');
    const sql008Path = path.join(
      process.cwd(),
      'supabase/bootstrap/008_four_month_booking_window.sql'
    );
    const sql008Content = await fs.readFile(sql008Path, 'utf8');
    await pool.query(sql008Content);

    // 10. Apply multichannel identity, analytics, and hardening
    console.log('📊 Applying multichannel analytics and security schema (009)...');
    const sql009Path = path.join(
      process.cwd(),
      'supabase/bootstrap/009_multichannel_analytics.sql'
    );
    const sql009Content = await fs.readFile(sql009Path, 'utf8');
    await pool.query(sql009Content);

    // 11. Apply advisor-driven multichannel indexes
    console.log('⚡ Applying multichannel performance indexes (010)...');
    const sql010Path = path.join(
      process.cwd(),
      'supabase/bootstrap/010_multichannel_fk_indexes.sql'
    );
    const sql010Content = await fs.readFile(sql010Path, 'utf8');
    await pool.query(sql010Content);

    // 12. Apply every versioned Supabase migration in timestamp order. Keeping
    // this dynamic prevents local resets from silently omitting newer schema
    // changes that production receives through the normal migration workflow.
    const migrationsDirectory = path.join(process.cwd(), 'supabase/migrations');
    const migrationFiles = (await fs.readdir(migrationsDirectory))
      .filter((file) => file.endsWith('.sql'))
      .sort();
    for (const migrationFile of migrationFiles) {
      console.log(`🔄 Applying migration ${migrationFile}...`);
      const migration = await fs.readFile(path.join(migrationsDirectory, migrationFile), 'utf8');
      await pool.query(migration);
    }

    // 13. Idempotently import the reviewed catalog source files
    console.log('📥 Importing approved outpatient catalog data...');
    await importOutpatientCatalog(path.join(process.cwd(), 'catalog/outpatient-v1'));

    console.log('✅ Database reset, doctors, and outpatient catalog seeded successfully.');
    console.log(
      '⚠️  Next step: Run the knowledge base ingestion script to re-populate clinic_documents.'
    );
  } catch (error) {
    console.error('❌ Error during reset and seed:', error);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

resetAndSeed();
