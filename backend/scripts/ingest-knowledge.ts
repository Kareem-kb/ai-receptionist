import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import pg from 'pg';
import * as dotenv from 'dotenv';
import { Document } from '@langchain/core/documents';
import { vectorStore } from '@/platform/database/vector-store.js';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';

dotenv.config();

interface IngestionResult {
  docs: Document[];
  ids: string[];
}

async function readAndProcessMarkdown(
  fileName: string,
  metadataSource: string,
  ingestSessionId: string
): Promise<IngestionResult> {
  const filePath = path.join(process.cwd(), `resources/knowledge-base/${fileName}`);
  const content = await fs.readFile(filePath, 'utf8');

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 1000,
    chunkOverlap: 200,
  });

  // Let LangChain automatically attach this metadata to every chunk it creates
  const docs = await splitter.createDocuments(
    [content],
    [{ source: metadataSource, last_updated: new Date().toISOString(), ingest_session_id: ingestSessionId }]
  );

  // Map over the documents to generate deterministic UUIDs to prevent duplicates
  const ids = docs.map((doc: Document) => {
    const rawHash = crypto
      .createHash('sha256')
      .update(`${metadataSource}:${doc.pageContent}`)
      .digest('hex');
    return `${rawHash.slice(0, 8)}-${rawHash.slice(8, 12)}-${rawHash.slice(12, 16)}-${rawHash.slice(16, 20)}-${rawHash.slice(20, 32)}`;
  });

  return { docs, ids };
}

async function ingest() {
  try {
    const ingestSessionId = crypto.randomUUID();
    const filesToIngest = [
      { file: 'clinic.md', source: 'clinic_general' },
      { file: 'services.md', source: 'clinic_services' },
      { file: 'doctors.md', source: 'clinic_doctors' },
    ];

    // Process all files concurrently
    const results = await Promise.all(
      filesToIngest.map((target) => readAndProcessMarkdown(target.file, target.source, ingestSessionId))
    );

    // Flatten the arrays
    const documents = results.flatMap((res) => res.docs);
    const documentIds = results.flatMap((res) => res.ids);

    const pool = new pg.Pool({ connectionString: process.env.SUPABASE_DATABASE_KEY });
    const client = await pool.connect();

    try {
      const { rows } = await client.query('SELECT pg_try_advisory_lock(123456789) as locked');
      if (!rows[0].locked) {
        console.warn('Ingestion is already running in another process. Exiting.');
        process.exit(0);
      }

      if (documents.length > 0) {
        await vectorStore.addDocuments(documents, { ids: documentIds });
        
        await client.query(
          "DELETE FROM clinic_documents WHERE metadata->>'ingest_session_id' != $1 OR metadata->>'ingest_session_id' IS NULL;",
          [ingestSessionId]
        );
        console.log('Ingestion complete. Old documents purged.');
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(123456789)');
      client.release();
      await pool.end();
    }
    await vectorStore.end();
  } catch (error) {
    console.error('🚨 Ingestion script crashed:', error);
    process.exit(1);
  }
}

ingest();
