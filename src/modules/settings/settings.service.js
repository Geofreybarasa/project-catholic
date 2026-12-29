import { hash, verify } from '@node-rs/argon2';
import { pool } from '../../config/db.js';

export async function getSettings(institutionId) {
  const { rows } = await pool.query(
    `SELECT i.name, i.county, i.town, i.contact, i.history, s.*
     FROM institutions i LEFT JOIN institution_settings s ON s.institution_id = i.id
     WHERE i.id = $1 AND i.type = 'parish'`, [institutionId]);
  return rows[0];
}

export async function saveSettings(institutionId, actorId, s) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE institutions SET county=$2, town=$3, contact=$4, history=$5 WHERE id=$1',
      [institutionId, s.county, s.town, s.contact, s.history]);
    await client.query(
      `INSERT INTO institution_settings (institution_id, theme, welcome_message, show_family, show_giving, allow_messages)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (institution_id) DO UPDATE SET theme=$2, welcome_message=$3, show_family=$4, show_giving=$5, allow_messages=$6`,
      [institutionId, s.theme, s.welcome, s.showFamily, s.showGiving, s.allowMessages]);
    await client.query(
      "INSERT INTO audit_logs (actor_id, institution_id, action) VALUES ($1,$2,'settings.update')",
      [actorId, institutionId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function changePassword(userId, current, next, sessionId) {
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!rows[0]?.password_hash || !(await verify(rows[0].password_hash, current))) return false;
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await hash(next)]);
  // Sign out everywhere else
  await pool.query("DELETE FROM session WHERE sess->>'userId' = $1 AND sid <> $2", [String(userId), sessionId]);
  return true;
}