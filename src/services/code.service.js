// code.service.js — the RULES about codes live here.
//
// A code is a short-lived pointer to a file, stored in the Postgres `codes` table.
// The schema guarantees: codes are exactly 6 digits, each file has at most ONE code
// (UNIQUE file_id), and deleting a file deletes its code (ON DELETE CASCADE).
import { randomInt } from 'node:crypto';
import { config } from '../config.js';
import { pool, withTransaction } from '../db/index.js';

const CODE_LENGTH = 6;
const MAX_GENERATION_ATTEMPTS = 20;
const CODE_PATTERN = /^\d{6}$/;

/**
 * A random 6-digit code as a STRING ("048213"), not a number: leading zeros matter.
 * crypto.randomInt rather than Math.random, which is predictable and must never be used for
 * anything an attacker would like to guess.
 */
export function generateCode() {
  return randomInt(0, 10 ** CODE_LENGTH).toString().padStart(CODE_LENGTH, '0');
}

const toPublic = (row) => ({ code: row.code, expiresAt: row.expires_at.toISOString() });

/**
 * Issue a fresh code for a file, replacing its previous code.
 * The code never outlives the file: expiry is min(now + 15 min, file deleteAt).
 *
 * `db` may be an open transaction client (the upload route registers the file and its first
 * code together). Otherwise this opens its own transaction.
 */
export function createCodeForFile(fileId, fileDeleteAt, db = null) {
  const run = db ? (fn) => fn(db) : withTransaction;
  return run(async (client) => {
    // Lock the file row: two "new code" taps at once on the same file now run one after the
    // other instead of racing (and tripping the one-code-per-file rule).
    await client.query('SELECT 1 FROM files WHERE id = $1 FOR UPDATE', [fileId]);
    await client.query('DELETE FROM codes WHERE file_id = $1', [fileId]);

    const now = Date.now();
    const expiresAt = new Date(Math.min(now + config.codeTtlMs, fileDeleteAt));
    for (let i = 0; i < MAX_GENERATION_ATTEMPTS; i++) {
      // Collision handling done by the database, atomically:
      //  - code unused             -> insert it
      //  - code taken but EXPIRED  -> take it over (overwrite that row)
      //  - code taken and ACTIVE   -> do nothing, return no row -> we try another code
      // No "check then insert" race, even with several server instances.
      const { rows } = await client.query(
        `INSERT INTO codes (code, file_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO UPDATE
           SET file_id = EXCLUDED.file_id, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
           WHERE codes.expires_at <= $3
         RETURNING code, expires_at`,
        [generateCode(), fileId, new Date(now), expiresAt],
      );
      if (rows[0]) return toPublic(rows[0]);
    }
    // Only happens if the code space is nearly full, i.e. something is badly wrong (or under attack).
    throw Object.assign(new Error('Could not allocate a code, try again'), { status: 503 });
  });
}

/** Look up an active code. Returns { fileId, expiresAt } or null. */
export async function findActiveCode(code) {
  if (!CODE_PATTERN.test(code)) return null;
  const { rows } = await pool.query(
    'SELECT file_id, expires_at FROM codes WHERE code = $1 AND expires_at > $2',
    [code, new Date()],
  );
  return rows[0] ? { fileId: rows[0].file_id, expiresAt: rows[0].expires_at.getTime() } : null;
}

/** The file's current active code as { code, expiresAt }, or null. (Owner view only.) */
export async function findActiveCodeForFile(fileId) {
  const { rows } = await pool.query(
    'SELECT code, expires_at FROM codes WHERE file_id = $1 AND expires_at > $2',
    [fileId, new Date()],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

/** Drop expired codes so the table doesn't grow forever. Returns how many were removed. */
export async function sweepExpiredCodes(now = Date.now()) {
  const { rowCount } = await pool.query('DELETE FROM codes WHERE expires_at <= $1', [new Date(now)]);
  return rowCount;
}

/** How many codes are live right now (for monitoring the brute-force risk). */
export async function activeCodeCount() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM codes WHERE expires_at > $1', [new Date()]);
  return rows[0].n;
}
