import { Router, urlencoded } from 'express';
import { rateLimit } from 'express-rate-limit';
import { registerSchema, passwordRule } from './auth.schema.js';
import { registerUser, verifyUser, findSignIn, acceptInvitation } from './auth.service.js';

export const authRoutes = Router();

// 10 tries in 15 minutes from one network address
const limit = () => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many attempts. Please wait 15 minutes and try again.',
});

authRoutes.get('/register', (req, res) => {
  res.render('register', { errors: [], values: {} });
});

authRoutes.post('/register', limit(), urlencoded({ extended: false }), async (req, res) => {
  const values = req.body ?? {};
  const result = registerSchema.safeParse(values);

  if (!result.success) {
    const errors = result.error.issues.map((issue) => issue.message);
    return res.status(400).render('register', { errors, values });
  }

  await registerUser(result.data);
  res.render('verify', { error: '', contact: result.data.email || result.data.phone });
});

authRoutes.get('/verify', (req, res) => {
  res.render('verify', { error: '', contact: '' });
});

authRoutes.post('/verify', limit(), urlencoded({ extended: false }), async (req, res) => {
  const contact = String(req.body?.contact ?? '');
  const code = String(req.body?.code ?? '').trim();

  if (await verifyUser(contact, code)) {
    return res.send('Your account is verified.');
  }
  res.status(400).render('verify', { error: 'That code is wrong or has expired.', contact });
});

authRoutes.get('/login', (req, res) => {
  res.render('login', { error: '', contact: '' });
});

authRoutes.post('/login', limit(), urlencoded({ extended: false }), async (req, res, next) => {
  const contact = String(req.body?.contact ?? '');
  const password = String(req.body?.password ?? '');
  const userId = await findSignIn(contact, password);

  if (!userId) {
    return res.status(401).render('login', { error: 'Sign-in details are not correct.', contact });
  }
  // A fresh session ID at sign-in
  req.session.regenerate((error) => {
    if (error) return next(error);
    req.session.userId = userId;
    res.redirect('/my');
  });
});

authRoutes.post('/logout', (req, res, next) => {
  // Remove the session from the database and the browser
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie(process.env.NODE_ENV === 'production' ? '__Host-sid' : 'sid', {
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    });
    res.redirect('/login');
  });
});

authRoutes.get('/invite/:token', (req, res) => {
  res.render('accept', { errors: [] });
});

authRoutes.post('/invite/:token', limit(), async (req, res) => {
  const result = passwordRule.safeParse(req.body?.password);
  if (!result.success) {
    const errors = result.error.issues.map((issue) => issue.message);
    return res.status(400).render('accept', { errors });
  }
  if (!(await acceptInvitation(req.params.token, result.data))) {
    return res.status(400).render('accept', { errors: ['This invitation has expired or was already used.'] });
  }
  res.redirect('/login');
});