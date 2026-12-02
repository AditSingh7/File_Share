// file.service.js — the RULES about files: what's allowed in, and how long it lives.
//
// Files and codes are separate on purpose: one file can have several codes over its lifetime
// (step 4: "get a new code" on the phone). A file lives 24 h; each code lives 15 min.
//
// The registry lives in the Postgres `files` table (see db/migrations/001_*.sql).
import path from 'node:path';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileTypeFromFile } from 'file-type';
import { config } from '../config.js';
import { pool } from '../db/index.js';

// ---------------------------------------------------------------------------------------------
// Allowed types — decided by the file's CONTENT (magic bytes), never by its name or the
// browser-supplied Content-Type, both of which the uploader fully controls.
//
// detected type (from file-type) -> extensions the filename may have
// 'cfb' is the old binary Office container used by .ppt and .doc. It's also used by .msi
// installers, so we additionally require a .ppt/.doc name: Windows opens by extension, so a
// renamed .msi saved as "x.ppt" would just fail to open in PowerPoint, not install anything.
// ---------------------------------------------------------------------------------------------
const ALLOWED = {
  pdf: { mime: 'application/pdf', extensions: ['.pdf'] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extensions: ['.pptx'] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['.docx'] },
  cfb: { mime: null, extensions: ['.ppt', '.doc'] },
  png: { mime: 'image/png', extensions: ['.png'] },
  jpg: { mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'] },
  webp: { mime: 'image/webp', extensions: ['.webp'] },
};

const LEGACY_OFFICE_MIME = { '.ppt': 'application/vnd.ms-powerpoint', '.doc': 'application/msword' };

export const ALLOWED_DESCRIPTION = 'PDF, PowerPoint (.ppt/.pptx), Word (.doc/.docx), PNG, JPG or WebP';

export class FileRejectedError extends Error {
  constructor(message, status = 415) {
    super(message);
    this.status = status;
  }
}

/**
 * Make a user-supplied filename safe to store and to send back in Content-Disposition:
 * strip any path, control characters and characters Windows forbids, and cap the length.
 */
export function sanitizeFilename(name) {
  let clean = path.basename(String(name).replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length > 150) {
    const ext = path.extname(clean).slice(0, 10);
    clean = clean.slice(0, 150 - ext.length) + ext;
  }
  return clean || 'file';
}

/**
 * Inspect the uploaded temp file. Returns the trusted MIME type, or throws FileRejectedError.
 */
export async function validateFileType(tempPath, filename) {
  const detected = await fileTypeFromFile(tempPath); // reads only the first few KB
  const ext = path.extname(filename).toLowerCase();
  const rule = detected && ALLOWED[detected.ext];

  if (!rule) {
    throw new FileRejectedError(`This file type isn't allowed. Upload ${ALLOWED_DESCRIPTION}.`);
  }
  if (!rule.extensions.includes(ext)) {
    // e.g. a PDF named "notes.docx", or an .exe renamed to .pdf (detected as 'exe' -> no rule above)
    throw new FileRejectedError(`The file's contents don't match its "${ext || 'missing'}" extension.`);
  }
  return rule.mime ?? LEGACY_OFFICE_MIME[ext];
}

// ---------------------------------------------------------------------------------------------
// Registry
//
// Each file has:
//  - id          public identifier the phone uses ("which upload?"). Not a secret.
//  - storageKey  internal name in storage. Never sent to clients.
//  - ownerToken  the uploader's secret ("prove it's yours"), given to the phone ONCE at upload.
//                We store only its SHA-256 hash: if the database ever leaks, the hashes can't be
//                used to delete files or mint codes. (Plain SHA-256 is enough here, unlike
//                passwords: the token is 256 random bits, so there's nothing to brute-force.)
// ---------------------------------------------------------------------------------------------

const hashToken = (token) => createHash('sha256').update(token).digest();

// Ids arrive from URLs. Checking the shape first means junk never reaches Postgres
// (which would throw "invalid input syntax for type uuid" -> a 500 instead of a clean 404).
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = 'id, storage_key, original_name, mime_type, size_bytes, owner_token_hash, created_at, delete_at';

/** DB row (snake_case, Date objects) -> the app's file object (camelCase, epoch ms). */
function toFile(row) {
  return {
    id: row.id,
    storageKey: row.storage_key,
    originalName: row.original_name,
    mimeType: row.mime_type,
    size: row.size_bytes,
    ownerTokenHash: row.owner_token_hash,
    createdAt: row.created_at.getTime(),
    deleteAt: row.delete_at.getTime(),
  };
}

/**
 * Register an uploaded file. Returns { file, ownerToken }; the token is never stored in plain form.
 * `db` may be a transaction client (see withTransaction) so the insert commits with other writes.
 */
export async function registerFile({ storageKey, originalName, mimeType, size }, db = pool) {
  const now = Date.now();
  const ownerToken = randomBytes(32).toString('base64url');
  const { rows } = await db.query(
    `INSERT INTO files (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLUMNS}`,
    [randomUUID(), storageKey, originalName, mimeType, size, hashToken(ownerToken),
      new Date(now), new Date(now + config.fileTtlMs)],
  );
  return { file: toFile(rows[0]), ownerToken };
}

/** The file, or null if unknown or past its 24 h lifetime. */
export async function getFile(id, db = pool) {
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return null;
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM files WHERE id = $1 AND delete_at > $2`,
    [id, new Date()],
  );
  return rows[0] ? toFile(rows[0]) : null;
}

/**
 * The file if `ownerToken` proves ownership, else null.
 * Unknown id and wrong token both return null, so a caller can't probe which ids exist.
 * timingSafeEqual: comparison time doesn't reveal how many bytes matched.
 */
export async function getOwnedFile(id, ownerToken) {
  if (typeof ownerToken !== 'string' || ownerToken.length === 0) return null;
  const file = await getFile(id);
  if (!file) return null;
  return timingSafeEqual(hashToken(ownerToken), file.ownerTokenHash) ? file : null;
}

/** Delete the file's row; its code goes with it (ON DELETE CASCADE). Returns the storage key or null. */
export async function unregisterFile(id, db = pool) {
  const { rows } = await db.query('DELETE FROM files WHERE id = $1 RETURNING storage_key', [id]);
  return rows[0]?.storage_key ?? null;
}

/**
 * Delete every file row past its lifetime in ONE statement and return their storage keys,
 * so the caller can remove the bytes. Atomic: no window where a code points at a missing file.
 */
export async function deleteExpiredFiles(now = Date.now()) {
  const { rows } = await pool.query(
    'DELETE FROM files WHERE delete_at <= $1 RETURNING storage_key',
    [new Date(now)],
  );
  return rows.map((r) => r.storage_key);
}

/** Which of these storage keys belong to a registered file (used to spot orphaned bytes). */
export async function knownStorageKeys(keys) {
  if (keys.length === 0) return new Set();
  const { rows } = await pool.query('SELECT storage_key FROM files WHERE storage_key = ANY($1)', [keys]);
  return new Set(rows.map((r) => r.storage_key));
}

/** Bytes currently held, used for the total-storage cap. */
export async function totalStoredBytes() {
  // SUM(bigint) returns NUMERIC, which node-postgres hands back as a STRING ("1234"), and
  // "1234" + 600 in JS is "1234600". Casting back to bigint gets a real number (see db/index.js).
  const { rows } = await pool.query('SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total FROM files');
  return rows[0].total;
}

/**
 * Throw if accepting `incomingBytes` more would exceed the total storage cap.
 * A soft cap: two uploads checked at the same instant can both pass and overshoot by one file.
 * That's fine for its purpose (protecting the free storage tier), and avoids a global lock.
 */
export async function assertStorageAvailable(incomingBytes) {
  if ((await totalStoredBytes()) + incomingBytes > config.maxTotalStorageBytes) {
    throw new FileRejectedError('The service is full right now. Please try again in a little while.', 507);
  }
}
