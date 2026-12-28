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
     ORDER BY i.name`, [userId]);
  return rows;
}

// Row-level security lets a member read only their own records
export function myRecord(userId) {
  return withScope({ userId }, async (db) => {
    const record = (await db.query(
      `SELECT  p.id, p.parish_id, p.full_name, p.gender, to_char(p.date_of_birth, 'DD Mon YYYY') AS date_of_birth,
         p.phone, p.email, p.household_role, i.name AS parish, o.name AS outstation
       FROM people p
       JOIN institutions i ON i.id = p.parish_id
       LEFT JOIN parish_units o ON o.id = p.outstation_id
       WHERE p.user_id = $1`, [userId])).rows[0];
    if (!record) return undefined;
    record.groups = (await db.query(
      `SELECT u.name, g.role FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
       WHERE g.person_id = $1 AND g.left_on IS NULL ORDER BY u.name`, [record.id])).rows;
    record.sacraments = (await db.query(
      `SELECT type, parish_name, to_char(administered_on, 'DD Mon YYYY') AS date
       FROM sacrament_records WHERE person_id = $1 ORDER BY administered_on`, [record.id])).rows;
    record.zaka = (await db.query('SELECT my_zaka() AS n')).rows[0].n;
    record.family = (await db.query('SELECT full_name, relation FROM my_family()')).rows;
    record.giving = (await db.query(
      `SELECT to_char(paid_on, 'DD Mon YYYY') AS date, type, amount, household_id IS NOT NULL AS household
       FROM contributions WHERE voided_at IS NULL ORDER BY paid_on DESC, id DESC LIMIT 5`)).rows;
    record.yearTotal = (await db.query(
      `SELECT coalesce(sum(amount), 0) AS total FROM contributions
       WHERE voided_at IS NULL AND paid_on >= date_trunc('year', current_date)`)).rows[0].total;
    return record;
  });
}
