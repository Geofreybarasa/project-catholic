import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { withScope } from '../../config/db.js';

export const careRoutes = Router();
const staff = '/institutions/:institutionId/care';
const can = requirePermission('membership.manage');
const text = (min, max) => z.string().trim().min(min).max(max);
const forms = {
  intention: z.object({
    type: z.enum(['thanksgiving', 'requiem', 'healing', 'birthday_anniversary', 'special']),
    intention: text(3, 300), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^(\d{2}:\d{2})?$/).default(''),
  }),
  care: z.object({
    type: z.enum(['sick_call', 'home_communion', 'house_blessing', 'counselling']),
    urgent: z.string().optional(), contact: text(3, 100), phone: text(9, 20), directions: text(5, 500),
  }),
};

async function add(db, what, parishId, userId, d, requester, phone) {
  if (what === 'intention') {
    await db.query(
      `INSERT INTO mass_intentions (parish_id, user_id, requester, phone, type, intention, mass_date, mass_time)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [parishId, userId, requester, phone, d.type, d.intention, d.date, d.time || null]);
  } else {
    await db.query(
      `INSERT INTO care_requests (parish_id, user_id, type, urgent, contact, phone, directions)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [parishId, userId, d.type, d.urgent === 'on', d.contact, d.phone, d.directions]);
  }
}

// Member side
async function memberPage(req, res, status = 200, message = '') {
  const data = await withScope({ userId: req.session.userId }, async (db) => ({
    parish: (await db.query(
      'SELECT i.contact FROM people p JOIN institutions i ON i.id = p.parish_id WHERE p.user_id = $1', [req.session.userId])).rows[0],
    mine: (await db.query(
      `SELECT type || ' Mass intention' AS what, status, to_char(mass_date, 'DD Mon') AS date FROM mass_intentions WHERE user_id = $1
       UNION ALL SELECT type, status, to_char(created_at, 'DD Mon') FROM care_requests WHERE user_id = $1`, [req.session.userId])).rows,
  }));
  if (!data.parish) return res.redirect('/my');
  res.status(status).render('care-member', { ...data, message });
}
careRoutes.get('/my/care', (req, res) => (req.session.userId ? memberPage(req, res) : res.redirect('/login')));
careRoutes.post('/my/care/:what', rateLimit({ windowMs: 60 * 60 * 1000, limit: 10 }), async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const { what } = req.params;
  const result = forms[what]?.safeParse(req.body);
  if (!result?.success) return memberPage(req, res, 400, 'Please fill in every needed box.');
  const userId = req.session.userId;
  const sent = await withScope({ userId }, async (db) => {
    const me = (await db.query('SELECT parish_id, full_name, phone FROM people WHERE user_id = $1', [userId])).rows[0];
    if (me) await add(db, what, me.parish_id, userId, result.data, me.full_name, me.phone);
    return Boolean(me);
  });
  return memberPage(req, res, sent ? 200 : 400, sent ? 'Sent to your parish.' : 'No parish record found.');
});

// Parish side
const scoped = (req, work) => withScope({ userId: req.session.userId, institutionId: Number(req.params.institutionId) }, work);
async function staffPage(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const data = await scoped(req, async (db) => ({
    intentions: (await db.query(
      `SELECT id, requester, type, intention, payment, mpesa_code, status, to_char(mass_date, 'Dy DD Mon') AS date, to_char(mass_time, 'HH24:MI') AS time
       FROM mass_intentions WHERE parish_id = $1 AND status IN ('pending','approved') ORDER BY mass_date, mass_time`, [parishId])).rows,
    calls: (await db.query(
      `SELECT * FROM care_requests WHERE parish_id = $1 AND status IN ('open','assigned') ORDER BY urgent DESC, created_at`, [parishId])).rows,
  }));
  res.status(status).render('care', { ...data, parishId, message });
}
careRoutes.get(staff, can, (req, res) => staffPage(req, res));
careRoutes.post(`${staff}/intention/:id`, can, async (req, res) => {
  const { status, payment } = req.body ?? {};
  const code = String(req.body?.code ?? '').trim().toUpperCase().slice(0, 20) || null;
  if (payment === 'paid_mpesa' && !code) return staffPage(req, res, 400, 'Enter the M-Pesa code.');
  try {
    await scoped(req, (db) => db.query('UPDATE mass_intentions SET status = $3, payment = $4, mpesa_code = $5 WHERE id = $1 AND parish_id = $2',
      [Number(req.params.id) || 0, Number(req.params.institutionId), status, payment, code]));
  } catch (error) {
    if (error.code !== '23514') throw error;
    return staffPage(req, res, 400, 'Check the choices.');
  }
  return staffPage(req, res, 200, 'Saved.');
});
careRoutes.post(`${staff}/call/:id`, can, async (req, res) => {
  const assigned = String(req.body?.assigned ?? '').trim().slice(0, 100) || null;
  const done = req.body?.action === 'done';
  await scoped(req, (db) => db.query('UPDATE care_requests SET assigned = $3, status = $4 WHERE id = $1 AND parish_id = $2',
    [Number(req.params.id) || 0, Number(req.params.institutionId), assigned, done ? 'completed' : assigned ? 'assigned' : 'open']));
  return staffPage(req, res, 200, 'Saved.');
});
careRoutes.post(`${staff}/add/:what`, can, async (req, res) => {
  const { what } = req.params;
  const result = forms[what]?.safeParse(req.body);
  const requester = String(req.body?.requester ?? '').trim().slice(0, 100);
  if (!result?.success || (what === 'intention' && !requester)) return staffPage(req, res, 400, 'Fill in every needed box.');
  await scoped(req, (db) => add(db, what, Number(req.params.institutionId), null, result.data, requester, null));
  return staffPage(req, res, 200, 'Added.');
});
careRoutes.get('/institutions/:institutionId/altar-sheet', can, async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
  const rows = await scoped(req, async (db) => (await db.query(
    `SELECT coalesce(to_char(mass_time, 'HH24:MI'), 'Any Mass') AS time, type, intention FROM mass_intentions
     WHERE parish_id = $1 AND mass_date = $2 AND status = 'approved' ORDER BY mass_time, type`,
    [Number(req.params.institutionId), date])).rows);
  res.render('altar-sheet', { rows, date, parishId: Number(req.params.institutionId) });
});
