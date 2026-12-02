// cleanup.js — enforces the "nothing stays longer than 24 h" promise.
//
// Every minute: delete files past their lifetime (row + code + bytes) and drop expired codes.
// Every hour (and at startup): delete orphaned bytes, i.e. stored objects with no database row.
import * as storage from '../storage/index.js';
import * as files from '../services/file.service.js';
import { sweepExpiredCodes } from '../services/code.service.js';
import { config } from '../config.js';

// Bytes must be at least this old before we call them orphans. An upload saves its bytes a few
// milliseconds BEFORE inserting the row, so a fresh object without a row is normal, not orphaned.
const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;
const ORPHAN_SCAN_EVERY_MS = 60 * 60 * 1000;

/**
 * Delete one file completely: the row first (its code goes with it via ON DELETE CASCADE, so
 * nobody can redeem it from this moment), then the bytes. If removing the bytes fails, the
 * orphan scan picks them up later.
 */
export async function deleteFileEverywhere(file) {
  await files.unregisterFile(file.id);
  await storage.remove(file.storageKey);
}

export async function runCleanup(now = Date.now()) {
  const keys = await files.deleteExpiredFiles(now);
  for (const key of keys) {
    try {
      await storage.remove(key);
    } catch (err) {
      // Keep going: one locked file must not stop the rest. The orphan scan retries it.
      console.error(`cleanup: failed to remove bytes for ${key}`, err.message);
    }
  }
  const codesRemoved = await sweepExpiredCodes(now);
  return { filesDeleted: keys.length, codesRemoved };
}

/** Remove stored objects that have no database row and are older than ORPHAN_MIN_AGE_MS. */
export async function purgeOrphans(now = Date.now(), minAgeMs = ORPHAN_MIN_AGE_MS) {
  const objects = (await storage.listKeys()).filter((o) => now - o.modifiedAt >= minAgeMs);
  const known = await files.knownStorageKeys(objects.map((o) => o.key));
  const orphans = objects.filter((o) => !known.has(o.key));
  await Promise.all(orphans.map((o) => storage.remove(o.key)));
  return orphans.length;
}

export function startCleanupJob() {
  let running = false;
  let lastOrphanScan = 0;

  async function tick() {
    if (running) return; // don't overlap if a run is slow
    running = true;
    try {
      const { filesDeleted } = await runCleanup();
      if (filesDeleted) console.log(`cleanup: deleted ${filesDeleted} expired file(s)`);

      if (Date.now() - lastOrphanScan >= ORPHAN_SCAN_EVERY_MS) {
        lastOrphanScan = Date.now();
        const n = await purgeOrphans();
        if (n) console.log(`cleanup: removed ${n} orphaned object(s)`);
      }
    } catch (err) {
      // e.g. database briefly unreachable; the next tick tries again.
      console.error('cleanup: run failed', err.message);
    } finally {
      running = false;
    }
  }

  tick(); // run once at startup
  const timer = setInterval(tick, config.cleanupIntervalMs);
  timer.unref();
  return timer;
}
