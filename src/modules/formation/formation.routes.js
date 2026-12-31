import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { withScope } from '../../config/db.js';

export const formationRoutes = Router();
const root = '/institutions/:institutionId';
const can = requirePermission('membership.manage');
const PROGRAMS = ['first_communion', 'confirmation', 'rcia_adult', 'baptism_parents'];
const pid = (req) => Number(req.params.institutionId);
const num = (v) => Number(v) || 0;
const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const scoped = (req, work) => withScope({ userId: req.session.userId, institutionId: pid(req) }, work);

// Runs one change and turns a rule broken in the database into a plain message
async function change(req, res, page, work) {
  try {
    const problem = await scoped(req, work);
    return page(req, res, problem ? 400 : 200, problem || 'Saved.');
  } catch (error) {
    if (['23503', '23505', '23514', '22007', '22008'].includes(error.code)) return page(req, res, 400, 'Not saved. Check the details; it may already exist.');
    throw error;
  }
}

async function catechism(req, res, status = 200, message = '') {
  const data = await scoped(req, async (db) => ({
    cohorts: (await db.query(
      `SELECT c.*, (SELECT count(*) FROM cohort_sessions s WHERE s.cohort_id = c.id) AS sessions
       FROM cohorts c WHERE parish_id = $1 ORDER BY id DESC`, [pid(req)])).rows,
    pupils: (await db.query(
      `SELECT e.*, p.full_name FROM enrollments e JOIN people p ON p.id = e.person_id AND p.parish_id = e.parish_id
       WHERE e.parish_id = $1 ORDER BY lower(p.full_name)`, [pid(req)])).rows,
    people: (await db.query("SELECT id, full_name FROM people WHERE parish_id = $1 AND status = 'active' ORDER BY lower(full_name)", [pid(req)])).rows,
  }));
  res.status(status).render('catechism', { ...data, programs: PROGRAMS, parishId: pid(req), message });
}
formationRoutes.get(`${root}/catechism`, can, (req, res) => catechism(req, res));
formationRoutes.post(`${root}/catechism`, can, (req, res) => change(req, res, catechism, async (db) => {
  const name = clean(req.body?.name, 120);
  if (name.length < 3) return 'Name the class.';
  await db.query('INSERT INTO cohorts (parish_id, program, name) VALUES ($1,$2,$3)', [pid(req), req.body.program, name]);
}));
formationRoutes.post(`${root}/catechism/:cohortId/enrol`, can, (req, res) => change(req, res, catechism, async (db) => {
  const done = await db.query(
    `INSERT INTO enrollments (parish_id, cohort_id, person_id, sponsor)
     SELECT $1, c.id, p.id, $4 FROM cohorts c, people p WHERE c.id = $2 AND p.id = $3 AND c.parish_id = $1 AND p.parish_id = $1`,
    [pid(req), num(req.params.cohortId), num(req.body?.personId), clean(req.body?.sponsor, 120) || null]);
  return done.rowCount ? '' : 'Choose a member.';
}));
formationRoutes.post(`${root}/catechism/:cohortId/register`, can, (req, res) => change(req, res, catechism, async (db) => {
  const date = clean(req.body?.date);
  if (!isDate(date)) return 'Enter the class date.';
  const cohort = num(req.params.cohortId);
  // One register per class per day, so nobody is counted twice
  await db.query('INSERT INTO cohort_sessions (parish_id, cohort_id, held_on) SELECT $1, id, $3 FROM cohorts WHERE id = $2 AND parish_id = $1', [pid(req), cohort, date]);
  const present = [req.body?.present ?? []].flat().map(Number).filter(Boolean);
  await db.query('UPDATE enrollments SET attended = attended + 1 WHERE cohort_id = $1 AND id = ANY($2)', [cohort, present]);
  for (const id of [req.body?.deferred ?? []].flat().map(Number).filter(Boolean)) {
    await db.query("UPDATE enrollments SET status = 'deferred' WHERE cohort_id = $1 AND id = $2 AND status <> 'graduated'", [cohort, id]);
  }
  for (const id of [req.body?.ready ?? []].flat().map(Number).filter(Boolean)) {
    await db.query("UPDATE enrollments SET status = 'ready' WHERE cohort_id = $1 AND id = $2 AND status IN ('enrolled','deferred')", [cohort, id]);
  }
}));
formationRoutes.post(`${root}/catechism/:cohortId/graduate`, can, (req, res) => change(req, res, catechism, async (db) => {
  const date = clean(req.body?.date);
  const minister = clean(req.body?.minister, 120);
  if (!isDate(date) || date > new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }) || !minister) return 'Enter the date it took place and the minister.';
  const cohort = (await db.query('SELECT id, program FROM cohorts WHERE id = $1 AND parish_id = $2', [num(req.params.cohortId), pid(req)])).rows[0];
  if (!cohort) return 'Class not found.';
  if (['first_communion', 'confirmation'].includes(cohort.program)) {
    await db.query(
      `INSERT INTO sacrament_records (person_id, type, parish_name, administered_on, minister_name, sponsors, recorded_by)
       SELECT e.person_id, $2, i.name, $3, $4, e.sponsor, $5 FROM enrollments e
       JOIN people p ON p.id = e.person_id AND p.parish_id = e.parish_id JOIN institutions i ON i.id = e.parish_id
       WHERE e.cohort_id = $1 AND e.status = 'ready' ON CONFLICT DO NOTHING`,
      [cohort.id, cohort.program, date, minister, req.session.userId]);
  }
  await db.query("UPDATE enrollments SET status = 'graduated' WHERE cohort_id = $1 AND status = 'ready'", [cohort.id]);
  await db.query("INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,'cohort.graduate',$3)", [req.session.userId, pid(req), String(cohort.id)]);
}));

async function bannsPage(req, res, status = 200, message = '') {
  const list = await scoped(req, async (db) => (await db.query(
    `SELECT *, to_char(first_reading, 'DD Mon') AS first, to_char(first_reading + 7, 'DD Mon') AS second,
            to_char(first_reading + 14, 'DD Mon YYYY') AS third FROM banns WHERE parish_id = $1 ORDER BY first_reading DESC LIMIT 30`, [pid(req)])).rows);
  res.status(status).render('banns', { list, parishId: pid(req), message });
}
formationRoutes.get(`${root}/banns`, can, (req, res) => bannsPage(req, res));
formationRoutes.post(`${root}/banns`, can, (req, res) => change(req, res, bannsPage, async (db) => {
  const v = ['groom', 'groomDetails', 'bride', 'brideDetails'].map((k) => clean(req.body?.[k], 300));
  if (v.some((x) => x.length < 3) || !isDate(req.body?.first)) return 'Fill in both people and the first Sunday.';
  await db.query('INSERT INTO banns (parish_id, groom, groom_details, bride, bride_details, first_reading) VALUES ($1,$2,$3,$4,$5,$6)', [pid(req), ...v, req.body.first]);
}));
formationRoutes.post(`${root}/banns/:id/halt`, can, (req, res) => change(req, res, bannsPage, async (db) => {
  await db.query('UPDATE banns SET halted = true WHERE id = $1 AND parish_id = $2', [num(req.params.id), pid(req)]);
}));

formationRoutes.get('/my/banns', async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const list = await withScope({ userId: req.session.userId }, async (db) => (await db.query('SELECT * FROM my_banns()')).rows);
  res.render('banns-member', { list });
});
