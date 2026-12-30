import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { pool } from '../../config/db.js';

export const deaneryRoutes = Router();
const path = '/institutions/:institutionId/deaneries';
const can = requirePermission('clergy.manage');
const num = (v) => Number(v) || 0;

async function show(req, res, status = 200, message = '') {
  const id = num(req.params.institutionId);
  const list = async (sql) => (await pool.query(sql, [id])).rows;
  res.status(status).render('deaneries', {
    dioceseId: id, message,
    deaneries: await list(`SELECT d.id, d.name, (SELECT concat_ws(' ', u.clergy_title, u.full_name) FROM role_assignments a
        JOIN users u ON u.id = a.user_id JOIN roles r ON r.id = a.role_id
        WHERE a.institution_id = d.id AND r.name = 'deanery_admin' AND a.ends_at IS NULL LIMIT 1) AS dean
      FROM institutions d WHERE d.parent_id = $1 AND d.type = 'deanery' ORDER BY d.name`),
    parishes: await list("SELECT id, name, deanery_id FROM institutions WHERE parent_id = $1 AND type = 'parish' ORDER BY name"),
    priests: await list(`SELECT u.id, concat_ws(' ', u.clergy_title, u.full_name) AS name FROM users u
      JOIN role_assignments a ON a.user_id = u.id AND a.ends_at IS NULL JOIN roles r ON r.id = a.role_id AND r.name = 'diocesan_clergy'
      WHERE a.institution_id = $1 AND u.clergy_verified_at IS NOT NULL ORDER BY u.full_name`),
  });
}
deaneryRoutes.get(path, can, (req, res) => show(req, res));

deaneryRoutes.post(path, can, async (req, res) => {
  const id = num(req.params.institutionId);
  const { action } = req.body ?? {};
  const deanery = num(req.body?.deaneryId);
  const ours = (await pool.query("SELECT 1 FROM institutions WHERE id = $1 AND parent_id = $2 AND type = 'deanery'", [deanery, id])).rowCount;
  let done = 0;
  if (action === 'create') {
    const name = String(req.body?.name ?? '').trim().slice(0, 120);
    if (name.length >= 3) {
      done = (await pool.query(
        `INSERT INTO institutions (type, name, parent_id) SELECT 'deanery', $2, id FROM institutions
         WHERE id = $1 AND type = 'diocese' AND NOT EXISTS (SELECT 1 FROM institutions WHERE parent_id = $1 AND lower(name) = lower($2))`,
        [id, name])).rowCount;
    }
  } else if (action === 'parish' && ours) {
    done = (await pool.query("UPDATE institutions SET deanery_id = $3 WHERE id = $1 AND parent_id = $2 AND type = 'parish'",
      [num(req.body.parishId), id, deanery])).rowCount;
  } else if (action === 'dean' && ours) {
    const priest = await pool.query(
      `SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id JOIN users u ON u.id = a.user_id
       WHERE a.user_id = $1 AND a.institution_id = $2 AND a.ends_at IS NULL AND r.name = 'diocesan_clergy'
         AND u.clergy_verified_at IS NOT NULL`, [num(req.body.userId), id]);
    if (priest.rowCount) {
      await pool.query(`UPDATE role_assignments SET ends_at = now() WHERE institution_id = $1 AND ends_at IS NULL
        AND role_id = (SELECT id FROM roles WHERE name = 'deanery_admin')`, [deanery]);
      done = (await pool.query(`INSERT INTO role_assignments (user_id, role_id, institution_id)
        SELECT $1, id, $2 FROM roles WHERE name = 'deanery_admin'`, [num(req.body.userId), deanery])).rowCount;
    }
  }
  if (done) {
    await pool.query('INSERT INTO audit_logs (actor_id, institution_id, action) VALUES ($1,$2,$3)', [req.session.userId, id, `deanery.${action}`]);
  }
  return show(req, res, done ? 200 : 400, done ? 'Saved.' : 'Not saved. Check the choices.');
});
