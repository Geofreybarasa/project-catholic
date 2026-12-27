import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { personSchema } from './people.schema.js';
import { searchPeople, getPerson, formOptions, addPerson, issueZaka } from './people.service.js';
import { inviteMember } from './invite.service.js';
import { addToGroup } from './groups.service.js';
import { getHistory, currentGroups } from './edit.service.js';
import { editRoutes } from './edit.routes.js';

export const peopleRoutes = Router();
peopleRoutes.use(editRoutes);
const path = '/institutions/:institutionId/people';
const can = requirePermission('membership.manage');

async function showList(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const page = Math.max(1, Math.min(100000, Math.floor(Number(req.query.page)) || 1));
  const data = await searchPeople(parishId, q, page);
  res.status(status).render('people', { ...data, parishId, q, message });
}

async function showForm(req, res, status = 200, message = '', values = {}) {
  const parishId = Number(req.params.institutionId);
  res.status(status).render('person-new', { ...(await formOptions(parishId)), parishId, message, values });
}

async function showPerson(req, res, status = 200, message = '') {
  const parishId = Number(req.params.institutionId);
  const data = await getPerson(parishId, Number(req.params.personId) || 0);
  if (!data) return res.status(404).send('Person not found in this parish.');
  res.status(status).render('person', {
    ...data, parishId, message,
    history: await getHistory(parishId, data.person.id),
    memberships: await currentGroups(parishId, data.person.id),
  });
}

peopleRoutes.get(path, can, (req, res) => showList(req, res));
peopleRoutes.get(`${path}/new`, can, (req, res) => showForm(req, res));
peopleRoutes.get(`${path}/:personId`, can, (req, res) => showPerson(req, res));

peopleRoutes.post(path, can, async (req, res) => {
  const result = personSchema.safeParse(req.body);
  if (!result.success) return showForm(req, res, 400, result.error.issues[0].message, req.body);
  try {
    await addPerson(Number(req.params.institutionId), req.session.userId, result.data);
    return showForm(req, res, 200, 'Member saved. You can add another.');
  } catch (error) {
    if (error.code === '23505') return showForm(req, res, 409, 'That Zaka number is already used.', req.body);
    if (['NOT_PARISH', 'UNKNOWN_PARENT'].includes(error.message) || error.code === '23503') {
      return showForm(req, res, 400, 'Check the household, outstation and parents.', req.body);
    }
    throw error;
  }
});

peopleRoutes.post(`${path}/issue-zaka`, can, async (req, res) => {
  await issueZaka(Number(req.params.institutionId), req.session.userId, null);
  return showList(req, res, 200, 'Zaka numbers issued to everyone who had none.');
});

peopleRoutes.post(`${path}/:personId/zaka`, can, async (req, res) => {
  await issueZaka(Number(req.params.institutionId), req.session.userId, Number(req.params.personId) || 0);
  return showPerson(req, res, 200, 'Zaka number issued.');
});

peopleRoutes.post(`${path}/:personId/invite`, can, async (req, res) => {
  try {
    const token = await inviteMember(Number(req.params.institutionId), req.session.userId,
      Number(req.params.personId) || 0);
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
    }
    return showPerson(req, res, 200, 'Invitation created.');
  } catch (error) {
    if (error.message === 'CANNOT_INVITE') return showPerson(req, res, 400, 'They need an email and date of birth, must be 18 or over and not already invited.');
    if (error.code === '23505') return showPerson(req, res, 409, 'That email already has an account.');
    throw error;
  }
});

peopleRoutes.post(`${path}/:personId/groups`, can, async (req, res) => {
  try {
    await addToGroup(Number(req.params.institutionId), req.session.userId,
      Number(req.params.personId) || 0, Number(req.body?.unitId) || 0, String(req.body?.role ?? ''));
    return showPerson(req, res, 200, 'Added to group.');
  } catch (error) {
    if (['23503', '23505', '23514'].includes(error.code)) {
      return showPerson(req, res, 400, 'Could not add. A person can have only one Jumuiya.');
    }
    throw error;
  }
});
