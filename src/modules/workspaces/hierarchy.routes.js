import { Router } from 'express';
import { withScope } from '../../config/db.js';

export const hierarchyRoutes = Router();

// The database decides what this signed-in person may see
async function ask(req, res, sql, args) {
  const userId = req.session.userId;
  if (!userId) return res.status(401).json({ error: 'Please sign in again.' });
  const id = Number(req.params.institutionId) || 0;
  const rows = await withScope({ userId }, async (db) => {
    const ok = (await db.query('SELECT may_explore($1) AS ok', [id])).rows[0].ok;
    return ok ? (await db.query(sql, [id, ...args])).rows : null;
  });
  res.set('Cache-Control', 'no-store');
  return rows ? res.json(rows) : res.status(403).json({ error: 'Not allowed.' });
}

hierarchyRoutes.get('/api/hierarchy/:institutionId/children', (req, res) =>
  ask(req, res, 'SELECT * FROM hierarchy_children($1, $2)', [Number(req.query.unit) || null]));

hierarchyRoutes.get('/api/hierarchy/:institutionId/search', (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60).replace(/[\\%_]/g, '\\$&');
  return ask(req, res, 'SELECT * FROM hierarchy_search($1, $2)', [q.length < 2 ? '' : `%${q}%`]);
});
