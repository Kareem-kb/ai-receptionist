import {
  decryptExternalId,
  encryptExternalId,
  hashExternalId,
  hashVerificationCode,
  secureCompare,
} from '@/features/identity/identity-crypto.js';
import { pool } from '@/platform/database/pool.js';
import type { Channel } from '@/shared/contracts.js';
import crypto from 'crypto';

export interface ChannelIdentity {
  /**
   * Kept as `id` for the channel adapter contract. In the new schema the
   * durable identity is the engagement customer itself.
   */
  id: string;
  channel: Channel;
  customerId: string;
  verified: boolean;
  externalUserId: string;
}

const normalizePhone = (phone: string): string | null => {
  const normalized = phone.replace(/[\s()-]/g, '');
  return /^\+?[1-9]\d{7,14}$/.test(normalized) ? normalized.replace(/^\+/, '') : null;
};

const customerIdForExternalIdentity = (
  channel: Channel,
  channelAccountId: string,
  externalUserId: string
): string => {
  const hex = hashExternalId(channel, `${channelAccountId}:${externalUserId}`);
  const bytes = Buffer.from(hex.slice(0, 32), 'hex');
  // RFC 4122 variant and version bits make the deterministic digest a valid UUID.
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return [
    bytes.subarray(0, 4).toString('hex'),
    bytes.subarray(4, 6).toString('hex'),
    bytes.subarray(6, 8).toString('hex'),
    bytes.subarray(8, 10).toString('hex'),
    bytes.subarray(10, 16).toString('hex'),
  ].join('-');
};

