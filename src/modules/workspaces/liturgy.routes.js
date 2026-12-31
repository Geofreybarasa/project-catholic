import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { pool } from '../../config/db.js';

export const liturgyRoutes = Router();
const path = '/institutions/:institutionId/liturgy';
const can = requirePermission('calendar.manage');
const MEANING = {
  white: 'Joy and glory', red: 'The Passion, the Holy Spirit and martyrs', green: 'Hope in Ordinary Time',
  purple: 'Penance and preparation', rose: 'Joy within Advent or Lent', black: 'Mourning',
};

export const todayLiturgy = async () => (await pool.query(
  "SELECT title, colour, meaning FROM liturgical_days WHERE on_date = (now() AT TIME ZONE 'Africa/Nairobi')::date")).rows[0];

// One line is "2027-06-03, Saint Charles Lwanga and Companions, red"
function parse(line) {
  const parts = line.split(',').map((x) => x.trim());
  const date = parts.shift();
  const colour = parts.pop()?.toLowerCase();
  const title = parts.join(', ').slice(0, 200);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date))
    && new Date(date).toISOString().startsWith(date);
  return real && title.length >= 3 && Object.hasOwn(MEANING, colour) ? [date, title, colour, MEANING[colour]] : null;
}

async function show(req, res, status = 200, message = '') {
  const { rows } = await pool.query(
    `SELECT to_char(on_date, 'YYYY-MM-DD') AS key, to_char(on_date, 'Dy DD Mon YYYY') AS date, title, colour
     FROM liturgical_days WHERE on_date >= current_date - 7 ORDER BY on_date LIMIT 400`);
  res.status(status).render('liturgy', { rows, message, nationalId: Number(req.params.institutionId) });
}
liturgyRoutes.get(path, can, (req, res) => show(req, res));

liturgyRoutes.post(path, can, async (req, res) => {
  const lines = String(req.body?.lines ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 400);
  const days = lines.map(parse);
  const bad = days.findIndex((d) => !d);
  // Nothing is saved unless every line is correct
  if (!lines.length || bad >= 0) {
    return show(req, res, 400, lines.length ? `Line ${bad + 1} is not correct. Nothing was saved.` : 'Enter at least one day.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const day of days) {
      await client.query(
        `INSERT INTO liturgical_days (on_date, title, colour, meaning) VALUES ($1,$2,$3,$4)
         ON CONFLICT (on_date) DO UPDATE SET title = $2, colour = $3, meaning = $4`, day);
    }
    await client.query("INSERT INTO audit_logs (actor_id, institution_id, action) VALUES ($1,$2,'liturgy.save')",
      [req.session.userId, Number(req.params.institutionId)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return show(req, res, 200, `${days.length} day(s) saved.`);
});

liturgyRoutes.post(`${path}/:date/remove`, can, async (req, res) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(req.params.date)) {
    await pool.query('DELETE FROM liturgical_days WHERE on_date = $1', [req.params.date]);
  }
  return show(req, res, 200, 'Removed.');
});
