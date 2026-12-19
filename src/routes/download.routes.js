// download.routes.js — the PC side: trade a code for a short-lived download link.
import { Router } from 'express';
import { create as contentDisposition } from 'content-disposition';
import * as storage from '../storage/index.js';
import * as files from '../services/file.service.js';
import { findActiveCode } from '../services/code.service.js';
import { redeemLimiter } from '../middleware/rateLimit.js';

const router = Router();

const NOT_FOUND = 'Code not found or expired. Get a new code from your phone.';

/**
 * POST /api/redeem  { code: "482915" }  ->  { fileName, size, downloadUrl, expiresAt }
 *
 * POST with the code in the body, not GET /api/files/482915:
 * URLs end up in browser history, autocomplete and server/proxy logs. On a SHARED computer,
 * the next student could find the code in the address bar's history.
 *
 * redeemLimiter counts only failed attempts (4xx) per IP: the brute-force defence.
 */
router.post('/redeem', redeemLimiter, async (req, res) => {
  const code = String(req.body?.code ?? '').replace(/\D/g, ''); // accept "482 915" or "482-915"
  if (code.length !== 6) {
    return res.status(400).json({ error: 'Enter the 6-digit code.' });
  }

  const entry = await findActiveCode(code);
  const file = entry && (await files.getFile(entry.fileId));
  if (!file) {
    // Same answer for "never existed" and "expired": don't confirm to a guesser that a code was real.
    return res.status(404).json({ error: NOT_FOUND });
  }

  // Only PDFs get an in-browser preview link. The type was verified from the file's bytes at
  // upload (file.service.js), so this can't be an HTML/SVG file pretending to be a PDF.
  const isPdf = file.mimeType === 'application/pdf';

  res.set('Cache-Control', 'no-store');
  res.json({
    fileName: file.originalName,
    size: file.size,
    isPdf,
    downloadUrl: await storage.getDownloadUrl(file.storageKey, file.originalName),
    previewUrl: isPdf
      ? await storage.getDownloadUrl(file.storageKey, file.originalName, { inline: true })
      : null,
    expiresAt: new Date(entry.expiresAt).toISOString(),
  });
});

/**
 * GET /api/download/:token — serves the file for a local download link.
 * Only exists for local storage. With R2 the browser downloads straight from R2's signed URL.
 * No rate limit needed: tokens are 256-bit random, so guessing one is hopeless.
 */
router.get('/download/:token', (req, res) => {
  const link = storage.resolveDownloadToken(req.params.token);
  if (!link) {
    return res.status(410).type('text/plain').send('This download link has expired. Enter the code again.');
  }

  // no-store: the shared PC's browser cache must not keep a copy of someone's file.
  if (link.inline) {
    // Verified PDF only (see /redeem): open in the browser's built-in PDF viewer.
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': contentDisposition(link.fileName, { type: 'inline' }),
      'Cache-Control': 'no-store',
    });
    return res.sendFile(link.path);
  }
  // res.download sends "Content-Disposition: attachment", so the browser saves the file instead of
  // rendering it on our domain. That stops an uploaded .html/.svg from running scripts as our site.
  res.download(link.path, link.fileName, {
    headers: { 'Cache-Control': 'no-store' },
  });
});

export default router;
