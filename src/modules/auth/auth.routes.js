import { Router, urlencoded } from 'express';
import { registerSchema } from './auth.schema.js';

export const authRoutes = Router();

authRoutes.get('/register', (req, res) => {
  res.render('register', { errors: [], values: {} });
});

authRoutes.post('/register', urlencoded({ extended: false }), (req, res) => {
  const values = req.body ?? {};
  const result = registerSchema.safeParse(values);

  if (!result.success) {
    const errors = result.error.issues.map((issue) => issue.message);
    return res.status(400).render('register', { errors, values });
  }

  res.send('Your details are valid. Saving comes next.');
});