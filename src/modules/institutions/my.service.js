import { pool } from '../../config/db.js';

export async function myInstitutions(userId) {
  const { rows } = await pool.query(
    `SELECT i.id, i.name, i.type, r.name AS role,
       EXISTS (SELECT 1 FROM role_permissions p
               WHERE p.role_id = r.id AND p.permission = 'institution.create') AS can_create
     FROM role_assignments a
     JOIN roles r ON r.id = a.role_id
     JOIN institutions i ON i.id = a.institution_id
     WHERE a.user_id = $1 AND a.unit_id IS NULL
       AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
     ORDER BY i.name`,
    [userId],
  );
  return rows;
}