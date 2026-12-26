import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const dir = new URL('../db/migrations/', import.meta.url);
const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await client.connect();
try {
  // A list of files already run, so none runs twice
  await client.query(`CREATE SCHEMA IF NOT EXISTS meta;
    CREATE TABLE IF NOT EXISTS meta.migrations (name text PRIMARY KEY)`);
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    const done = await client.query('SELECT 1 FROM meta.migrations WHERE name = $1', [name]);
    if (done.rowCount) continue;
    await client.query(await readFile(new URL(name, dir), 'utf8'));
    await client.query('INSERT INTO meta.migrations (name) VALUES ($1)', [name]);
    console.log('applied', name);
  }
} finally {
  await client.end();
}