import { pool, withScope } from '../../config/db.js';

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

export function myRecord(userId) {
  return withScope({ userId }, async (db) => (await db.query(
    `SELECT p.full_name, i.name AS parish, o.name AS outstation,
       (SELECT string_agg(u.name || ' (' || g.role || ')', ', ' ORDER BY u.name)
        FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
        WHERE g.person_id = p.id AND g.left_on IS NULL) AS groups
     FROM people p
     JOIN institutions i ON i.id = p.parish_id
     LEFT JOIN parish_units o ON o.id = p.outstation_id
     WHERE p.user_id = $1`, [userId])).rows[0]);
}