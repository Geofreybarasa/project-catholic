import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { fileURLToPath } from 'node:url';
import { pool } from './config/db.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { csrfSync } from 'csrf-sync';
import { requirePermission } from './middleware/permissions.js';
import { institutionRoutes } from './modules/institutions/institutions.routes.js';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const production = process.env.NODE_ENV === 'production';
const PgStore = connectPgSimple(session);
const { csrfSynchronisedProtection, generateToken } = csrfSync({
  getTokenFromRequest: (req) => req.body?._csrf,
});

export const app = express();

app.set('view engine', 'ejs');
app.set('views', path('./views'));
app.use(helmet());
app.use(express.static(path('./public')));
app.use(session({
  store: new PgStore({ pool }),
  name: production ? '__Host-sid' : 'sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
}));
app.use(express.urlencoded({ extended: false }));
app.use(csrfSynchronisedProtection);
app.use((req, res, next) => {
  res.locals.csrfToken = () => generateToken(req);
  next();
});
app.use(authRoutes);
app.use(institutionRoutes);

app.get('/', (req, res) => {
  if (!req.session.userId) {
    return res.send('<p>Mkatoliki is running</p><a href="/login">Sign in</a>');
  }
  res.send(`<p>You are signed in</p>
  <form method="post" action="/logout">
    <input type="hidden" name="_csrf" value="${res.locals.csrfToken()}">
    <button type="submit">Sign out</button>
  </form>`);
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

app.get('/institutions/:institutionId/manage', requirePermission('role.assign'), (req, res) => {
  res.send('You may manage this institution.');
});