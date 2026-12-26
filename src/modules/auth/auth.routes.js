import { Router, urlencoded } from 'express';
import { registerSchema } from './auth.schema.js';
import { registerUser, verifyUser, findSignIn } from './auth.service.js';

export const authRoutes = Router();

authRoutes.get('/register', (req, res) => {
  res.render('register', { errors: [], values: {} });
});

authRoutes.post('/register', urlencoded({ extended: false }), async (req, res) => {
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

authRoutes.post('/verify', urlencoded({ extended: false }), async (req, res) => {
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

authRoutes.post('/login', urlencoded({ extended: false }), async (req, res, next) => {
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
    res.redirect('/');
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