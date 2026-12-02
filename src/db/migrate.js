// db/migrate.js — applies src/db/migrations/*.sql in filename order, each exactly once.
//
// Why migrations instead of "just run CREATE TABLE": the schema will change after launch
// (e.g. adding a column). Each change is a new numbered file, so every database (your laptop,
// Supabase) reaches the same schema by replaying the same steps. Applied files are recorded in
// schema_migrations; never edit a file after it has run anywhere, add a new one instead.
//
// Run manually:  npm run migrate      (the server also runs this on startup)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, closePool } from './index.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// Any constant works; it just has to be the same number in every process.
const MIGRATION_LOCK_ID = 727_001;

export async function migrate({ log = console.log } = {}) {
  const client = await pool.connect();
  try {
    // If two server instances start at once, only one migrates; the other waits here.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const name of files) {
      if (applied.has(name)) continue;
      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, name), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
        log(`migrate: applied ${name}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed: ${err.message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

// `node src/db/migrate.js` -> run and exit
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  migrate()
    .then(() => console.log('migrate: up to date'))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(closePool);
}
