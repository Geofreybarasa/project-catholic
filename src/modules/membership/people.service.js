import { withScope } from '../../config/db.js';

export function listPeople(parishId) {
  return withScope({ institutionId: parishId }, async (db) => ({
    people: (await db.query(
      `SELECT p.id, p.full_name, p.standing, p.email, p.user_id,
              f.full_name AS father, m.full_name AS mother
              , (SELECT string_agg(u.name || ' (' || g.role || ')', ', ' ORDER BY u.name)
   FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
   WHERE g.person_id = p.id AND g.left_on IS NULL) AS groups
       FROM people p
       LEFT JOIN households h ON h.id = p.household_id
       LEFT JOIN people f ON f.id = p.father_id
       LEFT JOIN people m ON m.id = p.mother_id
       WHERE p.parish_id = $1 ORDER BY lower(p.full_name)`, [parishId])).rows,
    households: (await db.query(
      'SELECT id, name FROM households WHERE parish_id = $1 ORDER BY name', [parishId])).rows,
    outstations: (await db.query(
      "SELECT id, name FROM parish_units WHERE parish_id = $1 AND type = 'outstation' ORDER BY name",
      [parishId])).rows,
      units: (await db.query(
  "SELECT id, name, type FROM parish_units WHERE parish_id = $1 AND type <> 'outstation' ORDER BY type, name",
  [parishId])).rows,
  }));
}

export function addPerson(parishId, actorId, p) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const parish = await db.query(
      "SELECT 1 FROM institutions WHERE id = $1 AND type = 'parish'", [parishId]);
    if (!parish.rowCount) throw new Error('NOT_PARISH');

    // Parents must be records this parish can see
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