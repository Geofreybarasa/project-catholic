import { pool } from '../config/db.js';

export async function hasPermission(userId, permission, institutionId) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM role_assignments a
     JOIN roles r ON r.id = a.role_id
     JOIN role_permissions p ON p.role_id = a.role_id
     JOIN users u ON u.id = a.user_id
     WHERE a.user_id = $1 AND p.permission = $2 AND u.status = 'active'
       AND a.institution_id = $3 AND a.unit_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.institution_id = $3 AND w.status = 'suspended')
       AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
       -- A priest signs only after the diocese has verified him
       AND NOT (r.name IN ('parish_priest', 'assistant_priest') AND u.clergy_verified_at IS NULL
                AND $2 IN ('announcement.publish', 'certificate.issue'))
       -- Once a verified parish priest is active, these belong to him
       AND NOT (r.name = 'parish_secretary' AND $2 IN ('announcement.publish', 'certificate.issue') AND EXISTS (
         SELECT 1 FROM role_assignments x JOIN roles xr ON xr.id = x.role_id JOIN users xu ON xu.id = x.user_id
         WHERE xr.name = 'parish_priest' AND x.institution_id = $3 AND xu.status = 'active' AND xu.clergy_verified_at IS NOT NULL
           AND (x.ends_at IS NULL OR x.ends_at > now())))`,
    [userId, permission, institutionId]);
  return rowCount > 0;
}

export function requirePermission(permission) {
  return async (req, res, next) => {
    if (!req.session.userId) return res.redirect('/login');
    const institutionId = Number(req.params.institutionId);
    const allowed = Number.isSafeInteger(institutionId) && institutionId > 0
      && await hasPermission(req.session.userId, permission, institutionId);
    if (!allowed) return res.status(403).send('You do not have permission to do this.');
    next();
  };
}
