import { randomInt, createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { pool } from '../../config/db.js';

export async function registerUser({ email, phone, password }) {
  const passwordHash = await hash(password);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = await hash(code);

  const client = await pool.connect();
  try {
    // Save the person and the code together, or neither
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO users (email, phone, password_hash, consented_at)
       VALUES ($1, $2, $3, now()) RETURNING id`,
      [email || null, phone || null, passwordHash],
    );
    await client.query(
      `INSERT INTO verification_codes (user_id, code_hash, expires_at)
       VALUES ($1, $2, now() + interval '10 minutes')`,
      [rows[0].id, codeHash],
    );
    await client.query('COMMIT');

    // Only while building. Later this will be sent by email or SMS.
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Verification code for ${email || phone}: ${code}`);
    }
  } catch (error) {
    await client.query('ROLLBACK');
    // 23505 means already registered. Stay quiet about it.
    if (error.code !== '23505') throw error;
  } finally {
    client.release();
  }
}

export async function verifyUser(contact, code) {
  const value = contact.includes('@')
    ? contact.trim().toLowerCase()
    : contact.replace(/\s/g, '');

  // Count the attempt first, so guesses are limited to 5
  const { rows } = await pool.query(
    `UPDATE verification_codes v SET attempts = attempts + 1
     FROM users u
     WHERE u.id = v.user_id AND (lower(u.email) = $1 OR u.phone = $1)
       AND v.attempts < 5 AND v.expires_at > now()
     RETURNING v.user_id, v.code_hash`,
    [value],
  );
  if (!rows[0] || !(await verify(rows[0].code_hash, code))) return false;

  // Mark as verified and remove the used code together
  await pool.query(
    `WITH used AS (DELETE FROM verification_codes WHERE user_id = $1 RETURNING user_id)
     UPDATE users SET verified_at = now() WHERE id IN (SELECT user_id FROM used)`,
    [rows[0].user_id],
  );
  return true;
}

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
    [value],
  );
  const ok = await verify(rows[0]?.password_hash ?? dummyHash, password);
  return ok && rows[0] ? rows[0].id : null;
}

export async function acceptInvitation(token, password) {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const passwordHash = await hash(password);
  // Uses the invitation and activates the account in one statement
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
    [tokenHash, passwordHash],
  );
  return rowCount === 1;
}