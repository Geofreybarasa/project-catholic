import { pool } from '../../config/db.js';

export async function listUnits(parishId) {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.type, o.name AS outstation
     FROM parish_units u LEFT JOIN parish_units o ON o.id = u.outstation_id
     WHERE u.parish_id = $1 ORDER BY o.name NULLS FIRST, u.type, u.name`, [parishId]);
  return rows;
}

export async function addUnit({ parishId, type, name, outstationId }) {
  // The SELECT ensures units are only added to a parish
  const { rowCount } = await pool.query(
    `INSERT INTO parish_units (parish_id, type, name, outstation_id)
     SELECT id, $2, $3, $4 FROM institutions WHERE id = $1 AND type = 'parish'`,
    [parishId, type, name, outstationId]);
  return rowCount === 1;
}