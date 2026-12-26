import { randomBytes, createHash } from 'node:crypto';
import { pool } from '../../config/db.js';

export async function inviteNationalSecretary(email, institutionId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Locking the row stops two invitations being made at the same moment
    const national = await client.query(
      "SELECT 1 FROM institutions WHERE id = $1 AND type = 'national' FOR UPDATE", [institutionId]);
    const taken = await client.query(
      `SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
       WHERE r.name = 'national_secretary' AND a.institution_id = $1
         AND (a.ends_at IS NULL OR a.ends_at > now())`, [institutionId]);
    if (!national.rowCount || taken.rowCount) throw new Error('NOT_ALLOWED');

    const { rows } = await client.query(
      `INSERT INTO users (email, is_official, status) VALUES ($1, true, 'invited') RETURNING id`,
      [email]);
    await client.query(
      `INSERT INTO role_assignments (user_id, role_id, institution_id)
       SELECT $1, id, $2 FROM roles WHERE name = 'national_secretary'`,
      [rows[0].id, institutionId]);
    await client.query(
      `INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at)
       VALUES ($1, $2, 'invite', now() + interval '72 hours')`,
      [tokenHash, rows[0].id]);
    await client.query('COMMIT');
    return token;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}