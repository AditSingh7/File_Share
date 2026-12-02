// upload.routes.js — the HTTP layer for uploading.
// Routes stay thin: read the request -> call services -> send a response.
import { Router } from 'express';
import multer from 'multer';
import os from 'node:os';
import fsp from 'node:fs/promises';
import { config } from '../config.js';
import * as storage from '../storage/index.js';
import * as files from '../services/file.service.js';
import { createCodeForFile } from '../services/code.service.js';
import { uploadLimiter } from '../middleware/rateLimit.js';
import { withTransaction } from '../db/index.js';

const router = Router();

// Disk, not memory: multer streams the upload to a temp file, so a 50 MB upload doesn't sit
// in RAM. Free hosts give ~512 MB, and a few parallel uploads held in memory would crash it.
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: config.maxFileSizeBytes, files: 1, fields: 5 },
});

// Cheap checks BEFORE we accept a single byte of the body.
// (Express 5 forwards a rejected promise from middleware to the error handler.)
async function precheck(req, res, next) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > 0) {
    await files.assertStorageAvailable(Math.min(declared, config.maxFileSizeBytes)); // throws 507 if full
  }
  next();
}

// Wrap multer so its errors become clean JSON responses instead of generic 500s.
function receiveSingleFile(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({
        error: tooBig
          ? `File is too large. The limit is ${config.maxFileSizeBytes / 1024 / 1024} MB.`
          : 'Upload exactly one file in the "file" field.',
      });
    }
    next(err);
  });
}

// multer decodes filenames as latin1, which garbles names like "प्रस्तुति.pptx". Re-decode as UTF-8.
function decodeFilename(name) {
  return Buffer.from(name, 'latin1').toString('utf8');
}

router.post('/files', uploadLimiter, precheck, receiveSingleFile, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file received.' });

  const tempPath = req.file.path;
  let storageKey;
  try {
    const originalName = files.sanitizeFilename(decodeFilename(req.file.originalname));
    const mimeType = await files.validateFileType(tempPath, originalName); // throws 415
    await files.assertStorageAvailable(req.file.size);                     // throws 507

    storageKey = await storage.save(tempPath);

    // The file row and its first code commit together: never a file without a code, or the reverse.
    const { file, ownerToken, code, expiresAt } = await withTransaction(async (client) => {
      const registered = await files.registerFile(
        { storageKey, originalName, mimeType, size: req.file.size }, client);
      const issued = await createCodeForFile(registered.file.id, registered.file.deleteAt, client);
      return { ...registered, ...issued };
    });

    res.set('Cache-Control', 'no-store'); // the response carries the owner secret
    res.status(201).json({
      id: file.id,
      ownerToken, // shown exactly once; the phone keeps it to manage this upload later
      fileName: file.originalName,
      size: file.size,
      deleteAt: new Date(file.deleteAt).toISOString(),
      code,
      expiresAt,
    });
  } catch (err) {
    // Never leave orphaned bytes behind, whatever step failed. (A failed transaction already
    // rolled back its rows, so only the bytes need removing.)
    await fsp.unlink(tempPath).catch(() => {});
    if (storageKey) await storage.remove(storageKey).catch(() => {});
    throw err; // central error handler turns FileRejectedError into 415/507 with its message
  }
});

export default router;
