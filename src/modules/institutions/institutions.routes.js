import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { inviteNationalSecretary, createChild, listChildren, childTypeOf } from './invitations.service.js';
import { myInstitutions, myRecord } from './my.service.js';

export const institutionRoutes = Router();
const path = '/institutions/:institutionId/invite-national';

institutionRoutes.get(path, requirePermission('role.assign'), (req, res) => {
  res.render('invite', { message: '' });
});

institutionRoutes.post(path, requirePermission('role.assign'), async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const show = (status, message) => res.status(status).render('invite', { message });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show(400, 'Enter a valid email address.');

  try {
    const token = await inviteNationalSecretary(email, Number(req.params.institutionId));
    // Only while building. Later this will be emailed.
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
    }
    show(200, 'Invitation created.');
  } catch (error) {
    if (error.message === 'NOT_ALLOWED') return show(409, 'There is already a national secretary, or this is not the national level.');
    if (error.code === '23505') return show(409, 'That email already has an account.');
    throw error;
  }
});

const childrenPath = '/institutions/:institutionId/children';

async function showChildren(req, res, status, message) {
  const id = Number(req.params.institutionId);
  const childType = await childTypeOf(id);
  if (!childType) return res.status(404).send('Nothing can be created here.');
  res.status(status).render('children', { message, childType, children: await listChildren(id) });
}

institutionRoutes.get(childrenPath, requirePermission('institution.create'),
  (req, res) => showChildren(req, res, 200, ''));

institutionRoutes.post(childrenPath, requirePermission('institution.create'), async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (name.length < 3 || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return showChildren(req, res, 400, 'Enter a name and a valid email address.');
  }
  try {
    const token = await createChild({
      parentId: Number(req.params.institutionId), name, email, actorId: req.session.userId,
    });
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
    }
    await showChildren(req, res, 200, 'Created and invitation made.');
  } catch (error) {
    if (error.message === 'EXISTS') return showChildren(req, res, 409, 'That name already exists here.');
    if (error.code === '23505') return showChildren(req, res, 409, 'That email already has an account.');
    throw error;
  }
});

institutionRoutes.get('/my', async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  res.render('my', {
  roles: await myInstitutions(req.session.userId),
  record: await myRecord(req.session.userId),
});
});