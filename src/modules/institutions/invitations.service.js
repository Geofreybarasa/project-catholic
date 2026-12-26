import { randomBytes, createHash } from 'node:crypto';
import { pool } from '../../config/db.js';
import { canCreate } from './hierarchy.js';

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

const CHILD = {
  national: { type: 'province', role: 'provincial_secretary' },
  province: { type: 'diocese', role: 'diocesan_secretary' },
  diocese: { type: 'parish', role: 'parish_secretary' },
};

export async function childTypeOf(institutionId) {
  const { rows } = await pool.query('SELECT type FROM institutions WHERE id = $1', [institutionId]);
  return CHILD[rows[0]?.type]?.type;
}

export async function listChildren(institutionId) {
  const { rows } = await pool.query(
    `SELECT i.name, i.type, w.status FROM institutions i
     LEFT JOIN workspaces w ON w.institution_id = i.id
     WHERE i.parent_id = $1 ORDER BY i.name`, [institutionId]);
  return rows;
}

export async function createChild({ parentId, name, email, actorId }) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const parent = (await client.query(
      'SELECT type FROM institutions WHERE id = $1 FOR UPDATE', [parentId])).rows[0];
    const child = CHILD[parent?.type];
    if (!child || !canCreate(parent.type, child.type)) throw new Error('NOT_ALLOWED');

    const same = await client.query(
      'SELECT 1 FROM institutions WHERE parent_id = $1 AND lower(name) = lower($2)', [parentId, name]);
    if (same.rowCount) throw new Error('EXISTS');

    const id = (await client.query(
      'INSERT INTO institutions (type, name, parent_id) VALUES ($1, $2, $3) RETURNING id',
      [child.type, name, parentId])).rows[0].id;
    await client.query('INSERT INTO workspaces (institution_id) VALUES ($1)', [id]);

    const userId = (await client.query(
      `INSERT INTO users (email, is_official, status) VALUES ($1, true, 'invited') RETURNING id`,
      [email])).rows[0].id;
    await client.query(
      `INSERT INTO role_assignments (user_id, role_id, institution_id)
       SELECT $1, id, $2 FROM roles WHERE name = $3`, [userId, id, child.role]);
    await client.query(
      `INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at)
       VALUES ($1, $2, 'invite', now() + interval '72 hours')`, [tokenHash, userId]);
    await client.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'institution.create', $3)`, [actorId, parentId, `${child.type}: ${name}`]);
    await client.query('COMMIT');
    return token;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}