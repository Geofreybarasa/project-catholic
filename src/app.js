import express from 'express';
import helmet from 'helmet';
import { pool } from './config/db.js';

export const app = express();

app.use(helmet());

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