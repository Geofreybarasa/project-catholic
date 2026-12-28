import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { weekFor, weeklyPattern, calendarFor, staffData, addService, addChange, addEvent, remove } from './schedule.service.js';

export const scheduleRoutes = Router();
const path = '/institutions/:institutionId/schedule';
const can = requirePermission('mass.manage');

const time = z.string().regex(/^\d{2}:\d{2}$/, 'Enter the time.');
const optionalTime = z.string().default('')
  .refine((v) => !v || /^\d{2}:\d{2}$/.test(v), 'Enter the time.')
  .transform((v) => v || null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date.');
const text = z.string().trim().max(160).default('').transform((v) => v || null);
const id = z.string().regex(/^\d*$/).default('').transform((v) => (v ? Number(v) : null));

const forms = {
  service: [z.object({
    serviceType: z.enum(['mass', 'confession', 'adoration', 'catechism', 'office_hours']),
    day: z.coerce.number().int().min(0).max(6), start: time, end: optionalTime,
    language: text, audience: z.enum(['general', 'youth', 'children']), outstationId: id,
  }), addService],
  change: [z.object({
    scheduleId: id, date, kind: z.enum(['cancelled', 'time_changed', 'merged', 'special']),
    newTime: optionalTime, title: text, reason: z.string().trim().min(3, 'Give the reason.').max(200),
  }).refine((c) => (c.kind === 'special') === !c.scheduleId, 'For a special service choose no weekly service. Otherwise choose one.')
    .refine((c) => c.kind === 'cancelled' || c.newTime, 'Enter the new time.')
    .refine((c) => c.kind !== 'special' || c.title, 'Name the special service.'), addChange],
  event: [z.object({ date, title: z.string().trim().min(3, 'Give the event a name.').max(120),
    category: z.enum(['liturgical', 'parish', 'diocese']) }), addEvent],
};

async function show(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  res.status(status).render('schedule', {
    parishId, message, ...(await staffData(parishId)),
    pattern: await weeklyPattern(parishId), week: await weekFor(parishId), events: await calendarFor(parishId),
  });
}

scheduleRoutes.get(path, can, (req, res) => show(req, res));

for (const [what, [schema, save]] of Object.entries(forms)) {
  scheduleRoutes.post(`${path}/${what}`, can, async (req, res) => {
    const result = schema.safeParse(req.body);
    if (!result.success) return show(req, res, 400, result.error.issues[0].message);
    try {
      await save(Number(req.params.institutionId), req.session.userId, result.data);
      return show(req, res, 200, 'Saved.');
    } catch (error) {
      if (error.message === 'WRONG_DAY') return show(req, res, 400, 'That date is not the day this service is held.');
      if (error.code === '23505') return show(req, res, 409, 'That service already has a change on that date.');
      if (['23503', '23514'].includes(error.code)) return show(req, res, 400, 'Check the times and the church chosen.');
      throw error;
    }
  });
  scheduleRoutes.post(`${path}/${what}/:id/remove`, can, async (req, res) => {
    await remove(Number(req.params.institutionId), req.session.userId, what, Number(req.params.id) || 0);
    return show(req, res, 200, 'Removed.');
  });
}