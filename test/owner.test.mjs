import fs from 'node:fs';
import path from 'node:path';
import { boot, root, samples, tmpDir } from './helpers.mjs';
const uploadDir = tmpDir('owner');
const { db, server, base } = await boot({ UPLOAD_DIR: uploadDir });
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const json = async (res) => ({ status: res.status, body: res.status === 204 ? null : await res.json().catch(() => ({})), headers: res.headers });

const fd = new FormData();
fd.append('file', new Blob([fs.readFileSync(path.join(samples, 'doc.pdf'))]), 'Seminar.pdf');
const up = await json(await fetch(`${base}/api/files`, { method: 'POST', body: fd }));
const { id, ownerToken, code: code1 } = up.body;
check('upload returns id + ownerToken + code', up.status === 201 && id && ownerToken?.length >= 40 && code1, JSON.stringify(Object.keys(up.body)));
check('upload response not cacheable', up.headers.get('cache-control') === 'no-store');
check('storageKey never sent to client', !JSON.stringify(up.body).includes(fs.readdirSync(uploadDir)[0]));

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const owner = (method, p = '', token = ownerToken) => fetch(`${base}/api/files/${id}${p}`, { method, headers: auth(token) }).then(json);
const redeem = (code) => fetch(`${base}/api/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }).then(json);

let r = await owner('GET');
check('owner status shows current code', r.status === 200 && r.body.activeCode?.code === code1, JSON.stringify(r.body.activeCode));

r = await owner('POST', '/code');
const code2 = r.body.code;
check('new code issued', r.status === 201 && code2 && code2 !== code1, `${code1} -> ${code2}`);
check('old code stops working', (await redeem(code1)).status === 404);
check('new code works', (await redeem(code2)).status === 200);
check('status shows the new code', (await owner('GET')).body.activeCode?.code === code2);

check('wrong token -> 404', (await owner('GET', '', 'x'.repeat(43))).status === 404);
check('no token -> 404', (await fetch(`${base}/api/files/${id}`).then(json)).status === 404);
check('wrong token cannot delete', (await owner('DELETE', '', 'nope')).status === 404 && (await redeem(code2)).status === 200);
check('unknown id -> 404', (await fetch(`${base}/api/files/00000000-0000-0000-0000-000000000000`, { headers: auth(ownerToken) }).then(json)).status === 404);

r = await owner('DELETE');
check('owner delete -> 204', r.status === 204);
check('code dead after delete', (await redeem(code2)).status === 404);
check('status 404 after delete', (await owner('GET')).status === 404);
check('bytes removed from disk', fs.readdirSync(uploadDir).length === 0, `${fs.readdirSync(uploadDir).length} left`);

const page = await fetch(`${base}/my-uploads`);
check('CSP header present', (page.headers.get('content-security-policy') || '').includes("script-src 'self'"));

console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await db.closePool();
process.exit(fail ? 1 : 0);
