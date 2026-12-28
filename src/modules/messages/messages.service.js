import { withScope } from '../../config/db.js';

export function myMessages(userId) {
  return withScope({ userId }, async (db) => (await db.query(
    `SELECT subject, message, reply, to_char(created_at, 'DD Mon YYYY') AS date
     FROM feedback WHERE user_id = $1 ORDER BY id DESC LIMIT 20`, [userId])).rows);
}

export function sendMessage(userId, subject, message) {
  return withScope({ userId }, async (db) => {
    // The parish comes from the member's own record, never from the form
    const sent = await db.query(
      `INSERT INTO feedback (parish_id, user_id, subject, message)
       SELECT parish_id, $1, $2, $3 FROM people WHERE user_id = $1`, [userId, subject, message]);
    return sent.rowCount === 1;
  });
}

export function parishMessages(parishId) {
  return withScope({ institutionId: parishId }, async (db) => (await db.query(
    `SELECT f.id, f.subject, f.message, f.reply, f.resolved_at, p.full_name, p.phone,
            to_char(f.created_at, 'DD Mon YYYY') AS date
     FROM feedback f LEFT JOIN people p ON p.user_id = f.user_id
     WHERE f.parish_id = $1 ORDER BY (f.resolved_at IS NULL) DESC, f.id DESC LIMIT 50`, [parishId])).rows);
}

export function replyMessage(parishId, id, reply) {
  return withScope({ institutionId: parishId }, (db) => db.query(
    `UPDATE feedback SET reply = $3, replied_at = now(), resolved_at = now()
     WHERE id = $1 AND parish_id = $2`, [id, parishId, reply]));
}