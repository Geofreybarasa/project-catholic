import { withScope } from '../../config/db.js';

const TODAY = `(now() AT TIME ZONE 'Africa/Nairobi')::date`;
const PLACE = `coalesce(o.name, 'Main church') AS place`;
const hm = (column) => `to_char(${column}, 'HH24:MI')`;

// The weekly pattern merged with any change for each of the next 7 dates
export function weekFor(parishId) {
  return withScope({}, async (db) => (await db.query(
    `WITH days AS (SELECT ${TODAY} + n AS day FROM generate_series(0, 6) AS n)
     SELECT to_char(day, 'Dy DD Mon') AS date, service_type, language, audience, place, old_time, new_time, kind, reason
     FROM (
       SELECT d.day, s.service_type, s.language, s.audience, ${PLACE}, ${hm('s.start_time')} AS old_time,
              ${hm('e.new_start_time')} AS new_time, e.kind, e.reason, coalesce(e.new_start_time, s.start_time) AS at
       FROM days d
       JOIN service_schedules s ON s.parish_id = $1 AND s.day_of_week = extract(dow FROM d.day)
         AND s.service_type <> 'office_hours'
       LEFT JOIN service_exceptions e ON e.schedule_id = s.id AND e.target_date = d.day
       LEFT JOIN parish_units o ON o.id = s.outstation_id
       UNION ALL
       SELECT d.day, e.title, NULL, 'general', 'See note', NULL, ${hm('e.new_start_time')}, e.kind, e.reason, e.new_start_time
       FROM days d JOIN service_exceptions e ON e.target_date = d.day AND e.parish_id = $1 AND e.kind = 'special'
     ) w ORDER BY day, at`, [parishId])).rows);
}

export function weeklyPattern(parishId) {
  return withScope({}, async (db) => (await db.query(
    `SELECT s.id, s.day_of_week, s.service_type, s.language, s.audience, ${PLACE},
            ${hm('s.start_time')} AS start, ${hm('s.end_time')} AS finish
     FROM service_schedules s LEFT JOIN parish_units o ON o.id = s.outstation_id
     WHERE s.parish_id = $1 ORDER BY s.day_of_week, s.start_time`, [parishId])).rows);
}

export function calendarFor(parishId) {
  return withScope({}, async (db) => (await db.query(
    `SELECT id, parish_id, to_char(on_date, 'Dy DD Mon YYYY') AS date, title, category FROM calendar_events
     WHERE (parish_id = $1 OR parish_id IS NULL) AND on_date >= ${TODAY}
       AND on_date < ${TODAY} + 366 ORDER BY on_date`, [parishId])).rows);
}

export function staffData(parishId) {
  return withScope({ institutionId: parishId }, async (db) => ({
    outstations: (await db.query(
      "SELECT id, name FROM parish_units WHERE parish_id = $1 AND type = 'outstation' ORDER BY name", [parishId])).rows,
    changes: (await db.query(
      `SELECT e.id, to_char(e.target_date, 'Dy DD Mon') AS date, e.kind, e.reason, e.title,
              ${hm('e.new_start_time')} AS new_time, ${hm('s.start_time')} AS old_time, s.service_type
       FROM service_exceptions e LEFT JOIN service_schedules s ON s.id = e.schedule_id
       WHERE e.parish_id = $1 AND e.target_date >= ${TODAY} ORDER BY e.target_date`, [parishId])).rows,
  }));
}

const write = (parishId, actorId, action, work) =>
  withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    await work(db);
    await db.query('INSERT INTO audit_logs (actor_id, institution_id, action) VALUES ($1,$2,$3)',
      [actorId, parishId, action]);
  });

export const addService = (parishId, actorId, s) => write(parishId, actorId, 'schedule.add', (db) => db.query(
  `INSERT INTO service_schedules (parish_id, outstation_id, service_type, day_of_week, start_time, end_time, language, audience)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
  [parishId, s.outstationId, s.serviceType, s.day, s.start, s.end, s.language, s.audience]));

export const addChange = (parishId, actorId, c) => write(parishId, actorId, 'schedule.change', async (db) => {
  if (c.scheduleId) {
    // The date must fall on the day that service is held
    const ok = await db.query(
      'SELECT 1 FROM service_schedules WHERE id = $1 AND parish_id = $2 AND day_of_week = extract(dow FROM $3::date)',
      [c.scheduleId, parishId, c.date]);
    if (!ok.rowCount) throw new Error('WRONG_DAY');
  }
  await db.query(
    `INSERT INTO service_exceptions (parish_id, schedule_id, target_date, kind, new_start_time, title, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [parishId, c.scheduleId, c.date, c.kind, c.newTime, c.title, c.reason]);
});

export const addEvent = (parishId, actorId, e) => write(parishId, actorId, 'calendar.add', (db) => db.query(
  'INSERT INTO calendar_events (parish_id, on_date, title, category) VALUES ($1,$2,$3,$4)',
  [parishId, e.date, e.title, e.category]));

const TABLES = { service: 'service_schedules', change: 'service_exceptions', event: 'calendar_events' };
export const remove = (parishId, actorId, what, id) => write(parishId, actorId, `${what}.remove`, (db) => db.query(
  `DELETE FROM ${TABLES[what]} WHERE id = $1 AND parish_id = $2`, [id, parishId]));