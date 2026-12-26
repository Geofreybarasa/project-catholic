import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { passwordRule } from './auth.schema.js';
import { findSignIn, acceptInvitation } from './auth.service.js';

export const authRoutes = Router();
const production = process.env.NODE_ENV === 'production';

const limit = () => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many attempts. Please wait 15 minutes and try again.',
});

authRoutes.get('/login', (req, res) => {
  res.render('login', { error: '', contact: '' });
});

authRoutes.post('/login', limit(), async (req, res, next) => {
  const contact = String(req.body?.contact ?? '');
  const userId = await findSignIn(contact, String(req.body?.password ?? ''));
  if (!userId) {
    return res.status(401).render('login', { error: 'Sign-in details are not correct.', contact });
  }
  req.session.regenerate((error) => {
    if (error) return next(error);
    req.session.userId = userId;
    res.redirect('/my');
  });
});

authRoutes.post('/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie(production ? '__Host-sid' : 'sid', { path: '/', secure: production });
    res.redirect('/login');
  });
});

authRoutes.get('/invite/:token', (req, res) => {
  res.render('accept', { errors: [] });
});

authRoutes.post('/invite/:token', limit(), async (req, res) => {
  const result = passwordRule.safeParse(req.body?.password);
  if (!result.success) {
    return res.status(400).render('accept', { errors: result.error.issues.map((i) => i.message) });
  }
  if (!(await acceptInvitation(req.params.token, result.data))) {
    return res.status(400).render('accept', { errors: ['This invitation has expired or was already used.'] });
  }
  res.redirect('/login');
});