export const getOrCreateChannelIdentity = async (params: {
  channel: Channel;
  channelAccountId: string;
  externalUserId: string;
  verifiedByChannel: boolean;
}): Promise<ChannelIdentity> => {
  const { channel, channelAccountId, externalUserId, verifiedByChannel } = params;
  const candidateCustomerId = customerIdForExternalIdentity(
    channel,
    channelAccountId,
    externalUserId
  );
  const isVerifiedWhatsapp = channel === 'whatsapp' && verifiedByChannel;
  const whatsappHash = isVerifiedWhatsapp ? hashExternalId('whatsapp', externalUserId) : null;
  const whatsappCiphertext = isVerifiedWhatsapp ? encryptExternalId(externalUserId) : null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (whatsappHash) {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `whatsapp:${whatsappHash}`,
      ]);
      const existing = await client.query<{ id: string; verified_at: Date | null }>(
        `SELECT id, verified_at
         FROM engagement.customers
         WHERE whatsapp_id_hash = $1
         LIMIT 1
         FOR UPDATE`,
        [whatsappHash]
      );
      if (existing.rowCount) {
        await client.query(
          `UPDATE engagement.customers
           SET whatsapp_id_ciphertext = COALESCE(whatsapp_id_ciphertext, $2),
               verified_at = COALESCE(verified_at, now()),
               updated_at = now()
           WHERE id = $1`,
          [existing.rows[0].id, whatsappCiphertext]
        );
        await client.query('COMMIT');
        return {
          id: existing.rows[0].id,
          customerId: existing.rows[0].id,
          channel,
          verified: true,
          externalUserId,
        };
      }
    }

    const result = await client.query<{ id: string; verified_at: Date | null }>(
      `INSERT INTO engagement.customers (
         id,
         whatsapp_id_hash,
         whatsapp_id_ciphertext,
         verified_at
       ) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() ELSE NULL END)
       ON CONFLICT (id) DO UPDATE
       SET whatsapp_id_hash = COALESCE(
             engagement.customers.whatsapp_id_hash,
             EXCLUDED.whatsapp_id_hash
           ),
           whatsapp_id_ciphertext = COALESCE(
             engagement.customers.whatsapp_id_ciphertext,
             EXCLUDED.whatsapp_id_ciphertext
           ),
           verified_at = CASE
             WHEN $4 THEN COALESCE(engagement.customers.verified_at, now())
             ELSE engagement.customers.verified_at
           END,
           updated_at = now()
       RETURNING id, verified_at`,
      [candidateCustomerId, whatsappHash, whatsappCiphertext, isVerifiedWhatsapp]
    );
    await client.query('COMMIT');
    return {
      id: result.rows[0].id,
      customerId: result.rows[0].id,
      channel,
      verified: Boolean(result.rows[0].verified_at),
      externalUserId,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const getIdentityPrincipal = async (
  customerId: string
): Promise<{
  customerId: string;
  patientPhone?: string;
  verified: boolean;
  channel: Channel;
}> => {
  const result = await pool.query<{
    whatsapp_id_ciphertext: string | null;
    verified_at: Date | null;
  }>(
    `SELECT whatsapp_id_ciphertext, verified_at
     FROM engagement.customers
     WHERE id = $1
     LIMIT 1`,
    [customerId]
  );
  if (!result.rowCount) throw new Error('Customer identity not found.');
  const row = result.rows[0];
  return {
    customerId,
    patientPhone: row.whatsapp_id_ciphertext
      ? decryptExternalId(row.whatsapp_id_ciphertext)
      : undefined,
    verified: Boolean(row.verified_at && row.whatsapp_id_ciphertext),
    channel: row.whatsapp_id_ciphertext ? 'whatsapp' : 'website',
  };
};

export const startPhoneVerification = async (
  customerId: string,
  phone: string,
  sendCode: (normalizedPhone: string, code: string) => Promise<void>
): Promise<{ challengeId: string; expiresAt: string }> => {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) throw new Error('Enter a valid international phone number.');

  const destinationHash = hashExternalId('whatsapp', normalizedPhone);
  // Key the throttle on the DESTINATION, not on customer_id. customer_id is
  // derived from a session token that an anonymous caller can mint fresh at
  // will, so a customer_id key resets the whole budget on every new session.
  const recent = await pool.query<{ last_sent_at: Date | null; sent: number }>(
    `SELECT max(last_sent_at) AS last_sent_at,
            count(*)::int AS sent
     FROM engagement.verification_challenges
     WHERE destination_hash = $1
       AND created_at > now() - interval '1 hour'`,
    [destinationHash]
  );
  const lastSentAt = recent.rows[0]?.last_sent_at;
  if (lastSentAt && Date.now() - new Date(lastSentAt).getTime() < 60_000) {
    throw new Error('Please wait one minute before requesting another code.');
  }
  if (Number(recent.rows[0]?.sent ?? 0) >= 3) {
    throw new Error('Verification code limit reached. Try again in one hour.');
  }

  const challengeId = crypto.randomUUID();
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  // Requesting a new code supersedes any code still pending for this customer.
  // Previously an older challenge stayed 'pending' but confirmPhoneVerification
  // only ever evaluates the newest one, so a user who re-requested because the
  // first SMS was slow could never satisfy the first code it still had.
  await pool.query(
    `UPDATE engagement.verification_challenges
     SET status = 'expired'
     WHERE customer_id = $1 AND status = 'pending'`,
    [customerId]
  );
  await pool.query(
    `INSERT INTO engagement.verification_challenges (
       id,
       customer_id,
       destination_hash,
       destination_ciphertext,
       code_hash,
       expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      challengeId,
      customerId,
      destinationHash,
      encryptExternalId(normalizedPhone),
      hashVerificationCode(challengeId, code),
      expiresAt,
    ]
  );

  try {
    await sendCode(normalizedPhone, code);
  } catch (error) {
    await pool.query(
      `UPDATE engagement.verification_challenges SET status = 'failed' WHERE id = $1`,
      [challengeId]
    );
    throw error;
  }
  return { challengeId, expiresAt: expiresAt.toISOString() };
};

export const confirmPhoneVerification = async (
  customerId: string,
  code: string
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
       FROM engagement.verification_challenges
       WHERE customer_id = $1 AND status = 'pending'
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [customerId]
    );
    if (!challenge.rowCount) throw new Error('No active verification challenge was found.');
    const row = challenge.rows[0];
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query(
        `UPDATE engagement.verification_challenges SET status = 'expired' WHERE id = $1`,
        [row.id]
      );
      await client.query('COMMIT');
      committed = true;
      throw new Error('The verification code has expired. Request a new code.');
    }

    if (!secureCompare(hashVerificationCode(row.id, code), row.code_hash)) {
      const attempts = row.attempts + 1;
      await client.query(
        `UPDATE engagement.verification_challenges
         SET attempts = $2,
             status = CASE WHEN $2 >= 5 THEN 'locked' ELSE status END
         WHERE id = $1`,
        [row.id, attempts]
      );
      await client.query('COMMIT');
      committed = true;
      throw new Error(
        attempts >= 5
          ? 'Too many incorrect attempts. Request a new code later.'
          : 'The verification code is incorrect.'
      );
    }

    const conflict = await client.query<{ id: string }>(
      `SELECT id
       FROM engagement.customers
       WHERE whatsapp_id_hash = $1 AND id <> $2
       LIMIT 1`,
      [row.destination_hash, customerId]
    );
    if (conflict.rowCount) {
      throw new Error('This WhatsApp number is already linked to another customer.');
    }

    await client.query(
      `UPDATE engagement.customers
       SET whatsapp_id_hash = $2,
           whatsapp_id_ciphertext = $3,
           verified_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [customerId, row.destination_hash, row.destination_ciphertext]
    );
    await client.query(
      `UPDATE engagement.verification_challenges
       SET status = 'verified', consumed_at = now()
       WHERE id = $1`,
      [row.id]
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
