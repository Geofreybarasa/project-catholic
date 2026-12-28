import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requirePermission } from '../../middleware/permissions.js';
import { sendMessage, parishMessages, replyMessage } from './messages.service.js';

export const messageRoutes = Router();
const path = '/institutions/:institutionId/messages';
const can = requirePermission('membership.manage');
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const limit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, message: 'Too many messages. Please try again later.' });

messageRoutes.post('/my/messages', limit, async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const subject = clean(req.body?.subject, 100);
  const message = clean(req.body?.message, 2000);
  const ok = subject.length >= 3 && message.length >= 5
    && await sendMessage(req.session.userId, subject, message);
  res.redirect(`/my?view=messages&sent=${ok ? 'yes' : 'no'}`);
});

async function show(req, res, status = 200, note = '') {
  const parishId = Number(req.params.institutionId);
  res.status(status).render('messages', { parishId, note, messages: await parishMessages(parishId) });
}

messageRoutes.get(path, can, (req, res) => show(req, res));

messageRoutes.post(`${path}/:id/reply`, can, async (req, res) => {
  const reply = clean(req.body?.reply, 2000);
  if (!reply) return show(req, res, 400, 'Write a reply first.');
  await replyMessage(Number(req.params.institutionId), Number(req.params.id) || 0, reply);
  return show(req, res, 200, 'Reply sent.');
});