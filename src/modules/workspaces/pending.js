import { pool, withScope } from '../../config/db.js';

const count = async (db, sql, id) => Number((await db.query(sql, [id])).rows[0].n);

// What is waiting for someone at this institution: [label, number, link]
export async function pendingWork(userId, w) {
  const base = `/institutions/${w.id}`;
  return withScope({ userId, institutionId: w.id }, async (db) => {
    const items = w.type === 'parish' ? [
      ['Mass intentions to review', "SELECT count(*) AS n FROM mass_intentions WHERE parish_id = $1 AND status = 'pending'", 'care'],
      ['Urgent sick calls', "SELECT count(*) AS n FROM care_requests WHERE parish_id = $1 AND urgent AND status IN ('open','assigned')", 'care'],
      ['Transfer and detail requests', "SELECT count(*) AS n FROM parish_requests WHERE to_parish = $1 AND status = 'pending'", 'requests'],
      ['From Jumuiya leaders', "SELECT count(*) AS n FROM unit_reports WHERE parish_id = $1 AND status = 'new' AND kind <> 'meeting'", 'leaders'],
      ['Member messages', 'SELECT count(*) AS n FROM feedback WHERE parish_id = $1 AND resolved_at IS NULL', 'messages'],
    ] : [
      ['Accounts not yet activated', "SELECT count(*) AS n FROM workspaces s JOIN institutions i ON i.id = s.institution_id WHERE i.parent_id = $1 AND s.status = 'pending'", 'children'],
      ['Draft announcements', "SELECT count(*) AS n FROM announcements WHERE institution_id = $1 AND status IN ('draft','submitted')", 'announcements'],
      ...(w.type === 'diocese' ? [
        ['Priests to verify', "SELECT count(*) AS n FROM users u JOIN role_assignments a ON a.user_id = u.id AND a.ends_at IS NULL JOIN roles r ON r.id = a.role_id WHERE a.institution_id = $1 AND r.name = 'diocesan_clergy' AND u.clergy_verified_at IS NULL", 'clergy'],
        ['Parishes without a priest', "SELECT count(*) AS n FROM institutions i WHERE i.parent_id = $1 AND i.type = 'parish' AND NOT EXISTS (SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id WHERE a.institution_id = i.id AND r.name = 'parish_priest' AND a.ends_at IS NULL)", 'clergy'],
      ] : []),
    ];
    const result = [];
    for (const [label, sql, page] of items) result.push([label, await count(db, sql, w.id), `${base}/${page}`]);
    return result;
  });
}

export async function priestsByParish(dioceseId) {
  const { rows } = await pool.query(
    `SELECT i.name, concat_ws(' ', u.clergy_title, u.full_name) AS priest FROM institutions i
     JOIN role_assignments a ON a.institution_id = i.id AND a.ends_at IS NULL
     JOIN roles r ON r.id = a.role_id AND r.name = 'parish_priest' JOIN users u ON u.id = a.user_id
     WHERE i.parent_id = $1`, [dioceseId]);
  return Object.fromEntries(rows.map((row) => [row.name, row.priest]));
}
