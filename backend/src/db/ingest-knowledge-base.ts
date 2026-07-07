import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import pg from 'pg';
import * as dotenv from 'dotenv';
import { Document } from '@langchain/core/documents';
import { vectorStore } from './vector-store.js';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';

dotenv.config();

interface IngestionResult {
  docs: Document[];
  ids: string[];
}

async function readAndProcessMarkdown(
  fileName: string,
  metadataSource: string
): Promise<IngestionResult> {
  const filePath = path.join(process.cwd(), `src/knowledge-base/${fileName}`);
  const content = await fs.readFile(filePath, 'utf8');

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 1000,
    chunkOverlap: 200,
  });

  // Let LangChain automatically attach this metadata to every chunk it creates
  const docs = await splitter.createDocuments(
    [content],
    [{ source: metadataSource, last_updated: new Date().toISOString() }]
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
    const pool = new pg.Pool({ connectionString: process.env.SUPABASE_DATABASE_KEY });
    await pool.query('TRUNCATE TABLE clinic_documents;');
    await pool.end();
    const filesToIngest = [
      { file: 'clinic.md', source: 'clinic_general' },
      { file: 'services.md', source: 'clinic_services' },
      { file: 'doctors.md', source: 'clinic_doctors' },
    ];

    // Process all files concurrently
    const results = await Promise.all(
      filesToIngest.map((target) => readAndProcessMarkdown(target.file, target.source))
    );

    // Flatten the arrays
    const documents = results.flatMap((res) => res.docs);
    const documentIds = results.flatMap((res) => res.ids);

    if (documents.length > 0) {
      await vectorStore.addDocuments(documents, { ids: documentIds });
    }
    await vectorStore.end();
  } catch (error) {
    console.error('🚨 Ingestion script crashed:', error);
    process.exit(1);
  }
}

ingest();
