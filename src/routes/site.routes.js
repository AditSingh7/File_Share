// site.routes.js — small site-wide endpoints: public info, the QR code, and admin removal.
import { Router } from 'express';
import QRCode from 'qrcode';
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import * as files from '../services/file.service.js';
import { findActiveCode } from '../services/code.service.js';
import { deleteFileEverywhere } from '../jobs/cleanup.js';
import { redeemLimiter } from '../middleware/rateLimit.js';

const router = Router();

/** Public settings the pages need: limits for the UI text, and where to report a file. */
router.get('/info', (req, res) => {
  res.json({
    contactEmail: config.contactEmail,
    maxFileSizeMb: config.maxFileSizeBytes / 1024 / 1024,
    fileTtlHours: config.fileTtlMs / 3_600_000,
    codeTtlMinutes: config.codeTtlMs / 60_000,
  });
});

/**
 * GET /api/qr.svg — a QR code of the site's address, shown on the PC page so a student whose
 * file isn't uploaded yet can open the site on their phone by scanning the projector screen.
 * Served as an <img>, so the SVG can never run scripts.
 */
let cachedQr = null;
router.get('/qr.svg', async (req, res) => {
  // Prefer the configured address; fall back to the address this request came in on.
  const url = config.publicUrl || `${req.protocol}://${req.get('host')}`;
  if (!cachedQr || cachedQr.url !== url) {
    cachedQr = { url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  }
  res.set('Cache-Control', config.publicUrl ? 'public, max-age=86400' : 'no-store');
  res.type('image/svg+xml').send(cachedQr.svg);
});

// ---------------------------------------------------------------------------------------------
// Admin: remove a reported file by its code.
//   POST /api/admin/remove   Authorization: Bearer <ADMIN_TOKEN>   { "code": "482915" }
// Disabled (404) unless ADMIN_TOKEN is set. Wrong tokens count toward the same per-IP failure
// limit as wrong codes, so the token can't be guessed by hammering the endpoint.
// ---------------------------------------------------------------------------------------------
const sha256 = (s) => createHash('sha256').update(s).digest();

function isAdmin(req) {
  if (!config.adminToken) return false;
  const match = /^Bearer (.+)$/.exec(req.get('authorization') ?? '');
  // Hash both sides so timingSafeEqual gets equal-length inputs and timing reveals nothing.
  return Boolean(match) && timingSafeEqual(sha256(match[1].trim()), sha256(config.adminToken));
}

router.post('/admin/remove', redeemLimiter, async (req, res) => {
  if (!config.adminToken) return res.status(404).json({ error: 'Not found' });
  if (!isAdmin(req)) return res.status(401).json({ error: 'Not authorised' });

  const code = String(req.body?.code ?? '').replace(/\D/g, '');
  const entry = code.length === 6 ? await findActiveCode(code) : null;
  const file = entry && (await files.getFile(entry.fileId));
  if (!file) {
    return res.status(404).json({ error: 'No active file for that code (it may already be gone).' });
  }

  await deleteFileEverywhere(file);
  console.log(`admin: removed file ${file.id} (reported)`); // id only: no names in logs
  res.json({ removed: true, fileName: file.originalName });
});

export default router;
