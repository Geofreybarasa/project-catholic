import { Router } from 'express';
import { pool, withScope } from '../../config/db.js';
import { deaneryRoutes } from './deanery.routes.js';
import { hierarchyRoutes } from './hierarchy.routes.js';

import { pendingWork, priestsByParish } from './pending.js';
import { adminRoutes } from './admin.routes.js';
import { liturgyRoutes, todayLiturgy } from './liturgy.routes.js';

export const workspaceRoutes = Router();
workspaceRoutes.use(deaneryRoutes);
workspaceRoutes.use(hierarchyRoutes);
workspaceRoutes.use(adminRoutes);
workspaceRoutes.use(liturgyRoutes);

async function workspaces(userId) {
  const { rows } = await pool.query(
    `SELECT i.id, i.name, i.type, r.name AS role FROM role_assignments a
     JOIN roles r ON r.id = a.role_id JOIN institutions i ON i.id = a.institution_id
     WHERE a.user_id = $1 AND a.unit_id IS NULL AND r.name <> 'diocesan_clergy'
       AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
     ORDER BY i.type, i.name`, [userId]);
  return rows;
}

// The links each role may use
function links(w) {
  const base = `/institutions/${w.id}`;
  if (w.role === 'platform_admin') return [['Invite national secretary', `${base}/invite-national`], ['Official accounts', `${base}/accounts`], ['Audit log', `${base}/audit`], ['Institutions', `${base}/directory`], ['Liturgical calendar', `${base}/liturgy`]];
  if (w.type === 'parish') {
    const all = [['Members', 'people'], ['Intentions and sick calls', 'care'], ['Certificates', 'certificates'],
      ['Catechism', 'catechism'], ['Marriage banns', 'banns'], ['Announcements', 'announcements'],
      ['Mass times', 'schedule'], ['Zaka', 'zaka'], ['Messages', 'messages'], ['Requests', 'requests']];
    const limited = w.role === 'assistant_priest' ? ['certificates', 'zaka'] : [];
    return all.filter(([, p]) => !limited.includes(p)).map(([label, p]) => [label, `${base}/${p}`]);
  }
  if (w.type === 'deanery') return [['Announcements', `${base}/announcements`]];
  const child = { national: 'province', province: 'diocese', diocese: 'parish' }[w.type];
  const calendar = w.role === 'national_secretary' ? [['Liturgical calendar', `${base}/liturgy`]] : [];
  return [...calendar, [`Create ${child}`, `${base}/children`], ['Announcements', `${base}/announcements`],
    ...(w.type === 'diocese' ? [['Priests and postings', `${base}/clergy`], ['Deaneries', `${base}/deaneries`]] : [])];
}

async function dashboard(req, res, mine, chosen) {
  const rows = await withScope({ userId: req.session.userId }, async (db) =>
    (await db.query('SELECT * FROM institution_rollup($1)', [chosen.id])).rows);
  if (chosen.role === 'assistant_priest') rows.forEach((r) => { r.giving = null; });
  res.render('workspace', {
    mine, chosen, links: links(chosen), rows,
    pending: chosen.role === 'platform_admin' || chosen.type === 'deanery' ? [] : await pendingWork(req.session.userId, chosen),
    priests: chosen.type === 'diocese' ? await priestsByParish(chosen.id) : null,
  });
}

workspaceRoutes.get('/my', async (req, res, next) => {
  if (!req.session.userId) return next();
  res.locals.liturgy = await todayLiturgy();
  const mine = await workspaces(req.session.userId);
  // Members and single-parish secretaries keep their usual home page
  if (!mine.length) {
    // Extra details for the member home page
    return next();
  }
  if (mine.length === 1 && mine[0].role === 'parish_secretary') {
    res.locals.pending = await pendingWork(req.session.userId, mine[0]);
    return next();
  }
  return dashboard(req, res, mine, mine[0]);
});

workspaceRoutes.get('/institutions/:institutionId', async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const mine = await workspaces(req.session.userId);
  const chosen = mine.find((w) => Number(w.id) === Number(req.params.institutionId));
  if (!chosen) return res.status(403).send('You do not have a role here.');
  return dashboard(req, res, mine, chosen);
});
