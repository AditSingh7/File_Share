// db/index.js — the one Postgres connection pool for the whole app.
//
// A pool keeps a few connections open and lends them out per query. Opening a fresh connection
// per request would add a network round-trip (and TLS handshake on Supabase) to every request.
import pg from 'pg';
import { config } from '../config.js';

// Return BIGINT (size_bytes, SUM(...)) as a JS number instead of a string. Safe here: file sizes
// are far below Number.MAX_SAFE_INTEGER (9 petabytes).
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Production (Supabase): encrypted + certificate verified against Supabase's CA.
  // Local Docker: no TLS (the connection never leaves your machine).
  ssl: config.databaseCaCert ? { ca: config.databaseCaCert, rejectUnauthorized: true } : undefined,
  max: config.dbPoolSize,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000, // fail fast instead of hanging a request if the DB is down
});

// An idle connection can die (DB restart, network blip). Log it; the pool replaces it.
pool.on('error', (err) => console.error('postgres: idle client error', err.message));

/** Run one parameterised query. ALWAYS use $1, $2… placeholders, never string concatenation. */
export function query(text, params) {
  return pool.query(text, params);
}

/**
 * Run `fn(client)` inside a transaction: all of its queries commit together or not at all.
 * Use the given `client` for every query inside, not `query()`, or they'd run outside it.
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function closePool() {
  return pool.end();
}
