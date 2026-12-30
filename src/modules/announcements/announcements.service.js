import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { withScope } from '../../config/db.js';

export const UPLOADS = path.resolve('uploads');

const FIELDS = `a.id, a.title, a.body, a.status, a.audience, u.name AS unit,
  to_char(a.publish_at, 'DD Mon YYYY') AS date, img.alt_text AS alt,
  (SELECT name FROM institutions i WHERE i.id = a.institution_id) AS source`;
const JOINS = `FROM announcements a
  LEFT JOIN parish_units u ON u.id = a.unit_id
  LEFT JOIN announcement_images img ON img.announcement_id = a.id`;
const audit = (db, actorId, parishId, action, id) => db.query(
  'INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,$3,$4)',
  [actorId, parishId, action, String(id)]);

export function listForStaff(parishId) {
  return withScope({ institutionId: parishId }, async (db) => ({
    items: (await db.query(
      `SELECT ${FIELDS} ${JOINS} WHERE a.institution_id = $1 ORDER BY a.id DESC LIMIT 50`, [parishId])).rows,
    units: (await db.query(
      "SELECT id, name, type FROM parish_units WHERE parish_id = $1 AND type <> 'outstation' ORDER BY type, name",
      [parishId])).rows,
  }));
}

export async function createAnnouncement(parishId, actorId, data, file) {
  // Re-saving as WebP checks it really is an image and drops location data
  let image, key;
  if (file) {
    // The file's real contents are checked, not its name
    try {
      const info = await sharp(file.buffer).metadata();
      if (!['jpeg', 'png', 'webp'].includes(info.format)) throw new Error('type');
      if (info.width < 400 || info.width > 6000 || info.height > 6000) throw new Error('size');
      // Re-saving as WebP drops hidden data, including the location
      image = await sharp(file.buffer).rotate().resize({ width: 1600, withoutEnlargement: true }).webp().toBuffer();
    } catch {
      throw new Error('BAD_IMAGE');
    }
    key = `${randomUUID()}.webp`;
  }
  try {
    await withScope({ userId: actorId, institutionId: parishId }, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO announcements (institution_id, unit_id, audience, title, body, status, author_id, publisher_id, publish_at)
         VALUES ($1,$2,$3,$4,$5,$6::text,$7,
           CASE WHEN $6::text = 'published' THEN $7::bigint END,
           CASE WHEN $6::text = 'published' THEN now() END) RETURNING id`,
        [parishId, data.unitId, data.audience, data.title, data.body, data.status, actorId]);
      if (image) {
        await mkdir(UPLOADS, { recursive: true });
        await writeFile(path.join(UPLOADS, key), image);
        await db.query('INSERT INTO announcement_images (announcement_id, file_key, alt_text) VALUES ($1,$2,$3)',
          [rows[0].id, key, data.alt]);
      }
      await audit(db, actorId, parishId, `announcement.${data.status}`, rows[0].id);
    });
  } catch (error) {
    if (key) await unlink(path.join(UPLOADS, key)).catch(() => {});
    throw error;
  }
}

export function setStatus(parishId, actorId, id, status) {
  const from = status === 'published' ? 'draft' : 'published';
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const done = await db.query(
      `UPDATE announcements SET status = $3::text,
         publisher_id = CASE WHEN $3::text = 'published' THEN $4::bigint ELSE publisher_id END,
         publish_at = CASE WHEN $3::text = 'published' THEN now() ELSE publish_at END
       WHERE id = $1 AND institution_id = $2 AND status = $5`,
      [id, parishId, status, actorId, from]);
    if (done.rowCount) await audit(db, actorId, parishId, `announcement.${status}`, id);
  });
}

// Row-level security decides which audiences this member may read
export function memberFeed(userId) {
  return withScope({ userId }, async (db) => (await db.query(
    `WITH RECURSIVE chain AS (
       SELECT i.id, i.parent_id FROM institutions i JOIN people p ON p.parish_id = i.id WHERE p.user_id = $1
       UNION ALL
       SELECT i.id, i.parent_id FROM institutions i JOIN chain c ON i.id = c.parent_id)
     SELECT ${FIELDS} ${JOINS}
     WHERE (a.institution_id IN (SELECT id FROM chain) OR a.institution_id IN (SELECT my_chain())) AND a.status = 'published' AND a.publish_at <= now()
     ORDER BY a.publish_at DESC LIMIT 20`, [userId])).rows);
}

export function imageKey(scope, announcementId) {
  return withScope(scope, async (db) => (await db.query(
    'SELECT file_key FROM announcement_images WHERE announcement_id = $1', [announcementId])).rows[0]?.file_key);
}
