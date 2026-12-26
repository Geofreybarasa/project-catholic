import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { listUnits, addUnit } from './units.service.js';

export const unitRoutes = Router();
const path = '/institutions/:institutionId/units';
const TYPES = ['outstation', 'jumuiya', 'choir', 'other'];

async function show(req, res, status, message) {
  const parishId = Number(req.params.institutionId);
  res.status(status).render('units', { message, parishId, units: await listUnits(parishId) });
}

unitRoutes.get(path, requirePermission('parish.edit'), (req, res) => show(req, res, 200, ''));

unitRoutes.post(path, requirePermission('parish.edit'), async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const type = String(req.body?.type ?? '');
  const outstationId = type === 'outstation' ? null : Number(req.body?.outstationId) || null;
  if (name.length < 2 || name.length > 120 || !TYPES.includes(type)) {
    return show(req, res, 400, 'Enter a name and choose a type.');
  }
  try {
    const added = await addUnit({ parishId: Number(req.params.institutionId), type, name, outstationId });
    return show(req, res, added ? 200 : 400, added ? 'Added.' : 'Only a parish can have these.');
  } catch (error) {
    if (error.code === '23505') return show(req, res, 409, 'That name already exists there.');
    throw error;
  }
});
