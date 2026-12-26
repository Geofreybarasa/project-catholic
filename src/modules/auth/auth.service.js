import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { pool } from '../../config/db.js';

// Used when no account matches, so both cases take a similar time
const dummyHash = await hash('not-a-real-password');

export async function findSignIn(contact, password) {
  const value = contact.includes('@')
    ? contact.trim().toLowerCase()
    : contact.replace(/\s/g, '');
  const { rows } = await pool.query(
    `SELECT id, password_hash FROM users
     WHERE (lower(email) = $1 OR phone = $1)
       AND status = 'active' AND verified_at IS NOT NULL`,
    [value]);
  const ok = await verify(rows[0]?.password_hash ?? dummyHash, password);
  return ok && rows[0] ? rows[0].id : null;
}

export async function acceptInvitation(token, password) {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const passwordHash = await hash(password);
  const { rowCount } = await pool.query(
    `WITH used AS (
       UPDATE user_tokens SET used_at = now()
       WHERE token_hash = $1 AND purpose = 'invite'
         AND used_at IS NULL AND expires_at > now()
       RETURNING user_id),
     activated AS (
       UPDATE users SET password_hash = $2, status = 'active', verified_at = now()
       WHERE id IN (SELECT user_id FROM used) AND status = 'invited'
       RETURNING id),
     opened AS (
       UPDATE workspaces SET status = 'active'
       WHERE institution_id IN (SELECT institution_id FROM role_assignments
                                WHERE user_id IN (SELECT id FROM activated)))
     SELECT id FROM activated`,
    [tokenHash, passwordHash]);
  return rowCount === 1;
}