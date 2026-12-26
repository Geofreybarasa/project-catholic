import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { personSchema } from './people.schema.js';
import { listPeople, addPerson } from './people.service.js';

export const peopleRoutes = Router();
const path = '/institutions/:institutionId/people';

async function show(req, res, status, message, values = {}) {
  const data = await listPeople(Number(req.params.institutionId));
  res.status(status).render('people', { ...data, message, values });
}

peopleRoutes.get(path, requirePermission('membership.manage'), (req, res) => show(req, res, 200, ''));

peopleRoutes.post(path, requirePermission('membership.manage'), async (req, res) => {
  const result = personSchema.safeParse(req.body);
  if (!result.success) return show(req, res, 400, result.error.issues[0].message, req.body);
  try {
    await addPerson(Number(req.params.institutionId), req.session.userId, result.data);
    return show(req, res, 200, 'Member saved.');
  } catch (error) {
    if (['NOT_PARISH', 'UNKNOWN_PARENT'].includes(error.message) || error.code === '23503') {
      return show(req, res, 400, 'Check the household, outstation and parents.', req.body);
    }
    throw error;
  }
});