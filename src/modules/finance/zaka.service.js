import { withScope } from '../../config/db.js';

const SIZE = 20;
const PAYER = `coalesce(p.full_name, h.name || ' (household)')`;
const JOINS = `FROM contributions c
  LEFT JOIN people p ON p.id = c.person_id
  LEFT JOIN households h ON h.id = c.household_id`;

export function zakaPage(parishId, q, page) {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  return withScope({ institutionId: parishId }, async (db) => {
    const rows = async (sql, args = [parishId]) => (await db.query(sql, args)).rows;
    const where = `c.parish_id = $1 AND (${PAYER} ILIKE $2 OR coalesce(p.zaka_card_number, h.zaka_card_number, '') ILIKE $2 OR coalesce(c.reference, '') ILIKE $2)`;
    const total = Number((await rows(`SELECT count(*) ${JOINS} WHERE ${where}`, [parishId, like]))[0].count);
    const pages = Math.max(1, Math.ceil(total / SIZE));
    const current = Math.min(page, pages);
    return {
      total, pages, page: current,
      list: await rows(
        `SELECT c.id, to_char(c.paid_on, 'DD Mon YYYY') AS date, ${PAYER} AS payer,
           coalesce(p.zaka_card_number, h.zaka_card_number) AS card, c.type, c.amount, c.method,
           c.reference, c.void_reason ${JOINS}
         WHERE ${where} ORDER BY c.paid_on DESC, c.id DESC LIMIT ${SIZE} OFFSET $3`,
        [parishId, like, (current - 1) * SIZE]),
      years: await rows(
        `SELECT extract(year FROM paid_on)::int AS year, sum(amount) AS total FROM contributions
         WHERE parish_id = $1 AND voided_at IS NULL AND paid_on >= date_trunc('year', current_date) - interval '1 year'
         GROUP BY 1 ORDER BY 1 DESC`),
      jumuiyas: await rows(
        `SELECT coalesce(u.name, 'No Jumuiya') AS name, sum(c.amount) AS total FROM contributions c
         LEFT JOIN parish_units u ON u.id = c.unit_id
         WHERE c.parish_id = $1 AND c.voided_at IS NULL AND c.paid_on >= date_trunc('year', current_date)
         GROUP BY 1 ORDER BY 2 DESC`),
      outstations: await rows(
        `SELECT coalesce(o.name, 'Main church') AS name, sum(c.amount) AS total FROM contributions c
         LEFT JOIN parish_units u ON u.id = c.unit_id
         LEFT JOIN parish_units o ON o.id = u.outstation_id
         WHERE c.parish_id = $1 AND c.voided_at IS NULL AND c.paid_on >= date_trunc('year', current_date)
         GROUP BY 1 ORDER BY 2 DESC`),
      people: await rows("SELECT id, full_name, zaka_card_number AS card FROM people WHERE parish_id = $1 AND status <> 'deceased' ORDER BY lower(full_name)"),
      households: await rows('SELECT id, name, zaka_card_number AS card FROM households WHERE parish_id = $1 ORDER BY name'),
    };
  });
}

export function recordContribution(parishId, actorId, c) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const [kind, id] = c.payer.split(':');
    const personId = kind === 'person' ? Number(id) : null;
    const householdId = kind === 'household' ? Number(id) : null;
    // Remember the Jumuiya at the time of payment (for a household, its head's)
    const unit = (await db.query(
      `SELECT g.unit_id FROM group_memberships g
       JOIN parish_units u ON u.id = g.unit_id AND u.type = 'jumuiya'
       JOIN people p ON p.id = g.person_id
       WHERE g.left_on IS NULL AND (p.id = $1 OR (p.household_id = $2 AND p.household_role = 'head'))
       LIMIT 1`, [personId, householdId])).rows[0];
    const { rows } = await db.query(
      `INSERT INTO contributions (parish_id, person_id, household_id, unit_id, type, amount, method, reference, paid_on, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [parishId, personId, householdId, unit?.unit_id ?? null, c.type, c.amount, c.method, c.reference, c.paidOn, actorId]);
    await db.query(
      "INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,'contribution.add',$3)",
      [actorId, parishId, String(rows[0].id)]);
  });
}

export function cancelContribution(parishId, actorId, id, reason) {
  return withScope({ userId: actorId, institutionId: parishId }, async (db) => {
    const done = await db.query(
      'UPDATE contributions SET voided_at = now(), void_reason = $3 WHERE id = $1 AND parish_id = $2 AND voided_at IS NULL',
      [id, parishId, reason]);
    if (done.rowCount) {
      await db.query(
        "INSERT INTO audit_logs (actor_id, institution_id, action, target) VALUES ($1,$2,'contribution.cancel',$3)",
        [actorId, parishId, String(id)]);
    }
  });
}
