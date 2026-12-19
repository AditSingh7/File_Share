// PDF preview, QR code, public info, admin removal of a reported file.
import fs from 'node:fs';
import path from 'node:path';
import { boot, root, samples, tmpDir, reporter } from './helpers.mjs';

const ADMIN_TOKEN = 'test-admin-token-0123456789-abcdefghij';
const { db, server, base } = await boot({
  UPLOAD_DIR: tmpDir('features'),
  ADMIN_TOKEN,
  CONTACT_EMAIL: 'reports@example.test',
  PUBLIC_URL: 'https://fileshare.example.test',
});
void root;
const { check, finish } = reporter();

async function upload(file, asName = file) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(path.join(samples, file))]), asName);
  return (await fetch(`${base}/api/files`, { method: 'POST', body: fd })).json();
}
const redeem = async (code) => {
  const res = await fetch(`${base}/api/redeem`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  return { status: res.status, body: await res.json() };
};

// --- PDF preview
const pdf = await upload('doc.pdf', 'Seminar slides.pdf');
const r = await redeem(pdf.code);
check('PDF redeem offers a preview link', r.body.isPdf === true && typeof r.body.previewUrl === 'string');
const preview = await fetch(base + r.body.previewUrl);
check('preview served inline as application/pdf',
  preview.headers.get('content-type') === 'application/pdf'
  && /^inline/.test(preview.headers.get('content-disposition') || ''),
  `${preview.headers.get('content-type')} | ${preview.headers.get('content-disposition')}`);
check('preview not cacheable', preview.headers.get('cache-control') === 'no-store');
const dl = await fetch(base + r.body.downloadUrl);
check('normal download still an attachment', /^attachment/.test(dl.headers.get('content-disposition') || ''));

const png = await upload('pic.png');
const rp = await redeem(png.code);
check('non-PDF gets no preview link', rp.body.isPdf === false && rp.body.previewUrl === null);

// --- QR + info
const qr = await fetch(`${base}/api/qr.svg`);
const svg = await qr.text();
check('QR is an SVG image', qr.headers.get('content-type').startsWith('image/svg+xml') && svg.startsWith('<svg'));
const info = await (await fetch(`${base}/api/info`)).json();
check('info exposes contact + limits', info.contactEmail === 'reports@example.test' && info.maxFileSizeMb === 50 && info.fileTtlHours === 24);

// --- admin removal
const admin = (token, code) => fetch(`${base}/api/admin/remove`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ code }),
});
check('admin without token -> 401', (await admin(null, pdf.code)).status === 401);
check('admin with wrong token -> 401', (await admin('nope', pdf.code)).status === 401);
check('reported file still there after failed attempts', (await redeem(pdf.code)).status === 200);
const ok = await admin(ADMIN_TOKEN, pdf.code);
check('admin removes the reported file', ok.status === 200 && (await ok.json()).removed === true);
check('code dead after admin removal', (await redeem(pdf.code)).status === 404);
check('admin on unknown code -> 404', (await admin(ADMIN_TOKEN, '000000')).status === 404);

// --- new pages exist and keep the CSP
const about = await fetch(`${base}/about`);
check('/about served with CSP', about.status === 200 && (about.headers.get('content-security-policy') || '').includes("script-src 'self'"));

await finish(server, db);
