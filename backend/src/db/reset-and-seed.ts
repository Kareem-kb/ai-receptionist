import { pool, closePool } from './pool.js';
import fs from 'fs/promises';
import path from 'path';

async function resetAndSeed() {
  console.log('⏳ Starting complete database reset...');
  try {
    // 1. Truncate ALL tables
    console.log('🗑️  Clearing all tables (appointments, memory, clinic_documents, doctors)...');
    await pool.query(`
      TRUNCATE 
        checkpoints, 
        checkpoint_blobs, 
        checkpoint_writes, 
        checkpoint_migrations,
        clinic_documents,
        doctors 
      CASCADE;
    `);

    // 2. Read the SQL schema file
    console.log('📖 Reading schema and doctor seed file...');
    const sqlPath = path.join(process.cwd(), 'src/db/001_clinic_schema.sql');
    const sqlContent = await fs.readFile(sqlPath, 'utf8');

    // 3. Execute the schema file
    // This will create tables if they don't exist (they do) 
    // AND run the INSERT statement for the doctors.
    console.log('🌱 Seeding doctors...');
    await pool.query(sqlContent);

    // 4. Apply the new appointments schema migration
    console.log('🔄 Applying appointments schema refactoring (003)...');
    const sql003Path = path.join(process.cwd(), 'src/db/003_refactor_appointments.sql');
    const sql003Content = await fs.readFile(sql003Path, 'utf8');
    await pool.query(sql003Content);

    // 5. Apply security policies and extensions
    console.log('🔒 Applying security policies (004)...');
    const sql004Path = path.join(process.cwd(), 'src/db/004_security.sql');
    const sql004Content = await fs.readFile(sql004Path, 'utf8');
    await pool.query(sql004Content);

    // 6. Apply reminders schema update
    console.log('⏰ Applying reminders schema update (005)...');
    const sql005Path = path.join(process.cwd(), 'src/db/005_reminders.sql');
    const sql005Content = await fs.readFile(sql005Path, 'utf8');
    await pool.query(sql005Content);

    // 7. Apply webhook deduplication
    console.log('🔄 Applying webhook deduplication (006)...');
    const sql006Path = path.join(process.cwd(), 'src/db/006_webhook_dedup.sql');
    const sql006Content = await fs.readFile(sql006Path, 'utf8');
    await pool.query(sql006Content);

    // 8. Apply the appointment status lifecycle
    console.log('⌛ Applying appointment status workflow (007)...');
    const sql007Path = path.join(process.cwd(), 'src/db/007_appointment_status.sql');
    const sql007Content = await fs.readFile(sql007Path, 'utf8');
    await pool.query(sql007Content);

    // 9. Apply the four-calendar-month booking window
    console.log('📅 Applying four-month booking window (008)...');
    const sql008Path = path.join(process.cwd(), 'src/db/008_four_month_booking_window.sql');
    const sql008Content = await fs.readFile(sql008Path, 'utf8');
    await pool.query(sql008Content);

    // 10. Apply multichannel identity, analytics, and hardening
    console.log('📊 Applying multichannel analytics and security schema (009)...');
    const sql009Path = path.join(process.cwd(), 'src/db/009_multichannel_analytics.sql');
    const sql009Content = await fs.readFile(sql009Path, 'utf8');
    await pool.query(sql009Content);

    // 11. Apply advisor-driven multichannel indexes
    console.log('⚡ Applying multichannel performance indexes (010)...');
    const sql010Path = path.join(process.cwd(), 'src/db/010_multichannel_fk_indexes.sql');
    const sql010Content = await fs.readFile(sql010Path, 'utf8');
    await pool.query(sql010Content);

    console.log('✅ Database reset and doctors seeded successfully.');
    console.log('⚠️  Next step: Run the knowledge base ingestion script to re-populate clinic_documents.');
  } catch (error) {
    console.error('❌ Error during reset and seed:', error);
  } finally {
    await closePool();
  }
}

resetAndSeed();
