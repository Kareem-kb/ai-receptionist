-- This migration script handles database-level security and vector configurations.
-- Purpose: It enables the pgvector extension for RAG (Retrieval-Augmented Generation) embeddings,
-- and configures Row Level Security (RLS) on LangChain checkpoint tables to protect chat memory.

CREATE EXTENSION IF NOT EXISTS vector;

-- Enable RLS to block public Data API access
ALTER TABLE public.clinic_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

-- LangGraph checkpoint tables
ALTER TABLE public.checkpoint_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoint_blobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoint_writes ENABLE ROW LEVEL SECURITY;
