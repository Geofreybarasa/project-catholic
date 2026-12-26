import express from 'express';
import helmet from 'helmet';
import { pool } from './config/db.js';
import { fileURLToPath } from 'node:url';
import { authRoutes } from './modules/auth/auth.routes.js';

export const app = express();

app.use(helmet());

app.set('view engine', 'ejs');
app.set('views', fileURLToPath(new URL('./views', import.meta.url)));
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));
app.use(authRoutes);

app.get('/', (req, res) => {
  res.send('Mkatoliki is running');
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (error) {
    console.error(error.message);
    res.status(503).json({ status: 'database unavailable' });
  }
});