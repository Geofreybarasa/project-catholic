import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { requirePermission } from '../../middleware/permissions.js';
import { pool } from '../../config/db.js';

export const adminRoutes = Router();
const base = '/institutions/:institutionId';
const can = requirePermission('platform.support');
const num = (v) => Number(v) || 0;
const search = (v) => `%${String(v ?? '').trim().slice(0, 80).replace(/[\\%_]/g, '\\$&')}%`;

async function show(req, res, status = 200, message = '') {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  // Church officials only; member accounts are never listed
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.status,
       (SELECT max(t.expires_at) > now() FROM user_tokens t WHERE t.user_id = u.id AND t.purpose = 'invite' AND t.used_at IS NULL) AS live_invite,
       (SELECT string_agg(replace(r.name, '_', ' ') || ', ' || i.name, '; ') FROM role_assignments a
          JOIN roles r ON r.id = a.role_id JOIN institutions i ON i.id = a.institution_id
          WHERE a.user_id = u.id AND (a.ends_at IS NULL OR a.ends_at > now())) AS roles
     FROM users u WHERE u.is_official AND (u.email ILIKE $1 OR coalesce(u.phone, '') ILIKE $1)
     ORDER BY (u.status <> 'active') DESC, u.email LIMIT 50`, [search(q)]);
  res.status(status).render('admin-accounts', { users: rows, q, message, nationalId: num(req.params.institutionId) });
}
adminRoutes.get(`${base}/accounts`, can, (req, res) => show(req, res));

adminRoutes.post(`${base}/accounts/:userId`, can, async (req, res) => {
  const userId = num(req.params.userId);
  const action = req.body?.action;
  if (userId === num(req.session.userId)) return show(req, res, 400, 'You cannot change your own account here.');
  if (!['link', 'suspend', 'restore'].includes(action)) return show(req, res, 400, 'Unknown action.');
  const token = randomBytes(32).toString('base64url');
  const client = await pool.connect();
  let done = false;
  try {
    await client.query('BEGIN');
    const user = (await client.query('SELECT password_hash FROM users WHERE id = $1 AND is_official FOR UPDATE', [userId])).rows[0];
    if (user) {
      if (action === 'restore') {
        await client.query("UPDATE users SET status = CASE WHEN password_hash IS NULL THEN 'invited' ELSE 'active' END WHERE id = $1", [userId]);
      } else {
        await client.query('DELETE FROM user_tokens WHERE user_id = $1', [userId]);
        await client.query("DELETE FROM session WHERE sess->>'userId' = $1", [String(userId)]);
        if (action === 'suspend') {
          await client.query("UPDATE users SET status = 'suspended' WHERE id = $1", [userId]);
        } else {
          // The old password stops working until the official sets a new one
          await client.query("UPDATE users SET status = 'invited', password_hash = NULL WHERE id = $1", [userId]);
          await client.query(
            "INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1,$2,'invite', now() + interval '72 hours')",
            [createHash('sha256').update(token).digest('hex'), userId]);
        }
      }
      await client.query('INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,$3,$4)',
        [req.session.userId, num(req.params.institutionId), `account.${action}`, String(userId)]);
      done = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (done && action === 'link' && process.env.NODE_ENV !== 'production') {
    console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
  }
  return show(req, res, done ? 200 : 404, done ? 'Done.' : 'Official account not found.');
});

adminRoutes.get(`${base}/audit`, can, async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const page = Math.max(1, Math.min(10000, Math.floor(num(req.query.page)) || 1));
  // The "target" column is left out on purpose: it can hold member details
  const { rows } = await pool.query(
    `SELECT to_char(l.created_at AT TIME ZONE 'Africa/Nairobi', 'DD Mon YYYY HH24:MI') AS at, l.action,
            i.name AS institution, CASE WHEN u.is_official THEN u.email ELSE 'member' END AS actor
     FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id LEFT JOIN institutions i ON i.id = l.institution_id
     WHERE l.action ILIKE $1 OR coalesce(i.name, '') ILIKE $1 OR (u.is_official AND u.email ILIKE $1)
     ORDER BY l.id DESC LIMIT 51 OFFSET $2`, [search(q), (page - 1) * 50]);
  res.render('admin-audit', { rows: rows.slice(0, 50), more: rows.length > 50, page, q, nationalId: num(req.params.institutionId) });
});

async function directory(req, res, status = 200, message = '') {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const { rows } = await pool.query(
    `SELECT i.id, i.name, i.type, w.status FROM institutions i LEFT JOIN workspaces w ON w.institution_id = i.id
     WHERE i.name ILIKE $1 ORDER BY (w.status = 'active'), i.type, i.name LIMIT 100`, [search(q)]);
  res.status(status).render('admin-directory', { rows, q, message, nationalId: num(req.params.institutionId) });
}
adminRoutes.get(`${base}/directory`, can, (req, res) => directory(req, res));
adminRoutes.post(`${base}/directory/:targetId`, can, async (req, res) => {
  const target = num(req.params.targetId);
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  if (target === num(req.params.institutionId)) return directory(req, res, 400, 'The national workspace cannot be suspended.');
  const done = await pool.query('UPDATE workspaces SET status = $2 WHERE institution_id = $1', [target, status]);
  if (done.rowCount) {
    await pool.query('INSERT INTO audit_logs (actor_id, institution_id, action) VALUES ($1,$2,$3)', [req.session.userId, target, `workspace.${status}`]);
  }
  return directory(req, res, done.rowCount ? 200 : 404, done.rowCount ? `Now ${status}.` : 'No workspace for this institution.');
});
