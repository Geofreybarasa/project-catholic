import { Router } from 'express';
import path from 'node:path';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { UPLOADS, listForStaff, createAnnouncement, setStatus, imageKey } from './announcements.service.js';

export const announcementRoutes = Router();
const base = '/institutions/:institutionId/announcements';
const draft = requirePermission('announcement.draft');
const publish = requirePermission('announcement.publish');

const schema = z.object({
  title: z.string().trim().min(3, 'Give a title.').max(120),
  body: z.string().trim().min(5, 'Write the message.').max(5000),
  audience: z.string().regex(/^(public|parishioners|unit:\d+)$/, 'Choose who can see it.'),
  alt: z.string().trim().max(160).default(''),
  action: z.enum(['draft', 'publish']),
});

async function show(req, res, status = 200, message = '', values = {}) {
  const parishId = Number(req.params.institutionId);
  res.status(status).render('announcements', { ...(await listForStaff(parishId)), parishId, message, values });
}

announcementRoutes.get(base, draft, (req, res) => show(req, res));

announcementRoutes.post(base, draft, async (req, res) => {
  const result = schema.safeParse(req.body);
  const fail = (message) => show(req, res, 400, message, req.body);
  if (!result.success) return fail(result.error.issues[0].message);
  const { title, body, alt, action } = result.data;
  const [audience, unit] = result.data.audience.split(':');
  if (req.file && !alt) return fail('Describe the image in a few words.');
  // Publishing needs its own permission
  if (action === 'publish') {
    let allowed = false;
    await publish(req, res, () => { allowed = true; });
    if (!allowed) return;
  }
  try {
    await createAnnouncement(Number(req.params.institutionId), req.session.userId,
      { title, body, alt, audience, unitId: unit ? Number(unit) : null, status: action === 'publish' ? 'published' : 'draft' },
      req.file);
  } catch (error) {
    if (error.message === 'BAD_IMAGE') return fail('Image not accepted. Use JPG, PNG or WebP, 400 to 6000 pixels wide, no taller than 6000, up to 5 MB.');
    if (error.code === '23503') return fail('That group is not in this parish.');
    throw error;
  }
  return show(req, res, 200, action === 'publish' ? 'Published.' : 'Draft saved.');
});

for (const [action, status] of [['publish', 'published'], ['withdraw', 'withdrawn']]) {
  announcementRoutes.post(`${base}/:id/${action}`, publish, async (req, res) => {
    await setStatus(Number(req.params.institutionId), req.session.userId, Number(req.params.id) || 0, status);
    res.redirect(`/institutions/${Number(req.params.institutionId)}/announcements`);
  });
}

async function sendImage(res, scope, id) {
  const key = await imageKey(scope, Number(id) || 0);
  if (!key) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=300').sendFile(path.join(UPLOADS, key));
}
announcementRoutes.get(`${base}/:id/image`, draft,
  (req, res) => sendImage(res, { institutionId: Number(req.params.institutionId) }, req.params.id));
announcementRoutes.get('/announcements/:id/image',
  (req, res) => sendImage(res, { userId: req.session.userId ?? '' }, req.params.id));