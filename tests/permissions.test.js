import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pool } from '../src/config/db.js';
import { hasPermission } from '../src/middleware/permissions.js';

const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
let parishA, parishB, secretary, priest;
const one = async (sql, params) => (await owner.query(sql, params)).rows[0].id;
const person = () => one("INSERT INTO users (email) VALUES ($1) RETURNING id", [`test-${Math.random()}@example.com`]);
const give = (user, role, place) => owner.query(
  'INSERT INTO role_assignments (user_id, role_id, institution_id) SELECT $1, id, $2 FROM roles WHERE name = $3', [user, place, role]);

before(async () => {
  await owner.connect();
  const national = await one("SELECT id FROM institutions WHERE type = 'national'");
  const add = "INSERT INTO institutions (type, name, parent_id) VALUES ('parish', $1, $2) RETURNING id";
  parishA = await one(add, ['TEST Parish A', national]);
  parishB = await one(add, ['TEST Parish B', national]);
  secretary = await person();
  priest = await person();
  await give(secretary, 'parish_secretary', parishA);
});
after(async () => {
  await owner.query('DELETE FROM role_assignments WHERE user_id = ANY($1)', [[secretary, priest]]);
  await owner.query('DELETE FROM users WHERE id = ANY($1)', [[secretary, priest]]);
  await owner.query('DELETE FROM institutions WHERE id = ANY($1)', [[parishA, parishB]]);
  await owner.end();
  await pool.end();
});

test('a secretary works only in their own parish', async () => {
  assert.equal(await hasPermission(secretary, 'parish.edit', parishA), true);
  assert.equal(await hasPermission(secretary, 'parish.edit', parishB), false);
});
test('publishing passes to the parish priest once he has an account', async () => {
  assert.equal(await hasPermission(secretary, 'announcement.publish', parishA), true);
  await give(priest, 'parish_priest', parishA);
  await owner.query('UPDATE users SET clergy_verified_at = now() WHERE id = $1', [priest]);
  assert.equal(await hasPermission(secretary, 'announcement.publish', parishA), false);
  assert.equal(await hasPermission(priest, 'announcement.publish', parishA), true);
});
test('access stops when a posting ends', async () => {
  await owner.query('UPDATE role_assignments SET ends_at = now() WHERE user_id = $1', [priest]);
  assert.equal(await hasPermission(priest, 'certificate.issue', parishA), false);
});
