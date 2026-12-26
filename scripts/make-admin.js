import pg from 'pg';

const email = process.argv[2]?.trim().toLowerCase();
const db = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  const user = (await db.query(
    'SELECT id FROM users WHERE lower(email) = $1 AND verified_at IS NOT NULL', [email])).rows[0];
  if (!user) throw new Error('No verified account with that email.');

  // The top of the Church hierarchy, created once
  let national = (await db.query("SELECT id FROM institutions WHERE type = 'national'")).rows[0];
  national ??= (await db.query(
    "INSERT INTO institutions (type, name) VALUES ('national', 'Catholic Church in Kenya') RETURNING id",
  )).rows[0];

  await db.query(
    `INSERT INTO role_assignments (user_id, role_id, institution_id)
     SELECT $1, r.id, $2 FROM roles r
     WHERE r.name = 'platform_admin' AND NOT EXISTS (
       SELECT 1 FROM role_assignments a
       WHERE a.user_id = $1 AND a.role_id = r.id AND a.ends_at IS NULL)`,
    [user.id, national.id],
  );
  await db.query('UPDATE users SET is_official = true WHERE id = $1', [user.id]);
  await db.query('COMMIT');
  console.log('Platform administrator ready.');
} catch (error) {
  await db.query('ROLLBACK');
  console.error(error.message);
} finally {
  await db.end();
}