import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { csrfSync } from 'csrf-sync';
import { fileURLToPath } from 'node:url';
import { pool } from './config/db.js';
import { siteSettings } from './modules/settings/site.js';
import { publicRoutes } from './modules/public/public.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { workspaceRoutes } from './modules/workspaces/workspaces.routes.js';
import { institutionRoutes } from './modules/institutions/institutions.routes.js';
import { unitRoutes } from './modules/parishes/units.routes.js';
import { peopleRoutes } from './modules/membership/people.routes.js';
import { sacramentRoutes } from './modules/membership/sacraments.routes.js';
import { announcementUpload } from './modules/announcements/announcements.upload.js';
import { announcementRoutes } from './modules/announcements/announcements.routes.js';
import { messageRoutes } from './modules/messages/messages.routes.js';
import { scheduleRoutes } from './modules/schedule/schedule.routes.js';
import { recordRoutes } from './modules/records/records.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { certificateRoutes } from './modules/certificates/certificates.routes.js';
import { careRoutes } from './modules/care/care.routes.js';
import { formationRoutes } from './modules/formation/formation.routes.js';
import { clergyRoutes } from './modules/clergy/clergy.routes.js';
import { jumuiyaRoutes } from './modules/jumuiya/jumuiya.routes.js';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const production = process.env.NODE_ENV === 'production';
const PgStore = connectPgSimple(session);
const { csrfSynchronisedProtection, generateToken } = csrfSync({
  getTokenFromRequest: (req) => req.body?._csrf,
});

export const app = express();

app.set('view engine', 'ejs');
app.set('views', path('./views'));
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'script-src': ["'self'", 'https://unpkg.com'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
      'img-src': ["'self'", 'data:', 'https://*.tile.openstreetmap.org', 'https://unpkg.com'],
    },
  },
}));
app.use(express.static(path('./public')));
app.use(session({
  store: new PgStore({ pool }),
  name: production ? '__Host-sid' : 'sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: production, sameSite: 'lax', maxAge: 30 * 24 * 60 * 60 * 1000 },
}));
app.use(express.urlencoded({ extended: false }));
app.use(announcementUpload); // must come before the forged-form check
app.use(csrfSynchronisedProtection);
app.use((req, res, next) => {
  res.locals.csrfToken = () => generateToken(req);
  next();
});

app.use(siteSettings);
app.use(publicRoutes);
app.use(authRoutes);
app.use(workspaceRoutes); // must come before institutionRoutes
app.use(institutionRoutes);
app.use(unitRoutes);
app.use(peopleRoutes);
app.use(sacramentRoutes);
app.use(announcementRoutes);
app.use(messageRoutes);
app.use(scheduleRoutes);
app.use(recordRoutes);
app.use(settingsRoutes);
app.use(certificateRoutes);
app.use(careRoutes);
app.use(formationRoutes);
app.use(clergyRoutes);
app.use(jumuiyaRoutes);

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (error) {
    console.error(error.message);
    res.status(503).json({ status: 'database unavailable' });
  }
});
