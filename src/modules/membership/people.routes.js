import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { personSchema } from './people.schema.js';
import { listPeople, addPerson } from './people.service.js';
import { inviteMember } from './invite.service.js';
import { addToGroup } from './groups.service.js';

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

peopleRoutes.post(`${path}/:personId/invite`, requirePermission('membership.manage'), async (req, res) => {
  try {
    const token = await inviteMember(Number(req.params.institutionId), req.session.userId,
      Number(req.params.personId) || 0);
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
    }
    return show(req, res, 200, 'Invitation created.');
  } catch (error) {
    if (error.message === 'CANNOT_INVITE') return show(req, res, 400, 'This person needs an email and date of birth, must be 18 or over and not already invited.');
    if (error.code === '23505') return show(req, res, 409, 'That email already has an account.');
    throw error;
  }
});

peopleRoutes.post(`${path}/:personId/groups`, requirePermission('membership.manage'), async (req, res) => {
  try {
    await addToGroup(Number(req.params.institutionId), req.session.userId,
      Number(req.params.personId) || 0, Number(req.body?.unitId) || 0, String(req.body?.role ?? ''));
    return show(req, res, 200, 'Added to group.');
  } catch (error) {
    if (['23503', '23505', '23514'].includes(error.code)) {
      return show(req, res, 400, 'Could not add. Check the group and role. A person can have only one Jumuiya.');
    }
    throw error;
  }
});