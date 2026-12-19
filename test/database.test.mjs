// Postgres-specific checks: concurrency, constraints, expired-code takeover, cascade.
import fs from 'node:fs';
import path from 'node:path';
import { boot, root, samples, tmpDir } from './helpers.mjs';
const uploadDir = tmpDir('database');
const { db, server, base } = await boot({ UPLOAD_DIR: uploadDir, RATE_LIMIT_UPLOADS: '100' });
const codes = await import(`${root}/src/services/code.service.js`);
const cleanup = await import(`${root}/src/jobs/cleanup.js`);
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

async function upload() {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(path.join(samples, 'doc.pdf'))]), 'x.pdf');
  return (await fetch(`${base}/api/files`, { method: 'POST', body: fd })).json();
}

// 1. 25 simultaneous "new code" taps on one file: no errors, exactly one code left
const f = await upload();
const results = await Promise.all(Array.from({ length: 25 }, () =>
  fetch(`${base}/api/files/${f.id}/code`, { method: 'POST', headers: { Authorization: `Bearer ${f.ownerToken}` } })
    .then((r) => r.status)));
const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM codes WHERE file_id = $1', [f.id]);
check('25 parallel new-code requests all succeed', results.every((s) => s === 201), [...new Set(results)].join(','));
check('exactly one code row remains for the file', n === 1, `rows=${n}`);

// 2. 30 parallel uploads: all get distinct codes
const many = await Promise.all(Array.from({ length: 30 }, upload));
check('30 parallel uploads -> 30 distinct codes', new Set(many.map((u) => u.code)).size === 30 && many.every((u) => u.code));

// 3. The database itself rejects bad data, even if app code had a bug
const bad = await db.query("INSERT INTO codes VALUES ('12ab56', $1, now(), now() + interval '1 min')", [f.id]).catch((e) => e);
check('DB rejects a non-numeric code', bad instanceof Error && /check constraint/.test(bad.message), bad.message);
const dup = await db.query("INSERT INTO codes VALUES ('000001', $1, now(), now() + interval '1 min')", [f.id]).catch((e) => e);
check('DB rejects a second code for the same file', dup instanceof Error && /unique/.test(dup.message), dup.message);

// 4. An EXPIRED code's digits can be reused; an ACTIVE one can't be stolen
const victim = many[0];
await db.query("UPDATE codes SET created_at = now() - interval '20 min', expires_at = now() - interval '5 min' WHERE code = $1", [victim.code]);
const realGenerate = codes.generateCode;
// Force the generator to produce the victim's code by inserting directly with the same SQL path:
const taken = await db.query(
  `INSERT INTO codes (code, file_id, created_at, expires_at) VALUES ($1, $2, $3, $4)
   ON CONFLICT (code) DO UPDATE SET file_id = EXCLUDED.file_id, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
   WHERE codes.expires_at <= $3 RETURNING code`,
  [victim.code, many[1].id, new Date(), new Date(Date.now() + 60000)]).catch((e) => e);
// many[1] already has a code -> UNIQUE(file_id) blocks it; that's the guard createCodeForFile avoids by deleting first.
check('takeover blocked when target file already has a code (unique file_id)', taken instanceof Error);
await db.query('DELETE FROM codes WHERE file_id = $1', [many[1].id]);
const taken2 = await db.query(
  `INSERT INTO codes (code, file_id, created_at, expires_at) VALUES ($1, $2, $3, $4)
   ON CONFLICT (code) DO UPDATE SET file_id = EXCLUDED.file_id, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
   WHERE codes.expires_at <= $3 RETURNING code`,
  [victim.code, many[1].id, new Date(), new Date(Date.now() + 60000)]);
check('expired code digits are reused', taken2.rows.length === 1);
const steal = await db.query(
  `INSERT INTO codes (code, file_id, created_at, expires_at) VALUES ($1, $2, $3, $4)
   ON CONFLICT (code) DO UPDATE SET file_id = EXCLUDED.file_id WHERE codes.expires_at <= $3 RETURNING code`,
  [many[2].code, many[3].id, new Date(), new Date(Date.now() + 60000)]).catch((e) => e);
check('active code is NOT taken over', !(steal instanceof Error) && steal.rows.length === 0);
void realGenerate;

// 5. Cascade: deleting the file row deletes its code
await db.query('DELETE FROM files WHERE id = $1', [many[4].id]);
const r = await fetch(`${base}/api/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: many[4].code }) });
check('code gone with its file (ON DELETE CASCADE)', r.status === 404);

// 6. Orphan scan: the bytes of that row-less file are found (age 0) but a fresh one is protected by the age guard
check('fresh orphan protected by age guard', (await cleanup.purgeOrphans(Date.now())) === 0);
check('old orphan removed', (await cleanup.purgeOrphans(Date.now() + 2 * 3600 * 1000)) === 1);

// 7. Junk ids never reach Postgres as errors
const junk = await fetch(`${base}/api/files/not-a-uuid`, { headers: { Authorization: 'Bearer x' } });
check('junk id -> clean 404, not 500', junk.status === 404);

console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await db.closePool();
process.exit(fail ? 1 : 0);
