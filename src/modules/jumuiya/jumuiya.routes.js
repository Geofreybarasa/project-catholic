import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { pool, withScope } from '../../config/db.js';

export const jumuiyaRoutes = Router();
const num = (v) => Number(v) || 0;
const clean = (v) => String(v ?? '').trim().slice(0, 500);

async function leaderPage(req, res, status = 200, message = '') {
  const userId = req.session.userId;
  const units = await withScope({ userId }, async (db) => {
    const { rows } = await db.query('SELECT id, parish_id, name FROM parish_units WHERE id IN (SELECT led_units())');
    for (const unit of rows) {
      unit.people = (await db.query('SELECT * FROM unit_people($1)', [unit.id])).rows;
      unit.reports = (await db.query(
        `SELECT kind, details, status, cardinality(present) AS present, to_char(on_date, 'DD Mon') AS date
         FROM unit_reports WHERE unit_id = $1 ORDER BY id DESC LIMIT 10`, [unit.id])).rows;
    }
    return rows;
  });
  res.status(status).render('jumuiya', { units, message });
}
jumuiyaRoutes.get('/my/jumuiya', (req, res) => (req.session.userId ? leaderPage(req, res) : res.redirect('/login')));

jumuiyaRoutes.post('/my/jumuiya/:unitId', async (req, res) => {
  const userId = req.session.userId;
  if (!userId) return res.redirect('/login');
  const kind = req.body?.kind;
  const details = clean(req.body?.details);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.date) ? req.body.date : null;
  if (!['meeting', 'family', 'recommendation', 'notice'].includes(kind) || details.length < 3) {
    return leaderPage(req, res, 400, 'Write a few details.');
  }
  try {
    const saved = await withScope({ userId }, async (db) => {
      const unit = (await db.query('SELECT id, parish_id FROM parish_units WHERE id = $1 AND id IN (SELECT led_units())', [num(req.params.unitId)])).rows[0];
      if (!unit) return false;
      // Only people of this Jumuiya can be ticked or recommended
      const mine = (await db.query('SELECT id FROM unit_people($1)', [unit.id])).rows.map((p) => Number(p.id));
      const present = [req.body.present ?? []].flat().map(Number).filter((id) => mine.includes(id));
      const person = kind === 'recommendation' ? num(req.body.personId) : null;
      if (person !== null && !mine.includes(person)) return false;
      await db.query(
        `INSERT INTO unit_reports (parish_id, unit_id, kind, on_date, person_id, details, present, created_by)
         VALUES ($1,$2,$3,coalesce($4::date, current_date),$5,$6,$7,$8)`,
        [unit.parish_id, unit.id, kind, date, person, details, present, userId]);
      return true;
    });
    return leaderPage(req, res, saved ? 200 : 403, saved ? 'Sent.' : 'Not allowed for this person or Jumuiya.');
  } catch (error) {
    if (error.code === '23505') return leaderPage(req, res, 409, 'That day’s meeting is already recorded.');
    throw error;
  }
});

// Parish side: appoint leaders and act on what they send
const path = '/institutions/:institutionId/leaders';
const can = requirePermission('membership.manage');
const scoped = (req, work) => withScope({ userId: req.session.userId, institutionId: num(req.params.institutionId) }, work);

async function staffPage(req, res, status = 200, message = '') {
  const parishId = num(req.params.institutionId);
  const data = await scoped(req, async (db) => ({
    candidates: (await db.query(
      `SELECT p.user_id, u.id AS unit_id, p.full_name, u.name AS unit FROM group_memberships g
       JOIN people p ON p.id = g.person_id JOIN parish_units u ON u.id = g.unit_id AND u.type = 'jumuiya'
       JOIN users a ON a.id = p.user_id AND a.status = 'active'
       WHERE g.parish_id = $1 AND p.parish_id = $1 AND g.left_on IS NULL ORDER BY u.name, p.full_name`, [parishId])).rows,
    leaders: (await db.query(
      `SELECT a.id, r.name AS role, p.full_name, u.name AS unit FROM role_assignments a
       JOIN roles r ON r.id = a.role_id JOIN parish_units u ON u.id = a.unit_id JOIN people p ON p.user_id = a.user_id
       WHERE a.institution_id = $1 AND a.ends_at IS NULL AND (r.name LIKE 'jumuiya%' OR r.name = 'outstation_catechist')`, [parishId])).rows,
    reports: (await db.query(
      `SELECT x.id, x.kind, x.details, x.status, cardinality(x.present) AS present, to_char(x.on_date, 'DD Mon') AS date,
              u.name AS unit, p.full_name FROM unit_reports x JOIN parish_units u ON u.id = x.unit_id
       LEFT JOIN people p ON p.id = x.person_id WHERE x.parish_id = $1 ORDER BY (x.status = 'new') DESC, x.id DESC LIMIT 40`, [parishId])).rows,
    catechists: (await db.query(
      `SELECT p.id, p.full_name, u.name AS unit FROM people p JOIN parish_units u ON u.id = p.outstation_id
       JOIN users a ON a.id = p.user_id AND a.status = 'active' WHERE p.parish_id = $1 ORDER BY u.name, p.full_name`, [parishId])).rows,
  }));
  res.status(status).render('leaders', { ...data, parishId, message });
}
jumuiyaRoutes.get(path, can, (req, res) => staffPage(req, res));

