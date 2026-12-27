import { pool } from '../../config/db.js';

export async function listUnits(parishId) {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.type, u.code, o.name AS outstation
     FROM parish_units u LEFT JOIN parish_units o ON o.id = u.outstation_id
     WHERE u.parish_id = $1 ORDER BY o.name NULLS FIRST, u.type, u.name`, [parishId]);
  return rows;
}

export async function addUnit({ parishId, type, name, outstationId, code }) {
  const { rowCount } = await pool.query(
    `INSERT INTO parish_units (parish_id, type, name, outstation_id, code)
     SELECT id, $2, $3, $4, $5 FROM institutions WHERE id = $1 AND type = 'parish'`,
    [parishId, type, name, outstationId, code]);
  return rowCount === 1;
}

export async function setCode(parishId, unitId, code) {
  await pool.query('UPDATE parish_units SET code = $3 WHERE id = $2 AND parish_id = $1', [parishId, unitId, code]);
}
