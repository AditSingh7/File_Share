// helpers.mjs — shared test setup.
//
// `npm test` runs each *.test.mjs file in its own process (node --test), because each file sets
// its own environment (limits, storage driver) before importing the app.
//
// Needs the local Postgres container (npm run db:up). Tests use the separate `fileshare_test`
// database and wipe it, so your dev data is never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Project root as a file:// URL, for dynamic imports of src/ after env is set. */
export const root = pathToFileURL(path.join(here, '..')).href;
export const samples = path.join(here, 'fixtures');

/** A fresh, empty temp folder for this test file's uploads. */
export function tmpDir(name) {
  const dir = path.join(os.tmpdir(), `fileshare-test-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Point the app at the TEST database, migrate, start from empty tables, start a server. */
export async function boot(env = {}) {
  Object.assign(process.env, {
    DATABASE_URL: process.env.TEST_DATABASE_URL
      || 'postgres://fileshare:fileshare@localhost:5432/fileshare_test',
    STORAGE_DRIVER: 'local',
    ...env,
  });
  const db = await import(`${root}/src/db/index.js`);
  const { migrate } = await import(`${root}/src/db/migrate.js`);
  await migrate({ log: () => {} });
  await db.query('TRUNCATE files, codes');
  const { app } = await import(`${root}/src/app.js`);
  const server = app.listen(0);
  return { db, app, server, base: `http://localhost:${server.address().port}` };
}

/** Tiny PASS/FAIL reporter; finish() exits non-zero if anything failed. */
export function reporter() {
  let pass = 0;
  let fail = 0;
  return {
    check(name, ok, extra = '') {
      ok ? pass++ : fail++;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`);
    },
    async finish(server, db) {
      console.log(`\n${pass} passed, ${fail} failed`);
      server.close();
      await db.closePool();
      process.exit(fail ? 1 : 0);
    },
  };
}
