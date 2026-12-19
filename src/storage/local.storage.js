// local.storage.js — stores file bytes on disk (development only).
// r2.storage.js will export the same save / getDownloadUrl / remove functions later,
// so swapping is a one-line import change.
//
// Files are saved under a random UUID, never the user's filename:
//  - no path traversal ("../../server.js"), no clashes between two "presentation.pptx"
//  - nobody can guess another file's location from its name
// The original name is kept as metadata and used only for the download filename.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { config } from '../config.js';

const baseDir = path.resolve(config.uploadDir);
fs.mkdirSync(baseDir, { recursive: true });

const KEY_PATTERN = /^[0-9a-f-]{36}$/;

function pathForKey(key) {
  if (!KEY_PATTERN.test(key)) throw new Error(`Invalid storage key: ${key}`);
  return path.join(baseDir, key);
}

/** Move an uploaded temp file into storage. Returns the storage key. */
export async function save(tempPath) {
  const key = randomUUID();
  const dest = pathForKey(key);
  try {
    await fsp.rename(tempPath, dest);
  } catch (err) {
    // rename can't cross drives/filesystems (e.g. temp dir on C:, project on D:)
    if (err.code !== 'EXDEV') throw err;
    await fsp.copyFile(tempPath, dest);
    await fsp.unlink(tempPath);
  }
  return key;
}

// ---------------------------------------------------------------------------------------------
// Short-lived download links.
// R2 will give us real "presigned URLs": a link that works for N seconds, then dies.
// Locally we imitate that with a random token -> { key, fileName, expiresAt } map, so the rest
// of the app already works the R2 way and step 5 is a drop-in swap.
// ---------------------------------------------------------------------------------------------
const downloadLinks = new Map();

function sweepExpiredLinks(now = Date.now()) {
  for (const [token, link] of downloadLinks) {
    if (link.expiresAt <= now) downloadLinks.delete(token);
  }
}
setInterval(sweepExpiredLinks, 60_000).unref(); // unref: don't keep the process alive for this

/**
 * A URL for the file, valid for config.downloadLinkTtlMs.
 * Default: download as `fileName`. { inline: true } (PDFs only): open in the browser's PDF viewer.
 */
export function getDownloadUrl(key, fileName, { inline = false } = {}) {
  pathForKey(key); // validate the key early
  const token = randomBytes(32).toString('base64url');
  downloadLinks.set(token, { key, fileName, inline, expiresAt: Date.now() + config.downloadLinkTtlMs });
  return `/api/download/${token}`;
}

/** Resolve a local download token. Returns { path, fileName, inline } or null if unknown/expired. */
export function resolveDownloadToken(token) {
  const link = downloadLinks.get(token);
  if (!link) return null;
  if (link.expiresAt <= Date.now()) {
    downloadLinks.delete(token);
    return null;
  }
  return { path: pathForKey(link.key), fileName: link.fileName, inline: link.inline };
}

/** Every stored object as { key, modifiedAt } (used to find orphaned bytes). */
export async function listKeys() {
  const names = (await fsp.readdir(baseDir)).filter((name) => KEY_PATTERN.test(name));
  return Promise.all(names.map(async (key) => {
    const { mtimeMs } = await fsp.stat(path.join(baseDir, key));
    return { key, modifiedAt: mtimeMs };
  }));
}

/** Delete a stored file. Missing files are not an error: deleting is idempotent. */
export async function remove(key) {
  try {
    await fsp.unlink(pathForKey(key));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}
