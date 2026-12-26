import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pool } from '../src/config/db.js';
import { hasPermission } from '../src/middleware/permissions.js';

const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
let userId, parishA, parishB;

const one = async (sql, params) => (await owner.query(sql, params)).rows[0].id;

before(async () => {
  await owner.connect();
  const national = await one("SELECT id FROM institutions WHERE type = 'national'");
  const addParish = "INSERT INTO institutions (type, name, parent_id) VALUES ('parish', $1, $2) RETURNING id";
  parishA = await one(addParish, ['TEST Parish A', national]);
  parishB = await one(addParish, ['TEST Parish B', national]);
  userId = await one('INSERT INTO users (email) VALUES ($1) RETURNING id', [`test-${Date.now()}@example.com`]);
  await owner.query(
    `INSERT INTO role_assignments (user_id, role_id, institution_id)
     SELECT $1, id, $2 FROM roles WHERE name = 'parish_secretary'`,
    [userId, parishA],
  );
});

after(async () => {
  await owner.query('DELETE FROM role_assignments WHERE user_id = $1', [userId]);
  await owner.query('DELETE FROM users WHERE id = $1', [userId]);
  await owner.query('DELETE FROM institutions WHERE id = ANY($1)', [[parishA, parishB]]);
  await owner.end();
  await pool.end();
});

test('a secretary can edit their own parish', async () => {
  assert.equal(await hasPermission(userId, 'parish.edit', parishA), true);
});

test('a secretary cannot edit another parish', async () => {
  assert.equal(await hasPermission(userId, 'parish.edit', parishB), false);
});

test('a secretary cannot publish announcements', async () => {
  assert.equal(await hasPermission(userId, 'announcement.publish', parishA), false);
});

test('access stops when the tenure ends', async () => {
  await owner.query('UPDATE role_assignments SET ends_at = now() WHERE user_id = $1', [userId]);
  assert.equal(await hasPermission(userId, 'parish.edit', parishA), false);
});