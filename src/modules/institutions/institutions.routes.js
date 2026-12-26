import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { inviteNationalSecretary } from './invitations.service.js';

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