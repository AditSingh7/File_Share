// R2 driver checks against local S3Mock.
import fs from 'node:fs';
import path from 'node:path';
import { boot, root, samples } from './helpers.mjs';

// Needs the local S3 stand-in (npm run s3:up). Skip, don't fail, when it isn't running.
const s3Up = await fetch('http://127.0.0.1:9090/', { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
if (!s3Up) {
  console.log('SKIP  r2 tests: S3Mock not running (start it with: npm run s3:up)');
  process.exit(0);
}
const { db, server, base } = await boot({
  STORAGE_DRIVER: 'r2',
  R2_ENDPOINT: 'http://127.0.0.1:9090',
  R2_ACCESS_KEY_ID: 'test',
  R2_SECRET_ACCESS_KEY: 'test',
  R2_BUCKET: 'fileshare-dev',
  S3_FORCE_PATH_STYLE: 'true',
});
const storage = await import(`${root}/src/storage/index.js`);
const cleanup = await import(`${root}/src/jobs/cleanup.js`);
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

// start from an empty bucket
for (const o of await storage.listKeys()) await storage.remove(o.key);
check('driver is r2', storage.usesLocalDownloads === false);

const pdf = fs.readFileSync(path.join(samples, 'doc.pdf'));
async function upload(name) {
  const fd = new FormData();
  fd.append('file', new Blob([pdf]), name);
  return (await fetch(`${base}/api/files`, { method: 'POST', body: fd })).json();
}
const redeem = async (code) => (await fetch(`${base}/api/redeem`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json();

const up = await upload('प्रस्तुति final.pdf');
const objects = await storage.listKeys();
check('upload lands in the bucket', up.code && objects.length === 1, `objects=${objects.length}`);

const r = await redeem(up.code);
const url = new URL(r.downloadUrl);
check('download link is a presigned bucket URL', url.origin === 'http://127.0.0.1:9090' && url.searchParams.has('X-Amz-Signature'), url.origin);
check('link expiry is 120 s', url.searchParams.get('X-Amz-Expires') === '120');
check('link forces attachment + octet-stream + no-store',
  /attachment/.test(url.searchParams.get('response-content-disposition') || '')
  && url.searchParams.get('response-content-type') === 'application/octet-stream'
  && url.searchParams.get('response-cache-control') === 'no-store');

const dl = await fetch(r.downloadUrl);
const body = Buffer.from(await dl.arrayBuffer());
check('downloaded bytes match the upload', dl.status === 200 && body.equals(pdf), `status=${dl.status}`);
const cd = dl.headers.get('content-disposition') || '';
check('Hindi filename survives in Content-Disposition', cd.includes("filename*=UTF-8''") && decodeURIComponent(cd.split("''")[1]) === 'प्रस्तुति final.pdf', cd);

// owner delete removes the object
const del = await fetch(`${base}/api/files/${up.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${up.ownerToken}` } });
check('owner delete removes the object from the bucket', del.status === 204 && (await storage.listKeys()).length === 0);

// 24 h cleanup removes objects
await upload('a.pdf'); await upload('b.pdf');
const res = await cleanup.runCleanup(Date.now() + 25 * 3600 * 1000);
check('cleanup deletes expired objects from the bucket', res.filesDeleted === 2 && (await storage.listKeys()).length === 0, JSON.stringify(res));

// orphan scan works over the bucket listing
const orphan = await upload('c.pdf');
await db.query('DELETE FROM files WHERE id = $1', [orphan.id]);
check('orphan in bucket removed by scan', (await cleanup.purgeOrphans(Date.now() + 2 * 3600 * 1000, 0)) === 1 && (await storage.listKeys()).length === 0);

// local-only route is inert under r2
check('local /api/download route inert under r2', (await fetch(`${base}/api/download/whatever`)).status === 410);

console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await db.closePool();
process.exit(fail ? 1 : 0);
