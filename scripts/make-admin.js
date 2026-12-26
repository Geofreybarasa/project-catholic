import { randomBytes, createHash } from 'node:crypto';
import pg from 'pg';

const email = process.argv[2]?.trim().toLowerCase();
const db = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await db.connect();
try {
  if (!email?.includes('@')) throw new Error('Give an email address.');
  await db.query('BEGIN');
  const taken = await db.query(
    `SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
     WHERE r.name = 'platform_admin' AND a.ends_at IS NULL`);
  if (taken.rowCount) throw new Error('A platform administrator already exists.');

  let national = (await db.query("SELECT id FROM institutions WHERE type = 'national'")).rows[0];
  national ??= (await db.query(
    "INSERT INTO institutions (type, name) VALUES ('national', 'Catholic Church in Kenya') RETURNING id")).rows[0];
  const userId = (await db.query(
    "INSERT INTO users (email, is_official, status) VALUES ($1, true, 'invited') RETURNING id", [email])).rows[0].id;
  await db.query(
    `INSERT INTO role_assignments (user_id, role_id, institution_id)
     SELECT $1, id, $2 FROM roles WHERE name = 'platform_admin'`, [userId, national.id]);
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at)
     VALUES ($1, $2, 'invite', now() + interval '72 hours')`,
    [createHash('sha256').update(token).digest('hex'), userId]);
  await db.query('COMMIT');
  console.log(`Set the password here: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
} catch (error) {
  await db.query('ROLLBACK');
  console.error(error.message);
} finally {
  await db.end();
}