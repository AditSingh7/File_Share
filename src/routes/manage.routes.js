// manage.routes.js — the uploader's controls ("My uploads" on the phone). No accounts:
// whoever holds a file's ownerToken owns it.
//
// The token travels in the Authorization header, never in the URL: URLs get logged by proxies
// and hosting platforms, headers normally don't.
//
//   GET    /api/files/:id        -> status + current code (if any)
//   POST   /api/files/:id/code   -> new code (old one stops working immediately)
//   DELETE /api/files/:id        -> delete now
import { Router } from 'express';
import * as files from '../services/file.service.js';
import { createCodeForFile, findActiveCodeForFile } from '../services/code.service.js';
import { deleteFileEverywhere } from '../jobs/cleanup.js';

const router = Router();

function bearerToken(req) {
  const match = /^Bearer (.+)$/.exec(req.get('authorization') ?? '');
  return match ? match[1].trim() : '';
}

/**
 * Load the file only if the caller owns it. Wrong token and unknown/expired file give the same
 * 404, so nobody can tell whether an id exists. Owner tokens are 256-bit random, so these routes
 * don't need the redeem-style brute-force limiter.
 */
async function requireOwner(req, res, next) {
  const file = await files.getOwnedFile(req.params.id, bearerToken(req));
  if (!file) return res.status(404).json({ error: 'This upload no longer exists.' });
  req.ownedFile = file;
  res.set('Cache-Control', 'no-store');
  next();
}

async function statusOf(file) {
  return {
    id: file.id,
    fileName: file.originalName,
    size: file.size,
    deleteAt: new Date(file.deleteAt).toISOString(),
    activeCode: await findActiveCodeForFile(file.id), // { code, expiresAt } or null
  };
}

router.get('/files/:id', requireOwner, async (req, res) => {
  res.json(await statusOf(req.ownedFile));
});

router.post('/files/:id/code', requireOwner, async (req, res) => {
  const file = req.ownedFile;
  const { code, expiresAt } = await createCodeForFile(file.id, file.deleteAt);
  res.status(201).json({ code, expiresAt });
});

router.delete('/files/:id', requireOwner, async (req, res) => {
  await deleteFileEverywhere(req.ownedFile);
  res.status(204).end();
});

export default router;
