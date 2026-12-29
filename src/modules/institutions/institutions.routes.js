import { Router } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import { inviteNationalSecretary, createChild, listChildren, childTypeOf } from './invitations.service.js';
import { myInstitutions, myRecord } from './my.service.js';
import { parishSummary } from '../membership/people.service.js';
import { zakaRoutes } from '../finance/zaka.routes.js';
import { memberFeed } from '../announcements/announcements.service.js';
import { myMessages } from '../messages/messages.service.js';
import { weekFor, weeklyPattern, calendarFor } from '../schedule/schedule.service.js';

export const institutionRoutes = Router();
institutionRoutes.use(zakaRoutes);
const invitePath = '/institutions/:institutionId/invite-national';
const childrenPath = '/institutions/:institutionId/children';
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const logInvite = (token) => {
  if (process.env.NODE_ENV !== 'production') {
    console.log(`Invitation: http://localhost:${process.env.PORT || 3000}/invite/${token}`);
  }
};

institutionRoutes.get('/my', async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const roles = await myInstitutions(req.session.userId);
  const parishRole = roles.find((r) => r.type === 'parish' && ['parish_secretary', 'parish_priest', 'assistant_priest'].includes(r.role));
  if (parishRole) {
    return res.render('parish-home', { ...(await parishSummary(parishRole.id)), parishId: parishRole.id });
  }
  const record = await myRecord(req.session.userId);
  if (record && !roles.length) {
  const views = ['home', 'details', 'family', 'groups', 'sacraments', 'giving', 'messages','times', 'calendar'];
  const view = views.includes(req.query.view) ? req.query.view : 'home';
  return res.render('member-home', {
    record, view, sent: req.query.sent,
    announcements: view === 'home' ? await memberFeed(req.session.userId) : [],
    messages: view === 'messages' ? await myMessages(req.session.userId) : [],
    week: view === 'home' ? await weekFor(record.parish_id) : [],
    pattern: view === 'times' ? await weeklyPattern(record.parish_id) : [],
    events: view === 'calendar' ? await calendarFor(record.parish_id) : [],
  });
}
  res.render('my', { roles, record: undefined });
});

institutionRoutes.get(invitePath, requirePermission('role.assign'), (req, res) => {
  res.render('invite', { message: '' });
});

institutionRoutes.post(invitePath, requirePermission('role.assign'), async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const show = (status, message) => res.status(status).render('invite', { message });
  if (!validEmail(email)) return show(400, 'Enter a valid email address.');
  try {
    logInvite(await inviteNationalSecretary(email, Number(req.params.institutionId)));
    show(200, 'Invitation created.');
  } catch (error) {
    if (error.message === 'NOT_ALLOWED') return show(409, 'There is already a national secretary, or this is not the national level.');
    if (error.code === '23505') return show(409, 'That email already has an account.');
    throw error;
  }
});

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
  if (name.length < 3 || name.length > 120 || !validEmail(email)) {
    return showChildren(req, res, 400, 'Enter a name and a valid email address.');
  }
  try {
    logInvite(await createChild({
      parentId: Number(req.params.institutionId), name, email, actorId: req.session.userId,
    }));
    await showChildren(req, res, 200, 'Created and invitation made.');
  } catch (error) {
    if (error.message === 'EXISTS') return showChildren(req, res, 409, 'That name already exists here.');
    if (error.code === '23505') return showChildren(req, res, 409, 'That email already has an account.');
    throw error;
  }
});
