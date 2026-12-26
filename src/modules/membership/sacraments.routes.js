import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { getSacraments, addSacrament } from './sacraments.service.js';

export const sacramentRoutes = Router();
const path = '/institutions/:institutionId/people/:personId/sacraments';
const optional = z.string().trim().max(160).default('').transform((v) => v || null);
const schema = z.object({
  type: z.enum(['baptism', 'first_communion', 'confirmation', 'matrimony', 'holy_orders', 'anointing']),
  parishName: z.string().trim().min(2).max(160),
  date: z.string().default('')
    .refine((v) => !v || (!Number.isNaN(Date.parse(v)) && new Date(v) <= new Date()))
    .transform((v) => v || null),
  minister: optional,
  registerNumber: optional,
  sponsors: optional,
});

async function show(req, res, status, message) {
  const data = await getSacraments(Number(req.params.institutionId), Number(req.params.personId) || 0);
  if (!data) return res.status(404).send('Person not found in this parish.');
  res.status(status).render('sacraments', { ...data, message, parishId: req.params.institutionId });
}

sacramentRoutes.get(path, requirePermission('membership.manage'), (req, res) => show(req, res, 200, ''));

sacramentRoutes.post(path, requirePermission('membership.manage'), async (req, res) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return show(req, res, 400, 'Choose a sacrament, enter the parish and check the date.');
  try {
    await addSacrament(Number(req.params.institutionId), req.session.userId,
      Number(req.params.personId) || 0, result.data);
    return show(req, res, 200, 'Saved.');
  } catch (error) {
    if (error.code === '23505') return show(req, res, 409, 'That sacrament is already recorded.');
    if (error.code === '42501') return res.status(404).send('Person not found in this parish.');
    throw error;
  }
});