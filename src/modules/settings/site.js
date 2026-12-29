import { withScope } from '../../config/db.js';

const DEFAULTS = { level: 'parish', theme: 'blue', welcome: null, showFamily: true, showGiving: true, allowMessages: true };

// Gives every page the institution's level, colours and choices
export async function siteSettings(req, res, next) {
  res.locals.site = DEFAULTS;
  const userId = req.session.userId;
  if (!userId) return next();

  const fromPath = Number(/^\/institutions\/(\d+)/.exec(req.path)?.[1]) || null;
  const row = await withScope({ userId }, async (db) => (await db.query(
    `SELECT i.type AS level, coalesce(s.theme, 'blue') AS theme, s.welcome_message AS welcome,
            coalesce(s.show_family, true) AS "showFamily", coalesce(s.show_giving, true) AS "showGiving",
            coalesce(s.allow_messages, true) AS "allowMessages"
     FROM institutions i LEFT JOIN institution_settings s ON s.institution_id = i.id
     WHERE i.id = coalesce($2::bigint,
       (SELECT parish_id FROM people WHERE user_id = $1),
       (SELECT a.institution_id FROM role_assignments a JOIN institutions x ON x.id = a.institution_id
         WHERE a.user_id = $1 AND (a.ends_at IS NULL OR a.ends_at > now())
         ORDER BY (x.type = 'parish') DESC LIMIT 1))`,
    [userId, fromPath])).rows[0]);
  const site = row ?? DEFAULTS;
  res.locals.site = site;

  // Switched-off member pages cannot be opened by typing their address
  const hidden = (req.query.view === 'family' && !site.showFamily)
    || (req.query.view === 'giving' && !site.showGiving)
    || (req.query.view === 'messages' && !site.allowMessages);
  if (req.path === '/my' && hidden) return res.redirect('/my');
  if (req.path === '/my/messages' && !site.allowMessages) return res.status(403).send('Messages are switched off.');
  next();
}
