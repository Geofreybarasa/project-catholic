import { randomBytes, createHash } from 'node:crypto';
import { withScope } from '../../config/db.js';

export function inviteMember(parishId, actorId, personId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');

  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const person = (await db.query(
      `SELECT email FROM people
       WHERE id = $1 AND parish_id = $2 AND user_id IS NULL AND email IS NOT NULL
         AND status = 'active' AND date_of_birth <= current_date - interval '18 years'
       FOR UPDATE`, [personId, parishId])).rows[0];
    if (!person) throw new Error('CANNOT_INVITE');

    const userId = (await db.query(
      `INSERT INTO users (email, status) VALUES ($1, 'invited') RETURNING id`,
      [person.email])).rows[0].id;
    await db.query('UPDATE people SET user_id = $1 WHERE id = $2', [userId, personId]);
    await db.query(
      `INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at)
       VALUES ($1, $2, 'invite', now() + interval '72 hours')`, [tokenHash, userId]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'person.invite', $3)`, [actorId, parishId, String(personId)]);
    return token;
  });
}