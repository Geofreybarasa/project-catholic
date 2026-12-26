import { Router, urlencoded } from 'express';
import { registerSchema } from './auth.schema.js';
import { registerUser } from './auth.service.js';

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
  res.send('Thank you. Your details have been received.');
});