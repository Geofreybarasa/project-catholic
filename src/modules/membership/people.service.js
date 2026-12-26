import { withScope } from '../../config/db.js';

export const PAGE_SIZE = 20;

export function parishSummary(parishId) {
  return withScope({ institutionId: parishId }, async (db) => {
    const parish = (await db.query('SELECT name FROM institutions WHERE id = $1', [parishId])).rows[0];
    const counts = (await db.query(
      `SELECT
        (SELECT count(*) FROM people WHERE parish_id = $1 AND status = 'active') AS members,
        (SELECT count(*) FROM households WHERE parish_id = $1) AS households,
        (SELECT count(*) FROM parish_units WHERE parish_id = $1 AND type = 'jumuiya') AS jumuiyas,
        (SELECT count(*) FROM people p JOIN users u ON u.id = p.user_id
          WHERE p.parish_id = $1 AND u.status = 'invited') AS invites`, [parishId])).rows[0];
    const recent = (await db.query(
      `SELECT p.full_name,
         (SELECT u.name FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
           WHERE g.person_id = p.id AND g.left_on IS NULL AND u.type = 'jumuiya') AS jumuiya
       FROM people p WHERE p.parish_id = $1 ORDER BY p.id DESC LIMIT 5`, [parishId])).rows;
    return { parish, counts, recent };
  });
}

export function searchPeople(parishId, q, page) {
  // Treat % and _ as ordinary characters
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  return withScope({ institutionId: parishId }, async (db) => {
    const where = `p.parish_id = $1 AND (p.full_name ILIKE $2 OR p.phone ILIKE $2 OR p.zaka_card_number ILIKE $2)`;
    const total = Number((await db.query(
      `SELECT count(*) FROM people p WHERE ${where}`, [parishId, like])).rows[0].count);
    const people = (await db.query(
      `SELECT p.id, p.full_name, p.phone, p.email, p.user_id, h.name AS household,
         f.full_name AS father, m.full_name AS mother,
         (SELECT string_agg(u.name || ' (' || g.role || ')', ', ' ORDER BY u.name)
            FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
            WHERE g.person_id = p.id AND g.left_on IS NULL) AS groups
       FROM people p
       LEFT JOIN households h ON h.id = p.household_id
       LEFT JOIN people f ON f.id = p.father_id
       LEFT JOIN people m ON m.id = p.mother_id
       WHERE ${where} ORDER BY lower(p.full_name), p.id LIMIT $3 OFFSET $4`,
      [parishId, like, PAGE_SIZE, (page - 1) * PAGE_SIZE])).rows;
    const units = (await db.query(
      "SELECT id, name, type FROM parish_units WHERE parish_id = $1 AND type <> 'outstation' ORDER BY type, name",
      [parishId])).rows;
    return { people, units, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export function formOptions(parishId) {
  return withScope({ institutionId: parishId }, async (db) => ({
    households: (await db.query(
      'SELECT id, name FROM households WHERE parish_id = $1 ORDER BY name', [parishId])).rows,
    outstations: (await db.query(
      "SELECT id, name FROM parish_units WHERE parish_id = $1 AND type = 'outstation' ORDER BY name",
      [parishId])).rows,
    parents: (await db.query(
      'SELECT id, full_name FROM people WHERE parish_id = $1 ORDER BY lower(full_name)', [parishId])).rows,
  }));
}

export function addPerson(parishId, actorId, p) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const parish = await db.query(
      "SELECT 1 FROM institutions WHERE id = $1 AND type = 'parish'", [parishId]);
    if (!parish.rowCount) throw new Error('NOT_PARISH');
    for (const parentId of [p.fatherId, p.motherId].filter(Boolean)) {
      const found = await db.query('SELECT 1 FROM people WHERE id = $1', [parentId]);
      if (!found.rowCount) throw new Error('UNKNOWN_PARENT');
    }
    let householdId = p.householdId;
    if (p.newHousehold) {
      householdId = (await db.query(
        'INSERT INTO households (parish_id, name) VALUES ($1, $2) RETURNING id',
        [parishId, p.newHousehold])).rows[0].id;
    }
    const { rows } = await db.query(
      `INSERT INTO people (parish_id, household_id, household_role, outstation_id, full_name,
         gender, date_of_birth, phone, email, father_id, mother_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [parishId, householdId, householdId ? p.householdRole : null, p.outstationId, p.fullName,
        p.gender, p.dateOfBirth, p.phone, p.email, p.fatherId, p.motherId]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'person.create', $3)`, [actorId, parishId, String(rows[0].id)]);
    return rows[0].id;
  });
}
