import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { passwordRule } from '../auth/auth.schema.js';
import { getSettings, saveSettings, changePassword } from './settings.service.js';

export const settingsRoutes = Router();
const path = '/institutions/:institutionId/settings';
const can = requirePermission('parish.edit');
const text = (max) => z.string().trim().max(max).default('').transform((v) => v || null);
const tick = z.string().optional().transform((v) => v === 'on');
const schema = z.object({
  county: text(60), town: text(60), contact: text(200), history: text(3000),
  theme: z.enum(['blue', 'green', 'maroon', 'purple']), welcome: text(200),
  showFamily: tick, showGiving: tick, allowMessages: tick,
});

async function show(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const settings = await getSettings(parishId);
  if (!settings) return res.status(404).send('Settings are for parishes.');
  res.status(status).render('settings', { settings, parishId, message });
}

settingsRoutes.get(path, can, (req, res) => show(req, res));
settingsRoutes.post(path, can, async (req, res) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return show(req, res, 400, 'Check the details and try again.');
  await saveSettings(Number(req.params.institutionId), req.session.userId, result.data);
  res.redirect(`/institutions/${Number(req.params.institutionId)}/settings?saved=1`);
});

const page = (res, status, message) => res.status(status).render('password', { message });
settingsRoutes.get('/account/password', (req, res) => (req.session.userId ? page(res, 200, '') : res.redirect('/login')));
settingsRoutes.post('/account/password', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }), async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const result = passwordRule.safeParse(req.body?.password);
  if (!result.success) return page(res, 400, result.error.issues[0].message);
  const ok = await changePassword(req.session.userId, String(req.body?.current ?? ''), result.data, req.sessionID);
  return page(res, ok ? 200 : 400, ok ? 'Password changed.' : 'The current password is not correct.');
});