jumuiyaRoutes.post(path, can, async (req, res) => {
  const parishId = num(req.params.institutionId);
  const [userId, unitId] = String(req.body?.who ?? '').split(':').map(Number);
  const role = req.body?.role === 'jumuiya_secretary' ? 'jumuiya_secretary' : 'jumuiya_chairperson';
  // The person must really be a member of that Jumuiya in this parish
  const valid = await scoped(req, async (db) => (await db.query(
    `SELECT 1 FROM group_memberships g JOIN people p ON p.id = g.person_id
     WHERE p.user_id = $1 AND g.unit_id = $2 AND g.parish_id = $3 AND p.parish_id = $3 AND g.left_on IS NULL`,
    [userId || 0, unitId || 0, parishId])).rowCount);
  if (!valid) return staffPage(req, res, 400, 'Choose a member.');
  await pool.query(
    'UPDATE role_assignments SET ends_at = now() WHERE unit_id = $1 AND ends_at IS NULL AND role_id = (SELECT id FROM roles WHERE name = $2)',
    [unitId, role]);
  await pool.query(
    'INSERT INTO role_assignments (user_id, role_id, institution_id, unit_id) SELECT $1, id, $2, $3 FROM roles WHERE name = $4',
    [userId, parishId, unitId, role]);
  return staffPage(req, res, 200, 'Appointed.');
});
jumuiyaRoutes.post(`${path}/:id/end`, can, async (req, res) => {
  await pool.query('UPDATE role_assignments SET ends_at = now() WHERE id = $1 AND institution_id = $2 AND unit_id IS NOT NULL',
    [num(req.params.id), num(req.params.institutionId)]);
  return staffPage(req, res, 200, 'Ended.');
});
jumuiyaRoutes.post(`${path}/report/:id`, can, async (req, res) => {
  const status = req.body?.status === 'rejected' ? 'rejected' : 'done';
  await scoped(req, (db) => db.query('UPDATE unit_reports SET status = $3 WHERE id = $1 AND parish_id = $2',
    [num(req.params.id), num(req.params.institutionId), status]));
  return staffPage(req, res, 200, 'Saved.');
});

jumuiyaRoutes.post(`${path}/catechist`, can, async (req, res) => {
  const parishId = num(req.params.institutionId);
  const person = await scoped(req, async (db) => (await db.query(
    `SELECT p.user_id, p.outstation_id FROM people p JOIN users u ON u.id = p.user_id AND u.status = 'active'
     WHERE p.id = $1 AND p.parish_id = $2 AND p.outstation_id IS NOT NULL`, [num(req.body?.personId), parishId])).rows[0]);
  if (!person) return staffPage(req, res, 400, 'Choose a member of an outstation who has an account.');
  await pool.query(
    `UPDATE role_assignments SET ends_at = now() WHERE unit_id = $1 AND ends_at IS NULL
     AND role_id = (SELECT id FROM roles WHERE name = 'outstation_catechist')`, [person.outstation_id]);
  await pool.query(
    `INSERT INTO role_assignments (user_id, role_id, institution_id, unit_id)
     SELECT $1, id, $2, $3 FROM roles WHERE name = 'outstation_catechist'`, [person.user_id, parishId, person.outstation_id]);
  return staffPage(req, res, 200, 'Catechist appointed.');
});
