import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { pool } from '@/platform/database/pool.js';
import { embedKnowledgeDocuments } from '@/platform/database/vector-store.js';

const knowledgeFiles = [
  { file: 'clinic.md', documentType: 'clinic_general' },
  { file: 'services.md', documentType: 'clinic_services' },
  { file: 'doctors.md', documentType: 'clinic_people' },
];

const ingest = async () => {
  const client = await pool.connect();
  try {
    const locked = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtextextended('knowledge-ingestion', 0)) AS locked`,
    );
    if (!locked.rows[0].locked) {
      console.warn('Knowledge ingestion is already running. Exiting.');
      return;
    }

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1000,
      chunkOverlap: 200,
    });
    for (const target of knowledgeFiles) {
      const filePath = path.join(
        process.cwd(),
        'resources',
        'knowledge-base',
        target.file,
      );
      const sourceContent = await fs.readFile(filePath, 'utf8');
      const contentHash = crypto.createHash('sha256').update(sourceContent).digest('hex');
      const chunks = await splitter.splitText(sourceContent);
      const embeddings = await embedKnowledgeDocuments(chunks);

      await client.query('BEGIN');
      const existing = await client.query<{ id: string; content_hash: string }>(
        `SELECT id, content_hash
         FROM knowledge.documents
         WHERE document_type = $1
           AND service_id IS NULL
           AND person_id IS NULL
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE`,
        [target.documentType],
      );
      if (existing.rows[0]?.content_hash === contentHash) {
        await client.query('COMMIT');
        console.log(`${target.file}: unchanged`);
        continue;
      }

      const document = existing.rowCount
        ? await client.query<{ id: string }>(
          `UPDATE knowledge.documents
           SET source_content = $2,
               content_hash = $3,
               publication_status = 'draft',
               updated_at = now()
           WHERE id = $1
           RETURNING id`,
          [existing.rows[0].id, sourceContent, contentHash],
        )
        : await client.query<{ id: string }>(
          `INSERT INTO knowledge.documents (
             document_type,
             source_content,
             content_hash,
             publication_status
           ) VALUES ($1, $2, $3, 'draft')
           RETURNING id`,
          [target.documentType, sourceContent, contentHash],
        );
      const documentId = document.rows[0].id;
      await client.query(
        `DELETE FROM knowledge.document_chunks WHERE document_id = $1`,
        [documentId],
      );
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
          [
            documentId,
            chunks,
            embeddings.map((embedding) => `[${embedding.join(',')}]`),
          ],
        );
      }
      await client.query('COMMIT');
      console.log(`${target.file}: ${chunks.length} draft chunks ingested`);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.query(
      `SELECT pg_advisory_unlock(hashtextextended('knowledge-ingestion', 0))`,
    ).catch(() => undefined);
    client.release();
    await pool.end();
  }
};

void ingest().catch((error) => {
  console.error('Knowledge ingestion failed:', error);
  process.exitCode = 1;
});
