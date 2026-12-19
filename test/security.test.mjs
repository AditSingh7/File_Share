// Step 3 checks. Isolated: own upload dir, small limits.
import fs from 'node:fs';
import path from 'node:path';
import { boot, root, samples, tmpDir } from './helpers.mjs';
const uploadDir = tmpDir('security');
const { db, server, base } = await boot({
  UPLOAD_DIR: uploadDir,
  RATE_LIMIT_FAILED_CODES: '5',
  RATE_LIMIT_UPLOADS: '12',
  MAX_TOTAL_STORAGE_MB: '1',
});
// a leftover file from a "previous run" -> should be purged as an orphan
fs.writeFileSync(path.join(uploadDir, '11111111-2222-3333-4444-555555555555'), 'old');

const cleanup = await import(`${root}/src/jobs/cleanup.js`);
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

async function upload(file, asName) {
  const fd = new FormData();
  const bytes = typeof file === 'string' ? fs.readFileSync(path.join(samples, file)) : file;
  fd.append('file', new Blob([bytes]), asName ?? file);
  const res = await fetch(`${base}/api/files`, { method: 'POST', body: fd });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const redeem = async (code) => {
  const res = await fetch(`${base}/api/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

// --- orphan purge
check('orphan from previous run purged', (await cleanup.purgeOrphans(Date.now() + 1000, 0)) === 1);

// --- file types (uploads 1-7)
let r = await upload('doc.pdf');           check('real PDF accepted', r.status === 201, r.status);
const pdfCode = r.body.code;
r = await upload('deck.pptx');             check('real PPTX accepted', r.status === 201, r.status);
r = await upload('pic.png');               check('real PNG accepted', r.status === 201, r.status);
r = await upload('evil.pdf');              check('EXE renamed .pdf rejected', r.status === 415, `${r.status} ${r.body.error}`);
r = await upload('page.pdf');              check('HTML renamed .pdf rejected', r.status === 415, `${r.status} ${r.body.error}`);
r = await upload('real.pdf.docx');         check('PDF named .docx rejected', r.status === 415, `${r.status} ${r.body.error}`);
r = await upload('doc.pdf', '../../etc/x<>:|.pdf'); check('nasty filename sanitised', r.status === 201, r.status);
const nasty = await redeem(r.body.code);   check('  stored as', nasty.body.fileName === 'x.pdf', JSON.stringify(nasty.body.fileName));

// --- total storage cap (1 MB): 600 KB ok, second 600 KB refused  (uploads 8-9)
const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(600 * 1024, 32)]);
r = await upload(big, 'big1.pdf');         check('600 KB within 1 MB cap', r.status === 201, r.status);
r = await upload(big, 'big2.pdf');         check('storage cap enforced', r.status === 507, `${r.status} ${r.body.error}`);
console.log('      upload dir now holds', fs.readdirSync(uploadDir).length, 'files (expect 5: no orphans from rejections)');
check('rejected uploads left no files', fs.readdirSync(uploadDir).length === 5);

// --- brute force: 5 wrong codes allowed, then 429; right code still OK before the limit
check('correct code works', (await redeem(pdfCode)).status === 200);
const wrong = [];
for (let i = 0; i < 6; i++) wrong.push((await redeem(String(100000 + i))).status);
check('5 wrong codes -> 404, 6th -> 429', wrong.slice(0, 5).every((s) => s === 404) && wrong[5] === 429, wrong.join(','));
check('correct code after lockout also blocked (same IP)', (await redeem(pdfCode)).status === 429);

// --- upload rate limit: 12 per window (9 used so far)
const ups = [];
for (let i = 0; i < 4; i++) ups.push((await upload('pic.png')).status);
check('13th upload -> 429', ups.at(-1) === 429, ups.join(','));

// --- 24 h cleanup
const before = fs.readdirSync(uploadDir).length;
const res = await cleanup.runCleanup(Date.now() + 25 * 3600 * 1000);
check('cleanup deletes all files after 24 h', fs.readdirSync(uploadDir).length === 0, `${before} -> ${fs.readdirSync(uploadDir).length}, ${JSON.stringify(res)}`);

console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await db.closePool();
process.exit(fail ? 1 : 0);
