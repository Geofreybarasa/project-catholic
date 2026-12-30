import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { zakaPage, recordContribution, cancelContribution } from './zaka.service.js';

export const zakaRoutes = Router();
const path = '/institutions/:institutionId/zaka';
const can = requirePermission('finance.manage');
const schema = z.object({
  payer: z.string().regex(/^(person|household):\d+$/, 'Choose who paid.'),
  type: z.enum(['zaka_tithe','caritas_lenten', 'mission_sunday', 'peters_pence', 'seminarians', 'holy_childhood', 'jumuiya_collection', 'harambee', 'thanksgiving', 'building_project', 'diocesan_levy', 'other']),
  amount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, 'Enter the amount in figures.').refine((v) => Number(v) > 0, 'Enter an amount above zero.'),
  method: z.enum(['cash', 'mpesa', 'bank_transfer']),
  reference: z.string().trim().toUpperCase().max(40).default('').transform((v) => v || null),
  paidOn: z.string().refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v) <= new Date(), 'Check the date.'),
}).refine((c) => c.method !== 'mpesa' || c.reference, 'Enter the M-Pesa code.');

async function show(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const page = Math.max(1, Math.min(100000, Math.floor(Number(req.query.page)) || 1));
  res.status(status).render('zaka', {
    ...(await zakaPage(parishId, q, page)), parishId, q, message, today: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }),
  });
}

zakaRoutes.get(path, can, (req, res) => show(req, res));

zakaRoutes.post(path, can, async (req, res) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return show(req, res, 400, result.error.issues[0].message);
  try {
    await recordContribution(Number(req.params.institutionId), req.session.userId, result.data);
    return show(req, res, 200, 'Payment recorded.');
  } catch (error) {
    if (error.code === '23505') return show(req, res, 409, 'That transaction code is already recorded.');
    if (error.code === '23503') return show(req, res, 400, 'That payer is not in this parish.');
    throw error;
  }
});

zakaRoutes.post(`${path}/:id/cancel`, can, async (req, res) => {
  const reason = String(req.body?.reason ?? '').trim().slice(0, 200);
  if (!reason) return show(req, res, 400, 'Give a reason for cancelling.');
  await cancelContribution(Number(req.params.institutionId), req.session.userId, Number(req.params.id) || 0, reason);
  return show(req, res, 200, 'Payment cancelled.');
});
