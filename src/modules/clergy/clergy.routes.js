import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { requirePermission } from '../../middleware/permissions.js';
import { pool } from '../../config/db.js';

export const clergyRoutes = Router();
const path = '/institutions/:institutionId/clergy';
const can = requirePermission('clergy.manage');
const PRIESTLY = "('parish_priest','assistant_priest')";
const clean = (v) => String(v ?? '').trim();
const num = (v) => Number(v) || 0;

async function tx(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
const audit = (db, req, action, target) => db.query(
  'INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,$3,$4)',
  [req.session.userId, num(req.params.institutionId), action, String(target)]);

async function show(req, res, status = 200, message = '') {
  const id = num(req.params.institutionId);
  const diocese = await pool.query("SELECT 1 FROM institutions WHERE id = $1 AND type = 'diocese'", [id]);
  if (!diocese.rowCount) return res.status(404).send('Priests are registered by a diocese.');
  const clergy = (await pool.query(
    `SELECT u.id, u.clergy_title, u.full_name, u.status, u.clergy_verified_at FROM users u
     JOIN role_assignments a ON a.user_id = u.id AND a.institution_id = $1 AND a.ends_at IS NULL
     JOIN roles r ON r.id = a.role_id AND r.name = 'diocesan_clergy' ORDER BY u.full_name`, [id])).rows;
  const postings = (await pool.query(
    `SELECT a.id, a.user_id, r.name AS role, i.name AS parish, to_char(a.starts_at, 'DD Mon YYYY') AS since
     FROM role_assignments a JOIN roles r ON r.id = a.role_id JOIN institutions i ON i.id = a.institution_id
     WHERE i.parent_id = $1 AND r.name IN ${PRIESTLY} AND a.ends_at IS NULL`, [id])).rows;
  const parishes = (await pool.query("SELECT id, name FROM institutions WHERE parent_id = $1 AND type = 'parish' ORDER BY name", [id])).rows;
  res.status(status).render('clergy', { clergy, postings, parishes, parishId: id, message });
}

clergyRoutes.get(path, can, (req, res) => show(req, res));

clergyRoutes.post(path, can, async (req, res) => {
  const name = clean(req.body?.name).slice(0, 120);
  const email = clean(req.body?.email).toLowerCase();
  const title = clean(req.body?.title);
  if (name.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['Rev. Fr.', 'Rev. Deacon'].includes(title)) {
    return show(req, res, 400, 'Enter the title, name and work email.');
  }
  const token = randomBytes(32).toString('base64url');
  try {
    await tx(async (db) => {
      const user = (await db.query(
        `INSERT INTO users (email, full_name, clergy_title, is_official, status) VALUES ($1,$2,$3,true,'invited') RETURNING id`,
        [email, name, title])).rows[0].id;
      await db.query(
        `INSERT INTO role_assignments (user_id, role_id, institution_id)
         SELECT $1, id, $2 FROM roles WHERE name = 'diocesan_clergy'`, [user, num(req.params.institutionId)]);
      await db.query(
        `INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1,$2,'invite', now() + interval '72 hours')`,
        [createHash('sha256').update(token).digest('hex'), user]);
      await audit(db, req, 'clergy.register', user);
    });
  } catch (error) {
    if (error.code === '23505') return show(req, res, 409, 'That email already has an account.');
    throw error;
  }
  if (process.env.NODE_ENV !== 'production') console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
  return show(req, res, 200, 'Priest registered and invitation made.');
});

// Posting or transferring: the login stays the same
clergyRoutes.post(`${path}/post`, can, async (req, res) => {
  const dioceseId = num(req.params.institutionId);
  const userId = num(req.body?.userId);
  const parish = num(req.body?.parishId);
  const role = req.body?.role === 'parish_priest' ? 'parish_priest' : 'assistant_priest';
  let problem;
  try {
    problem = await tx(async (db) => {
      const found = await db.query(
        "SELECT 1 FROM institutions WHERE id = $1 AND parent_id = $2 AND type = 'parish' FOR UPDATE", [parish, dioceseId]);
      // A priest is managed only by the diocese he is registered in
      const ours = await db.query(
        `SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
         WHERE a.user_id = $1 AND a.institution_id = $2 AND r.name = 'diocesan_clergy' AND a.ends_at IS NULL`, [userId, dioceseId]);
      if (!found.rowCount || !ours.rowCount) return 'Choose a priest and a parish of this diocese.';
      if (req.body?.transfer === 'on') {
        await db.query(
          `UPDATE role_assignments SET ends_at = now() WHERE user_id = $1 AND ends_at IS NULL
           AND role_id IN (SELECT id FROM roles WHERE name IN ${PRIESTLY})`, [userId]);
      }
      const same = await db.query(
        `SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
         WHERE a.institution_id = $1 AND a.ends_at IS NULL
           AND ((r.name = 'parish_priest' AND $3::text = 'parish_priest') OR (a.user_id = $2 AND r.name IN ${PRIESTLY}))`,
        [parish, userId, role]);
      if (same.rowCount) throw new Error('TAKEN');
      await db.query(
        'INSERT INTO role_assignments (user_id, role_id, institution_id) SELECT $1, id, $2 FROM roles WHERE name = $3',
        [userId, parish, role]);
      await audit(db, req, 'clergy.post', `${userId}:${parish}:${role}`);
      return '';
    });
  } catch (error) {
    if (error.message !== 'TAKEN') throw error;
    problem = 'That parish already has a parish priest, or he already serves there. End that posting first.';
  }
  return show(req, res, problem ? 400 : 200, problem || 'Posted.');
});

clergyRoutes.post(`${path}/:assignmentId/end`, can, async (req, res) => {
  await tx(async (db) => {
    const done = await db.query(
      `UPDATE role_assignments a SET ends_at = now() FROM institutions i, roles r
       WHERE a.id = $1 AND i.id = a.institution_id AND i.parent_id = $2 AND r.id = a.role_id
         AND r.name IN ${PRIESTLY} AND a.ends_at IS NULL`,
      [num(req.params.assignmentId), num(req.params.institutionId)]);
    if (done.rowCount) await audit(db, req, 'clergy.end', req.params.assignmentId);
  });
  return show(req, res, 200, 'Posting ended.');
});

// The diocese confirms a priest before he can publish or sign, and can withdraw it
clergyRoutes.post(`${path}/:userId/verify`, can, async (req, res) => {
  const userId = num(req.params.userId);
  await tx(async (db) => {
    const done = await db.query(
      `UPDATE users u SET clergy_verified_at = CASE WHEN $3::boolean THEN now() END WHERE u.id = $1 AND EXISTS (
         SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
         WHERE a.user_id = u.id AND a.institution_id = $2 AND r.name = 'diocesan_clergy' AND a.ends_at IS NULL)`,
      [userId, num(req.params.institutionId), req.body?.verified === 'yes']);
    if (done.rowCount) await audit(db, req, `clergy.verify.${req.body?.verified === 'yes'}`, userId);
  });
  return show(req, res, 200, 'Saved.');
});
