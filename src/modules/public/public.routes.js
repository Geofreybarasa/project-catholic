import { Router } from 'express';
import { pool, withScope } from '../../config/db.js';
import { hasPermission, requirePermission } from '../../middleware/permissions.js';
import { weekFor, weeklyPattern } from '../schedule/schedule.service.js';
import { todayLiturgy } from '../workspaces/liturgy.routes.js';

import { clearanceRoutes } from './clearance.routes.js';

export const publicRoutes = Router();

// Hide menu links the signed-in person is not allowed to use
const NEEDS = { members: 'membership.manage', add: 'membership.manage', groups: 'parish.edit', zaka: 'finance.manage',
  news: 'announcement.draft', messages: 'membership.manage', schedule: 'mass.manage', requests: 'membership.manage',
  settings: 'parish.edit', care: 'membership.manage', catechism: 'membership.manage', banns: 'membership.manage',
  leaders: 'membership.manage', certificates: 'certificate.issue' };
publicRoutes.use('/institutions/:institutionId', async (req, res, next) => {
  const id = Number(req.params.institutionId);
  if (req.session.userId && Number.isSafeInteger(id)) {
    res.locals.can = {};
    for (const [key, permission] of Object.entries(NEEDS)) {
      res.locals.can[key] = await hasPermission(req.session.userId, permission, id);
    }
  }
  next();
});

// The old extract skipped the priest rule; certificates replace it
publicRoutes.all(['/extract/:code', '/institutions/:institutionId/people/:personId/sacraments/extract'],
  (req, res) => res.status(410).send('This has been replaced by Certificates.'));
publicRoutes.use(clearanceRoutes);

publicRoutes.get('/churches', async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const { rows } = await pool.query(
    `SELECT id, name, town, county FROM institutions WHERE type = 'parish'
     AND (name ILIKE $1 OR coalesce(town, '') ILIKE $1 OR coalesce(county, '') ILIKE $1) ORDER BY name LIMIT 50`, [like]);
  res.render('churches', { q, churches: rows });
});

publicRoutes.get('/churches/:id', async (req, res) => {
  const id = Number(req.params.id) || 0;
  const church = (await pool.query(
    "SELECT id, name, town, county, contact, parent_id, deanery_id FROM institutions WHERE id = $1 AND type = 'parish'", [id])).rows[0];
  if (!church) return res.status(404).send('Church not found.');
  // No user is set, so row-level security allows public items only
  const data = await withScope({}, async (db) => ({
    today: (await db.query(
      `SELECT title FROM calendar_events WHERE on_date = (now() AT TIME ZONE 'Africa/Nairobi')::date
       AND (parish_id = $1 OR parish_id IS NULL)`, [id])).rows,
    news: (await db.query(
      `WITH RECURSIVE chain AS (SELECT id, parent_id FROM institutions WHERE id = $1
         UNION ALL SELECT i.id, i.parent_id FROM institutions i JOIN chain c ON i.id = c.parent_id)
       SELECT a.title, a.body, to_char(a.publish_at, 'DD Mon') AS date FROM announcements a
       WHERE (a.institution_id IN (SELECT id FROM chain) OR a.institution_id = $2) AND a.audience = 'public'
         AND a.status = 'published' AND a.publish_at <= now() ORDER BY a.publish_at DESC LIMIT 10`,
      [id, church.deanery_id])).rows,
  }));
  res.render('church', { church, ...data, liturgy: await todayLiturgy(), week: await weekFor(id), pattern: await weeklyPattern(id) });
});

publicRoutes.get('/check-certificate', (req, res) => {
  // Accept the whole link or just the code after it
  const token = String(req.query.code ?? '').trim().split('/').pop();
  res.redirect(/^[\w-]{10,80}$/.test(token) ? `/verify/${token}` : '/churches');
});

publicRoutes.get('/institutions/:institutionId/banns-poster', requirePermission('membership.manage'), async (req, res) => {
  const id = Number(req.params.institutionId);
  const data = await withScope({ userId: req.session.userId, institutionId: id }, async (db) => ({
    parish: (await db.query('SELECT name FROM institutions WHERE id = $1', [id])).rows[0].name,
    banns: (await db.query(
      `SELECT groom, groom_details, bride, bride_details, to_char(first_reading, 'DD Mon') AS first,
         to_char(first_reading + 7, 'DD Mon') AS second, to_char(first_reading + 14, 'DD Mon YYYY') AS third
       FROM banns WHERE parish_id = $1 AND NOT halted
         AND (now() AT TIME ZONE 'Africa/Nairobi')::date BETWEEN first_reading - 7 AND first_reading + 20
       ORDER BY first_reading`, [id])).rows,
  }));
  res.render('banns-poster', data);
});
