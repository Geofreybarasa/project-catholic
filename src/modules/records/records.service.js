import { withScope } from '../../config/db.js';

const run = (parishId, actorId, work) => withScope({ userId: actorId, institutionId: parishId }, work);
const audit = (db, actorId, parishId, action, target) => db.query(
  'INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,$3,$4)',
  [actorId, parishId, action, String(target)]);
const findPerson = async (db, parishId, personId) => (await db.query(
  'SELECT id, full_name, household_id FROM people WHERE id = $1 AND parish_id = $2', [personId, parishId])).rows[0];

export function sacramentsToEdit(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => {
    const person = await findPerson(db, parishId, personId);
    if (!person) return null;
    const records = (await db.query(
      `SELECT id, type, parish_name, to_char(administered_on, 'YYYY-MM-DD') AS date,
              minister_name, register_number, sponsors
       FROM sacrament_records WHERE person_id = $1 ORDER BY administered_on`, [personId])).rows;
    return { person, records };
  });
}

export function updateSacrament(parishId, actorId, personId, recordId, s) {
  return run(parishId, actorId, async (db) => {
    if (!(await findPerson(db, parishId, personId))) throw new Error('NOT_FOUND');
    const old = (await db.query('SELECT * FROM sacrament_records WHERE id = $1 AND person_id = $2 FOR UPDATE',
      [recordId, personId])).rows[0];
    if (!old) throw new Error('NOT_FOUND');
    await db.query(
      `UPDATE sacrament_records SET parish_name=$2, administered_on=$3, minister_name=$4,
         register_number=$5, sponsors=$6 WHERE id=$1`,
      [recordId, s.parishName, s.date, s.minister, s.registerNumber, s.sponsors]);
    // The old values are kept, so a correction can be traced
    await audit(db, actorId, parishId, 'sacrament.correct', JSON.stringify(old));
  });
}

export function startHousehold(parishId, actorId, personId, name, bringChildren) {
  return run(parishId, actorId, async (db) => {
    const person = await findPerson(db, parishId, personId);
    if (!person) throw new Error('NOT_FOUND');
    const id = (await db.query('INSERT INTO households (parish_id, name) VALUES ($1,$2) RETURNING id',
      [parishId, name])).rows[0].id;
    await db.query(
      "UPDATE people SET household_id = $2, household_role = 'head', zaka_card_number = NULL WHERE id = $1",
      [personId, id]);
    if (bringChildren && person.household_id) {
      await db.query(
        `UPDATE people SET household_id = $2, household_role = 'child'
         WHERE (father_id = $1 OR mother_id = $1) AND household_id = $3 AND parish_id = $4`,
        [personId, id, person.household_id, parishId]);
    }
    await db.query('SELECT issue_zaka($1)', [personId]);
    await audit(db, actorId, parishId, 'household.start', `${personId}:${id}`);
  });
}

export function requestsPage(parishId) {
  return withScope({ institutionId: parishId }, async (db) => ({
    parishes: (await db.query(
      `SELECT i.id, i.name, d.name AS diocese FROM institutions i LEFT JOIN institutions d ON d.id = i.parent_id
       WHERE i.type = 'parish' AND i.id <> $1 ORDER BY d.name, i.name`, [parishId])).rows,
    people: (await db.query(
      "SELECT id, full_name FROM people WHERE parish_id = $1 AND status <> 'deceased' ORDER BY lower(full_name)", [parishId])).rows,
    requests: (await db.query(
      `SELECT r.id, r.kind, r.person_name, r.note, r.reply, r.status, r.to_parish = $1 AS incoming,
              a.name AS from_name, b.name AS to_name, to_char(r.created_at, 'DD Mon YYYY') AS date
       FROM parish_requests r JOIN institutions a ON a.id = r.from_parish JOIN institutions b ON b.id = r.to_parish
       WHERE $1 IN (r.from_parish, r.to_parish) ORDER BY r.id DESC LIMIT 50`, [parishId])).rows,
  }));
}

export function sendRequest(parishId, actorId, r) {
  return run(parishId, actorId, async (db) => {
    let name = null;
    if (r.personId) {
      const person = await findPerson(db, parishId, r.personId);
      if (!person) throw new Error('NOT_FOUND');
      name = person.full_name;
    }
    const to = await db.query("SELECT 1 FROM institutions WHERE id = $1 AND type = 'parish'", [r.toParish]);
    if (!to.rowCount) throw new Error('NOT_FOUND');
    await db.query(
      `INSERT INTO parish_requests (kind, from_parish, to_parish, person_id, person_name, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`, [r.kind, parishId, r.toParish, r.personId, name, r.note, actorId]);
    await audit(db, actorId, parishId, `request.${r.kind}`, r.toParish);
  });
}

export function answerRequest(parishId, actorId, id, decision, reply) {
  return run(parishId, actorId, async (db) => {
    if (decision === 'accepted') {
      const done = (await db.query('SELECT accept_transfer($1) AS ok', [id])).rows[0].ok;
      if (!done) throw new Error('NOT_FOUND');
    } else {
      await db.query(
        `UPDATE parish_requests SET status = $3, reply = $4 WHERE id = $1 AND to_parish = $2 AND status = 'pending'
           AND kind = CASE WHEN $3 = 'declined' THEN 'transfer' ELSE 'details' END`,
        [id, parishId, decision, reply]);
    }
    await audit(db, actorId, parishId, `request.${decision}`, id);
  });
}