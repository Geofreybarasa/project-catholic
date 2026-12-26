import { withScope } from '../../config/db.js';

export function addToGroup(parishId, actorId, personId, unitId, role) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    await db.query(
      'INSERT INTO group_memberships (parish_id, person_id, unit_id, role) VALUES ($1, $2, $3, $4)',
      [parishId, personId, unitId, role]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'group.join', $3)`, [actorId, parishId, `${personId}:${unitId}`]);
  });
}