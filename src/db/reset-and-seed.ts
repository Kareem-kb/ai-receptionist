import { pool, closePool } from './pool.js';
import fs from 'fs/promises';
import path from 'path';

async function resetAndSeed() {
  console.log('⏳ Starting complete database reset...');
  try {
    // 1. Truncate ALL tables
    console.log('🗑️  Clearing all tables (bookings, slots, memory, clinic_documents, doctors)...');
    await pool.query(`
      TRUNCATE 
        bookings, 
        slots, 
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

    console.log('✅ Database reset and doctors seeded successfully.');
    console.log('⚠️  Next step: Run the knowledge base ingestion script to re-populate clinic_documents.');
  } catch (error) {
    console.error('❌ Error during reset and seed:', error);
  } finally {
    await closePool();
  }
}

resetAndSeed();
