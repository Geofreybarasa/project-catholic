import { randomBytes, createHash } from 'node:crypto';
import { pool, withScope } from '../../config/db.js';

const hashOf = (code) => createHash('sha256').update(code).digest('hex');

export function getSacraments(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => {
    const person = (await db.query(
      'SELECT id, full_name FROM people WHERE id = $1 AND parish_id = $2', [personId, parishId])).rows[0];
    if (!person) return null;
    const { rows } = await db.query(
      `SELECT type, parish_name, to_char(administered_on, 'DD Mon YYYY') AS date,
              minister_name, register_number, sponsors
       FROM sacrament_records WHERE person_id = $1
       ORDER BY (type <> 'baptism'), administered_on`, [personId]);
    return { person, records: rows };
  });
}

export function addSacrament(parishId, actorId, personId, s) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    await db.query(
      `INSERT INTO sacrament_records (person_id, type, parish_name, administered_on,
         minister_name, register_number, sponsors, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [personId, s.type, s.parishName, s.date, s.minister, s.registerNumber, s.sponsors, actorId]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'sacrament.add', $3)`, [actorId, parishId, `${personId}:${s.type}`]);
  });
}

export function issueExtract(parishId, actorId, personId) {
  const code = randomBytes(16).toString('base64url');
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const ok = await db.query(
      `SELECT 1 FROM people p JOIN sacrament_records s ON s.person_id = p.id AND s.type = 'baptism'
       WHERE p.id = $1 AND p.parish_id = $2`, [personId, parishId]);
    if (!ok.rowCount) throw new Error('NO_BAPTISM');
    await db.query('INSERT INTO baptism_extracts (code_hash, person_id, issued_by) VALUES ($1,$2,$3)',
      [hashOf(code), personId, actorId]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'extract.issue', $3)`, [actorId, parishId, String(personId)]);
    return code;
  });
}

export async function readExtract(code) {
  const { rows } = await pool.query('SELECT read_extract($1) AS data', [hashOf(code)]);
  return rows[0].data;
}
