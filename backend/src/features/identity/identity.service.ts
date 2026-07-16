import crypto from 'crypto';
import type { PoolClient } from 'pg';
import { pool } from '@/platform/database/pool.js';
import type { Channel } from '@/features/messaging/channels/types.js';
import {
  decryptExternalId,
  encryptExternalId,
  hashExternalId,
  hashVerificationCode,
  secureCompare,
} from '@/features/identity/identity-crypto.js';

export interface ChannelIdentity {
  id: string;
  channel: Channel;
  customerId?: string;
  verified: boolean;
  externalUserId: string;
}

const normalizePhone = (phone: string): string | null => {
  const normalized = phone.replace(/[\s()-]/g, '');
  return /^\+?[1-9]\d{7,14}$/.test(normalized)
    ? normalized.replace(/^\+/, '')
    : null;
};

const selectIdentity = async (
  client: PoolClient,
  channel: Channel,
  channelAccountId: string,
  externalIdHash: string,
) => client.query<{
  id: string;
  customer_id: string | null;
  verified_at: Date | null;
  external_id_ciphertext: string;
}>(
  `SELECT id, customer_id, verified_at, external_id_ciphertext
   FROM private.channel_identities
   WHERE channel = $1 AND channel_account_id = $2 AND external_id_hash = $3
   LIMIT 1`,
  [channel, channelAccountId, externalIdHash],
);

export const getOrCreateChannelIdentity = async (params: {
  channel: Channel;
  channelAccountId: string;
  externalUserId: string;
  verifiedByChannel: boolean;
}): Promise<ChannelIdentity> => {
  const { channel, channelAccountId, externalUserId, verifiedByChannel } = params;
  const externalIdHash = hashExternalId(channel, externalUserId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${channel}:${channelAccountId}:${externalIdHash}`]);
    let result = await selectIdentity(client, channel, channelAccountId, externalIdHash);

    if (result.rowCount === 0) {
      let customerId: string | null = null;
      if (verifiedByChannel) {
        const customer = await client.query<{ id: string }>('INSERT INTO private.customers DEFAULT VALUES RETURNING id');
        customerId = customer.rows[0].id;
      }
      result = await client.query(
        `INSERT INTO private.channel_identities (
           customer_id, channel, channel_account_id, external_id_hash,
           external_id_ciphertext, verified_at
         ) VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() ELSE NULL END)
         RETURNING id, customer_id, verified_at, external_id_ciphertext`,
        [customerId, channel, channelAccountId, externalIdHash, encryptExternalId(externalUserId), verifiedByChannel],
      );
    } else {
      if (verifiedByChannel && !result.rows[0].customer_id) {
        const customer = await client.query<{ id: string }>('INSERT INTO private.customers DEFAULT VALUES RETURNING id');
        result.rows[0].customer_id = customer.rows[0].id;
      }
      await client.query(
        `UPDATE private.channel_identities
         SET customer_id = COALESCE(customer_id, $3),
             last_seen_at = now(),
             verified_at = CASE WHEN $2 THEN COALESCE(verified_at, now()) ELSE verified_at END
         WHERE id = $1`,
        [result.rows[0].id, verifiedByChannel, result.rows[0].customer_id],
      );
    }

    await client.query('COMMIT');
    const row = result.rows[0];
    return {
      id: row.id,
      channel,
      customerId: row.customer_id ?? undefined,
      verified: Boolean(row.verified_at || verifiedByChannel),
      externalUserId: decryptExternalId(row.external_id_ciphertext),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const getIdentityPrincipal = async (identityId: string): Promise<{
  customerId?: string;
  patientPhone?: string;
  verified: boolean;
  channel: Channel;
}> => {
  const result = await pool.query<{
    customer_id: string | null;
    channel: Channel;
    verified_at: Date | null;
    own_external_id: string;
    whatsapp_external_id: string | null;
  }>(
    `SELECT
       ci.customer_id,
       ci.channel,
       ci.verified_at,
       ci.external_id_ciphertext AS own_external_id,
       whatsapp.external_id_ciphertext AS whatsapp_external_id
     FROM private.channel_identities ci
     LEFT JOIN private.channel_identities whatsapp
       ON whatsapp.customer_id = ci.customer_id
      AND whatsapp.channel = 'whatsapp'
      AND whatsapp.verified_at IS NOT NULL
     WHERE ci.id = $1
     ORDER BY whatsapp.verified_at DESC NULLS LAST
     LIMIT 1`,
    [identityId],
  );
  if (!result.rowCount) throw new Error('Channel identity not found.');
  const row = result.rows[0];
  const ownId = decryptExternalId(row.own_external_id);
  return {
    customerId: row.customer_id ?? undefined,
    patientPhone: row.channel === 'whatsapp'
      ? ownId
      : row.whatsapp_external_id
        ? decryptExternalId(row.whatsapp_external_id)
        : undefined,
    verified: Boolean(row.verified_at && row.customer_id),
    channel: row.channel,
  };
};

export const startPhoneVerification = async (
  channelIdentityId: string,
  phone: string,
  sendCode: (normalizedPhone: string, code: string) => Promise<void>,
): Promise<{ challengeId: string; expiresAt: string }> => {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) throw new Error('Enter a valid international phone number.');

  const destinationHash = hashExternalId('whatsapp', normalizedPhone);
  const recent = await pool.query<{ last_sent_at: Date }>(
    `SELECT last_sent_at
     FROM private.identity_verification_challenges
     WHERE channel_identity_id = $1
       AND created_at > now() - interval '1 hour'
     ORDER BY created_at DESC`,
    [channelIdentityId],
  );
  if (recent.rowCount && Date.now() - new Date(recent.rows[0].last_sent_at).getTime() < 60_000) {
    throw new Error('Please wait one minute before requesting another code.');
  }
  if ((recent.rowCount ?? 0) >= 3) {
    throw new Error('Verification code limit reached. Try again in one hour.');
  }

  const challengeId = crypto.randomUUID();
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  await pool.query(
    `INSERT INTO private.identity_verification_challenges (
       id, channel_identity_id, destination_hash, destination_ciphertext,
       code_hash, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      challengeId,
      channelIdentityId,
      destinationHash,
      encryptExternalId(normalizedPhone),
      hashVerificationCode(challengeId, code),
      expiresAt,
    ],
  );

  try {
    await sendCode(normalizedPhone, code);
  } catch (error) {
    await pool.query(
      `UPDATE private.identity_verification_challenges SET status = 'failed' WHERE id = $1`,
      [challengeId],
    );
    throw error;
  }
  return { challengeId, expiresAt: expiresAt.toISOString() };
};

