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

// Every recorded detail, shared by the table and the profile page
const PERSON = `p.id, p.full_name, p.gender, to_char(p.date_of_birth, 'DD Mon YYYY') AS date_of_birth,
  p.phone, p.email, coalesce(p.zaka_card_number, h.zaka_card_number) AS zaka_number, p.religious_status, p.standing, p.status,
  h.name AS household, p.household_role, o.name AS outstation,
  f.full_name AS father, m.full_name AS mother, u.status AS account,
  (SELECT string_agg(pu.name || ' (' || g.role || ')', ', ' ORDER BY pu.name)
     FROM group_memberships g JOIN parish_units pu ON pu.id = g.unit_id
     WHERE g.person_id = p.id AND g.left_on IS NULL) AS groups`;
const JOINS = `FROM people p
  LEFT JOIN households h ON h.id = p.household_id
  LEFT JOIN parish_units o ON o.id = p.outstation_id
  LEFT JOIN people f ON f.id = p.father_id
  LEFT JOIN people m ON m.id = p.mother_id
  LEFT JOIN users u ON u.id = p.user_id`;

export function searchPeople(parishId, q, page) {
  // Treat % and _ as ordinary characters
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  return withScope({ institutionId: parishId }, async (db) => {
    const where = `p.parish_id = $1 AND (p.full_name ILIKE $2 OR p.phone ILIKE $2 OR coalesce(p.zaka_card_number, h.zaka_card_number) ILIKE $2)`;
    const total = Number((await db.query(
      `SELECT count(*) ${JOINS} WHERE ${where}`, [parishId, like])).rows[0].count);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(page, pages);
    const people = (await db.query(
      `SELECT ${PERSON} ${JOINS} WHERE ${where}
       ORDER BY lower(p.full_name), p.id LIMIT $3 OFFSET $4`,
      [parishId, like, PAGE_SIZE, (current - 1) * PAGE_SIZE])).rows;
    const first = total ? (current - 1) * PAGE_SIZE + 1 : 0;
    return { people, total, pages, page: current, first, last: first ? first + people.length - 1 : 0 };
  });
}

export function getPerson(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => {
    const person = (await db.query(
      `SELECT ${PERSON} ${JOINS} WHERE p.id = $1 AND p.parish_id = $2`, [personId, parishId])).rows[0];
    if (!person) return null;
    const units = (await db.query(
      "SELECT id, name, type FROM parish_units WHERE parish_id = $1 AND type <> 'outstation' ORDER BY type, name",
      [parishId])).rows;
    return { person, units };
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
    // Keep the number from their paper card, or issue a new one
    if (p.zakaCard) {
      await db.query(householdId && p.householdRole === 'head'
        ? 'UPDATE households SET zaka_card_number = $2 WHERE id = $1'
        : 'UPDATE people SET zaka_card_number = $2 WHERE id = $1',
      [householdId && p.householdRole === 'head' ? householdId : rows[0].id, p.zakaCard]);
    } else if (p.issueZaka) {
      await db.query('SELECT issue_zaka($1)', [rows[0].id]);
    }
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'person.create', $3)`, [actorId, parishId, String(rows[0].id)]);
    return rows[0].id;
  });
}

export function issueZaka(parishId, actorId, personId) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    // Without a person, everyone active who has no number gets one, heads of households first
    const { rows } = await db.query(
      `SELECT id FROM people WHERE parish_id = $1 AND status = 'active' AND ($2::bigint IS NULL OR id = $2)
       ORDER BY (household_role = 'head') DESC NULLS LAST, id`, [parishId, personId]);
    for (const { id } of rows) await db.query('SELECT issue_zaka($1)', [id]);
    await db.query(
      `INSERT INTO audit_logs (actor_id, institution_id, action, target)
       VALUES ($1, $2, 'zaka.issue', $3)`, [actorId, parishId, personId ? String(personId) : 'all']);
  });
}
