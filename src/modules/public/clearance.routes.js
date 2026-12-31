import { Router } from 'express';
import { hasPermission, requirePermission } from '../../middleware/permissions.js';
import { withScope } from '../../config/db.js';

export const clearanceRoutes = Router();
const path = '/institutions/:institutionId/people/:personId/clearance';
const can = requirePermission('membership.manage');
const TYPES = ['standard_family', 'single_adult', 'religious_community', 'institution'];
const scoped = (req, work) => withScope({ userId: req.session.userId, institutionId: Number(req.params.institutionId) }, work);

// Facts for the priest to weigh. Nothing here approves or refuses anyone.
clearanceRoutes.get(path, can, async (req, res) => {
  const parishId = Number(req.params.institutionId);
  const personId = Number(req.params.personId) || 0;
  const money = await hasPermission(req.session.userId, 'finance.manage', parishId);
  const data = await scoped(req, async (db) => {
    const person = (await db.query(
      `SELECT p.full_name, p.status, p.standing, p.religious_status, p.household_id, h.name AS household, h.type AS household_type
       FROM people p LEFT JOIN households h ON h.id = p.household_id WHERE p.id = $1 AND p.parish_id = $2`, [personId, parishId])).rows[0];
    if (!person) return null;
    const list = async (sql) => (await db.query(sql, [personId])).rows;
    return {
      person,
      groups: await list(`SELECT u.name, g.role FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id WHERE g.person_id = $1 AND g.left_on IS NULL`),
      sacraments: await list(`SELECT type, parish_name, to_char(administered_on, 'DD Mon YYYY') AS date FROM sacrament_records WHERE person_id = $1 ORDER BY administered_on`),
      advice: await list(`SELECT details, to_char(on_date, 'DD Mon YYYY') AS date FROM unit_reports WHERE person_id = $1 AND kind = 'recommendation' ORDER BY id DESC`),
      giving: money ? await list(`SELECT extract(year FROM c.paid_on)::int AS year, sum(c.amount) AS total FROM contributions c
        WHERE c.voided_at IS NULL AND (c.person_id = $1 OR c.household_id = (SELECT household_id FROM people WHERE id = $1))
          AND c.paid_on >= date_trunc('year', current_date) - interval '1 year' GROUP BY 1 ORDER BY 1 DESC`) : null,
    };
  });
  if (!data) return res.status(404).send('Person not found in this parish.');
  res.render('clearance', { ...data, parishId, personId, types: TYPES });
});

clearanceRoutes.post(path, can, async (req, res) => {
  if (TYPES.includes(req.body?.type)) {
    await scoped(req, (db) => db.query(
      `UPDATE households SET type = $3 WHERE parish_id = $2 AND id = (SELECT household_id FROM people WHERE id = $1 AND parish_id = $2)`,
      [Number(req.params.personId) || 0, Number(req.params.institutionId), req.body.type]));
  }
  res.redirect(`/institutions/${Number(req.params.institutionId)}/people/${Number(req.params.personId) || 0}/clearance`);
});