export const confirmPhoneVerification = async (
  channelIdentityId: string,
  code: string,
): Promise<{ customerId: string }> => {
  if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code sent to WhatsApp.');
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const challenge = await client.query<{
      id: string;
      code_hash: string;
      attempts: number;
      expires_at: Date;
      destination_hash: string;
      destination_ciphertext: string;
    }>(
      `SELECT id, code_hash, attempts, expires_at, destination_hash, destination_ciphertext
       FROM private.identity_verification_challenges
       WHERE channel_identity_id = $1 AND status = 'pending'
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [channelIdentityId],
    );
    if (!challenge.rowCount) throw new Error('No active verification challenge was found.');
    const row = challenge.rows[0];
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query(`UPDATE private.identity_verification_challenges SET status = 'expired' WHERE id = $1`, [row.id]);
      await client.query('COMMIT');
      committed = true;
      throw new Error('The verification code has expired. Request a new code.');
    }

    const matches = secureCompare(hashVerificationCode(row.id, code), row.code_hash);
    if (!matches) {
      const attempts = row.attempts + 1;
      await client.query(
        `UPDATE private.identity_verification_challenges
         SET attempts = $2, status = CASE WHEN $2 >= 5 THEN 'locked' ELSE status END
         WHERE id = $1`,
        [row.id, attempts],
      );
      await client.query('COMMIT');
      committed = true;
      throw new Error(attempts >= 5 ? 'Too many incorrect attempts. Request a new code later.' : 'The verification code is incorrect.');
    }

    let whatsappIdentity = await selectIdentity(client, 'whatsapp', 'default', row.destination_hash);
    let customerId: string;
    if (whatsappIdentity.rowCount) {
      customerId = whatsappIdentity.rows[0].customer_id ?? '';
      if (!customerId) {
        const customer = await client.query<{ id: string }>('INSERT INTO private.customers DEFAULT VALUES RETURNING id');
        customerId = customer.rows[0].id;
        await client.query(
          `UPDATE private.channel_identities SET customer_id = $2, verified_at = now() WHERE id = $1`,
          [whatsappIdentity.rows[0].id, customerId],
        );
      }
    } else {
      const customer = await client.query<{ id: string }>('INSERT INTO private.customers DEFAULT VALUES RETURNING id');
      customerId = customer.rows[0].id;
      whatsappIdentity = await client.query(
        `INSERT INTO private.channel_identities (
           customer_id, channel, external_id_hash, external_id_ciphertext, verified_at
         ) VALUES ($1, 'whatsapp', $2, $3, now())
         RETURNING id, customer_id, verified_at, external_id_ciphertext`,
        [customerId, row.destination_hash, row.destination_ciphertext],
      );
    }

    await client.query(
      `UPDATE private.channel_identities SET customer_id = $2, verified_at = now() WHERE id = $1`,
      [channelIdentityId, customerId],
    );
    await client.query(
      `UPDATE private.identity_verification_challenges
       SET status = 'verified', consumed_at = now()
       WHERE id = $1`,
      [row.id],
    );
    await client.query('COMMIT');
    committed = true;
    return { customerId };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};
