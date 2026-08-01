-- Current desired state for approved business RAG content.

CREATE TABLE knowledge.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type TEXT NOT NULL CHECK (char_length(btrim(document_type)) > 0),
  service_id UUID REFERENCES catalog.services(id) ON DELETE SET NULL,
  person_id UUID REFERENCES business.people(id) ON DELETE SET NULL,
  source_content TEXT NOT NULL CHECK (char_length(btrim(source_content)) > 0),
  content_hash TEXT NOT NULL CHECK (char_length(btrim(content_hash)) > 0),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE knowledge.document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL
    REFERENCES knowledge.documents(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  content TEXT NOT NULL CHECK (char_length(btrim(content)) > 0),
  embedding extensions.vector(3072) NOT NULL,
  UNIQUE (document_id, ordinal)
);

CREATE INDEX knowledge_documents_service_idx
  ON knowledge.documents (service_id)
  WHERE service_id IS NOT NULL;
CREATE INDEX knowledge_documents_person_idx
  ON knowledge.documents (person_id)
  WHERE person_id IS NOT NULL;

CREATE VIEW knowledge.approved_chunks_v
WITH (security_invoker = true)
AS
SELECT
  chunk.id AS chunk_id,
  chunk.document_id,
  document.document_type,
  document.service_id,
  document.person_id,
  chunk.ordinal,
  chunk.content,
  chunk.embedding
FROM knowledge.document_chunks AS chunk
JOIN knowledge.documents AS document ON document.id = chunk.document_id
LEFT JOIN catalog.services AS service ON service.id = document.service_id
LEFT JOIN business.people AS person ON person.id = document.person_id
WHERE document.publication_status = 'approved'
  AND (
    document.service_id IS NULL
    OR service.publication_status = 'approved'
  )
  AND (
    document.person_id IS NULL
    OR person.is_bookable
  );

CREATE OR REPLACE FUNCTION knowledge.validate_approved_document()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  target_document_id UUID;
  target_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'documents' THEN
    target_document_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_document_id := OLD.document_id;
  ELSE
    target_document_id := NEW.document_id;
  END IF;

  SELECT publication_status
  INTO target_status
  FROM knowledge.documents
  WHERE id = target_document_id;

  IF target_status = 'approved' AND NOT EXISTS (
    SELECT 1
    FROM knowledge.document_chunks
    WHERE document_id = target_document_id
  ) THEN
    RAISE EXCEPTION 'An approved knowledge document requires a complete chunk set.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_validate_approved_document
  AFTER INSERT OR UPDATE ON knowledge.documents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION knowledge.validate_approved_document();

CREATE CONSTRAINT TRIGGER trg_validate_approved_document_chunks
  AFTER INSERT OR UPDATE OR DELETE ON knowledge.document_chunks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION knowledge.validate_approved_document();

CREATE OR REPLACE FUNCTION knowledge.match_approved_chunks(
  query_embedding extensions.vector(3072),
  result_limit INTEGER DEFAULT 8,
  requested_service_id UUID DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  service_id UUID,
  person_id UUID,
  content TEXT,
  distance DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT
    chunk.chunk_id,
    chunk.document_id,
    chunk.service_id,
    chunk.person_id,
    chunk.content,
    chunk.embedding OPERATOR(extensions.<=>) query_embedding AS distance
  FROM knowledge.approved_chunks_v AS chunk
  WHERE requested_service_id IS NULL
    OR chunk.service_id = requested_service_id
  ORDER BY chunk.embedding OPERATOR(extensions.<=>) query_embedding
  LIMIT greatest(least(result_limit, 100), 1);
$$;

CREATE TRIGGER trg_knowledge_documents_updated_at
  BEFORE UPDATE ON knowledge.documents
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_knowledge_documents_audit
  AFTER INSERT OR UPDATE OR DELETE ON knowledge.documents
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('knowledge.document');

COMMENT ON VIEW knowledge.approved_chunks_v IS
  'The only runtime RAG source; includes approved documents linked only to approved services or bookable people.';
