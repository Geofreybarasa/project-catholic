import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { requirePermission } from '../../middleware/permissions.js';
import { pool, withScope } from '../../config/db.js';

export const certificateRoutes = Router();
const path = '/institutions/:institutionId/certificates';
const can = requirePermission('certificate.issue');
const TYPES = ['baptism_extract', 'godparent', 'transfer', 'marriage_freedom'];
const scoped = (req, work) => withScope({ userId: req.session.userId, institutionId: Number(req.params.institutionId) }, work);

async function show(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const data = await scoped(req, async (db) => ({
    people: (await db.query('SELECT id, full_name FROM people WHERE parish_id = $1 ORDER BY lower(full_name)', [parishId])).rows,
    list: (await db.query(
      `SELECT id, token, type, snapshot->>'name' AS name, to_char(issued_at, 'DD Mon YYYY') AS issued, revoked_at
       FROM certificates WHERE parish_id = $1 ORDER BY id DESC LIMIT 50`, [parishId])).rows,
  }));
  res.status(status).render('certificates', { ...data, types: TYPES, parishId, message });
}

certificateRoutes.get(path, can, (req, res) => show(req, res));

certificateRoutes.post(path, can, async (req, res) => {
  const parishId = Number(req.params.institutionId);
  const personId = Number(req.body?.personId) || 0;
  const type = String(req.body?.type);
  if (!TYPES.includes(type)) return show(req, res, 400, 'Choose a certificate.');
  const problem = await scoped(req, async (db) => {
    const person = (await db.query(
      `SELECT p.full_name AS name, to_char(p.date_of_birth, 'DD Mon YYYY') AS born, f.full_name AS father,
              m.full_name AS mother, i.name AS parish,
              (SELECT string_agg(u.name, ', ') FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
                WHERE g.person_id = p.id AND g.left_on IS NULL AND u.type = 'jumuiya') AS jumuiya
       FROM people p JOIN institutions i ON i.id = p.parish_id
       LEFT JOIN people f ON f.id = p.father_id LEFT JOIN people m ON m.id = p.mother_id
       WHERE p.id = $1 AND p.parish_id = $2`, [personId, parishId])).rows[0];
    if (!person) return 'Choose a member of this parish.';
    const records = (await db.query(
      `SELECT type, parish_name AS parish, to_char(administered_on, 'DD Mon YYYY') AS date,
              register_number AS register, sponsors FROM sacrament_records
       WHERE person_id = $1 AND type IN ('baptism','confirmation','matrimony','holy_orders') ORDER BY administered_on`, [personId])).rows;
    const has = (t) => records.some((r) => r.type === t);
    if (type !== 'transfer' && !has('baptism')) return 'Record the baptism first.';
    if (type === 'godparent' && !has('confirmation')) return 'Record the confirmation first.';
    if (type === 'marriage_freedom' && has('matrimony')) return 'A marriage is recorded. Refer this to the parish priest.';
    // A frozen copy: later edits do not change what was certified
    const { rows } = await db.query(
      `INSERT INTO certificates (token, parish_id, person_id, type, snapshot, issued_by, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $4::text IN ('baptism_extract','marriage_freedom') THEN now() + interval '6 months' END)
       RETURNING id`,
      [randomBytes(24).toString('base64url'), parishId, personId, type, { ...person, records }, req.session.userId]);
    await db.query("INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,'certificate.issue',$3)",
      [req.session.userId, parishId, String(rows[0].id)]);
    return null;
  });
  return show(req, res, problem ? 400 : 200, problem ?? 'Certificate issued.');
});

certificateRoutes.post(`${path}/:id/revoke`, can, async (req, res) => {
  const reason = String(req.body?.reason ?? '').trim().slice(0, 200);
  if (!reason) return show(req, res, 400, 'Give a reason.');
  await scoped(req, async (db) => {
    const done = await db.query('UPDATE certificates SET revoked_at = now(), revocation_reason = $2 WHERE id = $1 AND revoked_at IS NULL',
      [Number(req.params.id) || 0, reason]);
    if (done.rowCount) {
      await db.query("INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,'certificate.revoke',$3)",
        [req.session.userId, Number(req.params.institutionId), req.params.id]);
    }
  });
  return show(req, res, 200, 'Certificate revoked.');
});

// Public: this is where the QR code leads
certificateRoutes.get('/verify/:token', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100 }), async (req, res) => {
  const { rows } = await pool.query('SELECT verify_certificate($1) AS c', [req.params.token]);
  const certificate = rows[0].c;
  const base = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
  res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex').status(certificate ? 200 : 404).render('certificate', {
    certificate, qr: certificate ? await QRCode.toDataURL(`${base}/verify/${req.params.token}`, { width: 180 }) : null,
  });
});
