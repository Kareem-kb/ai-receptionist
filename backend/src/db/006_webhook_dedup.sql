-- This migration script creates the processed_webhooks table.
-- Purpose: It stores the unique ID of every WhatsApp message we receive and process.
-- By storing these IDs, we prevent processing the exact same webhook message multiple times 
-- if Meta retries sending it due to network delays or timeouts.

DROP TABLE IF EXISTS processed_webhooks CASCADE;

CREATE TABLE IF NOT EXISTS processed_webhooks (
    message_id TEXT PRIMARY KEY,
    status VARCHAR(20) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
