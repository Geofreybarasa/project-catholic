import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { personSchema } from './people.schema.js';
import { getForEdit, updatePerson, leaveGroup, removeContacts, deletePerson } from './edit.service.js';

export const editRoutes = Router();
const path = '/institutions/:institutionId/people/:personId';
const can = requirePermission('membership.manage');
const ids = (req) => [Number(req.params.institutionId), req.session.userId, Number(req.params.personId) || 0];
const schema = personSchema.extend({
  status: z.enum(['active', 'inactive', 'transferred', 'deceased']),
  standing: z.enum(['practising', 'not_practising', 'left_church']),
  religiousStatus: z.enum(['baptized_catholic', 'catechumen', 'non_catholic_family', 'other']),
  zakaCard: z.string().trim().max(40).default('').transform((v) => v || null),
  householdCard: z.string().trim().max(40).default('').transform((v) => v || null),
  jumuiyaId: z.string().regex(/^\d*$/).default('').transform((v) => (v ? Number(v) : null)),
});

async function showEdit(req, res, status = 200, message = '') {
  const [parishId, , personId] = ids(req);
  const data = await getForEdit(parishId, personId);
  if (!data) return res.status(404).send('Person not found in this parish.');
  res.status(status).render('person-edit', { ...data, parishId, message });
}

editRoutes.get(`${path}/edit`, can, (req, res) => showEdit(req, res));

editRoutes.post(`${path}/edit`, can, async (req, res) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return showEdit(req, res, 400, result.error.issues[0].message);
  const [parishId, actorId, personId] = ids(req);
  try {
    await updatePerson(parishId, actorId, personId, result.data);
    res.redirect(`/institutions/${parishId}/people/${personId}`);
  } catch (error) {
    if (error.message === 'NOT_FOUND') return res.status(404).send('Person not found in this parish.');
    if (error.message === 'UNKNOWN_PARENT' || ['23503', '23505', '23514'].includes(error.code)) {
      return showEdit(req, res, 400, 'Could not save. Check the parents, household, Jumuiya and Zaka card number.');
    }
    throw error;
  }
});

editRoutes.post(`${path}/groups/:membershipId/leave`, can, async (req, res) => {
  const [parishId, actorId, personId] = ids(req);
  await leaveGroup(parishId, actorId, personId, Number(req.params.membershipId) || 0);
  res.redirect(`/institutions/${parishId}/people/${personId}`);
});

for (const [action, run] of [['remove-contacts', removeContacts], ['delete', deletePerson]]) {
  editRoutes.post(`${path}/${action}`, can, async (req, res) => {
    const [parishId, actorId, personId] = ids(req);
    if (req.body?.confirm !== 'on') return showEdit(req, res, 400, 'Tick the box to confirm.');
    try {
      await run(parishId, actorId, personId);
      res.redirect(`/institutions/${parishId}/people`);
    } catch (error) {
      if (error.message === 'HAS_RECORDS') return showEdit(req, res, 409, 'This record has sacraments, payments, children or an account, so it cannot be deleted. Change the status instead.');
      if (error.message === 'NOT_FOUND') return res.status(404).send('Person not found in this parish.');
      throw error;
    }
  });
}
