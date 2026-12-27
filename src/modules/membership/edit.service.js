import { withScope } from '../../config/db.js';

const scoped = (parishId, actorId, work) => withScope({ userId: actorId, institutionId: parishId }, work);
const audit = (db, actorId, parishId, action, target) => db.query(
  'INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,$3,$4)',
  [actorId, parishId, action, String(target)]);
const closeGroups = (db, personId) => db.query(
  'UPDATE group_memberships SET left_on = current_date WHERE person_id = $1 AND left_on IS NULL', [personId]);
// Stops sign-in for a linked account
async function closeAccount(db, userId) {
  if (!userId) return;
  await db.query('DELETE FROM user_tokens WHERE user_id = $1', [userId]);
  await db.query("UPDATE users SET status = 'suspended', password_hash = NULL WHERE id = $1", [userId]);
}

export function getForEdit(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => {
    const person = (await db.query(
      `SELECT p.*, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
         (SELECT g.unit_id FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
           WHERE g.person_id = p.id AND g.left_on IS NULL AND u.type = 'jumuiya') AS jumuiya_id,
         (SELECT zaka_card_number FROM households WHERE id = p.household_id) AS household_card
       FROM people p WHERE p.id = $1 AND p.parish_id = $2`, [personId, parishId])).rows[0];
    if (!person) return null;
    const list = async (sql) => (await db.query(sql, [parishId])).rows;
    return {
      person,
      households: await list('SELECT id, name FROM households WHERE parish_id = $1 ORDER BY name'),
      outstations: await list("SELECT id, name FROM parish_units WHERE parish_id = $1 AND type = 'outstation' ORDER BY name"),
      jumuiyas: await list("SELECT id, name FROM parish_units WHERE parish_id = $1 AND type = 'jumuiya' ORDER BY name"),
      parents: (await list('SELECT id, full_name FROM people WHERE parish_id = $1 ORDER BY lower(full_name)'))
        .filter((x) => x.id !== person.id),
    };
  });
}

export function getHistory(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => (await db.query(
    `SELECT to_char(at, 'DD Mon YYYY') AS date, text FROM (
       SELECT changed_on AS at, what || ': ' || coalesce(old_value, 'none') || ' → ' || coalesce(new_value, 'none') AS text
         FROM person_history WHERE person_id = $1
       UNION ALL
       SELECT g.joined_on, 'joined ' || u.name FROM group_memberships g
         JOIN parish_units u ON u.id = g.unit_id WHERE g.person_id = $1
       UNION ALL
       SELECT g.left_on, 'left ' || u.name FROM group_memberships g
         JOIN parish_units u ON u.id = g.unit_id WHERE g.person_id = $1 AND g.left_on IS NOT NULL
       UNION ALL
       SELECT x.left_on, 'left household ' || h.name FROM household_history x
         JOIN households h ON h.id = x.household_id WHERE x.person_id = $1
     ) e ORDER BY at DESC`, [personId])).rows);
}

export function currentGroups(parishId, personId) {
  return withScope({ institutionId: parishId }, async (db) => (await db.query(
    `SELECT g.id, u.name, g.role FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
     WHERE g.person_id = $1 AND g.left_on IS NULL ORDER BY u.name`, [personId])).rows);
}

