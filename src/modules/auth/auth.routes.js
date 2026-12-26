import { Router } from 'express';

export const authRoutes = Router();

authRoutes.get('/register', (req, res) => {
  res.render('register');
});