export function updatePerson(parishId, actorId, personId, p) {
  return scoped(parishId, actorId, async (db) => {
    const old = (await db.query(
      'SELECT user_id, household_id FROM people WHERE id = $1 AND parish_id = $2 FOR UPDATE',
      [personId, parishId])).rows[0];
    if (!old) throw new Error('NOT_FOUND');
    for (const parentId of [p.fatherId, p.motherId].filter(Boolean)) {
      const found = await db.query('SELECT 1 FROM people WHERE id = $1', [parentId]);
      if (!found.rowCount || parentId === personId) throw new Error('UNKNOWN_PARENT');
    }
    await db.query(
      `UPDATE people SET full_name=$2, gender=$3, date_of_birth=$4, phone=$5, email=$6, outstation_id=$7,
         household_id=$8, household_role=$9, father_id=$10, mother_id=$11, status=$12, standing=$13,
         standing_changed_on = CASE WHEN standing <> $13 THEN current_date ELSE standing_changed_on END,
         religious_status=$14, zaka_card_number=$15
       WHERE id=$1`,
      [personId, p.fullName, p.gender, p.dateOfBirth, p.phone, p.email, p.outstationId, p.householdId,
        p.householdId ? p.householdRole : null, p.fatherId, p.motherId, p.status, p.standing,
        p.religiousStatus, p.zakaCard]);

    // The family Zaka card, only when the household itself is not being changed
    if (p.householdCard && p.householdId && p.householdId === Number(old.household_id)) {
      await db.query('UPDATE households SET zaka_card_number = $2 WHERE id = $1', [p.householdId, p.householdCard]);
    }
    if (['transferred', 'deceased'].includes(p.status)) {
      await closeGroups(db, personId);
    } else {
      // Moving Jumuiya closes the old one, so the history is kept
      const current = (await db.query(
        `SELECT g.id, g.unit_id FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
         WHERE g.person_id = $1 AND g.left_on IS NULL AND u.type = 'jumuiya'`, [personId])).rows[0];
      if (Number(current?.unit_id ?? 0) !== (p.jumuiyaId ?? 0)) {
        if (current) await db.query('UPDATE group_memberships SET left_on = current_date WHERE id = $1', [current.id]);
        if (p.jumuiyaId) {
          await db.query('INSERT INTO group_memberships (parish_id, person_id, unit_id) VALUES ($1,$2,$3)',
            [parishId, personId, p.jumuiyaId]);
        }
      }
    }
    if (p.status === 'deceased') await closeAccount(db, old.user_id);
    await audit(db, actorId, parishId, 'person.update', personId);
  });
}

export function leaveGroup(parishId, actorId, personId, membershipId) {
  return scoped(parishId, actorId, async (db) => {
    await db.query(
      'UPDATE group_memberships SET left_on = current_date WHERE id = $1 AND person_id = $2 AND left_on IS NULL',
      [membershipId, personId]);
    await audit(db, actorId, parishId, 'group.leave', `${personId}:${membershipId}`);
  });
}

// For a member who leaves and asks for their data to be removed; the register entry stays
export function removeContacts(parishId, actorId, personId) {
  return scoped(parishId, actorId, async (db) => {
    const person = (await db.query(
      'SELECT user_id FROM people WHERE id = $1 AND parish_id = $2 FOR UPDATE', [personId, parishId])).rows[0];
    if (!person) throw new Error('NOT_FOUND');
    await closeGroups(db, personId);
    await db.query(
      `UPDATE people SET phone = NULL, email = NULL, zaka_card_number = NULL, user_id = NULL,
         status = 'inactive', standing = 'left_church', standing_changed_on = current_date WHERE id = $1`, [personId]);
    await closeAccount(db, person.user_id);
    if (person.user_id) {
      await db.query("UPDATE users SET email = 'removed-' || id || '@removed.invalid', phone = NULL WHERE id = $1", [person.user_id]);
    }
    await audit(db, actorId, parishId, 'person.remove_contacts', personId);
  });
}

// Only for records entered by mistake, with nothing attached to them
export function deletePerson(parishId, actorId, personId) {
  return scoped(parishId, actorId, async (db) => {
    const used = (await db.query(
      `SELECT EXISTS (SELECT 1 FROM sacrament_records WHERE person_id = $1)
           OR EXISTS (SELECT 1 FROM contributions WHERE person_id = $1)
           OR EXISTS (SELECT 1 FROM people WHERE father_id = $1 OR mother_id = $1)
           OR EXISTS (SELECT 1 FROM people WHERE id = $1 AND user_id IS NOT NULL) AS used`, [personId])).rows[0].used;
    if (used) throw new Error('HAS_RECORDS');
    const done = await db.query('DELETE FROM people WHERE id = $1 AND parish_id = $2', [personId, parishId]);
    if (!done.rowCount) throw new Error('NOT_FOUND');
    await audit(db, actorId, parishId, 'person.delete', personId);
  });
}
